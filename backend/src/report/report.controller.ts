import { BadRequestException, Controller, Get, Inject, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  SERVICE_ACTIVITIES,
  SERVICE_ACTIVITY_SYSTEM,
  SERVICE_RECORD_PROFILE,
  ServiceActivity,
} from '../service-record/service-record.contract';
import { taipeiMonthKey, validateMonthParam } from '../appointment-stats/appointment-stats.contract';
import {
  MonthlyReport,
  ReportField,
  emptySources,
  reportToCsv,
  validateFields,
  validateFormat,
  zeroActivityCounts,
} from './report.contract';

/**
 * 報表產生器（唯讀）。鏡像 service-stats/fall-stats 的唯讀聚合＋租戶隔離範式，
 * 另加：可選欄位（`fields=`）、匯出格式（`format=json|csv`）、來源可追溯（`sources`）。
 * 🔴 只允許 user/system 層（跨住民機構報表）；patient 層一律 403。純計數、無金額、無寫入路由。
 */
@Controller('report')
@UseGuards(SmartAuthGuard)
export class ReportController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
  ) {}

  /**
   * 機構端取某台北月的服務執行量報表（唯讀聚合）。
   * query：month=YYYY-MM（必填）、fields=逗號清單（選，預設全部）、format=json|csv（選，預設 json）。
   */
  @Get('monthly')
  async monthly(
    @Req() req: Request,
    @Query('month') monthRaw: unknown,
    @Query('fields') fieldsRaw: unknown,
    @Query('format') formatRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MonthlyReport | string> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Procedure', 'r');
    // 🔴 唯讀機構報表跨住民聚合；patient 層不得使用（鏡像 service-stats）。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'report is not available to patient-scope');
    }
    const month = validateMonthParam(monthRaw);
    if (month === null) throw new BadRequestException('invalid month (需 YYYY-MM)');
    const fields = validateFields(fieldsRaw);
    if (fields === null) throw new BadRequestException('invalid fields (需為 total,byActivity,distinctPatients,sources 子集)');
    const format = validateFormat(formatRaw);
    if (format === null) throw new BadRequestException('invalid format (需 json|csv)');

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Procedure', {
      date: this.monthRange(month), // string[]（兩值重複參數＝AND 區間；逗號單字串＝FHIR OR 會撈全租戶）
      status: 'completed',
      [sec.key]: sec.value,
    });
    // M2 fail-closed：下游須為合法 searchset Bundle；malformed（如 type:history/entry 非陣列）→ 503，
    // 不得被 entriesOf 吞成「假空報表 total:0」。合法空（entry 缺/[]）仍 total 0。
    this.assertSearchset(bundle);
    // 逐物件租戶強制：下游混入他租戶 → enforce 擲 403 CROSS-TENANT（leaky fail-closed、整包拒）。
    const authorized = this.tenantAuthz.enforce(bundle, ctx.tenant);

    const byActivity = zeroActivityCounts();
    const sources = emptySources();
    const patients = new Set<string>();
    let total = 0;

    for (const entry of this.entriesOf(authorized)) {
      const r = entry.resource;
      if (!r || r.resourceType !== 'Procedure' || !this.isServiceRecord(r)) continue;
      if (taipeiMonthKey(this.performedAt(r)) !== month) continue; // 台北曆月複驗（防 HAPI date 邊界/時區落差）
      const activity = this.activityOf(r);
      if (activity === null) continue; // 活動碼非白名單者不納入（與寫入端硬擋一致）
      const id = typeof (r as { id?: unknown }).id === 'string' ? (r as { id: string }).id : null;
      if (id === null) continue; // Minor fail-closed：無 id 無法追溯 → 不計入（保 total == Σsources）
      total++;
      byActivity[activity]++;
      sources[activity].push(id); // 來源追溯：只放 Procedure id，不放 Patient id
      const subject = (r as { subject?: { reference?: unknown } }).subject?.reference;
      if (typeof subject === 'string' && subject.startsWith('Patient/')) patients.add(subject);
    }

    const full: MonthlyReport = {
      month,
      asOf: new Date().toISOString(),
      fields,
      total,
      byActivity,
      distinctPatients: patients.size, // 只回計數，不外洩住民 id（鏡像 fall-stats uniquePatients）
      sources,
    };
    const report = this.project(full, fields);

    res.status(200);
    if (format === 'csv') {
      res.type('text/csv');
      return reportToCsv(report);
    }
    return report;
  }

  /** 只保留被選欄位（可選欄位）；month/asOf/fields 一律保留供追溯。 */
  private project(full: MonthlyReport, fields: ReportField[]): MonthlyReport {
    const out: MonthlyReport = { month: full.month, asOf: full.asOf, fields };
    if (fields.includes('total')) out.total = full.total;
    if (fields.includes('byActivity')) out.byActivity = full.byActivity;
    if (fields.includes('distinctPatients')) out.distinctPatients = full.distinctPatients;
    if (fields.includes('sources')) out.sources = full.sources;
    return out;
  }

  /**
   * HAPI date 參數：該台北月 [第一天00:00+08:00, 下月第一天00:00+08:00) 開區間。
   * 🔴 回 string[]（兩個下界/上界值），FhirQuery 序列化為重複參數 `date=ge...&date=lt...`＝AND 區間。
   * 不可回逗號單字串 `ge...,lt...`——FHIR 逗號＝OR，會匹配所有日期→撈全租戶 Procedure（分頁膨脹/可能漏）。
   */
  private monthRange(month: string): string[] {
    const [y, m] = month.split('-').map((n) => parseInt(n, 10));
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    const pad = (n: number) => String(n).padStart(2, '0');
    return [`ge${y}-${pad(m)}-01T00:00:00+08:00`, `lt${nextY}-${pad(nextM)}-01T00:00:00+08:00`];
  }

  /**
   * 嚴驗下游為 searchset Bundle（鏡像 fhir-client assertSearchset）：resourceType=Bundle、type=searchset、
   * entry 為陣列或缺。否則 fail-closed 擲 503——不得讓 malformed Bundle 被吞成「假空報表」。
   */
  private assertSearchset(bundle: FhirResource): void {
    const b = bundle as { resourceType?: unknown; type?: unknown; entry?: unknown };
    if (b.resourceType !== 'Bundle' || b.type !== 'searchset') {
      throw new FhirUnavailableException('report: upstream is not a searchset Bundle');
    }
    if (b.entry !== undefined && !Array.isArray(b.entry)) {
      throw new FhirUnavailableException('report: Bundle.entry present but not an array');
    }
  }

  /** service-record 身分辨識：以 LtcsServiceRecord profile 判別（非此 profile 的 Procedure 不計入）。 */
  private isServiceRecord(resource: FhirResource): boolean {
    const profiles = (resource as { meta?: { profile?: unknown } }).meta?.profile;
    return Array.isArray(profiles) && profiles.includes(SERVICE_RECORD_PROFILE);
  }

  /** 執行時間：service-record 寫 performedDateTime；相容 performedPeriod.start。 */
  private performedAt(resource: FhirResource): unknown {
    const dt = (resource as { performedDateTime?: unknown }).performedDateTime;
    if (typeof dt === 'string') return dt;
    return (resource as { performedPeriod?: { start?: unknown } }).performedPeriod?.start;
  }

  /** 活動類別：取 SERVICE_ACTIVITY_SYSTEM 且在白名單內的 code；否則回 null。 */
  private activityOf(resource: FhirResource): ServiceActivity | null {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    if (!Array.isArray(codings)) return null;
    for (const c of codings) {
      if (c.system === SERVICE_ACTIVITY_SYSTEM && typeof c.code === 'string'
        && (SERVICE_ACTIVITIES as readonly string[]).includes(c.code)) {
        return c.code as ServiceActivity;
      }
    }
    return null;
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
