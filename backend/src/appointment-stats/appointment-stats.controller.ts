import { BadRequestException, Controller, Get, Inject, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  APPOINTMENT_PROFILE,
  APPOINTMENT_SERVICE_SYSTEM,
  APPOINTMENT_SERVICES,
  APPOINTMENT_STATUSES,
  AppointmentMonthlyStats,
  AppointmentService,
  AppointmentStatus,
  ApptStatsServiceBucket,
  APPT_STATS_TERMINAL_STATUSES,
  taipeiMonthKey,
  validateMonthParam,
  zeroServiceCounts,
  zeroStatusCounts,
} from './appointment-stats.contract';

/**
 * 排班月統計 API（唯讀聚合）。機構端取得某台北月份的排班/服務統計。
 * 不寫入、不碰 schema；租戶隔離沿用 TenantAuthzService.enforce（逐物件授權）。
 * 🔴 只允許 user/system 層（跨住民機構統計）；patient 層一律 403。純統計、無金額。
 */
@Controller('appointment-stats')
@UseGuards(SmartAuthGuard)
export class AppointmentStatsController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
  ) {}

  @Get('monthly')
  async monthly(
    @Req() req: Request,
    @Query('month') monthRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AppointmentMonthlyStats> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Appointment', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'monthly stats is not available to patient-scope');
    }
    const month = validateMonthParam(monthRaw);
    if (month === null) throw new BadRequestException('invalid month (需 YYYY-MM)');

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 以 start 日期界定查詢規模：該台北月 [第一天00:00, 下月第一天00:00) 開區間；仍在 BFF 逐筆以月 key 複驗。
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Appointment', {
      date: this.monthRange(month),
      [sec.key]: sec.value,
    });
    const authorized = this.tenantAuthz.enforce(bundle, ctx.tenant);

    const byStatus = zeroStatusCounts();
    const byService = zeroServiceCounts();
    const patients = new Set<string>();
    const practitioners = new Set<string>();
    let total = 0;

    for (const entry of this.entriesOf(authorized)) {
      const r = entry.resource;
      if (!r || r.resourceType !== 'Appointment' || !this.isLtcsAppointment(r)) continue;
      const start = (r as { start?: unknown }).start;
      if (taipeiMonthKey(start) !== month) continue; // 以台北曆月複驗（防 HAPI date 邊界與時區落差）
      const status = this.statusOf(r);
      if (status === null) continue; // 狀態非白名單者不納入統計（fail-safe）
      total++;
      byStatus[status]++;
      byService[this.serviceBucketOf(r)]++;
      for (const ref of this.actorRefs(r)) {
        if (ref.startsWith('Patient/')) patients.add(ref);
        else if (ref.startsWith('Practitioner/')) practitioners.add(ref);
      }
    }

    res.status(200);
    return {
      month,
      asOf: new Date().toISOString(),
      total,
      byStatus,
      byService,
      completionRate: this.completionRate(byStatus),
      uniquePatients: patients.size,
      uniquePractitioners: practitioners.size,
    };
  }

  /** HAPI date 參數：該台北月 [第一天00:00+08:00, 下月第一天00:00+08:00) 開區間。 */
  private monthRange(month: string): string {
    const [y, m] = month.split('-').map((n) => parseInt(n, 10));
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    const pad = (n: number) => String(n).padStart(2, '0');
    const lo = `ge${y}-${pad(m)}-01T00:00:00+08:00`;
    const hi = `lt${nextY}-${pad(nextM)}-01T00:00:00+08:00`;
    return `${lo},${hi}`;
  }

  /** 完成率：fulfilled/(fulfilled+cancelled+noshow)，四捨五入小數 2 位；分母 0 回 null。 */
  private completionRate(byStatus: Record<AppointmentStatus, number>): number | null {
    const denom = APPT_STATS_TERMINAL_STATUSES.reduce((a, s) => a + byStatus[s], 0);
    if (denom === 0) return null;
    return Math.round((byStatus.fulfilled / denom) * 100) / 100;
  }

  private statusOf(resource: FhirResource): AppointmentStatus | null {
    const s = (resource as { status?: unknown }).status;
    return typeof s === 'string' && APPOINTMENT_STATUSES.includes(s as AppointmentStatus) ? (s as AppointmentStatus) : null;
  }

  private serviceBucketOf(resource: FhirResource): ApptStatsServiceBucket {
    const coding = (resource as { serviceType?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }> }).serviceType?.[0]?.coding;
    if (Array.isArray(coding)) {
      const hit = coding.find((c) => c.system === APPOINTMENT_SERVICE_SYSTEM && typeof c.code === 'string');
      const code = hit?.code;
      if (typeof code === 'string' && (APPOINTMENT_SERVICES as readonly string[]).includes(code)) {
        return code as AppointmentService;
      }
    }
    return 'unspecified';
  }

  private actorRefs(resource: FhirResource): string[] {
    const parts = (resource as { participant?: Array<{ actor?: { reference?: unknown } }> }).participant ?? [];
    const out: string[] = [];
    for (const p of parts) {
      const ref = p.actor?.reference;
      if (typeof ref === 'string') out.push(ref);
    }
    return out;
  }

  private isLtcsAppointment(resource: FhirResource): boolean {
    const profiles = (resource as { meta?: { profile?: unknown } }).meta?.profile;
    return Array.isArray(profiles) && profiles.includes(APPOINTMENT_PROFILE);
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
