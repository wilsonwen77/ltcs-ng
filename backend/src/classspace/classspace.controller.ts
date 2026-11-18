import { BadRequestException, Body, Controller, Get, Headers, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier } from '../common/idempotency-fingerprint';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { CLASS_SPACE_CAPACITY_MAX, CLASS_SPACE_CODE, CLASS_SPACE_EXT, CLASS_SPACE_IDEMPOTENCY_SYSTEM, CLASS_SPACE_NAME_MAX, CLASS_SPACE_PROFILE, CLASS_SPACE_TYPE_SYSTEM, SubmitClassSpaceBody } from './classspace.contract';

/**
 * 班級空間 ClassSpace（§1/§5）。機構層（reject patient-scope）、純營運無金額。
 * FHIR Location（type=class-space、座位容量 extension）。租戶隔離＋冪等完整內容指紋＋readback＋list Bundle 形狀閘。
 */
@Controller('class-spaces')
@UseGuards(SmartAuthGuard)
export class ClassSpaceController {
  constructor(@Inject(FHIR_CLIENT) private readonly fhir: IFhirClient, private readonly tenantAuthz: TenantAuthzService, private readonly writePipeline: WritePipelineService) {}

  @Post()
  async create(@Req() req: Request, @Headers('idempotency-key') idem: string | undefined, @Body() body: SubmitClassSpaceBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'Location', 'r'); this.scope(ctx, 'Location', 'c');
    const key = this.key(idem); const name = this.text(body?.name, 'name', CLASS_SPACE_NAME_MAX); const capacity = this.capacity(body?.capacity);
    const fingerprint = contentFingerprint({ name, capacity: capacity == null ? null : String(capacity) });
    const resource = {
      resourceType: 'Location', meta: { profile: [CLASS_SPACE_PROFILE] },
      identifier: [{ system: CLASS_SPACE_IDEMPOTENCY_SYSTEM, value: key }, fingerprintIdentifier(fingerprint)],
      status: 'active', name, mode: 'kind',
      type: [{ coding: [{ system: CLASS_SPACE_TYPE_SYSTEM, code: CLASS_SPACE_CODE }], text: '日照班級空間' }],
      physicalType: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/location-physical-type', code: 'ro' }] },
      ...(capacity == null ? {} : { extension: [{ url: CLASS_SPACE_EXT.capacity, valueInteger: capacity }] }),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource); const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const found = await this.fhir.conditionalCreate(ctx.tenant, 'Location', prepared, `identifier=${CLASS_SPACE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`);
    const landedId = typeof found.resource.id === 'string' ? found.resource.id : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'class-space readback missing id');
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Location', landedId), ctx.tenant);
    if (!found.created) assertIdempotentContentMatch(readback, fingerprint, 'LTCS-CLASS-SPACE-409-IDEMPOTENCY-CONFLICT', 'LTCS-CLASS-SPACE-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(readback, key, name);
    res.status(found.created ? 201 : 200); return { created: found.created, resource: readback };
  }

  @Get('active')
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'Location', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const raw = await this.fhir.searchAll(ctx.tenant, 'Location', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    if (!raw || typeof raw !== 'object' || (raw as { resourceType?: unknown }).resourceType !== 'Bundle') throw new FhirUnavailableException('class-space list expected searchset Bundle');
    const bundle = this.tenantAuthz.enforce(raw as FhirResource, ctx.tenant) as FhirResource & { type?: unknown; entry?: unknown };
    if (bundle.type !== 'searchset') throw new FhirUnavailableException(`class-space list expected searchset Bundle (got type=${String(bundle.type)})`);
    if (bundle.entry !== undefined && !Array.isArray(bundle.entry)) throw new FhirUnavailableException('class-space list Bundle.entry malformed');
    const entries = (Array.isArray(bundle.entry) ? bundle.entry : []).map((e: any) => e?.resource).filter((r: any) => r?.resourceType === 'Location' && this.isClassSpace(r));
    res.status(200); return { total: entries.length, entries };
  }

  private isClassSpace(r: any): boolean { return r?.type?.some((t: any) => t.coding?.some((c: any) => c.system === CLASS_SPACE_TYPE_SYSTEM && c.code === CLASS_SPACE_CODE)); }
  private assertReadback(r: FhirResource, key: string, name: string): void {
    const row = r as FhirResource & { name?: unknown; identifier?: Array<{ system?: unknown; value?: unknown }> };
    const idOk = row.identifier?.some((i) => i.system === CLASS_SPACE_IDEMPOTENCY_SYSTEM && i.value === key);
    if (row.resourceType !== 'Location' || row.name !== name || !idOk || !this.isClassSpace(row)) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'class-space readback mismatch');
  }
  private ctx(req: Request): SmartContext { return (req as any)[SMART_CONTEXT_KEY]; }
  private rejectPatientScope(ctx: SmartContext) { if (hasPatientScope(ctx.scopes)) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'class-space is facility-level, not patient-scope'); }
  private scope(ctx: SmartContext, type: string, op: 'r' | 'c') { if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`); }
  private key(v: string | undefined) { const x = v?.trim() ?? ''; if (!x || !/^[A-Za-z0-9._:-]{1,200}$/.test(x)) throw new BadRequestException('invalid Idempotency-Key'); return x; }
  private text(v: unknown, label: string, max: number) { if (typeof v !== 'string') throw new BadRequestException(`invalid ${label}`); const t = v.trim(); if (!t) throw new BadRequestException(`${label} is required`); if (t.length > max) throw new BadRequestException(`${label} too long`); return t; }
  private capacity(v: unknown): number | null { if (v == null || v === '') return null; if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > CLASS_SPACE_CAPACITY_MAX) throw new BadRequestException('invalid capacity'); return v; }
}
