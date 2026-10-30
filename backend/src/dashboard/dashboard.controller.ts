import { Controller, Get, Inject, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  CONDITION_CLINICAL_STATUS_SYSTEM,
  CONDITION_SEVERITY_RANK,
  DASHBOARD_OBS_CODE_FILTER,
  DASHBOARD_SOURCES,
  DashboardSummary,
  dashboardSinceParam,
  GlucoseDayPoint,
  taipeiDateKey,
  taipeiTrendDays,
} from './dashboard.contract';

/**
 * 照護總覽彙總 API（唯讀聚合）。機構端一次取得當日水分/血糖/翻身/住民重點指標。
 * 不寫入、不碰 schema；租戶隔離沿用 TenantAuthzService.enforce（逐物件授權）。
 * 🔴 只允許 user/system 層（跨住民機構總覽）；patient 層一律 403。
 */
@Controller('dashboard')
@UseGuards(SmartAuthGuard)
export class DashboardController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
  ) {}

  @Get('summary')
  async summary(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DashboardSummary> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Condition', 'r');
    // 機構總覽跨住民：patient 層一律拒（與各 board 端點一致的 fail-closed 邊界）。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'dashboard summary is not available to patient-scope');
    }

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const now = new Date();
    const nowIso = now.toISOString();
    const todayKey = taipeiDateKey(nowIso);

    // 住民總數：本租戶 Patient 計數（全量分頁，逐物件 enforce 後只算本租戶）。
    // 🔴 用 searchAll 追 Bundle.next：單頁 search 會因 HAPI 分頁漏算，且跨頁跨租戶資料不被 enforce。
    const patientBundle = await this.fhir.searchAll(ctx.tenant, 'Patient', { [sec.key]: sec.value });
    const authorizedPatients = this.tenantAuthz.enforce(patientBundle, ctx.tenant);
    let residentsTotal = 0;
    for (const entry of this.entriesOf(authorizedPatients)) {
      if (entry.resource?.resourceType === 'Patient') residentsTotal++;
    }

    // Observation：本租戶有效結果（final/amended/corrected），僅限三個專屬碼＋近 7 日視窗，
    // 全量取回、在 BFF 依專屬碼分流聚合。code+date 界定查詢規模，避免抓取全租戶全史。
    const obsBundle = await this.fhir.searchAll(ctx.tenant, 'Observation', {
      status: 'final,amended,corrected',
      code: DASHBOARD_OBS_CODE_FILTER,
      date: dashboardSinceParam(nowIso),
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedObs = this.tenantAuthz.enforce(obsBundle, ctx.tenant);
    const observations: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedObs)) {
      const r = entry.resource;
      if (r && r.resourceType === 'Observation') observations.push(r);
    }

    // 水分：今日毫升總量＋筆數。
    let fluidTotalMl = 0;
    let fluidCount = 0;
    // 血糖：收集所有量測供最新值與週趨勢（atMs 供數值時序比較）。
    const glucoseRows: Array<{ value: number; atMs: number; dateKey: string | null }> = [];
    // 翻身：今日次數。
    let repositionToday = 0;

    for (const o of observations) {
      const at = this.effectiveDateTime(o);
      const dateKey = taipeiDateKey(at);
      if (this.isSource(o, 'fluid')) {
        const v = this.quantityValue(o, 'fluid');
        if (v !== null && dateKey !== null && dateKey === todayKey) {
          fluidTotalMl += v;
          fluidCount++;
        }
      } else if (this.isSource(o, 'glucose')) {
        const v = this.quantityValue(o, 'glucose');
        const atMs = at !== null ? Date.parse(at) : NaN;
        if (v !== null && Number.isFinite(atMs)) glucoseRows.push({ value: v, atMs, dateKey });
      } else if (this.isSource(o, 'reposition')) {
        if (dateKey !== null && dateKey === todayKey) repositionToday++;
      }
    }

    // 住民狀況分佈：active 問題（Condition），逐住民取最高嚴重度分桶。
    const conditionBundle = await this.fhir.searchAll(ctx.tenant, 'Condition', {
      'clinical-status': 'active',
      [sec.key]: sec.value,
    });
    const authorizedConditions = this.tenantAuthz.enforce(conditionBundle, ctx.tenant);
    const conditionDistribution = this.conditionDistribution(
      this.entriesOf(authorizedConditions),
      residentsTotal,
    );

    res.status(200);
    return {
      asOf: nowIso,
      residents: { total: residentsTotal },
      fluidIntake: { todayTotalMl: fluidTotalMl, count: fluidCount },
      glucose: this.glucoseSummary(glucoseRows, nowIso),
      reposition: { todayCount: repositionToday },
      conditionDistribution,
    };
  }

  /**
   * 住民狀況分佈：逐住民取「最高 active 問題嚴重度」分桶。
   * severe→critical、moderate→watch；其餘（mild/無嚴重度）不升桶。
   * stable = 住民總數 − critical − watch（含無 active 問題者）。clamp 於 0 以上，避免髒資料致負。
   */
  private conditionDistribution(
    entries: Array<{ resource?: FhirResource }>,
    residentsTotal: number,
  ): { critical: number; watch: number; stable: number } {
    const maxRankByPatient = new Map<string, number>();
    for (const e of entries) {
      const c = e.resource;
      if (!c || c.resourceType !== 'Condition' || !this.isActiveCondition(c)) continue;
      const ref = (c as { subject?: { reference?: unknown } }).subject?.reference;
      if (typeof ref !== 'string' || !ref.startsWith('Patient/')) continue;
      const sev = this.conditionSeverity(c);
      const rank = sev !== null ? (CONDITION_SEVERITY_RANK[sev] ?? 0) : 0;
      const prev = maxRankByPatient.get(ref) ?? 0;
      if (rank > prev) maxRankByPatient.set(ref, rank);
      else if (!maxRankByPatient.has(ref)) maxRankByPatient.set(ref, prev);
    }
    let critical = 0;
    let watch = 0;
    for (const rank of maxRankByPatient.values()) {
      if (rank >= CONDITION_SEVERITY_RANK.severe) critical++;
      else if (rank >= CONDITION_SEVERITY_RANK.moderate) watch++;
    }
    const stable = Math.max(0, residentsTotal - critical - watch);
    return { critical, watch, stable };
  }

  private isActiveCondition(resource: FhirResource): boolean {
    const codings = (resource as { clinicalStatus?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).clinicalStatus?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === CONDITION_CLINICAL_STATUS_SYSTEM && c.code === 'active');
  }

  /** 取 Condition.severity.text（condition 模組以 severity.text 承載 mild|moderate|severe）；缺回 null。 */
  private conditionSeverity(resource: FhirResource): string | null {
    const t = (resource as { severity?: { text?: unknown } }).severity?.text;
    return typeof t === 'string' && t !== '' ? t : null;
  }

  /** 血糖彙總：最新值（依量測時間「數值」取最新，非字串字典序）＋近 7 日每日平均（舊→新）。 */
  private glucoseSummary(
    rows: Array<{ value: number; atMs: number; dateKey: string | null }>,
    nowIso: string,
  ): DashboardSummary['glucose'] {
    let latestMgdl: number | null = null;
    let latestMs = -Infinity;
    for (const r of rows) {
      // 🔴 以 epoch 毫秒比較，避免不同時區偏移字串（+08:00 vs Z）字典序誤判先後。
      if (r.atMs > latestMs) {
        latestMs = r.atMs;
        latestMgdl = r.value;
      }
    }
    const latestAt = latestMgdl !== null ? new Date(latestMs).toISOString() : null;
    const trendDays = taipeiTrendDays(nowIso);
    const weeklyTrend: GlucoseDayPoint[] = trendDays.map((date) => {
      const dayVals = rows.filter((r) => r.dateKey === date).map((r) => r.value);
      if (dayVals.length === 0) return { date, avgMgdl: null, count: 0 };
      const avg = dayVals.reduce((a, b) => a + b, 0) / dayVals.length;
      return { date, avgMgdl: Math.round(avg), count: dayVals.length };
    });
    return { latestMgdl, latestAt, weeklyTrend };
  }

  /** 該 Observation 是否屬指定來源（system+code 皆符）。 */
  private isSource(resource: FhirResource, key: keyof typeof DASHBOARD_SOURCES): boolean {
    const src = DASHBOARD_SOURCES[key];
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === src.system && c.code === src.code);
  }

  /**
   * 取 valueQuantity.value（僅接受有限數字）並硬驗單位與 UCUM 系統相符（Minor 2：防 L/mmol/L 誤加總）。
   * 缺值、非數字、單位不符一律回 null（不納入聚合，fail-safe）。
   */
  private quantityValue(resource: FhirResource, key: 'fluid' | 'glucose'): number | null {
    const src = DASHBOARD_SOURCES[key];
    const q = (resource as { valueQuantity?: { value?: unknown; code?: unknown; system?: unknown } }).valueQuantity;
    if (!q || typeof q.value !== 'number' || !Number.isFinite(q.value)) return null;
    if (q.code !== src.unitCode || q.system !== src.ucumSystem) return null;
    return q.value;
  }

  /** 取 effectiveDateTime（字串）；缺回 null。 */
  private effectiveDateTime(resource: FhirResource): string | null {
    const v = (resource as { effectiveDateTime?: unknown }).effectiveDateTime;
    return typeof v === 'string' && v !== '' ? v : null;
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
