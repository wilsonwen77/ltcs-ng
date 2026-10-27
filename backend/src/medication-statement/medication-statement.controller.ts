import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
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
import { NHI_DRUG_CODE_SYSTEM } from '../medication/medication.contract';
import { MedicationMasterService } from '../medication/medication-master.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';

export const MEDICATION_STATEMENT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMedicationStatement';
export const MEDICATION_STATEMENT_DEDUPE_SYSTEM =
  'https://ltcs-ng.tw/fhir/medication-statement-active-dedupe';

interface SubmitMedicationStatementBody {
  patientId?: unknown;
  nhiCode?: unknown;
}

@Controller('medication/statements')
@UseGuards(SmartAuthGuard)
export class MedicationStatementController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
    private readonly medicationMaster: MedicationMasterService,
  ) {}

  @Post()
  async createActive(
    @Req() req: Request,
    @Body() body: SubmitMedicationStatementBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'c');

    const patientId = this.patientId(body?.patientId);
    const nhiCode = this.nhiCode(body?.nhiCode);
    if (!this.medicationMaster.isReady()) {
      throw new ServiceUnavailableException({
        code: 'LTCS-MED-503-MASTER-UNAVAILABLE',
        message: '藥品主檔尚未就緒，拒絕建立用藥紀錄',
      });
    }
    const drug = this.medicationMaster.getByCode(nhiCode);
    if (!drug) {
      throw new BadRequestException({
        code: 'LTCS-MED-400-UNKNOWN-NHI-CODE',
        message: '健保藥品碼不存在或目前未生效',
      });
    }
    const coding = [{
      system: NHI_DRUG_CODE_SYSTEM,
      code: nhiCode,
      ...(typeof drug.nameZh === 'string' && drug.nameZh.trim() ? { display: drug.nameZh.trim() } : {}),
    }];

    // POST 前先由目前 tenant partition 讀回真 Patient；不存在、未標租戶、跨租戶皆 fail-closed。
    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    // 伺服器衍生 opaque 去重鍵：caller 無法用自訂 id/identifier 竄改去重邊界。
    const dedupe = createHash('sha256')
      .update(`${ctx.tenant}\u0000${patientId}\u0000${nhiCode}`)
      .digest('hex');
    const resource = {
      resourceType: 'MedicationStatement',
      meta: { profile: [MEDICATION_STATEMENT_PROFILE] },
      identifier: [{ system: MEDICATION_STATEMENT_DEDUPE_SYSTEM, value: dedupe }],
      status: 'active',
      subject: { reference: `Patient/${patientId}` },
      medicationCodeableConcept: { coding },
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${MEDICATION_STATEMENT_DEDUPE_SYSTEM}|${dedupe}`
      + `&status=active&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'MedicationStatement',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new ServiceUnavailableException({
        code: 'LTCS-MED-503-READBACK-ID-MISSING',
        message: '用藥紀錄寫入結果缺少可驗證的識別碼',
      });
    }

    // 不信任 conditional-create 的回傳內容；以實際落地 id 再讀一次，才回覆前端成功。
    const readback = await this.fhir.read(ctx.tenant, 'MedicationStatement', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    this.assertReadback(authorized, patientId, nhiCode, dedupe);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new BadRequestException('invalid patientId');
    }
    return id;
  }

  private nhiCode(value: unknown): string {
    const code = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw new BadRequestException('invalid nhiCode');
    return code;
  }

  private assertReadback(resource: FhirResource, patientId: string, nhiCode: string, dedupe: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some(
      (item) => item.system === MEDICATION_STATEMENT_DEDUPE_SYSTEM && item.value === dedupe,
    );
    const codeOk = row.medicationCodeableConcept?.coding?.some(
      (item) => item.system === NHI_DRUG_CODE_SYSTEM && item.code === nhiCode,
    );
    if (
      row.resourceType !== 'MedicationStatement'
      || row.status !== 'active'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !codeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'conditional create readback mismatch');
    }
  }
}
