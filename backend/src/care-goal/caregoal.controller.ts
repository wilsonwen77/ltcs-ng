import {
  BadRequestException,
  Body,
  Controller,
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
  buildCareGoalActivityDefinition,
  CARE_GOAL_IDEMPOTENCY_SYSTEM,
  isValidBenefitCode,
  LTC_BENEFIT_CODE_SYSTEM,
} from './caregoal.definition';

/** POST body（便利欄位；伺服器映射為 FHIR ActivityDefinition 預設值主檔）。 */
interface SubmitCareGoalBody {
  /** 服務給付碼（必填；格式英數 1–16 ＋須在既有官方碼表內）。 */
  benefitCode?: unknown;
  /** 照顧目標（必填；三段之一）。 */
  careGoal?: unknown;
  /** 照護服務執行計劃（選填；可空＝待機構填，官方逐字＝residual）。 */
  executionPlan?: unknown;
  /** 評值（選填；可空）。 */
  evaluation?: unknown;
}

/**
 * CR-10 照顧服務計畫「預設值主檔」端點（機構級主檔：服務碼 → 照顧目標/執行計劃/評值）。
 * 以 FHIR ActivityDefinition 承載。租戶隔離＋Idempotency 重放＋readback（比照既有 charge-item 慣例）。
 *
 * 🔴 零金額：不含任何金額/費率欄位（紅線）。
 * 🔴 合法碼驗證「只讀」引用既有 charge-codes-official.ts 的 66 碼（不複製碼表、不取金額欄）。
 * 🟠 官方逐碼逐字預設文字＝residual：三段為可填結構，機構自填或留空。
 *
 * ℹ️ 本模組未接入 AppModule（主線接線＝integrationOwner/root-controller 範圍，不在本 writer allowedTargets）；
 *    行為以自組 TestingModule 驗證（見 backend/test/caregoal-master.spec.ts）。
 */
@Controller('care-goals')
@UseGuards(SmartAuthGuard)
export class CareGoalController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createCareGoalDefault(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitCareGoalBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    // 主檔＝機構級資源（非病人綁定）：以 user-level ActivityDefinition.r/.c 把關。
    this.requireScope(ctx, 'ActivityDefinition', 'r');
    this.requireScope(ctx, 'ActivityDefinition', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const benefitCode = this.benefitCode(body?.benefitCode);
    const careGoal = this.requiredSegment(body?.careGoal, '照顧目標');
    const executionPlan = this.optionalSegment(body?.executionPlan, '照護服務執行計劃');
    const evaluation = this.optionalSegment(body?.evaluation, '評值');

    const resource = buildCareGoalActivityDefinition({
      benefitCode,
      careGoal,
      executionPlan,
      evaluation,
      idempotencyKey,
    }) as unknown as FhirResource;

    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${CARE_GOAL_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'ActivityDefinition',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'care-goal 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'ActivityDefinition', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    this.assertReadback(authorized, benefitCode, idempotencyKey);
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

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') throw new BadRequestException('care-goal requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  /**
   * 🔴 服務給付碼驗證：格式（英數 1–16）＋**須在既有官方碼表內**（只讀引用 CHARGE_CODE_PRICES）。
   * 非法格式或不在碼表 → 400（杜絕臆造碼進主檔）。
   */
  private benefitCode(value: unknown): string {
    const c = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9]{1,16}$/.test(c)) {
      throw new BadRequestException('invalid benefitCode（需英數 1–16）');
    }
    if (!isValidBenefitCode(c)) {
      throw new BadRequestException({
        code: 'LTCS-CAREGOAL-400-UNKNOWN-CODE',
        message: `服務給付碼 ${c} 不在既有官方碼表（不臆造碼）`,
      });
    }
    return c;
  }

  /** 必填三段文字（照顧目標）：空字串 → 400。 */
  private requiredSegment(value: unknown, label: string): string {
    const t = typeof value === 'string' ? value.trim() : '';
    if (t === '') throw new BadRequestException(`care-goal 需填${label}`);
    if (t.length > 2000) throw new BadRequestException(`${label} too long`);
    return t;
  }

  /** 選填三段文字（執行計劃/評值）：允許空＝待機構填（官方逐字＝residual）。 */
  private optionalSegment(value: unknown, label: string): string {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t.length > 2000) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private assertReadback(resource: FhirResource, benefitCode: string, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some(
      (i) => i.system === CARE_GOAL_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey,
    );
    const codeOk = row.code?.coding?.some(
      (c) => c.system === LTC_BENEFIT_CODE_SYSTEM && c.code === benefitCode,
    );
    if (row.resourceType !== 'ActivityDefinition' || !identifierOk || !codeOk) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'care-goal readback mismatch');
    }
  }
}
