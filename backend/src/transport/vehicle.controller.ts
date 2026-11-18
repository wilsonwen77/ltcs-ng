import { BadRequestException, Body, Controller, Get, Headers, Inject, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier, rawString } from '../common/idempotency-fingerprint';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  SubmitVehicleBody, SubmitVehicleScheduleBody,
  VEHICLE_DRIVER_MAX, VEHICLE_EXT, VEHICLE_IDEMPOTENCY_SYSTEM, VEHICLE_KIND, VEHICLE_PLATE_MAX, VEHICLE_PLATE_SYSTEM, VEHICLE_PROFILE, VEHICLE_ROUTE_MAX, VEHICLE_TYPE_SYSTEM,
  VEHICLE_SCHEDULE_CODE, VEHICLE_SCHEDULE_CODE_SYSTEM, VEHICLE_SCHEDULE_EXT, VEHICLE_SCHEDULE_IDEMPOTENCY_SYSTEM, VEHICLE_SCHEDULE_MAX_CASES, VEHICLE_SCHEDULE_PROFILE,
} from './transport.contract';

/**
 * 交通車主檔＋簡易排班（§7.10/§11.1）。機構層（reject patient-scope）、純營運無金額。
 * 車輛＝Device(kind=vehicle)；排班＝Basic(使用日期/預設當日個案)。租戶隔離＋冪等完整內容指紋＋readback。
 */
@Controller()
@UseGuards(SmartAuthGuard)
export class VehicleController {
  constructor(@Inject(FHIR_CLIENT) private readonly fhir: IFhirClient, private readonly tenantAuthz: TenantAuthzService, private readonly writePipeline: WritePipelineService) {}

  // ── 車輛主檔（Device）──
  @Post('transport-vehicles')
  async createVehicle(@Req() req: Request, @Headers('idempotency-key') idem: string | undefined, @Body() body: SubmitVehicleBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'Device', 'r'); this.scope(ctx, 'Device', 'c');
    const key = this.key(idem);
    const licensePlate = this.text(body?.licensePlate, 'licensePlate', VEHICLE_PLATE_MAX);
    const driver = this.optionalText(body?.driver, 'driver', VEHICLE_DRIVER_MAX);
    const route = this.optionalText(body?.route, 'route', VEHICLE_ROUTE_MAX);
    const fingerprint = contentFingerprint({ licensePlate, driver, route });
    const resource = {
      resourceType: 'Device', meta: { profile: [VEHICLE_PROFILE] },
      identifier: [{ system: VEHICLE_IDEMPOTENCY_SYSTEM, value: key }, fingerprintIdentifier(fingerprint), { system: VEHICLE_PLATE_SYSTEM, value: licensePlate }],
      status: 'active', type: { coding: [{ system: VEHICLE_TYPE_SYSTEM, code: VEHICLE_KIND }], text: '交通車' },
      deviceName: [{ name: licensePlate, type: 'user-friendly-name' }],
      extension: [...(driver ? [{ url: VEHICLE_EXT.driver, valueString: driver }] : []), ...(route ? [{ url: VEHICLE_EXT.route, valueString: route }] : [])],
    } as FhirResource;
    const { readback, created } = await this.writeAndReadback(ctx, 'Device', resource, VEHICLE_IDEMPOTENCY_SYSTEM, key, fingerprint, 'LTCS-VEHICLE-409-IDEMPOTENCY-CONFLICT', 'LTCS-VEHICLE-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertVehicle(readback, key, licensePlate);
    res.status(created ? 201 : 200); return { created, resource: readback };
  }

