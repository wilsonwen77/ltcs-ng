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
import { E_STAMP_CODE, E_STAMP_IDEMPOTENCY_SYSTEM, E_STAMP_IMAGE_REF_RE, E_STAMP_PROFILE, E_STAMP_TITLE_MAX, E_STAMP_TYPE_SYSTEM, SubmitEStampBody } from './estamp.contract';

/**
 * 電子章 e-stamp（§1/§5）。機構層（reject patient-scope）、純營運無金額。
 * 🔴 DocumentReference 只存圖檔參照(attachment.url=Binary/|DocumentReference/)，不建/不上傳/不外送實體檔。
 * 租戶隔離＋冪等完整內容指紋＋readback＋list Bundle 形狀閘。
 */
@Controller('e-stamps')
@UseGuards(SmartAuthGuard)
export class EStampController {
  constructor(@Inject(FHIR_CLIENT) private readonly fhir: IFhirClient, private readonly tenantAuthz: TenantAuthzService, private readonly writePipeline: WritePipelineService) {}

  @Post()
  async create(@Req() req: Request, @Headers('idempotency-key') idem: string | undefined, @Body() body: SubmitEStampBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'DocumentReference', 'r'); this.scope(ctx, 'DocumentReference', 'c');
    const key = this.key(idem); const title = this.text(body?.title, 'title', E_STAMP_TITLE_MAX); const imageRef = this.imageRef(body?.imageRef);
    const fingerprint = contentFingerprint({ title, imageRef });
    const resource = {
      resourceType: 'DocumentReference', meta: { profile: [E_STAMP_PROFILE] },
      identifier: [{ system: E_STAMP_IDEMPOTENCY_SYSTEM, value: key }, fingerprintIdentifier(fingerprint)],
      status: 'current', type: { coding: [{ system: E_STAMP_TYPE_SYSTEM, code: E_STAMP_CODE }], text: '電子章' },
      description: title,
      // 🔴 只存參照：attachment.url 指向既有 Binary/DocumentReference；不含 data/二進位。
      content: [{ attachment: { url: imageRef, title } }],
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource); const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const found = await this.fhir.conditionalCreate(ctx.tenant, 'DocumentReference', prepared, `identifier=${E_STAMP_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`);
    const landedId = typeof found.resource.id === 'string' ? found.resource.id : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'e-stamp readback missing id');
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'DocumentReference', landedId), ctx.tenant);
    if (!found.created) assertIdempotentContentMatch(readback, fingerprint, 'LTCS-E-STAMP-409-IDEMPOTENCY-CONFLICT', 'LTCS-E-STAMP-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(readback, key, imageRef);
    res.status(found.created ? 201 : 200); return { created: found.created, resource: readback };
  }

  @Get('active')
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'DocumentReference', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const raw = await this.fhir.searchAll(ctx.tenant, 'DocumentReference', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    if (!raw || typeof raw !== 'object' || (raw as { resourceType?: unknown }).resourceType !== 'Bundle') throw new FhirUnavailableException('e-stamp list expected searchset Bundle');
    const bundle = this.tenantAuthz.enforce(raw as FhirResource, ctx.tenant) as FhirResource & { type?: unknown; entry?: unknown };
    if (bundle.type !== 'searchset') throw new FhirUnavailableException(`e-stamp list expected searchset Bundle (got type=${String(bundle.type)})`);
    if (bundle.entry !== undefined && !Array.isArray(bundle.entry)) throw new FhirUnavailableException('e-stamp list Bundle.entry malformed');
    const entries = (Array.isArray(bundle.entry) ? bundle.entry : []).map((e: any) => e?.resource).filter((r: any) => r?.resourceType === 'DocumentReference' && this.isEStamp(r));
    res.status(200); return { total: entries.length, entries };
  }

  private isEStamp(r: any): boolean { return r?.type?.coding?.some((c: any) => c.system === E_STAMP_TYPE_SYSTEM && c.code === E_STAMP_CODE); }
  private assertReadback(r: FhirResource, key: string, imageRef: string): void {
    const row = r as FhirResource & { status?: unknown; identifier?: Array<{ system?: unknown; value?: unknown }>; content?: Array<{ attachment?: { url?: unknown } }> };
    const idOk = row.identifier?.some((i) => i.system === E_STAMP_IDEMPOTENCY_SYSTEM && i.value === key);
    const refOk = row.content?.some((c) => c.attachment?.url === imageRef);
    if (row.resourceType !== 'DocumentReference' || row.status !== 'current' || !idOk || !refOk || !this.isEStamp(row)) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'e-stamp readback mismatch');
  }
  private ctx(req: Request): SmartContext { return (req as any)[SMART_CONTEXT_KEY]; }
  private rejectPatientScope(ctx: SmartContext) { if (hasPatientScope(ctx.scopes)) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'e-stamp is facility-level, not patient-scope'); }
  private scope(ctx: SmartContext, type: string, op: 'r' | 'c') { if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`); }
  private key(v: string | undefined) { const x = v?.trim() ?? ''; if (!x || !/^[A-Za-z0-9._:-]{1,200}$/.test(x)) throw new BadRequestException('invalid Idempotency-Key'); return x; }
  private text(v: unknown, label: string, max: number) { if (typeof v !== 'string') throw new BadRequestException(`invalid ${label}`); const t = v.trim(); if (!t) throw new BadRequestException(`${label} is required`); if (t.length > max) throw new BadRequestException(`${label} too long`); return t; }
  private imageRef(v: unknown): string { if (typeof v !== 'string' || !E_STAMP_IMAGE_REF_RE.test(v.trim())) throw new BadRequestException('invalid imageRef (須為 Binary/|DocumentReference/ 參照，不接受外部 URL/實體檔)'); return v.trim(); }
}
