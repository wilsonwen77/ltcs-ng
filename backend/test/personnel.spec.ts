import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { LTC_PERSONNEL_CATEGORY_SYSTEM } from '../src/personnel/personnel.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const body = (overrides: Record<string, unknown> = {}) => ({
  name: '測試員工', category: 'care-service', ...overrides,
});

const token = (scope = 'user/Practitioner.cr') => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const utcDateDaysAgo = (days: number): string => {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
};

describe('Personnel（機構人員）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'p-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/personnel')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立人員：201、qualification 帶長照類別；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(replay.status).toBe(200);
    expect(replay.body.created).toBe(false);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource.resourceType).toBe('Practitioner');
    expect(first.body.resource.qualification[0].code.coding[0]).toMatchObject({
      system: LTC_PERSONNEL_CATEGORY_SYSTEM, code: 'care-service',
    });
  });

  it('4 類白名單全部可建；白名單外類別 → 400 硬擋', async () => {
    const cats = ['care-service', 'home-service-supervisor', 'professional-service', 'care-management'];
    for (let i = 0; i < cats.length; i++) {
      const r = await submit(body({ category: cats[i] }), `cat-${i}`);
      expect(r.status).toBe(201);
      expect(r.body.resource.qualification[0].code.coding[0].code).toBe(cats[i]);
    }
    expect((await submit(body({ category: 'doctor' }), 'cat-x')).status).toBe(400);
    expect((await submit(body({ category: '' }), 'cat-y')).status).toBe(400);
  });

  it('v2.4：六類白名單可建，並記錄 employmentRelation 與資格生命週期骨架', async () => {
    const organization = await request(app.getHttpServer())
      .post('/organizations')
      .set({ Authorization: `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Organization.cr' } })}`, 'Idempotency-Key': 'org-for-personnel' })
      .send({ name: '測試機構' });
    expect(organization.status).toBe(201);
    const registeredOrganizationId = organization.body.resource.id as string;
    const cats = [
      'care-service', 'home-service-supervisor', 'professional-service',
      'care-management', 'community-integrated-case-management', 'announced-other',
    ];
    for (let i = 0; i < cats.length; i++) {
      const r = await submit(body({
        category: cats[i],
        certificationNo: `CERT-${i}`,
        certifiedFrom: '2026-01-01',
        certifiedTo: '2032-01-01',
        continuingEducationPoints: 120,
        registeredOrganizationId,
      }), `cat-v24-${i}`);
      expect(r.status).toBe(201);
      expect(r.body.resource.qualification[0].code.coding[0].code).toBe(cats[i]);
      const extensions = r.body.resource.extension;
      expect(extensions).toEqual(expect.arrayContaining([
        expect.objectContaining({ url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-employment-relation' }),
        expect.objectContaining({ url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-certification-valid-from', valueDate: '2026-01-01' }),
        expect.objectContaining({ url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-certification-valid-to', valueDate: '2032-01-01' }),
        expect.objectContaining({ url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-continuing-education-points', valueInteger: 120 }),
        expect.objectContaining({ url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-registered-organization', valueReference: { reference: `Organization/${registeredOrganizationId}` } }),
      ]));
    }
  });

  it('v2.4：第 5 類預設外部參照，第 1 類可明確指定外部參照', async () => {
    const external = await submit(body({ category: 'community-integrated-case-management' }), 'relation-5');
    expect(external.status).toBe(201);
    expect(external.body.resource.extension).toContainEqual(expect.objectContaining({
      url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-employment-relation',
      valueCode: 'external-reference',
    }));

    const overridden = await submit(body({ category: 'care-service', employmentRelation: 'external-reference' }), 'relation-1');
    expect(overridden.status).toBe(201);
    expect(overridden.body.resource.extension).toContainEqual(expect.objectContaining({
      url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-employment-relation',
      valueCode: 'external-reference',
    }));
  });

  it('registeredOrganizationId 必須指向同租戶既有 Organization', async () => {
    const missing = await submit(body({ registeredOrganizationId: 'org-missing' }), 'org-ref-missing');
    expect(missing.status).toBe(400);

    const organization = await request(app.getHttpServer())
      .post('/organizations')
      .set({ Authorization: `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Organization.cr' } })}`, 'Idempotency-Key': 'org-ref-existing-seed' })
      .send({ name: '登錄機構' });
    expect(organization.status).toBe(201);
    const registeredOrganizationId = organization.body.resource.id as string;
    const created = await submit(body({ registeredOrganizationId }), 'org-ref-existing');
    expect(created.status).toBe(201);
    expect(created.body.resource.extension).toContainEqual(expect.objectContaining({
      url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-registered-organization',
      valueReference: { reference: `Organization/${registeredOrganizationId}` },
    }));
  });

  it('v2.4：資格效期超過六年或教育積分不是非負整數 → 400', async () => {
    expect((await submit(body({
      category: 'care-service', certifiedFrom: '2026-01-01', certifiedTo: '2032-01-02',
    }), 'life-1')).status).toBe(400);
    expect((await submit(body({
      category: 'care-service', continuingEducationPoints: -1,
    }), 'life-2')).status).toBe(400);
  });

  it('v2.4：離職／死亡異動在 30 日內更新 Practitioner.active 與生命週期 extension', async () => {
    const created = await submit(body({ category: 'care-service' }), 'lifecycle-1');
    expect(created.status).toBe(201);
    const id = created.body.resource.id as string;

    const departure = await request(app.getHttpServer())
      .post(`/personnel/${id}/lifecycle`)
      .set({ Authorization: `Bearer ${token('user/Practitioner.ru')}` })
      .send({ event: 'departure', eventDate: utcDateDaysAgo(10) });
    expect(departure.status).toBe(200);
    expect(departure.body.resource.active).toBe(false);
    expect(departure.body.resource.extension).toContainEqual(expect.objectContaining({
      url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event',
      valueCode: 'departure',
    }));
  });

  it('v2.4：超過 30 日、未來日期或非法事件 → 400；缺 update scope → 403', async () => {
    const created = await submit(body(), 'lifecycle-2');
    const id = created.body.resource.id as string;
    const endpoint = (payload: Record<string, unknown>, scope = 'user/Practitioner.ru') =>
      request(app.getHttpServer())
        .post(`/personnel/${id}/lifecycle`)
        .set({ Authorization: `Bearer ${token(scope)}` })
        .send(payload);
    expect((await endpoint({ event: 'death', eventDate: utcDateDaysAgo(31) })).status).toBe(400);
    expect((await endpoint({ event: 'death', eventDate: utcDateDaysAgo(-1) })).status).toBe(400);
    expect((await endpoint({ event: 'unknown', eventDate: utcDateDaysAgo(1) })).status).toBe(400);
    expect((await endpoint({ event: 'death', eventDate: utcDateDaysAgo(1) }, 'user/Practitioner.r')).status).toBe(403);
  });

  it('licenseNo 選填映射為 qualification.identifier', async () => {
    const r = await submit(body({ licenseNo: 'NUR-12345' }), 'lic-1');
    expect(r.status).toBe(201);
    expect(r.body.resource.qualification[0].identifier[0].value).toBe('NUR-12345');
  });

  it('缺 Idempotency-Key → 400；缺/過長 name → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/personnel')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ name: '' }), 'n-1')).status).toBe(400);
    expect((await submit(body({ name: 'x'.repeat(201) }), 'n-2')).status).toBe(400);
  });

  it('客戶端夾帶的 resourceType/id 被伺服器覆蓋（不信客戶端）', async () => {
    const injected = await submit(body({ resourceType: 'Patient', id: 'caller-id' }), 'inj-1');
    expect(injected.status).toBe(201);
    expect(injected.body.resource.resourceType).toBe('Practitioner');
    expect(injected.body.resource.id).not.toBe('caller-id');
  });

  it('deny：缺 Practitioner.c 或 .r scope → 403', async () => {
    expect((await submit(body(), 'd-1', 'user/Practitioner.r')).status).toBe(403);
    expect((await submit(body(), 'd-2', 'user/Practitioner.c')).status).toBe(403);
  });

  // ── 列本租戶人員 ──
  const list = (category?: string, scope = 'user/Practitioner.r') =>
    request(app.getHttpServer())
      .get(`/personnel${category ? `?category=${encodeURIComponent(category)}` : ''}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列人員：回本租戶 Practitioner；類別過濾有效', async () => {
    await submit(body({ category: 'care-service' }), 'l-1');
    await submit(body({ category: 'professional-service' }), 'l-2');
    const all = await list();
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    const filtered = await list('professional-service');
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.entries[0].qualification[0].code.coding[0].code).toBe('professional-service');
  });

  it('deny：列表缺 Practitioner.r → 403', async () => {
    expect((await list(undefined, 'user/Observation.r')).status).toBe(403);
  });
});