  @Get('transport-vehicles/active')
  async listVehicles(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'Device', 'r');
    const entries = await this.listTenant(ctx, 'Device', (r) => this.isVehicle(r));
    res.status(200); return { total: entries.length, entries };
  }

  // ── 簡易排班（Basic）──
  @Post('transport-vehicle-schedules')
  async createSchedule(@Req() req: Request, @Headers('idempotency-key') idem: string | undefined, @Body() body: SubmitVehicleScheduleBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'Basic', 'r'); this.scope(ctx, 'Basic', 'c'); this.scope(ctx, 'Device', 'r');
    const key = this.key(idem);
    const vehicleId = this.id(body?.vehicleId, 'vehicleId'); const useDate = this.date(body?.useDate);
    const casePatientIds = this.caseIds(body?.casePatientIds);
    // dependency：車輛須存在且屬本租戶、確為交通車 Device（跨租戶→enforce 擲 CROSS-TENANT）。
    const vehicle = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Device', vehicleId), ctx.tenant);
    if (vehicle.resourceType !== 'Device' || vehicle.id !== vehicleId || !this.isVehicle(vehicle)) throw new BadRequestException('vehicleId 非本租戶交通車');
    const fingerprint = contentFingerprint({ vehicleId, useDate, cases: casePatientIds.join(',') });
    const resource = {
      resourceType: 'Basic', meta: { profile: [VEHICLE_SCHEDULE_PROFILE] },
      identifier: [{ system: VEHICLE_SCHEDULE_IDEMPOTENCY_SYSTEM, value: key }, fingerprintIdentifier(fingerprint)],
      code: { coding: [{ system: VEHICLE_SCHEDULE_CODE_SYSTEM, code: VEHICLE_SCHEDULE_CODE }], text: '交通車排班' },
      created: new Date().toISOString().slice(0, 10),
      extension: [{ url: VEHICLE_SCHEDULE_EXT.useDate, valueDate: useDate }, { url: VEHICLE_SCHEDULE_EXT.vehicle, valueString: vehicleId }, ...casePatientIds.map((id) => ({ url: VEHICLE_SCHEDULE_EXT.case, valueString: id }))],
    } as FhirResource;
    const { readback, created } = await this.writeAndReadback(ctx, 'Basic', resource, VEHICLE_SCHEDULE_IDEMPOTENCY_SYSTEM, key, fingerprint, 'LTCS-VEHICLE-SCHEDULE-409-IDEMPOTENCY-CONFLICT', 'LTCS-VEHICLE-SCHEDULE-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertSchedule(readback, key, useDate, vehicleId);
    res.status(created ? 201 : 200); return { created, resource: readback };
  }

  @Get('transport-vehicle-schedules/active')
  async listSchedules(@Req() req: Request, @Query('useDate') useDateRaw: unknown, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.rejectPatientScope(ctx); this.scope(ctx, 'Basic', 'r');
    const useDate = useDateRaw === undefined || useDateRaw === '' ? undefined : this.date(useDateRaw);
    const entries = await this.listTenant(ctx, 'Basic', (r) => this.isSchedule(r) && (useDate === undefined || this.scheduleDate(r) === useDate));
    res.status(200); return { total: entries.length, entries };
  }

  // ── 共用：寫入＋冪等＋readback ──
  private async writeAndReadback(ctx: SmartContext, type: string, resource: FhirResource, idemSystem: string, key: string, fingerprint: string, conflictCode: string, noFpCode: string): Promise<{ readback: FhirResource; created: boolean }> {
    const prepared = this.writePipeline.prepare(ctx, resource); const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const found = await this.fhir.conditionalCreate(ctx.tenant, type, prepared, `identifier=${idemSystem}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`);
    const landedId = typeof found.resource.id === 'string' ? found.resource.id : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, `${type} readback missing id`);
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, type, landedId), ctx.tenant);
    if (!found.created) assertIdempotentContentMatch(readback, fingerprint, conflictCode, noFpCode);
    return { readback, created: found.created };
  }

  // ── 共用：機構層租戶清單（含 M3 Bundle 形狀閘，不假綠）──
  private async listTenant(ctx: SmartContext, type: string, keep: (r: any) => boolean): Promise<FhirResource[]> {
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const raw = await this.fhir.searchAll(ctx.tenant, type, { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    if (!raw || typeof raw !== 'object' || (raw as { resourceType?: unknown }).resourceType !== 'Bundle') throw new FhirUnavailableException(`${type} list expected searchset Bundle`);
    const bundle = this.tenantAuthz.enforce(raw as FhirResource, ctx.tenant) as FhirResource & { type?: unknown; entry?: unknown };
    if (bundle.type !== 'searchset') throw new FhirUnavailableException(`${type} list expected searchset Bundle (got type=${String(bundle.type)})`);
    if (bundle.entry !== undefined && !Array.isArray(bundle.entry)) throw new FhirUnavailableException(`${type} list Bundle.entry malformed`);
    const rows = Array.isArray(bundle.entry) ? bundle.entry : [];
    return rows.map((e: any) => e?.resource).filter((r: any) => r?.resourceType === type && keep(r));
  }

  private isVehicle(r: any): boolean { return r?.type?.coding?.some((c: any) => c.system === VEHICLE_TYPE_SYSTEM && c.code === VEHICLE_KIND); }
  private isSchedule(r: any): boolean { return r?.code?.coding?.some((c: any) => c.system === VEHICLE_SCHEDULE_CODE_SYSTEM && c.code === VEHICLE_SCHEDULE_CODE); }
  private scheduleDate(r: any): string | undefined { return r?.extension?.find((e: any) => e.url === VEHICLE_SCHEDULE_EXT.useDate)?.valueDate; }

  private assertVehicle(r: FhirResource, key: string, licensePlate: string): void {
    const row = r as FhirResource & { identifier?: Array<{ system?: unknown; value?: unknown }> };
    const idOk = row.identifier?.some((i) => i.system === VEHICLE_IDEMPOTENCY_SYSTEM && i.value === key);
    const plateOk = row.identifier?.some((i) => i.system === VEHICLE_PLATE_SYSTEM && i.value === licensePlate);
    if (row.resourceType !== 'Device' || !idOk || !plateOk || !this.isVehicle(row)) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'vehicle readback mismatch');
  }
  private assertSchedule(r: FhirResource, key: string, useDate: string, vehicleId: string): void {
    const row = r as FhirResource & { identifier?: Array<{ system?: unknown; value?: unknown }>; extension?: Array<{ url?: unknown; valueDate?: unknown; valueString?: unknown }> };
    const idOk = row.identifier?.some((i) => i.system === VEHICLE_SCHEDULE_IDEMPOTENCY_SYSTEM && i.value === key);
    const dateOk = row.extension?.some((e) => e.url === VEHICLE_SCHEDULE_EXT.useDate && e.valueDate === useDate);
    const vehOk = row.extension?.some((e) => e.url === VEHICLE_SCHEDULE_EXT.vehicle && e.valueString === vehicleId);
    if (row.resourceType !== 'Basic' || !idOk || !dateOk || !vehOk || !this.isSchedule(row)) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'vehicle schedule readback mismatch');
  }

  private ctx(req: Request): SmartContext { return (req as any)[SMART_CONTEXT_KEY]; }
  private rejectPatientScope(ctx: SmartContext) { if (hasPatientScope(ctx.scopes)) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'transport vehicle is facility-level, not patient-scope'); }
  private scope(ctx: SmartContext, type: string, op: 'r' | 'c') { if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`); }
  private key(v: string | undefined) { const x = v?.trim() ?? ''; if (!x || !/^[A-Za-z0-9._:-]{1,200}$/.test(x)) throw new BadRequestException('invalid Idempotency-Key'); return x; }
  private id(v: unknown, label: string) { const x = typeof v === 'string' ? v.trim() : ''; if (!/^[A-Za-z0-9\-.]{1,64}$/.test(x) || x === '.' || x === '..') throw new BadRequestException(`invalid ${label}`); return x; }
  private text(v: unknown, label: string, max: number) { if (typeof v !== 'string') throw new BadRequestException(`invalid ${label}`); const t = v.trim(); if (!t) throw new BadRequestException(`${label} is required`); if (t.length > max) throw new BadRequestException(`${label} too long`); return t; }
  private optionalText(v: unknown, label: string, max: number) { if (v == null || v === '') return null; if (typeof v !== 'string' || v.trim().length > max) throw new BadRequestException(`invalid ${label}`); return v.trim() || null; }
  private date(v: unknown) { if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('invalid useDate (YYYY-MM-DD)'); const [y, m, d] = v.split('-').map((s) => parseInt(s, 10)); const dt = new Date(Date.UTC(y, m - 1, d)); if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) throw new BadRequestException('invalid useDate'); return v; }
  private caseIds(v: unknown): string[] { if (v == null) return []; if (!Array.isArray(v) || v.length > VEHICLE_SCHEDULE_MAX_CASES) throw new BadRequestException('invalid casePatientIds'); const ids = v.map((x) => (typeof x === 'string' ? x.trim() : '')); if (ids.some((x) => !/^[A-Za-z0-9\-.]{1,64}$/.test(x) || x === '.' || x === '..')) throw new BadRequestException('invalid casePatientIds entry'); return [...new Set(ids)].sort(); }
}
