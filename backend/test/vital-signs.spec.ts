import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { LOINC_SYSTEM, VITAL_TYPES } from '../src/vital-signs/vital-signs.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({ patientId: 'pat-A1', type: 'temperature', value: 36.8, ...overrides });

describe('VitalSigns（生理量測）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'v-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/vital-signs')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立量測：201、valueQuantity＋LOINC＋vital-signs 類別；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.valueQuantity).toMatchObject({ value: 36.8, unit: 'Cel' });
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: LOINC_SYSTEM, code: VITAL_TYPES.temperature.loinc });
    expect(first.body.resource.category[0].coding[0].code).toBe('vital-signs');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('8 型白名單皆可建；白名單外型別 → 400 硬擋', async () => {
    const samples: Array<[string, number]> = [
      ['systolic', 120], ['diastolic', 80], ['pulse', 72], ['temperature', 36.5],
      ['respiratory-rate', 16], ['spo2', 98], ['body-weight', 60], ['blood-glucose', 110],
    ];
    for (let i = 0; i < samples.length; i++) {
      const r = await submit(body({ type: samples[i][0], value: samples[i][1] }), `t-${i}`);
      expect(r.status).toBe(201);
    }
    expect((await submit(body({ type: 'mood', value: 1 }), 't-x')).status).toBe(400);
  });

  it('值域硬擋：體溫 420 → 400 LTCS-VITAL-400-OUT-OF-RANGE；非數字 → 400', async () => {
    const outOfRange = await submit(body({ value: 420 }), 'r-1');
    expect(outOfRange.status).toBe(400);
    expect(outOfRange.body.code).toBe('LTCS-VITAL-400-OUT-OF-RANGE');
    expect((await submit(body({ value: 'hot' }), 'r-2')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/vital-signs')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'd-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'd-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  // ── 列個案量測 ──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/vital-signs/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列量測：只回本病人 vital-signs；非 vital Observation（評估 obs-A1 種子）被排除', async () => {
    await submit(body({ type: 'pulse', value: 70 }), 'l-1');
    await submit(body({ type: 'spo2', value: 97 }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2); // 種子 obs-A1 無 vital-signs 類別 → 不計入
    for (const e of r.body.entries) {
      expect(e.category[0].coding[0].code).toBe('vital-signs');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  it('分類防重複：專屬 glucose Observation 不得混入 vital-signs 清單', async () => {
    const glucose = await request(app.getHttpServer())
      .post('/glucoses')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'g-dup-1' })
      .send({ patientId: 'pat-A1', valueMgdl: 110, timing: 'fasting' });
    expect(glucose.status).toBe(201);

    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.entries).toEqual([]);
  });

  it('deny：列表缺 Observation.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Encounter.r')).status).toBe(403);
  });
});
