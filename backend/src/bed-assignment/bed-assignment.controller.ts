import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  BED_ASSIGNMENT_CODE,
  BED_ASSIGNMENT_CODE_SYSTEM,
  BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM,
  BED_ASSIGNMENT_PROFILE,
  BED_ASSIGNMENT_REQUEST_FP_SYSTEM,
  BED_CONTEXT_MAX,
  BED_LABEL_MAX,
  BED_STATUS_SYSTEM,
  BED_STATUSES,
  BedStatus,
  OBSERVATION_CATEGORY_SYSTEM,
  SubmitBedAssignmentBody,
} from './bed-assignment.contract';

/**
 * 床位指派紀錄 API（Observation/LtcsBedAssignment）。記住民床位指派/換床/撤床。
 * 病人隔離＋租戶＋狀態白名單硬擋＋專屬碼辨識＋Idempotency-Key＋readback。
 */
@Controller('bed-assignments')
@UseGuards(SmartAuthGuard)
export class BedAssignmentController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createBedAssignment(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitBedAssignmentBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const bedLabel = this.requiredText(body?.bedLabel, 'bedLabel', BED_LABEL_MAX);
    const status = this.status(body?.status);
    const floor = this.optionalText(body?.floor, 'floor', BED_CONTEXT_MAX);
    const room = this.optionalText(body?.room, 'room', BED_CONTEXT_MAX);
    const effectiveDateTime = this.effectiveDateTime(body?.effectiveDateTime);
    const note = this.optionalText(body?.note, 'note', 1000);
    // 🔴 請求指紋：只納客戶端明確提供的內容（effectiveDateTime 未提供則為 null，避免 now() 誤判）。
    const effRaw = typeof body?.effectiveDateTime === 'string' && body.effectiveDateTime !== '' ? body.effectiveDateTime : null;
    const requestFp = this.requestFingerprint({ patientId, bedLabel, status, floor, room, note, effRaw });

    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    const component: Array<Record<string, unknown>> = [
      { code: { coding: [{ system: BED_STATUS_SYSTEM, code: status }] }, valueString: status },
    ];
    if (floor) component.push({ code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: 'floor' }] }, valueString: floor });
    if (room) component.push({ code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: 'room' }] }, valueString: room });

    const resource = {
      resourceType: 'Observation',
      meta: { profile: [BED_ASSIGNMENT_PROFILE] },
      identifier: [
        { system: BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        { system: BED_ASSIGNMENT_REQUEST_FP_SYSTEM, value: requestFp },
      ],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: 'activity' }] }],
      code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: BED_ASSIGNMENT_CODE }], text: '床位指派' },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime,
      valueString: bedLabel,
      component,
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'bed-assignment 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Observation', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // 身分驗證（identifier＋病人＋本資源，不碰已去識別的 bedLabel free-text）。
    this.assertIdentity(authorized, patientId, idempotencyKey);
    // 🔴 冪等：比對「客戶端原始請求指紋」。replay(created=false) 指紋不同→409
    //   （同 key 不同請求，含只改 note/effectiveDateTime 亦擋）；新建卻不符→完整性失敗。
    const storedFp = this.storedFingerprint(authorized);
    if (storedFp !== requestFp) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-BED-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'bed-assignment readback integrity mismatch');
    }
    // 🔴 落地完整性（created 與 replay 皆驗）：確認「實際落地整個資源」＝我方 expected
    //   （防下游保留指紋卻竄改任何材料欄位，含 at-rest 竄改後重放）。
    //   expected＝prepared；若客戶端未提供 effectiveDateTime（伺服器預設當下），以落地值補入
    //   expected，避免 replay 因 now() 不同被誤判（指紋已先確保客戶端請求內容一致）。
    const expected = JSON.parse(JSON.stringify(prepared)) as Record<string, unknown>;
    // 🔴 僅「replay 且客戶端未提供時間」才以落地值中和 now()：created 時我方本次 now() 可直接驗證，
    //   不中和 → created 的 effectiveDateTime 竄改亦可被擋。
    //   ⚠️ 殘留（根本限制）：replay 且未指定時間時，server 預設時間無外部綁定，其 at-rest 竄改
    //   無法僅靠落地副本偵測（已升 Wilson 裁定；威脅＝HAPI 被攻陷且客戶端未帶時間，屬本模組範圍外）。
    if (effRaw === null && !created) {
      expected.effectiveDateTime = (authorized as { effectiveDateTime?: unknown }).effectiveDateTime;
    }
    if (!this.materialEqual(authorized, expected as unknown as FhirResource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'bed-assignment readback material mismatch');
    }
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 單位床位看板：列全租戶床位指派（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（床位管理為機構調度）；patient 層一律 403。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    // 🔴 先做層級拒絕（patient 層不供機構看板），再驗資源 scope → 層級拒絕穩定為 CROSS_PATIENT。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit board is not available to patient-scope');
    }
    this.requireScope(ctx, 'Observation', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Observation', { status: 'final', [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Observation' || !this.isBedAssignment(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案床位指派紀錄（唯讀；嚴格只回本病人、專屬床位碼）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    const patientId = this.patientId(patientIdRaw);

    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      if (patientId !== ctx.patient) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
    }

    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient!);

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Observation', {
      subject: `Patient/${patientId}`,
      status: 'final',
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Observation') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
      if (!this.isBedAssignment(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isBedAssignment(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === BED_ASSIGNMENT_CODE_SYSTEM && c.code === BED_ASSIGNMENT_CODE);
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') throw new BadRequestException('bed-assignment requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private status(value: unknown): BedStatus {
    if (typeof value !== 'string' || !BED_STATUSES.includes(value as BedStatus)) {
      throw new BadRequestException('invalid status (指派狀態白名單外)');
    }
    return value as BedStatus;
  }

  private effectiveDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid effectiveDateTime');
    return value;
  }

  private requiredText(value: unknown, label: string, max: number): string {
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') throw new BadRequestException(`${label} is required`);
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  /** 身分驗證：readback 為本租戶、本病人、本資源、本冪等鍵（不比對已去識別 free-text）。 */
  private assertIdentity(resource: FhirResource, patientId: string, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some((i) => i.system === BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !this.isBedAssignment(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'bed-assignment identity mismatch');
    }
  }

  /**
   * 客戶端原始請求指紋（sha256 hex）：涵蓋所有客戶端可控的冪等內容——病人、床位、狀態、
   * 樓層、房間、備註，以及「客戶端明確提供的」effectiveDateTime（未提供為 null，不納 now()）。
   * 用於同 Idempotency-Key 重放時比對內容是否一致。
   */
  private requestFingerprint(input: {
    patientId: string; bedLabel: string; status: string;
    floor: string | null; room: string | null; note: string | null; effRaw: string | null;
  }): string {
    const canonical = JSON.stringify([
      input.patientId, input.bedLabel, input.status,
      input.floor, input.room, input.note, input.effRaw,
    ]);
    return createHash('sha256').update(canonical).digest('hex');
  }

  /** 取已落地資源上的請求指紋 identifier 值；缺回空字串（視為不符）。 */
  private storedFingerprint(resource: FhirResource): string {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === BED_ASSIGNMENT_REQUEST_FP_SYSTEM && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : '';
  }

  /**
   * 落地材料正規化：比對「整個 prepared 資源」而非手挑欄位，結構上杜絕覆蓋缺口
   * （note/effectiveDateTime/全部 component coding 等皆納入）。
   * 只去除真正由伺服器生成者（id、meta.versionId、meta.lastUpdated）；保留 meta.profile（竄改須偵測）
   * 與 meta.security（另由 enforce 把關），再以「鍵遞迴排序」正規化 JSON，陣列順序保留。
   */
  private materialCanonical(resource: FhirResource): string {
    const clone = JSON.parse(JSON.stringify(resource)) as Record<string, unknown>;
    delete clone.id; // 伺服器指派
    // meta 只排真正由伺服器生成者（versionId/lastUpdated）；保留 profile（竄改須被偵測）＋security。
    if (clone.meta && typeof clone.meta === 'object') {
      const meta = clone.meta as Record<string, unknown>;
      delete meta.versionId;
      delete meta.lastUpdated;
      delete meta.source; // 🔴 真 HAPI 自動加 meta.source（伺服器生成、與 id/versionId/lastUpdated 同類）；不 strip 會誤判 material mismatch→403（integration.hapi 實證 LTCS-AUTHZ-014）
    }
    return this.canonicalize(clone);
  }

  /** 遞迴正規化：物件鍵排序後序列化；陣列保留順序；原始值原樣。 */
  private canonicalize(node: unknown): string {
    if (node === null || typeof node !== 'object') return JSON.stringify(node);
    if (Array.isArray(node)) return `[${node.map((n) => this.canonicalize(n)).join(',')}]`;
    const obj = node as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${this.canonicalize(obj[k])}`).join(',')}}`;
  }

  /** 落地材料是否＝我方 prepared（防下游竄改任何材料欄位卻保留指紋）。 */
  private materialEqual(a: FhirResource, b: FhirResource): boolean {
    return this.materialCanonical(a) === this.materialCanonical(b);
  }
}
