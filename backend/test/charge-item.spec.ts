import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { LTC_BENEFIT_CODE_SYSTEM } from '../src/charge-item/charge-item.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const token = (scope = 'user/Patient.r user/ChargeItem.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', benefitCode: 'BA01', description: '身體照顧服務', quantity: 2, ...overrides });

describe('ChargeItem（可申報項目草稿｜L 金流）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'ci-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/charge-items')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立項目：201、給付碼＋數量＋預設 billable；🔴 不含金額欄位；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('ChargeItem');
    expect(first.body.resource.status).toBe('billable');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: LTC_BENEFIT_CODE_SYSTEM, code: 'BA01' });
    expect(first.body.resource.quantity.value).toBe(2);
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    // 紅線：不得出現金額/費率欄位（不捏造費率）。
    expect(first.body.resource.priceOverride).toBeUndefined();
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('給付碼只驗格式：合法英數接受；含符號/過長/空 → 400', async () => {
    expect((await submit(body({ benefitCode: 'D01' }), 'c-ok')).status).toBe(201);
    expect((await submit(body({ benefitCode: 'BA-01' }), 'c-sym')).status).toBe(400);
    expect((await submit(body({ benefitCode: 'X'.repeat(17) }), 'c-long')).status).toBe(400);
    expect((await submit(body({ benefitCode: '' }), 'c-empty')).status).toBe(400);
  });

  it('數量須正整數 1–999；狀態白名單外 → 400；缺服務內容 → 400', async () => {
    expect((await submit(body({ quantity: 0 }), 'q-0')).status).toBe(400);
    expect((await submit(body({ quantity: 2.5 }), 'q-f')).status).toBe(400);
    expect((await submit(body({ status: 'entered-in-error' }), 's-x')).status).toBe(400);
    expect((await submit(body({ description: '' }), 'd-0')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/charge-items')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 ChargeItem.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/ChargeItem.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/ChargeItem.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/ChargeItem.r') =>
    request(app.getHttpServer()).get(`/charge-items/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列項目：只回本病人 ChargeItem', async () => {
    await submit(body({ benefitCode: 'BA01' }), 'l-1');
    await submit(body({ benefitCode: 'BA02' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.subject.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 ChargeItem.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });
});
