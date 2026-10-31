import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { APPOINTMENT_PROFILE, APPOINTMENT_SERVICE_SYSTEM } from '../src/appointment/appointment.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Appointment.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({
  patientId: 'pat-A1',
  practitionerId: 'prac-1',
  start: '2026-11-05T09:00:00+08:00',
  end: '2026-11-05T10:00:00+08:00',
  status: 'booked',
  ...overrides,
});
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Appointment（排班／服務預約）endpoint', () => {
  let app: INestApplication;

  async function boot(leaky = false, seed: FhirResource[] = [...SEED, patA2]): Promise<void> {
    const store = new FakeFhirStore(leaky, seed);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }
  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'ap-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/appointments')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立預約：201、Appointment＋profile＋住民/照服員 participant＋start/end；同 key 重放→200 同一筆', async () => {
    await boot();
    const first = await submit(body({ service: 'rehab' }));
    const replay = await submit(body({ service: 'rehab' }));
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Appointment');
    expect(first.body.resource.meta.profile).toContain(APPOINTMENT_PROFILE);
    expect(first.body.resource.status).toBe('booked');
    const actors = (first.body.resource.participant as Array<{ actor: { reference: string } }>).map((p) => p.actor.reference);
    expect(actors).toContain('Patient/pat-A1');
    expect(actors).toContain('Practitioner/prac-1');
    expect(first.body.resource.serviceType[0].coding[0]).toMatchObject({ system: APPOINTMENT_SERVICE_SYSTEM, code: 'rehab' });
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('硬擋：狀態/服務白名單外、end<=start、缺 start → 400', async () => {
    await boot();
    expect((await submit(body({ status: 'rescheduled' }), 's-bad')).status).toBe(400);
    expect((await submit(body({ service: 'massage' }), 'svc-bad')).status).toBe(400);
    expect((await submit(body({ end: '2026-11-05T09:00:00+08:00' }), 'win-eq')).status).toBe(400);
    expect((await submit(body({ end: '2026-11-05T08:00:00+08:00' }), 'win-neg')).status).toBe(400);
    expect((await submit(body({ start: undefined }), 'no-start')).status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-bad')).status).toBe(400);
    expect((await submit(body({ practitionerId: '' }), 'pr-bad')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400', async () => {
    await boot();
    const noKey = await request(app.getHttpServer()).post('/appointments')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
  });

  it('deny：缺 Appointment.c 或 .r 或 Patient.r → 403', async () => {
    await boot();
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Appointment.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Appointment.c')).status).toBe(403);
    expect((await submit(body(), 'dn-3', 'user/Appointment.cr')).status).toBe(403);
  });

  it('時段衝突：同一照服員時間重疊的生效預約 → 409（不同住民亦擋）', async () => {
    await boot();
    expect((await submit(body(), 'c-1')).status).toBe(201);
    // 同照服員 prac-1、時間重疊、不同住民 pat-A2、不同 key → 409
    const conflict = await submit(body({ patientId: 'pat-A2', start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'c-2');
    expect(conflict.status).toBe(409);
    expect(JSON.stringify(conflict.body)).toContain('LTCS-APPT-409-TIME-CONFLICT');
  });

  it('時段衝突：同一住民時間重疊（不同照服員）→ 409', async () => {
    await boot();
    expect((await submit(body(), 'p-1')).status).toBe(201);
    const conflict = await submit(body({ practitionerId: 'prac-2', start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'p-2');
    expect(conflict.status).toBe(409);
    expect(JSON.stringify(conflict.body)).toContain('LTCS-APPT-409-TIME-CONFLICT');
  });

  it('不重疊時段：相鄰（end==次筆 start）同照服員 → 201（半開區間不算衝突）', async () => {
    await boot();
    expect((await submit(body(), 'n-1')).status).toBe(201);
    const next = await submit(body({ patientId: 'pat-A2', start: '2026-11-05T10:00:00+08:00', end: '2026-11-05T11:00:00+08:00' }), 'n-2');
    expect(next.status).toBe(201);
  });

  it('已取消/未到不佔時段：cancelled 預約不觸發衝突 → 201', async () => {
    await boot();
    expect((await submit(body({ status: 'cancelled' }), 'x-1')).status).toBe(201);
    const over = await submit(body({ start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'x-2');
    expect(over.status).toBe(201);
  });

  it('冪等衝突：同 Idempotency-Key 但內容不同 → 409（不得靜默回舊值）', async () => {
    await boot();
    expect((await submit(body(), 'idem')).status).toBe(201);
    expect((await submit(body({ status: 'proposed' }), 'idem')).status).toBe(409);
    expect((await submit(body(), 'idem')).status).toBe(200);
  });

  it('看板：列全租戶生效預約；patient 層 token → 403', async () => {
    await boot();
    await submit(body(), 'b-1');
    await submit(body({ patientId: 'pat-A2', practitionerId: 'prac-2', start: '2026-11-06T09:00:00+08:00', end: '2026-11-06T10:00:00+08:00' }), 'b-2');
    const r = await request(app.getHttpServer()).get('/appointments/board')
      .set({ Authorization: `Bearer ${token('user/Appointment.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Appointment.r' } });
    const denied = await request(app.getHttpServer()).get('/appointments/board').set({ Authorization: `Bearer ${patientToken}` });
    expect(denied.status).toBe(403);
  });

  it('個案清單：只回本住民預約；patient 層只能查自己 launch 病人', async () => {
    await boot();
    await submit(body(), 'q-1');
    await submit(body({ patientId: 'pat-A2', practitionerId: 'prac-2', start: '2026-11-06T09:00:00+08:00', end: '2026-11-06T10:00:00+08:00' }), 'q-2');
    const r = await request(app.getHttpServer()).get('/appointments/by-patient?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Appointment.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].participant.some((p: { actor: { reference: string } }) => p.actor.reference === 'Patient/pat-A1')).toBe(true);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.r patient/Appointment.r' } });
    const cross = await request(app.getHttpServer()).get('/appointments/by-patient?patientId=pat-A2').set({ Authorization: `Bearer ${patientToken}` });
    expect(cross.status).toBe(403);
  });

  it('兩者皆不同即放行：不同住民且不同照服員、時間重疊 → 201', async () => {
    await boot();
    expect((await submit(body(), 'd-1')).status).toBe(201);
    const ok = await submit(body({ patientId: 'pat-A2', practitionerId: 'prac-2', start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'd-2');
    expect(ok.status).toBe(201);
  });

  it('衝突回滾實證：住民(第2 actor)衝突時，照服員(第1 actor)本次已取得的鎖被回滾 → 可再排', async () => {
    await boot();
    // 第一筆：pat-A1 + prac-1 09:00-10:00 → 住民 pat-A1 的格被佔
    expect((await submit(body(), 'rb-1')).status).toBe(201);
    // 第二筆：不同照服員 prac-9、同住民 pat-A1、重疊 →
    //   actor 順序[Practitioner/prac-9 先取鎖成功, Patient/pat-A1 衝突] → 409（且回滾 prac-9 本次的鎖）
    const conflict = await submit(body({ practitionerId: 'prac-9', start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'rb-2');
    expect(conflict.status).toBe(409);
    expect(JSON.stringify(conflict.body)).toContain('LTCS-APPT-409-TIME-CONFLICT');
    // 驗回滾：prac-9 同時段、改不同住民 pat-A2（住民不衝突）→
    //   若 rb-2 替 prac-9 取得的鎖未回滾，本筆會誤判 409；正確回滾則 201。
    const ok = await submit(body({ practitionerId: 'prac-9', patientId: 'pat-A2', start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'rb-3');
    expect(ok.status).toBe(201);
  });

  it('跨租戶不衝突：租戶 B 同照服員同時段的預約，不擋租戶 A → 201', async () => {
    const bAppt: FhirResource = {
      resourceType: 'Appointment', id: 'appt-b-same-slot',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1', profile: [APPOINTMENT_PROFILE] },
      status: 'booked',
      start: '2026-11-05T09:00:00+08:00',
      end: '2026-11-05T10:00:00+08:00',
      participant: [
        { actor: { reference: 'Patient/pat-B1' }, status: 'accepted' },
        { actor: { reference: 'Practitioner/prac-1' }, status: 'accepted' },
      ],
    } as FhirResource;
    await boot(false, [...SEED, patA2, bAppt]);
    const ok = await submit(body(), 'xt-1'); // 租戶 A、同 prac-1、同時段
    expect(ok.status).toBe(201);
  });

  it('noshow 不佔時段：未到預約不觸發衝突 → 201', async () => {
    await boot();
    expect((await submit(body({ status: 'noshow' }), 'ns-1')).status).toBe(201);
    const over = await submit(body({ start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' }), 'ns-2');
    expect(over.status).toBe(201);
  });

  it('落地完整性：下游竄改 participant（改住民）卻保留指紋 → 拒（403）', async () => {
    class ParticipantTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Appointment' && Array.isArray((r as { participant?: unknown }).participant)) {
          const copy = JSON.parse(JSON.stringify(r)) as { participant?: Array<{ actor?: { reference?: string } }> };
          for (const part of copy.participant ?? []) {
            if (part.actor?.reference?.startsWith('Patient/')) part.actor.reference = 'Patient/pat-A2';
          }
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new ParticipantTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const pApp = mr.createNestApplication();
    await pApp.init();
    const r = await request(pApp.getHttpServer()).post('/appointments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ap-ptamper' }).send(body());
    expect(r.status).toBe(403);
    await pApp.close();
  });

  it('真 HAPI 相容（回歸 LTCS-AUTHZ-014）：下游讀回自動加 meta.source → 仍 201（strip 伺服器生成欄位、不誤判 material mismatch）', async () => {
    class MetaSourceStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Appointment') {
          const copy = JSON.parse(JSON.stringify(r)) as Record<string, unknown>;
          copy.meta = { ...(copy.meta as Record<string, unknown> ?? {}), source: '#hapi-generated-abc', versionId: '1', lastUpdated: new Date().toISOString() };
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new MetaSourceStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const sApp = mr.createNestApplication();
    await sApp.init();
    const r = await request(sApp.getHttpServer()).post('/appointments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ap-metasrc' }).send(body());
    expect(r.status).toBe(201); // meta.source 被 strip → materialEqual 通過，非假 403
    await sApp.close();
  });

  it('落地完整性：下游竄改 start 卻保留指紋 → 拒（403）', async () => {
    class StartTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Appointment' && typeof (r as { start?: unknown }).start === 'string') {
          return { ...(r as Record<string, unknown>), start: '2020-01-01T00:00:00+08:00' } as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new StartTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const tApp = mr.createNestApplication();
    await tApp.init();
    const r = await request(tApp.getHttpServer()).post('/appointments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ap-tamper' }).send(body());
    expect(r.status).toBe(403);
    await tApp.close();
  });

  it('dependency（租戶隔離，C-01 fail-closed）：leaky 跨租戶 Appointment → 看板 403 CROSS-TENANT', async () => {
    const bAppt: FhirResource = {
      resourceType: 'Appointment', id: 'appt-b',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1', profile: [APPOINTMENT_PROFILE] },
      status: 'booked',
      participant: [{ actor: { reference: 'Patient/pat-B1' }, status: 'accepted' }],
    } as FhirResource;
    await boot(true, [...SEED, patA2, bAppt]);
    const r = await request(app.getHttpServer()).get('/appointments/board')
      .set({ Authorization: `Bearer ${token('user/Appointment.r')}` });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });
});
