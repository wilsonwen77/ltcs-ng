import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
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
  INVENTORY_CATEGORIES,
  INVENTORY_CODE,
  INVENTORY_CODE_SYSTEM,
  INVENTORY_EXT,
  INVENTORY_IDEMPOTENCY_SYSTEM,
  INVENTORY_NAME_MAX,
  INVENTORY_PROFILE,
  INVENTORY_REQUEST_FP_SYSTEM,
  INVENTORY_QTY_MAX,
  INVENTORY_UNIT_MAX,
  INVENTORY_MOVEMENT_CODE,
  INVENTORY_MOVEMENT_IDEMPOTENCY_SYSTEM,
  INVENTORY_MOVEMENT_REQUEST_FP_SYSTEM,
  INVENTORY_MOVEMENT_TYPES,
  INVENTORY_MOVEMENT_EXT,
  INVENTORY_MOVEMENT_QTY_MAX,
  INVENTORY_MOVEMENT_REASON_MAX,
  InventoryCategory,
  InventoryMovementType,
  SubmitInventoryBody,
  SubmitInventoryMovementBody,
} from './inventory.contract';

/**
 * 倉儲庫存品項 API（FHIR Basic/LtcsInventoryItem）。機構層庫存管理。
 * 租戶隔離（write-pipeline 蓋租戶標籤）、非病人隔離、Idempotency-Key 重放、readback。
 * 授權走每筆資源租戶標籤＋Basic scope；user 層可用（機構後勤），不涉病人範圍。
 */
