import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { TRANSPORT_PROFILE, TRANSPORT_CODE, TRANSPORT_CODE_SYSTEM, TRANSPORT_EXT } from '../src/transport/transport.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

// POST 需 Patient.r + Basic.cr（supervisor 的 user/*.rs 無 c，故顯式覆寫帶 c）。
const token = (scope = 'user/Patient.r user/Basic.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({
  patientId: 'pat-A1',
  direction: 'pickup',
  scheduledTime: '2026-11-05T09:00:00+08:00',
  fromText: '機構',
  toText: '台大醫院',
  status: 'booked',
  ...overrides,
});
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Transport（住民交通車接送排程）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'tp-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/transport-trips')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立接送：201、Basic＋profile＋subject(Patient)＋方向/時間/起訖/狀態 extension；同 key 重放→200 同一筆', async () => {
    await boot();
    const first = await submit(body({ vehicle: '復康巴士A', driverId: 'prac-1', note: '首趟接送' }));
    const replay = await submit(body({ vehicle: '復康巴士A', driverId: 'prac-1', note: '首趟接送' }));
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Basic');
    expect(first.body.resource.meta.profile).toContain(TRANSPORT_PROFILE);
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: TRANSPORT_CODE_SYSTEM, code: TRANSPORT_CODE });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    const exts = first.body.resource.extension as Array<{ url: string; valueCode?: string; valueDateTime?: string; valueString?: string }>;
    expect(exts.find((e) => e.url === TRANSPORT_EXT.direction)?.valueCode).toBe('pickup');
    expect(exts.find((e) => e.url === TRANSPORT_EXT.status)?.valueCode).toBe('booked');
    expect(exts.find((e) => e.url === TRANSPORT_EXT.scheduledTime)?.valueDateTime).toBe('2026-11-05T09:00:00+08:00');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('硬擋：方向/狀態白名單外、缺必填起訖 → 400', async () => {
    await boot();
    expect((await submit(body({ direction: 'roundtrip' }), 'd-bad')).status).toBe(400);
    expect((await submit(body({ status: 'pending' }), 's-bad')).status).toBe(400);
    expect((await submit(body({ fromText: '' }), 'f-bad')).status).toBe(400);
    expect((await submit(body({ scheduledTime: 'not-a-time' }), 't-bad')).status).toBe(400);
    expect((await submit(body({ driverId: '../x' }), 'drv-bad')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400', async () => {
    await boot();
    const noKey = await request(app.getHttpServer()).post('/transport-trips')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
  });

  it('非法 patientId → 400', async () => {
    await boot();
    expect((await submit(body({ patientId: '../x' }), 'p-bad')).status).toBe(400);
    expect((await submit(body({ patientId: '' }), 'p-empty')).status).toBe(400);
  });

  it('deny：缺 Basic.c 或 .r 或 Patient.r → 403', async () => {
    await boot();
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Basic.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Basic.c')).status).toBe(403);
    expect((await submit(body(), 'dn-3', 'user/Basic.cr')).status).toBe(403);
  });

  it('冪等衝突：同 Idempotency-Key 但內容不同 → 409（不得靜默回舊值）', async () => {
    await boot();
    expect((await submit(body(), 'idem')).status).toBe(201);
    expect((await submit(body({ status: 'proposed' }), 'idem')).status).toBe(409);
    expect((await submit(body(), 'idem')).status).toBe(200);
  });

  it('看板：列全租戶接送排程；patient 層 token → 403', async () => {
    await boot();
    await submit(body(), 'b-1');
    await submit(body({ direction: 'dropoff', scheduledTime: '2026-11-06T09:00:00+08:00' }), 'b-2');
    const r = await request(app.getHttpServer()).get('/transport-trips/board')
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Basic.r' } });
    const denied = await request(app.getHttpServer()).get('/transport-trips/board').set({ Authorization: `Bearer ${patientToken}` });
    expect(denied.status).toBe(403);
  });

  it('個案清單：只回本住民接送；patient 層只能查自己 launch 病人', async () => {
    await boot();
    await submit(body(), 'q-1');
    const r = await request(app.getHttpServer()).get('/transport-trips/by-patient?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Basic.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].subject.reference).toBe('Patient/pat-A1');
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.r patient/Basic.r' } });
    const cross = await request(app.getHttpServer()).get('/transport-trips/by-patient?patientId=pat-A2').set({ Authorization: `Bearer ${patientToken}` });
    expect(cross.status).toBe(403);
  });

  it('落地完整性：下游竄改 extension（改 fromText）卻保留指紋 → 拒（403）', async () => {
    class ExtTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Basic' && Array.isArray((r as { extension?: unknown }).extension)) {
          const copy = JSON.parse(JSON.stringify(r)) as { extension?: Array<{ url?: string; valueString?: string }> };
          for (const e of copy.extension ?? []) {
            if (e.url === TRANSPORT_EXT.fromText) e.valueString = '竄改地點';
          }
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new ExtTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const pApp = mr.createNestApplication();
    await pApp.init();
    const r = await request(pApp.getHttpServer()).post('/transport-trips')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'tp-etamper' }).send(body());
    expect(r.status).toBe(403);
    await pApp.close();
  });

  it('落地完整性：下游竄改 subject（改住民）卻保留指紋 → 拒（403）', async () => {
    class SubjectTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Basic' && typeof (r as { subject?: { reference?: unknown } }).subject?.reference === 'string') {
          return { ...(r as Record<string, unknown>), subject: { reference: 'Patient/pat-A2' } } as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new SubjectTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const tApp = mr.createNestApplication();
    await tApp.init();
    const r = await request(tApp.getHttpServer()).post('/transport-trips')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'tp-stamper' }).send(body());
    expect(r.status).toBe(403);
    await tApp.close();
  });

  it('dependency（租戶隔離，C-01 fail-closed）：leaky 跨租戶 Basic 接送 → 看板 403 CROSS-TENANT', async () => {
    const bTrip: FhirResource = {
      resourceType: 'Basic', id: 'trip-b',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1', profile: [TRANSPORT_PROFILE] },
      code: { coding: [{ system: TRANSPORT_CODE_SYSTEM, code: TRANSPORT_CODE }] },
      subject: { reference: 'Patient/pat-B1' },
      extension: [{ url: TRANSPORT_EXT.direction, valueCode: 'pickup' }],
    } as FhirResource;
    await boot(true, [...SEED, patA2, bTrip]);
    const r = await request(app.getHttpServer()).get('/transport-trips/board')
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });
});
