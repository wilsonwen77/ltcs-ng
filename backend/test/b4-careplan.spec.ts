import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { AuthzCode } from '../src/common/authz-error';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * Batch4 照護計畫後端驗收 (worker-b)：CarePlan/CareTeam/Goal/Task CRUD。
 * 共用優先——四型別皆標準 FHIR，CRUD 由既有通用 FhirController(/fhir/:resourceType) 代理
 * (租戶 token→scope→蓋租戶/去敏/patient-scope→出口 enforce)，未另建端點、無新 src。確定性 FakeFhirStore。
 * 綁個案＝subject/for=Patient(個案住民)；綁團隊＝CareTeam.participant.member / Task.owner=Practitioner。
 * 去敏規格(與既有 deid.spec 權威一致)：Patient 結構化 name 保留；任何自由文字(含 display)仍過 deny-list/PII；
 *   指向「人員(Practitioner/PractitionerRole)」的 Reference.display=員工姓名 → 一律英碼(名單外真名亦擋)。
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
const PSEUDONYM = /^~[a-z0-9]+$/; // keyed 英碼假名完整形(前綴 ~ + base36)；$ 錨點杜絕 `~xxx真名` 尾綴假綠

describe('Batch4 照護計畫 CRUD (共用 FhirController 代理)', () => {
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

  // ── BB4-1：四型別「完整」CRUD(建/讀/查到/更新/刪) + 綁個案/團隊 + 租戶隔離 ──
  describe('BB4-1 CarePlan/CareTeam/Goal/Task 完整 CRUD 綁個案；租戶隔離', () => {
    const TYPES = [
      { rt: 'CarePlan', body: { status: 'active', intent: 'plan', subject: { reference: 'Patient/pat-A1' }, title: '照護計畫' }, upd: { key: 'status', val: 'completed' } },
      { rt: 'CareTeam', body: { status: 'active', subject: { reference: 'Patient/pat-A1' }, participant: [{ member: { reference: 'Practitioner/prac-1' } }] }, upd: { key: 'status', val: 'inactive' } },
      { rt: 'Goal', body: { lifecycleStatus: 'active', subject: { reference: 'Patient/pat-A1' }, description: { text: '維持行動能力' } }, upd: { key: 'lifecycleStatus', val: 'completed' } },
      { rt: 'Task', body: { status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' }, owner: { reference: 'Practitioner/prac-1' } }, upd: { key: 'status', val: 'completed' } },
    ];

    it.each(TYPES)('$rt：建→讀→查得到→更新→刪→查無；蓋本租戶；跨租戶 B 讀→403', async ({ rt, body, upd }) => {
      // create
      const c = await create(supA(), rt, body);
      expect([200, 201]).toContain(c.status);
      const id = c.body.id as string;
      expect(tenantCodes(c.body)).toContain(TENANT_A); // 蓋本租戶
      // read
      expect((await read(supA(), rt, id)).status).toBe(200);
      // search：證明「剛建的那筆」確實查得到(非只回 Bundle)
      const s = await search(supA(), rt);
      expect(s.body.resourceType).toBe('Bundle');
      const ids = (s.body.entry ?? []).map((e: any) => e.resource?.id);
      expect(ids).toContain(id);
      // update
      const u = await put(supA(), rt, id, { ...body, [upd.key]: upd.val });
      expect([200, 201]).toContain(u.status);
      const after = await read(supA(), rt, id);
      expect((after.body as any)[upd.key]).toBe(upd.val); // 更新生效
      // 跨租戶 B 讀 → 403 (原生 partition 不可見)
      expect((await read(supB(), rt, id)).status).toBe(403);
      // delete → 查無(FakeStore 確定性回 OperationOutcome；真 404/410 由 itHapi 驗)
      const d = await del(supA(), rt, id);
      expect([200, 204]).toContain(d.status);
      expect((await read(supA(), rt, id)).body?.resourceType).toBe('OperationOutcome');
    });

    it('綁個案/團隊參照保留：CareTeam.participant.member=Practitioner、Task.for=Patient/owner=Practitioner', async () => {
      const ct = await create(supA(), 'CareTeam', { status: 'active', subject: { reference: 'Patient/pat-A1' }, participant: [{ member: { reference: 'Practitioner/prac-1' } }] });
      expect(JSON.stringify(ct.body.participant)).toContain('Practitioner/prac-1'); // 綁團隊(參照保留)
      const task = await create(supA(), 'Task', { status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' }, owner: { reference: 'Practitioner/prac-1' } });
      expect(task.body.for.reference).toBe('Patient/pat-A1'); // 綁個案
      expect(task.body.owner.reference).toBe('Practitioner/prac-1'); // 綁負責人
    });
  });

  // ── BB4-2：fail-closed + 去敏 + allow/deny/dependency ──
  describe('BB4-2 fail-closed + 去敏 + allow/deny/dependency(故意違規被擋)', () => {
    it('🔴 deny：無 token → 403', async () => {
      const r = await request(app.getHttpServer()).post('/fhir/CarePlan').send({ resourceType: 'CarePlan', status: 'active', intent: 'plan' });
      expect(r.status).toBe(403);
    });

    it('🔴 deny：scope 不足(唯讀) 建 CarePlan → 403 精確碼 INSUFFICIENT-SCOPE', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await create(ro, 'CarePlan', { status: 'active', intent: 'plan', subject: { reference: 'Patient/pat-A1' } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.INSUFFICIENT_SCOPE);
    });

    it('🔴 deny：寫入夾帶他租戶標籤 → 403 精確碼 CROSS-TENANT；且儲存層零落地(create 未被呼叫)', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), 'CarePlan', {
        status: 'active', intent: 'plan', subject: { reference: 'Patient/pat-A1' },
        meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] },
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_TENANT);
      expect(spy).not.toHaveBeenCalled(); // 🔴 QF-08 硬證：違規「寫入前」即擋，零副作用
      spy.mockRestore();
    });

    it('🔴 dependency 負向：patient-scope token CarePlan.subject=他病人 → 403 精確碼 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/CarePlan.cruds' } });
      const r = await create(fam, 'CarePlan', { status: 'active', intent: 'plan', subject: { reference: 'Patient/pat-OTHER' } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled(); // 🔴 零落地
      spy.mockRestore();
    });

    it('allow：patient-scope token CarePlan 綁本 launch patient → 放行', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/CarePlan.cruds' } });
      const r = await create(fam, 'CarePlan', { status: 'active', intent: 'plan', subject: { reference: 'Patient/pat-A1' } });
      expect([200, 201]).toContain(r.status);
    });

    it('🔴 de-id：CareTeam contained 人員姓名英碼；contained #ref 之 member.display(員工名) 亦英碼；PII 抹除', async () => {
      const ct: any = {
        resourceType: 'CareTeam', status: 'active', subject: { reference: 'Patient/pat-A1' },
        note: [{ text: '聯絡 0912345678' }],
        contained: [{ resourceType: 'Practitioner', id: 'p1', name: [{ text: '王大明', family: '王' }] }],
        participant: [{ member: { reference: '#p1', display: 'Carol Lee' } }], // contained #id + display
      };
      const c = await create(supA(), 'CareTeam', ct);
      expect([200, 201]).toContain(c.status);
      expect(JSON.stringify(c.body.note)).not.toContain('0912345678'); // PII 抹除
      const prac = c.body.contained.find((x: any) => x.resourceType === 'Practitioner');
      expect(String(prac.name[0].family)).toMatch(/^~[a-z0-9]+/); // 人員姓名英碼
      expect(JSON.stringify(prac.name)).not.toContain('王大明');
      const disp = c.body.participant[0].member.display as string; // contained #id → staff → display 英碼
      expect(disp).not.toContain('Carol Lee');
      expect(disp).toMatch(PSEUDONYM);
    });

    it('🔴 de-id(Codex b4 補洞)：指向人員的 Reference.display(名單外員工姓名) → 完整英碼；Task.owner.display 同', async () => {
      const ct = await create(supA(), 'CareTeam', {
        status: 'active', subject: { reference: 'Patient/pat-A1' },
        participant: [{ member: { reference: 'Practitioner/prac-1', display: 'Alice Smith' } }],
      });
      expect([200, 201]).toContain(ct.status);
      const disp = ct.body.participant[0].member.display as string;
      expect(disp).not.toContain('Alice Smith'); // 員工明碼不得落地(含尾綴)
      expect(disp).toMatch(PSEUDONYM); // 僅英碼、無殘留真名
      expect(ct.body.participant[0].member.reference).toBe('Practitioner/prac-1'); // 參照完整性保留

      const task = await create(supA(), 'Task', {
        status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' },
        owner: { reference: 'Practitioner/prac-1', display: 'Bob Jones' },
      });
      expect([200, 201]).toContain(task.status);
      const od = task.body.owner.display as string;
      expect(od).not.toContain('Bob Jones');
      expect(od).toMatch(PSEUDONYM);
    });

    it('allow：Patient 結構化 name 保留；指向病人的 display(名單外姓名)保留——(名單內姓名仍由 deny-list 抹除，見 deid.spec 權威)', async () => {
      const cp = await create(supA(), 'CarePlan', {
        status: 'active', intent: 'plan',
        subject: { reference: 'Patient/pat-A1', display: '林小華' }, // 名單外 → 保留
        contained: [{ resourceType: 'Patient', id: 'px', name: [{ text: '陳美玲' }] }], // Patient 結構化 name → 保留
      });
      expect([200, 201]).toContain(cp.status);
      expect(cp.body.subject.display).toBe('林小華'); // 名單外病人 display 保留(非普遍保證)
      expect(JSON.stringify(cp.body.contained)).toContain('陳美玲'); // Patient 結構化姓名保留(照護需求)
    });
  });
});
