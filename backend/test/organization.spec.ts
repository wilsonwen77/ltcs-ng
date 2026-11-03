import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';
import { FACILITY_SERVICE_TYPES, FACILITY_SERVICE_TYPE_CODESYSTEM } from '../src/organization/organization.contract';
import { VENDOR_TERMINOLOGY } from '../../packages/fhir-ig/src/clinicalProfiles';

const token = (scope = 'user/Organization.cr') => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({ name: '示範長照機構', ...overrides });

describe('Organization（機構）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'o-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/organizations')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立機構：201、name 落地；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(first.body.resource.resourceType).toBe('Organization');
    expect(first.body.resource.name).toBe('示範長照機構');
    expect(replay.status).toBe(200);
    expect(replay.body.created).toBe(false);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('v2.4：服務類型 enum 落地；綜合式至少要兩種', async () => {
    const home = await submit(body({ serviceTypes: ['home'] }), 'o-type-home');
    expect(home.status).toBe(201);
    expect(home.body.resource.extension).toContainEqual(expect.objectContaining({
      url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type', valueCode: 'home',
    }));
    const comprehensive = await submit(body({ serviceTypes: ['home', 'community'] }), 'o-type-comprehensive');
    expect(comprehensive.status).toBe(201);
    expect(comprehensive.body.resource.extension.filter((x: { url?: string }) =>
      x.url === 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type')).toHaveLength(3);
  });

  it('v2.4：服務類型只接受白名單、不可空陣列或重複；comprehensive 不可只有一種', async () => {
    expect((await submit(body({ serviceTypes: [] }), 'o-type-empty')).status).toBe(400);
    expect((await submit(body({ serviceTypes: ['home', 'home'] }), 'o-type-dup')).status).toBe(400);
    expect((await submit(body({ serviceTypes: ['comprehensive'] }), 'o-type-one')).status).toBe(400);
    expect((await submit(body({ serviceTypes: ['home', 'invalid'] }), 'o-type-bad')).status).toBe(400);
  });

  it('partOf：指向本租戶既有機構 → 201；指向不存在 → 400', async () => {
    const parent = await submit(body(), 'o-parent');
    const child = await submit(body({ name: '附設日照', partOfId: parent.body.resource.id }), 'o-child');
    expect(child.status).toBe(201);
    expect(child.body.resource.partOf.reference).toBe(`Organization/${parent.body.resource.id}`);
    const dangling = await submit(body({ partOfId: 'no-such-org' }), 'o-bad');
    expect(dangling.status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；缺/過長 name → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/organizations')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ name: '' }), 'o-n1')).status).toBe(400);
    expect((await submit(body({ name: 'x'.repeat(201) }), 'o-n2')).status).toBe(400);
  });

  it('deny：缺 Organization.c 或 .r → 403', async () => {
    expect((await submit(body(), 'o-d1', 'user/Organization.r')).status).toBe(403);
    expect((await submit(body(), 'o-d2', 'user/Organization.c')).status).toBe(403);
  });

  // ── 列本租戶機構 ──
  const list = (scope = 'user/Organization.r') =>
    request(app.getHttpServer()).get('/organizations').set({ Authorization: `Bearer ${token(scope)}` });

  it('列機構：回本租戶 Organization', async () => {
    await submit(body(), 'o-l1');
    await submit(body({ name: '第二機構' }), 'o-l2');
    const all = await list();
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
  });

  it('deny：列表缺 Organization.r → 403', async () => {
    expect((await list('user/Observation.r')).status).toBe(403);
  });
});

/**
 * 服務類型軸「接 Lane-G FacilityServiceType CodeSystem」一致性（防漂移）：
 * 後端白名單碼必須與 Lane-G 的概念碼完全一致；Lane-G 改碼而後端未同步即紅燈。
 *
 * 來源＝Lane-G committed 上游真源 clinicalProfiles.ts 的 VENDOR_TERMINOLOGY（CodeSystem JSON 由此產生），
 * 刻意「不」讀 gitignore 的建置物 output/CodeSystem-*.json——後者在乾淨 CI/容器未先建 IG 時不存在，
 * 會讓整組 organization 測試 failed-to-run。改讀 committed 來源即免建 IG 可重現、且仍防漂移。
 */
describe('FacilityServiceType 接 Lane-G CodeSystem 一致性', () => {
  const laneGEntry = VENDOR_TERMINOLOGY.find((t) => t.name === 'FacilityServiceType');

  it('Lane-G 來源存在 FacilityServiceType 術語集', () => {
    expect(laneGEntry).toBeDefined();
  });

  it('CodeSystem URL 常數對齊 §1.5a 法定軸 canonical URL', () => {
    expect(FACILITY_SERVICE_TYPE_CODESYSTEM).toBe('https://fhir.ltcs-ng.tw/CodeSystem/FacilityServiceType');
  });

  it('後端白名單碼集合 ≡ Lane-G FacilityServiceType 概念碼集合（防漂移）', () => {
    const laneGCodes = (laneGEntry?.concepts ?? []).map((c) => c.code).sort();
    expect([...FACILITY_SERVICE_TYPES].sort()).toEqual(laneGCodes);
  });
});
