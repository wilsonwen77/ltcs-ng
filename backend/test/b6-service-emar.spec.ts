import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { AuthzCode } from '../src/common/authz-error';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * Batch6 服務紀錄/eMAR 後端驗收 (worker-b)：Procedure/Observation/DocumentReference(服務/活動/每日紀錄)、
 * NutritionOrder/MedicationRequest/MedicationAdministration(伙食/藥品給藥記錄) CRUD。
 * 共用優先——六型別皆標準 FHIR，CRUD 由既有通用 FhirController(/fhir/:resourceType) 代理
 * (租戶 token→scope→蓋租戶/去敏/patient-scope→出口 enforce)，未另建端點、無新 src。確定性 FakeFhirStore。
 * 綁定：subject/patient=Patient(個案)、performer/author/requester/orderer=Practitioner(人員)、basedOn=CarePlan。
 * 🔴 去敏分層(控制中心裁定 + 既有 deid.spec 權威)：
 *   - 人員(Practitioner/PractitionerRole)結構化 HumanName(含 prefix/suffix)與指向人員 Reference.display → 英碼;
 *   - 自由文字(text/display/note…)內「deny-list 名單姓名」仍抹(不分病人/人員，既有權威);Patient 結構化 name 保留;
 *   - **藥品劑量/臨床值(500mg、120/72、valueQuantity)保留**(PII 樣式僅抓身分證/電話/email，不碰臨床值)。
 * 殘留(型別驅動線,控制中心已裁)：display-only(無 type/reference) 人員 Reference 之姓名需 StructureDefinition 才能判型→遮,暫 deny-list。
 */
