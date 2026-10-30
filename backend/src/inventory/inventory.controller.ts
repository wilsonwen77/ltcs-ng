import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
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
  INVENTORY_QTY_MAX,
  INVENTORY_UNIT_MAX,
  InventoryCategory,
  SubmitInventoryBody,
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
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const name = this.requiredText(body?.name, 'name', INVENTORY_NAME_MAX);
    const category = this.category(body?.category);
    const quantity = this.quantity(body?.quantity);
    const unit = this.requiredText(body?.unit, 'unit', INVENTORY_UNIT_MAX);
    const expiry = this.optionalDate(body?.expiry);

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
      identifier: [{ system: INVENTORY_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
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
    this.assertReadback(authorized, name, idempotencyKey);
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
    this.requireScope(ctx, 'Basic', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Basic', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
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
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
      throw new BadRequestException('invalid expiry (YYYY-MM-DD)');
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

  private assertReadback(resource: FhirResource, name: string, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      extension?: Array<{ url?: unknown; valueString?: unknown }>;
    };
    const identifierOk = row.identifier?.some((i) => i.system === INVENTORY_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const nameOk = row.extension?.some((e) => e.url === INVENTORY_EXT.name && e.valueString === name);
    if (row.resourceType !== 'Basic' || !identifierOk || !nameOk || !this.isInventory(resource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'inventory readback mismatch');
    }
  }
}
