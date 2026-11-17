import { BadRequestException, Controller, Get, Inject, Module, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { FhirModule } from '../fhir/fhir.module';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { FALL_CODE, FALL_CODE_SYSTEM, INJURY_LEVELS, InjuryLevel } from '../fall/fall.contract';
import { taipeiMonthKey, validateMonthParam } from '../appointment-stats/appointment-stats.contract';

/**
 * 跌倒率月統計（唯讀聚合；Batch9 評鑑核心指標）。純計數、無金額（Batch7 紅線不碰）。
 * 契約型別＋controller＋module 單檔（同模組慣例；不新建資料模型，只聚合 fall 模組既有 Observation）。
 * 🟠「每千住民日跌倒率」需床日/住民普查分母＝殘留（待 census 來源），本端點先交計數型指標。
 */
export interface FallMonthlyStats {
  month: string; // YYYY-MM（台北曆月）
  asOf: string;
  total: number;
  byInjuryLevel: Record<InjuryLevel, number>;
  uniquePatients: number;
  /** total / uniquePatients，四捨五入 2 位；無住民（0）回 null。 */
  avgPerPatient: number | null;
}

export function zeroInjuryCounts(): Record<InjuryLevel, number> {
  return INJURY_LEVELS.reduce((acc, level) => {
    acc[level] = 0;
    return acc;
  }, {} as Record<InjuryLevel, number>);
}

/**
 * 機構端取某台北月的跌倒事件統計。鏡像 appointment-stats：searchAll＋逐物件 enforce＋台北曆月複驗。
 * 🔴 只允許 user/system 層（跨住民機構統計）；patient 層一律 403。不寫入、不改 schema。
 */
@Controller('fall-stats')
@UseGuards(SmartAuthGuard)
export class FallStatsController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
  ) {}

  @Get('monthly')
  async monthly(
    @Req() req: Request,
    @Query('month') monthRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<FallMonthlyStats> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Observation', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'fall stats is not available to patient-scope');
    }
    const month = validateMonthParam(monthRaw);
    if (month === null) throw new BadRequestException('invalid month (需 YYYY-MM)');

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Observation', {
      date: this.monthRange(month),
      status: 'final',
      [sec.key]: sec.value,
    });
    const authorized = this.tenantAuthz.enforce(bundle, ctx.tenant);

    const byInjuryLevel = zeroInjuryCounts();
    const patients = new Set<string>();
    let total = 0;

    for (const entry of this.entriesOf(authorized)) {
      const r = entry.resource;
      if (!r || r.resourceType !== 'Observation' || !this.isFall(r)) continue;
      const eff = (r as { effectiveDateTime?: unknown }).effectiveDateTime;
      if (taipeiMonthKey(eff) !== month) continue; // 台北曆月複驗（防 HAPI date 邊界/時區落差）
      const level = this.injuryLevelOf(r);
      if (level === null) continue; // 傷害程度非白名單者不納入（fail-safe）
      total++;
      byInjuryLevel[level]++;
      const subject = (r as { subject?: { reference?: unknown } }).subject?.reference;
      if (typeof subject === 'string' && subject.startsWith('Patient/')) patients.add(subject);
    }

    res.status(200);
    return {
      month,
      asOf: new Date().toISOString(),
      total,
      byInjuryLevel,
      uniquePatients: patients.size,
      avgPerPatient: patients.size === 0 ? null : Math.round((total / patients.size) * 100) / 100,
    };
  }

  /** HAPI date 參數：該台北月 [第一天00:00+08:00, 下月第一天00:00+08:00) 開區間。 */
  private monthRange(month: string): string[] {
    const [y, m] = month.split('-').map((n) => parseInt(n, 10));
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    const pad = (n: number) => String(n).padStart(2, '0');
    return [`ge${y}-${pad(m)}-01T00:00:00+08:00`, `lt${nextY}-${pad(nextM)}-01T00:00:00+08:00`];
  }

  private isFall(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === FALL_CODE_SYSTEM && c.code === FALL_CODE);
  }

  private injuryLevelOf(resource: FhirResource): InjuryLevel | null {
    const v = (resource as { valueString?: unknown }).valueString;
    return typeof v === 'string' && INJURY_LEVELS.includes(v as InjuryLevel) ? (v as InjuryLevel) : null;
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
}

@Module({ imports: [FhirModule], controllers: [FallStatsController] })
export class FallStatsModule {}
