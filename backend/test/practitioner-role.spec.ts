import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { LTC_PERSONNEL_CATEGORY_SYSTEM } from '../src/personnel/personnel.contract';
import { SUPERVISOR_EXTENSION_URL } from '../src/practitioner-role/practitioner-role.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

/** 全權 setup token：建人員/機構/角色與讀取（.cr 含 .r）。 */
const SETUP_SCOPE = 'user/Practitioner.cr user/Organization.cr user/PractitionerRole.cr';
const token = (scope = SETUP_SCOPE) => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

describe('PractitionerRole（人員角色／督導）endpoint', () => {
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

  const auth = (scope?: string) => ({ Authorization: `Bearer ${token(scope)}` });

  async function newPractitioner(name: string, key: string): Promise<string> {
    const r = await request(app.getHttpServer()).post('/personnel')
      .set({ ...auth(), 'Idempotency-Key': key }).send({ name, category: 'care-service' });
    expect(r.status).toBe(201);
    return r.body.resource.id;
  }
  async function newOrg(key: string): Promise<string> {
    const r = await request(app.getHttpServer()).post('/organizations')
      .set({ ...auth(), 'Idempotency-Key': key }).send({ name: '示範機構' });
    expect(r.status).toBe(201);
    return r.body.resource.id;
  }
  const submitRole = (payload: Record<string, unknown>, key: string, scope?: string) =>
    request(app.getHttpServer()).post('/practitioner-roles')
      .set({ ...auth(scope), 'Idempotency-Key': key }).send(payload);

  it('建角色：201、綁人員/機構/類別碼；同 key 重放→200 同一筆', async () => {
    const practitionerId = await newPractitioner('照服員甲', 'p-a');
    const organizationId = await newOrg('org-1');
    const first = await submitRole({ practitionerId, organizationId, category: 'care-service' }, 'r-1');
    const replay = await submitRole({ practitionerId, organizationId, category: 'care-service' }, 'r-1');
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('PractitionerRole');
    expect(first.body.resource.practitioner.reference).toBe(`Practitioner/${practitionerId}`);
    expect(first.body.resource.organization.reference).toBe(`Organization/${organizationId}`);
    expect(first.body.resource.code[0].coding[0]).toMatchObject({ system: LTC_PERSONNEL_CATEGORY_SYSTEM, code: 'care-service' });
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('督導：supervisorRoleId 指向既有角色 → 寫入 supervisor 延伸欄位', async () => {
    const orgId = await newOrg('org-s');
    const supId = await newPractitioner('督導乙', 'p-sup');
    const workerId = await newPractitioner('照服員丙', 'p-wrk');
    const supRole = await submitRole({ practitionerId: supId, organizationId: orgId, category: 'home-service-supervisor' }, 'r-sup');
    const workerRole = await submitRole(
      { practitionerId: workerId, organizationId: orgId, category: 'care-service', supervisorRoleId: supRole.body.resource.id },
      'r-wrk',
    );
    expect(workerRole.status).toBe(201);
    const ext = workerRole.body.resource.extension.find((e: { url: string }) => e.url === SUPERVISOR_EXTENSION_URL);
    expect(ext.valueReference.reference).toBe(`PractitionerRole/${supRole.body.resource.id}`);
  });

  it('不得督導自己：supervisor 角色的人員＝本人 → 400', async () => {
    const orgId = await newOrg('org-self');
    const pid = await newPractitioner('某人', 'p-self');
    const role1 = await submitRole({ practitionerId: pid, organizationId: orgId, category: 'care-service' }, 'r-self1');
    const role2 = await submitRole(
      { practitionerId: pid, organizationId: orgId, category: 'professional-service', supervisorRoleId: role1.body.resource.id },
      'r-self2',
    );
    expect(role2.status).toBe(400);
    expect(role2.body.code).toBe('LTCS-PR-400-SELF-SUPERVISION');
  });

  it('督導角色若隸屬不同機構 → 400，避免跨機構團隊關聯', async () => {
    const supervisorOrgId = await newOrg('org-sup-owner');
    const workerOrgId = await newOrg('org-worker-owner');
    const supId = await newPractitioner('跨機構督導', 'p-cross-sup');
    const workerId = await newPractitioner('跨機構員工', 'p-cross-worker');
    const supRole = await submitRole(
      { practitionerId: supId, organizationId: supervisorOrgId, category: 'home-service-supervisor' },
      'r-cross-sup',
    );
    expect(supRole.status).toBe(201);
    const workerRole = await submitRole(
      { practitionerId: workerId, organizationId: workerOrgId, category: 'care-service', supervisorRoleId: supRole.body.resource.id },
      'r-cross-worker',
    );
    expect(workerRole.status).toBe(400);
    expect(workerRole.body.code).toBe('LTCS-PR-400-SUPERVISOR-ORG-MISMATCH');
  });

  it('停用人員不可建立新角色 → 400', async () => {
    const orgId = await newOrg('org-inactive');
    const inactiveId = 'practitioner-inactive';
    await store.create(TENANT_A, 'Practitioner', {
      resourceType: 'Practitioner',
      id: inactiveId,
      active: false,
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] },
    });
    const role = await submitRole(
      { practitionerId: inactiveId, organizationId: orgId, category: 'care-service' },
      'r-inactive',
    );
    expect(role.status).toBe(400);
    expect(role.body.code).toBe('LTCS-PR-400-PRACTITIONER-INACTIVE');
  });

  it('dependency：人員/機構/督導角色不存在 → 各自 400', async () => {
    const orgId = await newOrg('org-dep');
    const pid = await newPractitioner('照服員丁', 'p-dep');
    expect((await submitRole({ practitionerId: 'no-p', organizationId: orgId, category: 'care-service' }, 'd-p')).body.code)
      .toBe('LTCS-PR-400-PRACTITIONER-NOT-FOUND');
    expect((await submitRole({ practitionerId: pid, organizationId: 'no-o', category: 'care-service' }, 'd-o')).body.code)
      .toBe('LTCS-PR-400-ORG-NOT-FOUND');
    expect((await submitRole({ practitionerId: pid, organizationId: orgId, category: 'care-service', supervisorRoleId: 'no-r' }, 'd-s')).body.code)
      .toBe('LTCS-PR-400-SUPERVISOR-NOT-FOUND');
  });

  it('類別白名單外 → 400 硬擋', async () => {
    const orgId = await newOrg('org-cat');
    const pid = await newPractitioner('照服員戊', 'p-cat');
    expect((await submitRole({ practitionerId: pid, organizationId: orgId, category: 'doctor' }, 'c-x')).status).toBe(400);
  });

  it('deny：缺 PractitionerRole.c → 403', async () => {
    const orgId = await newOrg('org-deny');
    const pid = await newPractitioner('照服員己', 'p-deny');
    const r = await submitRole(
      { practitionerId: pid, organizationId: orgId, category: 'care-service' },
      'deny-1', 'user/PractitionerRole.r user/Practitioner.r user/Organization.r',
    );
    expect(r.status).toBe(403);
  });

  // ── 列角色 + 團隊過濾 ──
  it('列角色：supervisorRoleId 過濾 → 只回該督導督導的角色（督導看團隊）', async () => {
    const orgId = await newOrg('org-team');
    const supId = await newPractitioner('督導庚', 'p-tsup');
    const w1 = await newPractitioner('照服員A', 'p-t1');
    const w2 = await newPractitioner('照服員B', 'p-t2');
    const other = await newPractitioner('照服員C', 'p-t3');
    const supRole = await submitRole({ practitionerId: supId, organizationId: orgId, category: 'home-service-supervisor' }, 't-sup');
    const supRoleId = supRole.body.resource.id;
    await submitRole({ practitionerId: w1, organizationId: orgId, category: 'care-service', supervisorRoleId: supRoleId }, 't-w1');
    await submitRole({ practitionerId: w2, organizationId: orgId, category: 'care-service', supervisorRoleId: supRoleId }, 't-w2');
    await submitRole({ practitionerId: other, organizationId: orgId, category: 'care-service' }, 't-w3');

    const team = await request(app.getHttpServer())
      .get(`/practitioner-roles?supervisorRoleId=${supRoleId}`).set(auth('user/PractitionerRole.r'));
    expect(team.status).toBe(200);
    expect(team.body.total).toBe(2);
    for (const e of team.body.entries) {
      const ext = e.extension.find((x: { url: string }) => x.url === SUPERVISOR_EXTENSION_URL);
      expect(ext.valueReference.reference).toBe(`PractitionerRole/${supRoleId}`);
    }
  });

  it('列角色：practitionerId 過濾 → 只回該人員的角色', async () => {
    const orgId = await newOrg('org-pf');
    const pid = await newPractitioner('照服員辛', 'p-pf');
    const other = await newPractitioner('照服員壬', 'p-pf2');
    await submitRole({ practitionerId: pid, organizationId: orgId, category: 'care-service' }, 'pf-1');
    await submitRole({ practitionerId: other, organizationId: orgId, category: 'care-service' }, 'pf-2');
    const filtered = await request(app.getHttpServer())
      .get(`/practitioner-roles?practitionerId=${pid}`).set(auth('user/PractitionerRole.r'));
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.entries[0].practitioner.reference).toBe(`Practitioner/${pid}`);
  });
});
