import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { LOCATION_EVENT_SYSTEM } from '../src/location/location.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const SCOPE = 'user/Flag.cr user/Patient.r user/Practitioner.r';
const token = (scope = SCOPE) => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const pracA1 = { resourceType: 'Practitioner', id: 'prac-A1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };
const resident = (overrides: Record<string, unknown> = {}) => ({ subjectType: 'patient', subjectId: 'pat-A1', event: 'fall-suspected', ...overrides });
const staff = (overrides: Record<string, unknown> = {}) => ({ subjectType: 'practitioner', subjectId: 'prac-A1', event: 'dispatch-available', ...overrides });

describe('Location（室內定位事件入站）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED, pracA1]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown>, idemKey = 'loc-1', scope?: string) =>
    request(app.getHttpServer()).post('/location-events')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey }).send(payload);

  it('住民跌倒事件：201、Flag＋定位碼＋綁 Patient＋預設 critical；同 key 重放→200 同一筆', async () => {
    const first = await submit(resident());
    const replay = await submit(resident());
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Flag');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: LOCATION_EVENT_SYSTEM, code: 'fall-suspected' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    const sev = first.body.resource.extension.find((e: { url: string }) => e.url.includes('flag-severity'));
    expect(sev.valueString).toBe('critical');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('人員調度事件：201、綁 Practitioner＋預設 info；樓層/區域存入 data', async () => {
    const r = await submit(staff({ floor: '3F', zone: 'A 區' }), 'st-1');
    expect(r.status).toBe(201);
    expect(r.body.resource.subject.reference).toBe('Practitioner/prac-A1');
    expect(r.body.resource.code.coding[0].code).toBe('dispatch-available');
    const data = r.body.resource.extension.find((e: { url: string }) => e.url.includes('flag-data'));
    expect(JSON.parse(data.valueString)).toMatchObject({ floor: '3F', zone: 'A 區' });
  });

  it('事件×對象型別硬擋：住民配人員事件/人員配住民事件 → 400 MISMATCH', async () => {
    expect((await submit(resident({ event: 'dispatch-available' }), 'm-1')).body.code).toBe('LTCS-LOC-400-EVENT-SUBJECT-MISMATCH');
    expect((await submit(staff({ event: 'fall-suspected' }), 'm-2')).body.code).toBe('LTCS-LOC-400-EVENT-SUBJECT-MISMATCH');
    expect((await submit(resident({ event: 'teleport' }), 'm-3')).status).toBe(400);
  });

  it('對象不存在 → 400；缺 Idempotency-Key → 400；非法 subjectType → 400', async () => {
    expect((await submit(resident({ subjectId: 'no-such' }), 'nf-1')).body.code).toBe('LTCS-LOC-400-SUBJECT-NOT-FOUND');
    const noKey = await request(app.getHttpServer()).post('/location-events')
      .set({ Authorization: `Bearer ${token()}` }).send(resident());
    expect(noKey.status).toBe(400);
    expect((await submit({ subjectType: 'robot', subjectId: 'pat-A1', event: 'sos' }, 'st-x')).status).toBe(400);
  });

  it('deny：缺 Flag.c → 403', async () => {
    expect((await submit(resident(), 'd-1', 'user/Flag.r user/Patient.r')).status).toBe(403);
  });

  it('列定位事件：住民跌倒/SOS 皆入、只回該對象', async () => {
    await submit(resident({ event: 'fall-suspected' }), 'l-1');
    await submit(resident({ event: 'sos' }), 'l-2');
    const r = await request(app.getHttpServer())
      .get('/location-events/active?subjectType=patient&subjectId=pat-A1').set({ Authorization: `Bearer ${token('user/Flag.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.subject.reference).toBe('Patient/pat-A1');
  });

  it('機構看板：住民＋人員調度事件皆入、跨對象彙總', async () => {
    await submit(resident({ event: 'fall-suspected' }), 'b-1');
    await submit(staff({ event: 'dispatch-available' }), 'b-2');
    const r = await request(app.getHttpServer())
      .get('/location-events/board').set({ Authorization: `Bearer ${token('user/Flag.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    const refs = r.body.entries.map((e: { subject: { reference: string } }) => e.subject.reference).sort();
    expect(refs).toEqual(['Patient/pat-A1', 'Practitioner/prac-A1']);
  });

  it('機構看板 deny：patient-scope 一律擋（跨住民）', async () => {
    const r = await request(app.getHttpServer())
      .get('/location-events/board').set({ Authorization: `Bearer ${token('patient/Flag.rs')}` });
    expect(r.status).toBe(403);
  });
});
