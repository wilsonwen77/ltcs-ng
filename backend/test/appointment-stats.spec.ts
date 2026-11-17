import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { APPOINTMENT_PROFILE, APPOINTMENT_SERVICE_SYSTEM } from '../src/appointment/appointment.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Appointment.r') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

let seq = 0;
function appt(opts: {
  start: string;
  status?: string;
  service?: string;
  patient?: string;
  prac?: string;
  tenant?: string;
  ltcs?: boolean;
}): FhirResource {
  const { start, status = 'booked', service, patient = 'pat-A1', prac = 'prac-1', tenant = TENANT_A, ltcs = true } = opts;
  const end = new Date(Date.parse(start) + 3_600_000).toISOString();
  return {
    resourceType: 'Appointment',
    id: `appt-${++seq}`,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1', ...(ltcs ? { profile: [APPOINTMENT_PROFILE] } : {}) },
    status,
    start,
    end,
    ...(service ? { serviceType: [{ coding: [{ system: APPOINTMENT_SERVICE_SYSTEM, code: service }] }] } : {}),
    participant: [
      { actor: { reference: `Patient/${patient}` }, status: 'accepted' },
      { actor: { reference: `Practitioner/${prac}` }, status: 'accepted' },
    ],
  } as FhirResource;
}

describe('AppointmentStats（排班月統計）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  async function boot(leaky: boolean, extra: FhirResource[]): Promise<void> {
    store = new FakeFhirStore(leaky, [...SEED, ...extra]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }
  afterEach(async () => app?.close());

  const get = (month: string, scope?: string) =>
    request(app.getHttpServer()).get(`/appointment-stats/monthly?month=${encodeURIComponent(month)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('月統計：總數/各狀態/各服務/完成率/不重複住民與照服員；他月不計入', async () => {
    await boot(false, [
      appt({ start: '2026-11-03T09:00:00+08:00', status: 'fulfilled', service: 'rehab', patient: 'pat-A1', prac: 'prac-1' }),
      appt({ start: '2026-11-05T09:00:00+08:00', status: 'fulfilled', service: 'bathing', patient: 'pat-A2', prac: 'prac-1' }),
      appt({ start: '2026-11-10T09:00:00+08:00', status: 'fulfilled', service: 'rehab', patient: 'pat-A1', prac: 'prac-2' }),
      appt({ start: '2026-11-12T09:00:00+08:00', status: 'cancelled', patient: 'pat-A2', prac: 'prac-2' }),
      appt({ start: '2026-11-20T09:00:00+08:00', status: 'noshow', service: 'escort', patient: 'pat-A1', prac: 'prac-1' }),
      appt({ start: '2026-11-25T09:00:00+08:00', status: 'booked', service: 'meal-assist', patient: 'pat-A1', prac: 'prac-1' }),
      appt({ start: '2026-10-31T23:00:00+08:00', status: 'fulfilled', service: 'rehab' }),
      appt({ start: '2026-12-01T00:30:00+08:00', status: 'fulfilled', service: 'rehab' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.month).toBe('2026-11');
    expect(r.body.total).toBe(6);
    expect(r.body.byStatus.fulfilled).toBe(3);
    expect(r.body.byStatus.cancelled).toBe(1);
    expect(r.body.byStatus.noshow).toBe(1);
    expect(r.body.byStatus.booked).toBe(1);
    expect(r.body.byStatus.proposed).toBe(0);
    expect(r.body.byService.rehab).toBe(2);
    expect(r.body.byService.bathing).toBe(1);
    expect(r.body.byService.escort).toBe(1);
    expect(r.body.byService['meal-assist']).toBe(1);
    expect(r.body.byService.unspecified).toBe(1);
    expect(r.body.completionRate).toBe(0.6);
    expect(r.body.uniquePatients).toBe(2);
    expect(r.body.uniquePractitioners).toBe(2);
  });

  it('CR-02：月份查詢送兩個 date 參數（AND），不使用逗號 OR', async () => {
    await boot(false, []);
    const search = jest.spyOn(store, 'searchAll');
    expect((await get('2026-11')).status).toBe(200);
    const query = search.mock.calls[0][2] as { date?: unknown };
    expect(query.date).toEqual(['ge2026-11-01T00:00:00+08:00', 'lt2026-12-01T00:00:00+08:00']);
    expect(typeof query.date).not.toBe('string');
  });

  it('完成率：該月無已結束預約（只 booked/proposed）→ null', async () => {
    await boot(false, [
      appt({ start: '2026-11-03T09:00:00+08:00', status: 'booked' }),
      appt({ start: '2026-11-04T09:00:00+08:00', status: 'proposed' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(r.body.completionRate).toBeNull();
  });

  it('台北月界：UTC 10/31T16:00Z = 台北 11/01T00:00 計入 11 月；前一分鐘不計入', async () => {
    await boot(false, [
      appt({ start: '2026-10-31T16:00:00Z', status: 'fulfilled', service: 'rehab' }),
      appt({ start: '2026-10-31T15:59:00Z', status: 'fulfilled', service: 'rehab' }),
    ]);
    const r = await get('2026-11');
    expect(r.body.total).toBe(1);
  });

  it('非 ltcs 預約（無 profile）不計入', async () => {
    await boot(false, [
      appt({ start: '2026-11-03T09:00:00+08:00', status: 'fulfilled', service: 'rehab' }),
      appt({ start: '2026-11-04T09:00:00+08:00', status: 'fulfilled', service: 'rehab', ltcs: false }),
    ]);
    const r = await get('2026-11');
    expect(r.body.total).toBe(1);
  });

  it('硬擋：month 格式錯 → 400', async () => {
    await boot(false, []);
    expect((await get('2026-13')).status).toBe(400);
    expect((await get('2026/11')).status).toBe(400);
    expect((await get('nov')).status).toBe(400);
  });

  it('deny：patient 層 → 403；缺 Appointment.r → 403', async () => {
    await boot(false, []);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Appointment.r' } });
    const denied = await request(app.getHttpServer()).get('/appointment-stats/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${patientToken}` });
    expect(denied.status).toBe(403);
    expect((await get('2026-11', 'user/Patient.r')).status).toBe(403);
  });

  it('dependency（租戶隔離，C-01 fail-closed）：leaky 跨租戶 Appointment → 403 CROSS-TENANT', async () => {
    await boot(true, [
      appt({ start: '2026-11-03T09:00:00+08:00', status: 'fulfilled', service: 'rehab', patient: 'pat-A1', prac: 'prac-1', tenant: TENANT_A }),
      appt({ start: '2026-11-05T09:00:00+08:00', status: 'fulfilled', service: 'rehab', patient: 'pat-B1', prac: 'prac-9', tenant: TENANT_B }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });
});