@Controller('inventory-items')
@UseGuards(SmartAuthGuard)
export class InventoryController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createInventory(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitInventoryBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    // 🔴 機構層資源：先拒 patient 層（庫存非個人端）；再驗資源 scope。
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const name = this.requiredText(body?.name, 'name', INVENTORY_NAME_MAX);
    const category = this.category(body?.category);
    const quantity = this.quantity(body?.quantity);
    const unit = this.requiredText(body?.unit, 'unit', INVENTORY_UNIT_MAX);
    const expiry = this.optionalDate(body?.expiry);
    // 🔴 請求指紋（prepare 去識別前原始內容）：同 key 重放內容比對，去識別碰撞不影響。
    const requestFp = createHash('sha256').update(JSON.stringify([name, category, quantity, unit, expiry])).digest('hex');

    const extension: Array<Record<string, unknown>> = [
      { url: INVENTORY_EXT.name, valueString: name },
      { url: INVENTORY_EXT.category, valueCode: category },
      { url: INVENTORY_EXT.quantity, valueInteger: quantity },
      { url: INVENTORY_EXT.unit, valueString: unit },
      ...(expiry ? [{ url: INVENTORY_EXT.expiry, valueDate: expiry }] : []),
    ];

    const resource = {
      resourceType: 'Basic',
      meta: { profile: [INVENTORY_PROFILE] },
      identifier: [
        { system: INVENTORY_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        { system: INVENTORY_REQUEST_FP_SYSTEM, value: requestFp },
      ],
      code: { coding: [{ system: INVENTORY_CODE_SYSTEM, code: INVENTORY_CODE }], text: '庫存品項' },
      created: new Date().toISOString().slice(0, 10),
      extension,
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${INVENTORY_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Basic', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Basic', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    // 身分驗證（identifier＋本資源，不碰已去識別的 free-text）。
    this.assertIdentity(authorized, idempotencyKey);
    // 🔴 冪等：以客戶端原始請求指紋比對（去識別碰撞不影響）。replay 指紋不同→409；新建不符→完整性失敗。
    const storedFp = this.storedFingerprint(authorized);
    if (storedFp !== requestFp) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-INV-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory readback integrity mismatch');
    }
    // 🔴 落地完整性：整資源 canonical 比對（含 created）。expected＝prepared；replay 時以落地
    //   created 中和（跨午夜重放 server 日期可能不同）；created 竄改在新建路徑可被擋。
    const expected = JSON.parse(JSON.stringify(prepared)) as Record<string, unknown>;
    if (!created) {
      expected.created = (authorized as { created?: unknown }).created;
    }
    if (!this.materialEqual(authorized, expected as unknown as FhirResource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory readback material mismatch');
    }
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列本租戶庫存品項（唯讀；user-scope；嚴格只回本租戶庫存碼）。 */
  @Get()
  async listInventory(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Basic', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic' || !this.isInventory(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /**
   * 記一筆庫存進出異動（append-only；落版門檻「庫存異動」）。
   * delta：in→+quantity、out→−quantity、adjust→帶號 delta（非 0）。
   * 防呆：結果庫存不得為負（out/adjust 扣超過現有 → 409 庫存不足）。
   * 冪等：同 Idempotency-Key 重放只記一筆、不重複扣（命中既有→跳過負庫存檢查）。
   */
  @Post(':id/movements')
  async createMovement(
    @Req() req: Request,
    @Param('id') itemIdRaw: string,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitInventoryMovementBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'c');

    const itemId = this.resourceId(itemIdRaw);
    const idempotencyKey = this.idempotencyKey(idemHeader);
    // 🔴 Major(異質審 #1)：冪等鍵須綁品項。conditionalCreate 的 ifNoneExist 只綁 identifier+租戶、
    //   不綁 itemId，故同一 key 用在不同品項會跨品項誤命中→靜默遺失異動並回傳他品項紀錄。
    //   以 itemId 命名空間化冪等 identifier 值，徹底消除跨品項碰撞。
    const idemValue = `${itemId}::${idempotencyKey}`;
    const type = this.movementType(body?.type);
    const delta = this.movementDelta(type, body?.quantity, body?.delta);
    const reason = this.optionalText(body?.reason, 'reason', INVENTORY_MOVEMENT_REASON_MAX);
    const requestFp = createHash('sha256').update(JSON.stringify([itemId, type, delta, reason])).digest('hex');

    // 讀品項（必存在、本租戶、確為庫存品項）＋既有異動彙總。
    const { base, movements } = await this.loadItemAndMovements(ctx, itemId);
    const sumOf = (ms: FhirResource[]): number => ms.reduce((s, m) => s + (this.extInt(m, INVENTORY_MOVEMENT_EXT.delta) ?? 0), 0);

    // 冪等：同鍵既有異動 → 直接回（不重複扣）；同鍵不同內容 → 409。
    const replay = movements.find((m) => this.identifierValue(m, INVENTORY_MOVEMENT_IDEMPOTENCY_SYSTEM) === idemValue);
    if (replay) {
      if (this.identifierValue(replay, INVENTORY_MOVEMENT_REQUEST_FP_SYSTEM) !== requestFp) {
        throw new ConflictException({ code: 'LTCS-INV-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但異動內容不同' });
      }
      res.status(200);
      return { created: false, movement: replay, balanceAfter: base + sumOf(movements) };
    }

    // 負庫存防呆：結果不得 < 0（out/adjust 扣超過現有）。
    const balanceBefore = base + sumOf(movements);
    const balanceAfter = balanceBefore + delta;
    if (balanceAfter < 0) {
      throw new ConflictException({
        code: 'LTCS-INV-409-INSUFFICIENT-STOCK',
        message: `庫存不足：現有 ${balanceBefore}，本次異動 ${delta}，結果將為負`,
      });
    }

    const resource = {
      resourceType: 'Basic',
      identifier: [
        { system: INVENTORY_MOVEMENT_IDEMPOTENCY_SYSTEM, value: idemValue },
        { system: INVENTORY_MOVEMENT_REQUEST_FP_SYSTEM, value: requestFp },
      ],
      code: { coding: [{ system: INVENTORY_CODE_SYSTEM, code: INVENTORY_MOVEMENT_CODE }], text: '庫存異動' },
      created: new Date().toISOString().slice(0, 10),
      extension: [
        { url: INVENTORY_MOVEMENT_EXT.item, valueString: itemId },
        { url: INVENTORY_MOVEMENT_EXT.type, valueCode: type },
        { url: INVENTORY_MOVEMENT_EXT.delta, valueInteger: delta },
        ...(reason ? [{ url: INVENTORY_MOVEMENT_EXT.reason, valueString: reason }] : []),
      ],
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${INVENTORY_MOVEMENT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idemValue)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Basic', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory movement 寫入結果缺少可驗證的識別碼');
    }
    const readback = await this.fhir.read(ctx.tenant, 'Basic', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (this.identifierValue(authorized, INVENTORY_MOVEMENT_IDEMPOTENCY_SYSTEM) !== idemValue || !this.isMovement(authorized)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory movement identity mismatch');
    }
    // 🔴 Major(異質審 #2)：落地完整性比照品項端——整資源 canonical 比對，擋下游竄改 delta 等欄位
    //   （否則帳本 delta 被改、後續 GET 重算餘額即錯）。replay 時以落地 created 中和。
    const expectedMovement = JSON.parse(JSON.stringify(prepared)) as Record<string, unknown>;
    if (!created) expectedMovement.created = (authorized as { created?: unknown }).created;
    if (!this.materialEqual(authorized, expectedMovement as unknown as FhirResource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory movement readback material mismatch');
    }
    res.status(created ? 201 : 200);
    // created:false 為罕見併發（他人同鍵先落地）；回 balanceBefore 保守（本次未再套用）。
    return { created, movement: authorized, balanceAfter: created ? balanceAfter : balanceBefore };
  }

  /** 列某品項的庫存進出異動＋目前庫存（唯讀；append-only 流水帳）。 */
  @Get(':id/movements')
  async listMovements(
    @Req() req: Request,
    @Param('id') itemIdRaw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ itemId: string; base: number; balance: number; total: number; movements: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    const itemId = this.resourceId(itemIdRaw);
    const { base, movements } = await this.loadItemAndMovements(ctx, itemId);
    const sum = movements.reduce((s, m) => s + (this.extInt(m, INVENTORY_MOVEMENT_EXT.delta) ?? 0), 0);
    res.status(200);
    return { itemId, base, balance: base + sum, total: movements.length, movements };
  }

  /** 讀品項（必存在、本租戶、確為庫存品項）＋其所有異動（本租戶、依 item 過濾）。 */
  private async loadItemAndMovements(
    ctx: SmartContext,
    itemId: string,
  ): Promise<{ base: number; item: FhirResource; movements: FhirResource[] }> {
    const item = await this.fhir.read(ctx.tenant, 'Basic', itemId);
    const authItem = this.tenantAuthz.enforce(item, ctx.tenant);
    if (authItem.resourceType !== 'Basic' || authItem.id !== itemId || !this.isInventory(authItem)) {
      throw new BadRequestException({ code: 'LTCS-INV-404-ITEM-NOT-FOUND', message: '庫存品項不存在' });
    }
    const base = this.extInt(authItem, INVENTORY_EXT.quantity) ?? 0;
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Basic', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const movements: FhirResource[] = [];
    for (const entry of this.entriesOf(authBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic' || !this.isMovement(r)) continue;
      if (this.extStr(r, INVENTORY_MOVEMENT_EXT.item) !== itemId) continue;
      movements.push(r);
    }
    return { base, item: authItem, movements };
  }

  private isMovement(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === INVENTORY_CODE_SYSTEM && c.code === INVENTORY_MOVEMENT_CODE);
  }

  private resourceId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid item id');
    return id;
  }

  private movementType(value: unknown): InventoryMovementType {
    if (typeof value !== 'string' || !INVENTORY_MOVEMENT_TYPES.includes(value as InventoryMovementType)) {
      throw new BadRequestException('invalid type (異動類型白名單外：in/out/adjust)');
    }
    return value as InventoryMovementType;
  }

  /** 由 type＋quantity/delta 算有號 delta：in→+q、out→−q、adjust→帶號 delta（非 0）。 */
  private movementDelta(type: InventoryMovementType, quantityRaw: unknown, deltaRaw: unknown): number {
    if (type === 'adjust') {
      if (typeof deltaRaw !== 'number' || !Number.isInteger(deltaRaw) || deltaRaw === 0 || Math.abs(deltaRaw) > INVENTORY_MOVEMENT_QTY_MAX) {
        throw new BadRequestException(`invalid delta (adjust 須為非 0 整數，絕對值 ≤ ${INVENTORY_MOVEMENT_QTY_MAX})`);
      }
      return deltaRaw;
    }
    if (typeof quantityRaw !== 'number' || !Number.isInteger(quantityRaw) || quantityRaw < 1 || quantityRaw > INVENTORY_MOVEMENT_QTY_MAX) {
      throw new BadRequestException(`invalid quantity (整數 1–${INVENTORY_MOVEMENT_QTY_MAX})`);
    }
    return type === 'in' ? quantityRaw : -quantityRaw;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private extInt(resource: FhirResource, url: string): number | undefined {
    const exts = (resource as { extension?: Array<{ url?: unknown; valueInteger?: unknown }> }).extension ?? [];
    const hit = exts.find((e) => e.url === url && typeof e.valueInteger === 'number');
    return hit && typeof hit.valueInteger === 'number' ? hit.valueInteger : undefined;
  }

  private extStr(resource: FhirResource, url: string): string | undefined {
    const exts = (resource as { extension?: Array<{ url?: unknown; valueString?: unknown; valueCode?: unknown }> }).extension ?? [];
    const hit = exts.find((e) => e.url === url && (typeof e.valueString === 'string' || typeof e.valueCode === 'string'));
    if (!hit) return undefined;
    return (typeof hit.valueString === 'string' ? hit.valueString : (hit.valueCode as string));
  }

  private identifierValue(resource: FhirResource, system: string): string | undefined {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === system && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : undefined;
  }

  private isInventory(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === INVENTORY_CODE_SYSTEM && c.code === INVENTORY_CODE);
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
    if (key === '') throw new BadRequestException('inventory requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private category(value: unknown): InventoryCategory {
    if (typeof value !== 'string' || !INVENTORY_CATEGORIES.includes(value as InventoryCategory)) {
      throw new BadRequestException('invalid category (品項類別白名單外)');
    }
    return value as InventoryCategory;
  }

  private quantity(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > INVENTORY_QTY_MAX) {
      throw new BadRequestException(`invalid quantity (整數 0–${INVENTORY_QTY_MAX})`);
    }
    return value;
  }

  private optionalDate(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException('invalid expiry (YYYY-MM-DD)');
    }
    // round-trip 驗證：拒不存在的日期（如 2026-02-30、2026-13-01）。
    const [y, m, d] = value.split('-').map((s) => parseInt(s, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      throw new BadRequestException('invalid expiry (不存在的日期)');
    }
    return value;
  }

  private requiredText(value: unknown, label: string, max: number): string {
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') throw new BadRequestException(`${label} is required`);
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  /** 機構層端點拒 patient 層（庫存非個人端）。 */
  private rejectPatientScope(ctx: SmartContext): void {
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'inventory is not available to patient-scope');
    }
  }

  /** 身分驗證：確認 readback 為本租戶、本資源、本冪等鍵（不比對已去識別 free-text）。 */
  private assertIdentity(resource: FhirResource, idempotencyKey: string): void {
    const row = resource as FhirResource & { identifier?: Array<{ system?: unknown; value?: unknown }> };
    const identifierOk = row.identifier?.some((i) => i.system === INVENTORY_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (row.resourceType !== 'Basic' || !identifierOk || !this.isInventory(resource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory identity mismatch');
    }
  }

  /** 取已落地資源的請求指紋 identifier 值；缺回空字串（視為不符）。 */
  private storedFingerprint(resource: FhirResource): string {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === INVENTORY_REQUEST_FP_SYSTEM && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : '';
  }

  /**
   * 落地材料正規化：整資源比對（取代有損簽章），杜絕覆蓋缺口與型別替換繞過。
   * 去除伺服器生成者（id、created、meta.versionId/lastUpdated）；保留 meta.profile/security；鍵遞迴排序。
   */
  private materialCanonical(resource: FhirResource): string {
    const clone = JSON.parse(JSON.stringify(resource)) as Record<string, unknown>;
    delete clone.id; // created 保留於比對；replay 由呼叫端以落地值中和
    if (clone.meta && typeof clone.meta === 'object') {
      const meta = clone.meta as Record<string, unknown>;
      delete meta.versionId;
      delete meta.lastUpdated;
      delete meta.source; // 🔴 真 HAPI 自動加 meta.source（伺服器生成、與 id/versionId/lastUpdated 同類）；不 strip 會誤判 material mismatch→403（integration.hapi 實證 LTCS-AUTHZ-014）
    }
    return this.canonicalize(clone);
  }

  private canonicalize(node: unknown): string {
    if (node === null || typeof node !== 'object') return JSON.stringify(node);
    if (Array.isArray(node)) return `[${node.map((n) => this.canonicalize(n)).join(',')}]`;
    const obj = node as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${this.canonicalize(obj[k])}`).join(',')}}`;
  }

  private materialEqual(a: FhirResource, b: FhirResource): boolean {
    return this.materialCanonical(a) === this.materialCanonical(b);
  }
}
