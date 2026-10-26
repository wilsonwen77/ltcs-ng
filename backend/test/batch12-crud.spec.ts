import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * Batch1-2 後端 BFF CRUD 驗收 (worker-b)：機構/人員/角色-督導、個案開案(Patient/EpisodeOfCare/Coverage)、
 * 床位指派。共用優先——標準型別 CRUD 由既有通用 FhirController(/fhir/:resourceType) 代理服務
 * (SmartAuthGuard 租戶 token → scope → 蓋租戶/去敏/patient-scope → 出口租戶 enforce)。本檔驗收該共用層
 * 對 Batch1-2 各型別的 B1/B2/B3 行為；確定性 FakeStore(非 leaky、空種子)。
 */
async function makeApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT)
    .useValue(new FakeFhirStore(false, []))
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const tenantCodes = (body: any): string[] => (body?.meta?.security ?? []).map((s: any) => s.code);

describe('Batch1-2 BFF CRUD (共用 FhirController 代理 + 租戶/去敏/fail-closed)', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await makeApp(); });
  afterAll(async () => app?.close());

  const create = (tok: string, rt: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).post(`/fhir/${rt}`).set(bearer(tok)).send({ resourceType: rt, ...body });
  const read = (tok: string, rt: string, id: string) =>
    request(app.getHttpServer()).get(`/fhir/${rt}/${id}`).set(bearer(tok));
  const search = (tok: string, rt: string) =>
    request(app.getHttpServer()).get(`/fhir/${rt}`).set(bearer(tok));

  // ─────────── B1：機構/人員 CRUD + 租戶隔離 ───────────
  describe('B1 機構/人員 CRUD：建檔+讀回+search 綠、蓋本租戶、跨租戶不可見', () => {
    it('Organization(機構/系統設定) 建→讀→search；蓋本租戶；B 跨租戶讀 → 403', async () => {
      const c = await create(supA(), 'Organization', { name: 'Sunrise LTC' });
      expect([200, 201]).toContain(c.status);
      const id = c.body.id as string;
      expect(id).toBeTruthy();
      expect(tenantCodes(c.body)).toContain(TENANT_A); // 伺服器蓋本租戶

      const r = await read(supA(), 'Organization', id);
      expect(r.status).toBe(200);
      expect(r.body.id).toBe(id);

      const s = await search(supA(), 'Organization');
      expect(s.status).toBe(200);
      expect(s.body.resourceType).toBe('Bundle');

      // 跨租戶 B 讀 A 的 Organization → 403 (出口逐物件 enforce)
      const rb = await read(supB(), 'Organization', id);
      expect(rb.status).toBe(403);
    });

    it('Practitioner(人員) + PractitionerRole(角色/督導) 建檔；角色參照保留(dependency)', async () => {
      const p = await create(supA(), 'Practitioner', { name: [{ family: 'Lin', given: ['Admin'] }] });
      expect([200, 201]).toContain(p.status);
      const role = await create(supA(), 'PractitionerRole', {
        practitioner: { reference: `Practitioner/${p.body.id}` },
        code: [{ coding: [{ system: 'https://ltcs-ng.tw/role', code: 'supervisor' }] }],
      });
      expect([200, 201]).toContain(role.status);
      expect(role.body.practitioner.reference).toBe(`Practitioner/${p.body.id}`); // 參照完整性保留
      expect(JSON.stringify(role.body.code)).toContain('supervisor'); // 角色/督導 code 保留
    });
  });

  // ─────────── B2：個案開案/床位 + CMS 等級 ───────────
  describe('B2 個案開案(Patient/EpisodeOfCare/Coverage)/床位 CRUD；CMS 等級記錄', () => {
    it('Patient 建(姓名保留)→EpisodeOfCare(參照 Patient + CMS 等級)→Coverage(參照 Patient)', async () => {
      const pat = await create(supA(), 'Patient', { name: [{ text: '林小華' }] });
      expect([200, 201]).toContain(pat.status);
      const patId = pat.body.id as string;
      expect(JSON.stringify(pat.body.name)).toContain('林小華'); // 病人姓名保留(照護需求)

      const eoc = await create(supA(), 'EpisodeOfCare', {
        status: 'active',
        patient: { reference: `Patient/${patId}` },
        type: [{ coding: [{ system: 'https://ltcs-ng.tw/cms-level', code: 'CMS-3' }] }],
      });
      expect([200, 201]).toContain(eoc.status);
      expect(eoc.body.patient.reference).toBe(`Patient/${patId}`); // dependency：開案參照病人
      expect(JSON.stringify(eoc.body.type)).toContain('CMS-3'); // CMS 等級記錄(code 保留)

      const cov = await create(supA(), 'Coverage', {
        status: 'active',
        beneficiary: { reference: `Patient/${patId}` },
      });
      expect([200, 201]).toContain(cov.status);
      expect(cov.body.beneficiary.reference).toBe(`Patient/${patId}`);
    });

    it('床位指派(暫用標準型別 Basic 承載，待 worker-g 自訂 profile) 建→讀回', async () => {
      const pat = await create(supA(), 'Patient', { name: [{ text: '王床位' }] });
      const bed = await create(supA(), 'Basic', {
        code: { coding: [{ system: 'https://ltcs-ng.tw/bed-assignment', code: 'bed-assign' }] },
        subject: { reference: `Patient/${pat.body.id}` },
      });
      expect([200, 201]).toContain(bed.status);
      expect(bed.body.subject.reference).toBe(`Patient/${pat.body.id}`);
      const r = await read(supA(), 'Basic', bed.body.id);
      expect(r.status).toBe(200);
    });

    it('Update(U)：建 Organization → PUT 更新 → 讀回為新值', async () => {
      const c = await create(supA(), 'Organization', { name: 'Old Name' });
      const id = c.body.id as string;
      const u = await request(app.getHttpServer())
        .put(`/fhir/Organization/${id}`).set(bearer(supA())).send({ resourceType: 'Organization', id, name: 'New Name' });
      expect([200, 201]).toContain(u.status);
      const r = await read(supA(), 'Organization', id);
      expect(r.status).toBe(200);
      expect(r.body.name).toBe('New Name');
    });

    it('Delete(D)：建 → DELETE(屬本租戶) → 再讀 404；跨租戶 DELETE → 403', async () => {
      const c = await create(supA(), 'Organization', { name: 'ToDelete' });
      const id = c.body.id as string;
      // 跨租戶 B 刪 A 的資源 → 403 (讀先 enforce 擋)
      const db = await request(app.getHttpServer()).delete(`/fhir/Organization/${id}`).set(bearer(supB()));
      expect(db.status).toBe(403);
      // 本租戶 A 刪 → 成功
      const da = await request(app.getHttpServer()).delete(`/fhir/Organization/${id}`).set(bearer(supA()));
      expect([200, 204]).toContain(da.status);
      // 刪除後再讀 → 資源已不存在。FakeStore 對查無回 OperationOutcome(確定性斷死)；
      // 真 HAPI 路徑的 404→NotFound 另由 fhir-client.spec「read 狀態映射」涵蓋。
      const r = await read(supA(), 'Organization', id);
      expect(r.body?.resourceType).toBe('OperationOutcome'); // 嚴格：已非 Organization
      expect(JSON.stringify(r.body)).not.toContain('ToDelete');
    });
  });

  // ─────────── B3：fail-closed + 人員姓名英文亂碼 + allow/deny/dependency ───────────
  describe('B3 fail-closed + 人員姓名英文亂碼 + allow/deny/dependency(故意違規被擋)', () => {
    it('🔴 deny：無 token → 403 (fail-closed)', async () => {
      const r = await request(app.getHttpServer()).post('/fhir/Organization').send({ resourceType: 'Organization' });
      expect(r.status).toBe(403);
      expect(String(r.body.code ?? '')).toMatch(/TOKEN/); // MISSING-TOKEN
    });

    it('🔴 deny：scope 不足(唯讀 user/*.rs) 建檔 → 403 INSUFFICIENT-SCOPE', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await create(ro, 'Organization', { name: 'nope' });
      expect(r.status).toBe(403);
      expect(String(r.body.code ?? '')).toMatch(/SCOPE/); // INSUFFICIENT-SCOPE
    });

    it('🔴 Critical(Codex) deny：POST /fhir/Practitioner 但 body resourceType=Patient (型別不符) → 403', async () => {
      const r = await request(app.getHttpServer())
        .post('/fhir/Practitioner').set(bearer(supA())).send({ resourceType: 'Patient', name: [{ text: '王大明' }] });
      expect(r.status).toBe(403); // 杜絕以錯誤型別繞過人員亂碼
    });

    it('🔴 Critical(Codex) deny：PUT /fhir/Practitioner/:id 但 body resourceType=Patient (型別不符) → 403', async () => {
      const p = await create(supA(), 'Practitioner', { name: [{ family: 'Wu' }] });
      const r = await request(app.getHttpServer())
        .put(`/fhir/Practitioner/${p.body.id}`).set(bearer(supA())).send({ resourceType: 'Patient', id: p.body.id, name: [{ text: '王大明' }] });
      expect(r.status).toBe(403); // PUT 分支亦強制型別一致
    });

    it('🔴 deny：寫入夾帶「他租戶」標籤 → 403 CROSS-TENANT (拒換租戶，fail-closed)', async () => {
      const c = await create(supA(), 'Organization', {
        name: 'spoofed',
        meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] },
      });
      expect(c.status).toBe(403); // 夾帶他租戶 → 拒絕(非默默蓋回)
      expect(String(c.body.code ?? '')).toMatch(/TENANT/); // CROSS-TENANT
    });

    it('🔴 dependency 負向：patient-scope token 寫入「參照他病人」的個案 → 403 CROSS-PATIENT', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/EpisodeOfCare.cruds' } });
      const r = await create(fam, 'EpisodeOfCare', {
        status: 'active',
        patient: { reference: 'Patient/pat-OTHER' }, // 非 launch patient
      });
      expect(r.status).toBe(403);
      expect(String(r.body.code ?? '')).toMatch(/PATIENT/); // CROSS-PATIENT
    });

    it('allow：寫入「無租戶標籤」→ 伺服器蓋本租戶並接受', async () => {
      const c = await create(supA(), 'Organization', { name: 'clean' });
      expect([200, 201]).toContain(c.status);
      expect(tenantCodes(c.body)).toContain(TENANT_A); // 蓋本租戶
      expect(tenantCodes(c.body)).not.toContain(TENANT_B);
    });

    it('🔴 de-id：人員姓名英文亂碼落地，POST 回應與 GET 讀回儲存層皆查無真名', async () => {
      const p = await create(supA(), 'Practitioner', { name: [{ text: '王大明', family: '王', given: ['大明'] }] });
      expect([200, 201]).toContain(p.status);
      const postName = JSON.stringify(p.body.name);
      expect(postName).not.toContain('王大明');
      expect(postName).not.toContain('王');
      expect(postName).not.toContain('大明');
      expect(postName).toMatch(/~[a-z0-9]+/); // keyed 英文亂碼假名
      // GET 讀回儲存層(非只看 POST 回應)：確認真名未落地
      const r = await read(supA(), 'Practitioner', p.body.id);
      expect(r.status).toBe(200);
      const storedName = JSON.stringify(r.body.name);
      expect(storedName).not.toContain('王大明');
      expect(storedName).not.toContain('王');
      expect(storedName).not.toContain('大明');
    });

    it('allow：人員姓名亂碼穩定(同名→同假名，供去識別後比對)', async () => {
      const p1 = await create(supA(), 'Practitioner', { name: [{ family: 'Chen' }] });
      const p2 = await create(supA(), 'Practitioner', { name: [{ family: 'Chen' }] });
      expect(p1.body.name[0].family).toBe(p2.body.name[0].family);
      expect(p1.body.name[0].family).not.toBe('Chen');
    });

    it('dependency：病人姓名「保留」不受人員亂碼規則影響(型別閘控正確)', async () => {
      const pat = await create(supA(), 'Patient', { name: [{ text: '林小華', family: '林' }] });
      expect(JSON.stringify(pat.body.name)).toContain('林小華');
      expect(pat.body.name[0].family).toBe('林');
    });
  });
});
