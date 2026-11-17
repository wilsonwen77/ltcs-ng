import { BadRequestException, Controller, Get, Inject, Module, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { FhirModule } from '../fhir/fhir.module';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  SERVICE_ACTIVITIES,
  SERVICE_ACTIVITY_SYSTEM,
  SERVICE_RECORD_PROFILE,
  ServiceActivity,
} from '../service-record/service-record.contract';
import { taipeiMonthKey, validateMonthParam } from '../appointment-stats/appointment-stats.contract';

/**
 * 服務量月統計（唯讀聚合；Batch9 評鑑/營運指標）。純計數、無金額（Batch7 紅線不碰）。
 * 契約型別＋controller＋module 單檔（同模組慣例；不新建資料模型，只聚合 service-record 模組既有 Procedure）。
 * 資料源＝service-record 寫入的 FHIR Procedure（profile=LtcsServiceRecord、code 綁營運型活動白名單）。
 */
export interface ServiceMonthlyStats {
  month: string; // YYYY-MM（台北曆月）
  asOf: string;
  /** 該台北月服務紀錄（Procedure）總筆數。 */
  total: number;
  /** 依活動類別計數（鍵＝service-record 活動白名單 SERVICE_ACTIVITIES，皆列，無者為 0）。 */
  byActivity: Record<string, number>;
  /** 該月被服務的不重複住民數。 */
  distinctPatients: number;
}

/** 空計數初值（活動白名單皆列為 0；鍵來自 service-record 白名單，不臆造）。 */
export function zeroActivityCounts(): Record<string, number> {
  return SERVICE_ACTIVITIES.reduce((acc, activity) => {
    acc[activity] = 0;
    return acc;
  }, {} as Record<string, number>);
}

/**
 * 機構端取某台北月的服務執行量統計。鏡像 fall-stats/appointment-stats：
 * searchAll＋逐物件 enforce＋台北曆月 key 複驗。
 * 🔴 只允許 user/system 層（跨住民機構統計）；patient 層一律 403。不寫入、不改 schema。
 */
@Controller('service-stats')
@UseGuards(SmartAuthGuard)
export class ServiceStatsController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
  ) {}

  @Get('monthly')
  async monthly(
    @Req() req: Request,
    @Query('month') monthRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ServiceMonthlyStats> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Procedure', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'service stats is not available to patient-scope');
    }
    const month = validateMonthParam(monthRaw);
    if (month === null) throw new BadRequestException('invalid month (需 YYYY-MM)');

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Procedure', {
      date: this.monthRange(month),
      status: 'completed',
      [sec.key]: sec.value,
    });
    const authorized = this.tenantAuthz.enforce(bundle, ctx.tenant);

    const byActivity = zeroActivityCounts();
    const patients = new Set<string>();
    let total = 0;

    for (const entry of this.entriesOf(authorized)) {
      const r = entry.resource;
      if (!r || r.resourceType !== 'Procedure' || !this.isServiceRecord(r)) continue;
      if (taipeiMonthKey(this.performedAt(r)) !== month) continue; // 台北曆月複驗（防 HAPI date 邊界/時區落差）
      const activity = this.activityOf(r);
      if (activity === null) continue; // 活動碼非白名單者不納入（fail-safe；與寫入端硬擋一致）
      total++;
      byActivity[activity]++;
      const subject = (r as { subject?: { reference?: unknown } }).subject?.reference;
      if (typeof subject === 'string' && subject.startsWith('Patient/')) patients.add(subject);
    }

    res.status(200);
    return {
      month,
      asOf: new Date().toISOString(),
      total,
      byActivity,
      distinctPatients: patients.size,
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

@Module({ imports: [FhirModule], controllers: [ServiceStatsController] })
export class ServiceStatsModule {}