async function makeApp(): Promise<{ app: INestApplication; store: FakeFhirStore }> {
  const store = new FakeFhirStore(false, []);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return { app, store };
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const tenantCodes = (b: any): string[] => (b?.meta?.security ?? []).map((s: any) => s.code);
const PSEUDONYM = /^~[a-z0-9]+$/;

describe('Batch6 服務紀錄/eMAR CRUD (共用 FhirController 代理)', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  beforeAll(async () => { ({ app, store } = await makeApp()); });
  afterAll(async () => app?.close());

  const create = (tok: string, rt: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).post(`/fhir/${rt}`).set(bearer(tok)).send({ resourceType: rt, ...body });
  const read = (tok: string, rt: string, id: string) =>
    request(app.getHttpServer()).get(`/fhir/${rt}/${id}`).set(bearer(tok));
  const search = (tok: string, rt: string, qs = '') =>
    request(app.getHttpServer()).get(`/fhir/${rt}${qs}`).set(bearer(tok));
  const put = (tok: string, rt: string, id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).put(`/fhir/${rt}/${id}`).set(bearer(tok)).send({ resourceType: rt, id, ...body });
  const del = (tok: string, rt: string, id: string) =>
    request(app.getHttpServer()).delete(`/fhir/${rt}/${id}`).set(bearer(tok));

  // ── BB6-1：六型別完整 CRUD + 綁個案/人員/計畫 + 租戶隔離 ──
  describe('BB6-1 Procedure/Observation/DocumentReference/NutritionOrder/MedicationRequest/MedicationAdministration 完整 CRUD', () => {
    const TYPES = [
      { rt: 'Procedure', body: { status: 'completed', subject: { reference: 'Patient/pat-A1' }, performer: [{ actor: { reference: 'Practitioner/prac-1' } }], basedOn: [{ reference: 'CarePlan/cp-1' }] }, upd: { key: 'status', val: 'entered-in-error' } },
      { rt: 'Observation', body: { status: 'final', code: { text: '血壓' }, subject: { reference: 'Patient/pat-A1' }, performer: [{ reference: 'Practitioner/prac-1' }], valueQuantity: { value: 120, unit: 'mmHg' } }, upd: { key: 'status', val: 'amended' } },
      { rt: 'DocumentReference', body: { status: 'current', subject: { reference: 'Patient/pat-A1' }, author: [{ reference: 'Practitioner/prac-1' }], content: [{ attachment: { title: '每日紀錄' } }] }, upd: { key: 'status', val: 'superseded' } },
      { rt: 'NutritionOrder', body: { status: 'active', intent: 'order', dateTime: '2026-11-01T07:00:00Z', patient: { reference: 'Patient/pat-A1' }, orderer: { reference: 'Practitioner/prac-1' }, oralDiet: { type: [{ text: '軟質飲食' }] } }, upd: { key: 'status', val: 'completed' } },
      { rt: 'MedicationRequest', body: { status: 'active', intent: 'order', subject: { reference: 'Patient/pat-A1' }, requester: { reference: 'Practitioner/prac-1' }, medicationCodeableConcept: { text: '降血壓藥' }, dosageInstruction: [{ text: '每日一次 500mg', doseAndRate: [{ doseQuantity: { value: 500, unit: 'mg' } }] }] }, upd: { key: 'status', val: 'completed' } },
      { rt: 'MedicationAdministration', body: { status: 'completed', medicationCodeableConcept: { text: '降血壓藥' }, subject: { reference: 'Patient/pat-A1' }, performer: [{ actor: { reference: 'Practitioner/prac-1' } }], dosage: { dose: { value: 500, unit: 'mg' } }, effectiveDateTime: '2026-11-01T08:00:00Z' }, upd: { key: 'status', val: 'entered-in-error' } },
    ];

    it.each(TYPES)('$rt：建→讀→查得到→更新→刪→查無；蓋本租戶；跨租戶 B 讀→403', async ({ rt, body, upd }) => {
      const c = await create(supA(), rt, body);
      expect([200, 201]).toContain(c.status);
      const id = c.body.id as string;
      expect(tenantCodes(c.body)).toContain(TENANT_A);
      expect((await read(supA(), rt, id)).status).toBe(200);
      const s = await search(supA(), rt);
      expect(s.body.resourceType).toBe('Bundle');
      expect((s.body.entry ?? []).map((e: any) => e.resource?.id)).toContain(id);
      const u = await put(supA(), rt, id, { ...body, [upd.key]: upd.val });
      expect([200, 201]).toContain(u.status);
      expect((((await read(supA(), rt, id)).body) as any)[upd.key]).toBe(upd.val);
      const rb = await read(supB(), rt, id);
      expect(rb.status).toBe(403);
      expect(rb.body.code).toBe(AuthzCode.CROSS_TENANT);
      const d = await del(supA(), rt, id);
      expect([200, 204]).toContain(d.status);
      expect((await read(supA(), rt, id)).body?.resourceType).toBe('OperationOutcome');
    });

    it('綁定參照保留：Procedure.basedOn=CarePlan/performer=Practitioner、MedReq.subject=Patient/requester=Practitioner', async () => {
      const proc = await create(supA(), 'Procedure', { status: 'completed', subject: { reference: 'Patient/pat-A1' }, performer: [{ actor: { reference: 'Practitioner/prac-1' } }], basedOn: [{ reference: 'CarePlan/cp-1' }] });
      expect(JSON.stringify(proc.body.basedOn)).toContain('CarePlan/cp-1'); // 綁計畫
      expect(JSON.stringify(proc.body.performer)).toContain('Practitioner/prac-1'); // 綁人員
      const mr = await create(supA(), 'MedicationRequest', { status: 'active', intent: 'order', subject: { reference: 'Patient/pat-A1' }, requester: { reference: 'Practitioner/prac-1' }, medicationCodeableConcept: { text: '藥' } });
      expect(mr.body.subject.reference).toBe('Patient/pat-A1'); // 綁個案
      expect(mr.body.requester.reference).toBe('Practitioner/prac-1'); // 綁人員
    });
  });

  // ── BB6-2：fail-closed + 去敏(只遮姓名、劑量臨床值保留) + allow/deny/dependency ──
  describe('BB6-2 fail-closed + 去敏(劑量保留) + allow/deny/dependency(故意違規被擋)', () => {
    it('🔴 deny：無 token → 403 MISSING-TOKEN', async () => {
      const r = await request(app.getHttpServer()).post('/fhir/MedicationAdministration').send({ resourceType: 'MedicationAdministration', status: 'completed' });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.MISSING_TOKEN);
    });

    it('🔴 deny：scope 不足(唯讀) 建 Procedure → 403 INSUFFICIENT-SCOPE', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await create(ro, 'Procedure', { status: 'completed', subject: { reference: 'Patient/pat-A1' } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.INSUFFICIENT_SCOPE);
    });

    it('🔴 deny：寫入夾帶他租戶標籤 → 403 CROSS-TENANT；儲存層零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), 'MedicationAdministration', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' }, medicationCodeableConcept: { text: '藥' },
        meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] },
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_TENANT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 dependency 負向：patient-scope MedicationRequest.subject=他病人 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationRequest.cruds' } });
      const r = await create(fam, 'MedicationRequest', { status: 'active', intent: 'order', subject: { reference: 'Patient/pat-OTHER' }, medicationCodeableConcept: { text: '藥' } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('allow：patient-scope MedicationRequest 綁本 launch patient → 放行', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationRequest.cruds' } });
      const r = await create(fam, 'MedicationRequest', { status: 'active', intent: 'order', subject: { reference: 'Patient/pat-A1' }, medicationCodeableConcept: { text: '藥' } });
      expect([200, 201]).toContain(r.status);
    });

    it('🔴 去敏分層：eMAR 劑量/臨床值「保留」、人員姓名「英碼」、自由文字 PII 抹除', async () => {
      const ma: any = {
        resourceType: 'MedicationAdministration', status: 'completed',
        medicationCodeableConcept: { text: '降血壓藥 Amlodipine' },
        subject: { reference: 'Patient/pat-A1' },
        dosage: { dose: { value: 500, unit: 'mg' }, text: '口服 500mg，血壓 120/72' },
        note: [{ text: '家屬電話 0912345678' }],
        contained: [{ resourceType: 'Practitioner', id: 'p1', name: [{ text: '王大明', family: '王' }] }],
        performer: [{ actor: { reference: '#p1' } }],
      };
      const c = await create(supA(), 'MedicationAdministration', ma);
      expect([200, 201]).toContain(c.status);
      // 🔴 臨床值保留(不誤遮)
      expect(c.body.dosage.dose.value).toBe(500);
      expect(c.body.dosage.dose.unit).toBe('mg');
      expect(JSON.stringify(c.body.dosage)).toContain('500mg');
      expect(JSON.stringify(c.body.dosage)).toContain('120/72');
      // 人員姓名英碼
      const prac = c.body.contained.find((x: any) => x.resourceType === 'Practitioner');
      expect(String(prac.name[0].family)).toMatch(/^~[a-z0-9]+/);
      expect(JSON.stringify(prac.name)).not.toContain('王大明');
      // 自由文字 PII(電話) 抹除、劑量不受影響
      expect(JSON.stringify(c.body.note)).not.toContain('0912345678');
    });

    it('allow：Observation 生理測量臨床值(120/72、valueQuantity) 保留', async () => {
      const obs = await create(supA(), 'Observation', {
        status: 'final', code: { text: '血壓' }, subject: { reference: 'Patient/pat-A1' },
        valueQuantity: { value: 120, unit: 'mmHg' }, note: [{ text: '血壓 120/72 穩定' }],
      });
      expect([200, 201]).toContain(obs.status);
      expect(obs.body.valueQuantity.value).toBe(120);
      expect(JSON.stringify(obs.body.note)).toContain('120/72'); // 臨床值保留
    });

    it('🔴 de-id：Procedure.performer(人員)display 英碼；病人 display(名單外)保留', async () => {
      const proc = await create(supA(), 'Procedure', {
        status: 'completed',
        subject: { reference: 'Patient/pat-A1', display: '林小華' },
        performer: [{ actor: { reference: 'Practitioner/prac-1', display: 'Alice Smith' } }],
      });
      expect([200, 201]).toContain(proc.status);
      expect(proc.body.subject.display).toBe('林小華'); // 病人 display 名單外保留
      const disp = proc.body.performer[0].actor.display as string;
      expect(disp).not.toContain('Alice Smith');
      expect(disp).toMatch(PSEUDONYM); // 員工 display 英碼
    });

    it('🔴 Critical(Codex b6)：patient-scope 主體 subject=Group/他人 + 誘餌 Patient/launch → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationAdministration.cruds' } });
      const r = await create(fam, 'MedicationAdministration', {
        status: 'completed', medicationCodeableConcept: { text: '藥' },
        subject: { reference: 'Group/g1' }, // 主體非本人(可能含他病人)
        supportingInformation: [{ reference: 'Patient/pat-A1' }], // 誘餌：以他處 launch 參照企圖矇混
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled(); // 主體欄位綁定檢查擋下、零落地
      spy.mockRestore();
    });

    it('🔴 Critical(Codex b6 變形)：patient-scope 巢狀/contained 資源主體 subject=Group → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationRequest.cruds' } });
      const r = await create(fam, 'MedicationRequest', {
        status: 'active', intent: 'order', subject: { reference: 'Patient/pat-A1' }, medicationCodeableConcept: { text: '藥' },
        contained: [{ resourceType: 'MedicationAdministration', id: 'ma1', status: 'completed', subject: { reference: 'Group/g1' } }], // 巢狀主體非本人
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 Critical(Codex b6 變形)：patient-scope 陣列型主體 subject=[Group/g1]+誘餌 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Contract.cruds' } });
      const r = await create(fam, 'Contract', {
        status: 'executed',
        subject: [{ reference: 'Group/g1' }], // FHIR Contract.subject 0..*；陣列主體非本人
        supportingInfo: [{ reference: 'Patient/pat-A1' }], // 誘餌
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 Critical(Codex b6 變形)：patient-scope OperationOutcome 外殼內 contained 主體=Group → 403；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/OperationOutcome.cruds' } });
      const r = await create(fam, 'OperationOutcome', {
        issue: [{ severity: 'information', code: 'informational' }],
        contained: [{ resourceType: 'MedicationRequest', id: 'mr1', status: 'active', intent: 'order', subject: { reference: 'Group/g1' } }],
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 Major(Codex b6)：員工 HumanName prefix/suffix 夾帶姓名 → 一律英碼', async () => {
      const ma: any = {
        resourceType: 'MedicationAdministration', status: 'completed', medicationCodeableConcept: { text: '藥' },
        subject: { reference: 'Patient/pat-A1' },
        contained: [{ resourceType: 'Practitioner', id: 'p1', name: [{ prefix: ['Dr Alice'], suffix: ['王大明 RN'] }] }],
        performer: [{ actor: { reference: '#p1' } }],
      };
      const c = await create(supA(), 'MedicationAdministration', ma);
      expect([200, 201]).toContain(c.status);
      const prac = c.body.contained.find((x: any) => x.resourceType === 'Practitioner');
      expect(JSON.stringify(prac.name)).not.toContain('Alice'); // prefix 內姓名英碼
      expect(JSON.stringify(prac.name)).not.toContain('王大明'); // suffix 內姓名英碼
      expect(String(prac.name[0].prefix[0])).toMatch(PSEUDONYM);
      expect(String(prac.name[0].suffix[0])).toMatch(PSEUDONYM);
    });
  });
});
