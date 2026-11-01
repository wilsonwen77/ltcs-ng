import { BadRequestException, Body, Controller, Get, Headers, Inject, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  SELF_EVALUATION_EXTENSION_SYSTEM,
  SELF_EVALUATION_IDEMPOTENCY_SYSTEM,
  SELF_EVALUATION_PROFILE,
  SELF_EVALUATION_QUESTIONNAIRE,
  SELF_EVALUATION_SECTIONS,
  SELF_EVALUATION_SERVICE_TYPES,
  SELF_EVALUATION_STATUSES,
  SelfEvaluationSection,
  SelfEvaluationServiceType,
  SelfEvaluationStatus,
  SubmitSelfEvaluationBody,
} from './assessment-self-evaluation.contract';

/** 評鑑自評表記錄骨架；不計分、不推導官方合格、不接金流或申報。 */
@Controller('assessment-self-evaluations')
@UseGuards(SmartAuthGuard)
export class AssessmentSelfEvaluationController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async create(
    @Req() req: Request,
    @Headers('idempotency-key') idem: string | undefined,
    @Body() body: SubmitSelfEvaluationBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.scope(ctx, 'QuestionnaireResponse', 'r');
    this.scope(ctx, 'QuestionnaireResponse', 'c');
    const key = this.key(idem);
    const serviceType = this.enumValue(body?.serviceType, SELF_EVALUATION_SERVICE_TYPES, 'serviceType');
    const section = this.enumValue(body?.section, SELF_EVALUATION_SECTIONS, 'section');
    const questionCode = this.text(body?.questionCode, 'questionCode', 120);
    const questionText = this.text(body?.questionText, 'questionText', 500);
    const answer = this.answer(body?.answer);
    const status = this.enumValue(body?.status ?? 'in-progress', SELF_EVALUATION_STATUSES, 'status');
    const evidenceRefs = this.evidence(body?.evidenceRefs);

    const resource = {
      resourceType: 'QuestionnaireResponse',
      meta: { profile: [SELF_EVALUATION_PROFILE] },
      identifier: [{ system: SELF_EVALUATION_IDEMPOTENCY_SYSTEM, value: key }],
      questionnaire: SELF_EVALUATION_QUESTIONNAIRE,
      status,
      authored: new Date().toISOString(),
      item: [{
        linkId: questionCode,
        text: questionText,
        answer: [this.answerNode(answer)],
      }],
      extension: [{
        url: SELF_EVALUATION_EXTENSION_SYSTEM,
        extension: [
          { url: 'serviceType', valueCode: serviceType },
          { url: 'section', valueCode: section },
          ...(evidenceRefs.length > 0 ? [{ url: 'evidenceRef', valueString: evidenceRefs.join('|') }] : []),
        ],
      }],
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const found = await this.fhir.conditionalCreate(
      ctx.tenant,
      'QuestionnaireResponse',
      prepared,
      `identifier=${SELF_EVALUATION_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`,
    );
    const id = typeof found.resource.id === 'string' ? found.resource.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'self evaluation readback missing id');
    }
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'QuestionnaireResponse', id), ctx.tenant);
    this.assertReadback(readback, key, serviceType, section, questionCode, answer, status);
    res.status(found.created ? 201 : 200);
    return { created: found.created, resource: readback };
  }

  @Get('active')
  async list(@Req() req: Request, @Query('serviceType') serviceRaw: unknown, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req);
    this.scope(ctx, 'QuestionnaireResponse', 'r');
    const serviceType = serviceRaw === undefined ? undefined : this.enumValue(serviceRaw, SELF_EVALUATION_SERVICE_TYPES, 'serviceType');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = this.tenantAuthz.enforce(await this.fhir.search(ctx.tenant, 'QuestionnaireResponse', {
      questionnaire: SELF_EVALUATION_QUESTIONNAIRE,
      [sec.key]: sec.value,
      ...(serviceType ? { 'extension-serviceType': serviceType } : {}),
      _sort: '-_lastUpdated',
    }), ctx.tenant);
    const entries = Array.isArray((bundle as any).entry) ? (bundle as any).entry
      .map((entry: any) => entry?.resource)
      .filter((r: any) => r?.resourceType === 'QuestionnaireResponse' && r.questionnaire === SELF_EVALUATION_QUESTIONNAIRE) : [];
    const filtered = serviceType ? entries.filter((r: any) => this.extensionValue(r, 'serviceType') === serviceType) : entries;
    res.status(200);
    return { total: filtered.length, entries: filtered };
  }

  private ctx(req: Request): SmartContext { return (req as any)[SMART_CONTEXT_KEY]; }
  private scope(ctx: SmartContext, type: string, op: 'r' | 'c') {
    if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`);
  }
  private key(v: string | undefined) { const value = v?.trim() ?? ''; if (!value || !/^[A-Za-z0-9._:-]{1,200}$/.test(value)) throw new BadRequestException('invalid Idempotency-Key'); return value; }
  private text(v: unknown, label: string, max: number) { if (typeof v !== 'string' || !v.trim() || v.trim().length > max) throw new BadRequestException(`invalid ${label}`); return v.trim(); }
  private enumValue<T extends readonly string[]>(v: unknown, values: T, label: string): T[number] { if (typeof v !== 'string' || !values.includes(v)) throw new BadRequestException(`invalid ${label}`); return v as T[number]; }
  private answer(v: unknown): string | number | boolean {
    if ((typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') || (typeof v === 'string' && (!v.trim() || v.length > 1000)) || (typeof v === 'number' && !Number.isFinite(v))) throw new BadRequestException('invalid answer');
    return typeof v === 'string' ? v.trim() : v;
  }
  private answerNode(value: string | number | boolean): Record<string, string | number | boolean> {
    if (typeof value === 'string') return { valueString: value };
    if (typeof value === 'number') return { valueInteger: value };
    return { valueBoolean: value };
  }
  private evidence(v: unknown): string[] {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > 20 || v.some((x) => typeof x !== 'string' || !/^(DocumentReference|Binary)\/[A-Za-z0-9\-.]{1,64}$/.test(x))) throw new BadRequestException('invalid evidenceRefs');
    return v as string[];
  }
  private extensionValue(resource: FhirResource, url: string): unknown {
    const outer = (resource as any).extension?.find((e: any) => e?.url === SELF_EVALUATION_EXTENSION_SYSTEM);
    return outer?.extension?.find((e: any) => e?.url === url)?.valueCode;
  }
  private assertReadback(resource: FhirResource, key: string, service: SelfEvaluationServiceType, section: SelfEvaluationSection, code: string, answer: string | number | boolean, status: SelfEvaluationStatus) {
    const identifiers = (resource as any).identifier;
    const item = (resource as any).item?.[0];
    const answerNode = item?.answer?.[0];
    const landedAnswer = typeof answer === 'string' ? answerNode?.valueString : typeof answer === 'number' ? answerNode?.valueInteger : answerNode?.valueBoolean;
    if (resource.resourceType !== 'QuestionnaireResponse' || resource.questionnaire !== SELF_EVALUATION_QUESTIONNAIRE || (resource as any).status !== status || !identifiers?.some((x: any) => x.system === SELF_EVALUATION_IDEMPOTENCY_SYSTEM && x.value === key) || item?.linkId !== code || landedAnswer !== answer || this.extensionValue(resource, 'serviceType') !== service || this.extensionValue(resource, 'section') !== section) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'self evaluation readback mismatch');
  }
}
