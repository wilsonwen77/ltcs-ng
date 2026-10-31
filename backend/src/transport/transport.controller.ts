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
  SubmitTransportBody,
  TRANSPORT_CODE,
  TRANSPORT_CODE_SYSTEM,
  TRANSPORT_DIRECTIONS,
  TRANSPORT_EXT,
  TRANSPORT_IDEMPOTENCY_SYSTEM,
  TRANSPORT_NOTE_MAX,
  TRANSPORT_PLACE_MAX,
  TRANSPORT_PROFILE,
  TRANSPORT_REQUEST_FP_SYSTEM,
  TRANSPORT_STATUSES,
  TRANSPORT_VEHICLE_MAX,
  TransportDirection,
  TransportStatus,
} from './transport.contract';

/**
 * 住民交通車接送排程 API（FHIR Basic/LtcsTransportTrip）。住民就醫陪同／復康巴士接送。
 * 以 Basic 承載（code 辨識、便利欄位走 extension），subject=Patient → 病人隔離（比照 bed）。
 * 租戶＋狀態/方向白名單硬擋＋專屬碼辨識＋Idempotency-Key＋readback（請求指紋＋整資源完整性）。
 */
@Controller('transport-trips')
@UseGuards(SmartAuthGuard)
export class TransportController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createTransport(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitTransportBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const direction = this.direction(body?.direction);
    const scheduledTime = this.scheduledTime(body?.scheduledTime);
    const fromText = this.requiredText(body?.fromText, 'fromText', TRANSPORT_PLACE_MAX);
    const toText = this.requiredText(body?.toText, 'toText', TRANSPORT_PLACE_MAX);
    const vehicle = this.optionalText(body?.vehicle, 'vehicle', TRANSPORT_VEHICLE_MAX);
    const driverId = this.optionalPractitionerId(body?.driverId);
    const status = this.status(body?.status);
    const note = this.optionalText(body?.note, 'note', TRANSPORT_NOTE_MAX);
    // 🔴 請求指紋：只納客戶端明確提供的冪等內容（scheduledTime 為必填客戶端值，無 now() 問題）。
    const requestFp = this.requestFingerprint({ patientId, direction, scheduledTime, fromText, toText, vehicle, driverId, status, note });

    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    const extension: Array<Record<string, unknown>> = [
      { url: TRANSPORT_EXT.direction, valueCode: direction },
      { url: TRANSPORT_EXT.scheduledTime, valueDateTime: scheduledTime },
      { url: TRANSPORT_EXT.fromText, valueString: fromText },
      { url: TRANSPORT_EXT.toText, valueString: toText },
      { url: TRANSPORT_EXT.status, valueCode: status },
    ];
    if (vehicle) extension.push({ url: TRANSPORT_EXT.vehicle, valueString: vehicle });
    if (driverId) extension.push({ url: TRANSPORT_EXT.driverId, valueString: driverId });
    if (note) extension.push({ url: TRANSPORT_EXT.note, valueString: note });

    const resource = {
      resourceType: 'Basic',
      meta: { profile: [TRANSPORT_PROFILE] },
      identifier: [
        { system: TRANSPORT_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        { system: TRANSPORT_REQUEST_FP_SYSTEM, value: requestFp },
      ],
      code: { coding: [{ system: TRANSPORT_CODE_SYSTEM, code: TRANSPORT_CODE }], text: '交通車接送' },
      subject: { reference: `Patient/${patientId}` },
      extension,
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${TRANSPORT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Basic', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'transport 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Basic', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    // 對齊藍本：patient-scope 以共用 enforcePatientScope 綁 launch（subject 須 literal Patient/launch，
    // 任一夾帶他病人參照即擋）；user/system 層不受限。
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertIdentity(authorized, patientId, idempotencyKey);
    // 🔴 冪等：比對「客戶端原始請求指紋」。replay(created=false) 指紋不同→409；新建卻不符→完整性失敗。
    const storedFp = this.storedFingerprint(authorized);
    if (storedFp !== requestFp) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-TRANSPORT-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'transport readback integrity mismatch');
    }
    // 🔴 落地完整性（created 與 replay 皆驗）：整資源＝我方 expected（防保留指紋卻竄改任何材料欄位，
    //   含 subject／extension 竄改）。Basic 無伺服器 now() 預設欄位，故 expected＝prepared 直接比對。
    const expected = JSON.parse(JSON.stringify(prepared)) as unknown as FhirResource;
    if (!this.materialEqual(authorized, expected)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'transport readback material mismatch');
    }
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 接送調度看板：列全租戶接送排程（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（接送為機構調度）；patient 層一律 403。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    // 🔴 先做層級拒絕（patient 層不供機構看板），再驗資源 scope → 層級拒絕穩定為 CROSS_PATIENT。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'transport board is not available to patient-scope');
    }
    this.requireScope(ctx, 'Basic', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Basic', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic' || !this.isTransport(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案接送排程（唯讀；嚴格只回本病人、專屬接送碼）。 */
  @Get('by-patient')
  async listByPatient(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Basic', 'r');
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
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Basic', {
      subject: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    // 對齊藍本：patient-scope 時對整個 bundle 再跑一次 enforcePatientScope（縱深防禦，防下游夾帶他病人）。
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
      if (!this.isTransport(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isTransport(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === TRANSPORT_CODE_SYSTEM && c.code === TRANSPORT_CODE);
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
    if (key === '') throw new BadRequestException('transport requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private optionalPractitionerId(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid driverId');
    return id;
  }

  private direction(value: unknown): TransportDirection {
    if (typeof value !== 'string' || !TRANSPORT_DIRECTIONS.includes(value as TransportDirection)) {
      throw new BadRequestException('invalid direction (方向白名單外)');
    }
    return value as TransportDirection;
  }

  private status(value: unknown): TransportStatus {
    if (typeof value !== 'string' || !TRANSPORT_STATUSES.includes(value as TransportStatus)) {
      throw new BadRequestException('invalid status (接送狀態白名單外)');
    }
    return value as TransportStatus;
  }

  /** scheduledTime 必填 ISO8601（Date.parse 驗）；非法 400。 */
  private scheduledTime(value: unknown): string {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid scheduledTime');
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

  /** 身分驗證：readback 為本租戶、本病人（subject）、本資源、本冪等鍵的接送排程。 */
  private assertIdentity(resource: FhirResource, patientId: string, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some((i) => i.system === TRANSPORT_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Basic'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !this.isTransport(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'transport identity mismatch');
    }
  }

  /**
   * 客戶端原始請求指紋（sha256 hex）：涵蓋所有客戶端可控的冪等內容——住民、方向、時間、
   * 起訖、車輛、司機、狀態、備註。用於同 Idempotency-Key 重放時比對內容是否一致。
   */
  private requestFingerprint(input: {
    patientId: string; direction: string; scheduledTime: string; fromText: string; toText: string;
    vehicle: string | null; driverId: string | null; status: string; note: string | null;
  }): string {
    const canonical = JSON.stringify([
      input.patientId, input.direction, input.scheduledTime, input.fromText, input.toText,
      input.vehicle, input.driverId, input.status, input.note,
    ]);
    return createHash('sha256').update(canonical).digest('hex');
  }

  /** 取已落地資源上的請求指紋 identifier 值；缺回空字串（視為不符）。 */
  private storedFingerprint(resource: FhirResource): string {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === TRANSPORT_REQUEST_FP_SYSTEM && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : '';
  }

  /**
   * 落地材料正規化：比對「整個 prepared 資源」而非手挑欄位，結構上杜絕覆蓋缺口
   * （subject／全部 extension 皆納入）。只去除真正由伺服器生成者（id、meta.versionId、
   * meta.lastUpdated）；保留 meta.profile（竄改須偵測）與 meta.security（另由 enforce 把關），
   * 再以「鍵遞迴排序」正規化 JSON，陣列順序保留。
   */
  private materialCanonical(resource: FhirResource): string {
    const clone = JSON.parse(JSON.stringify(resource)) as Record<string, unknown>;
    delete clone.id;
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
