import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { AuthzCode } from '../src/common/authz-error';
import { UNSAFE_REFERENCE_CODE } from '../src/fhir/reference-validation';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * Batch5 排班/派工/交班後端驗收 (worker-b)：Schedule/Slot/Appointment(排班)、Task(派工)、Communication(交班) CRUD。
 * 共用優先——五型別皆標準 FHIR，CRUD 由既有通用 FhirController(/fhir/:resourceType) 代理
 * (租戶 token→scope→蓋租戶/去敏/patient-scope→出口 enforce)，未另建端點、無新 src。確定性 FakeFhirStore。
 * 綁個案＝Appointment.participant.actor=Patient / Task.for=Patient / Communication.subject=Patient；
 * 綁人員＝*.actor/owner/recipient=Practitioner；綁計畫＝Task.basedOn=CarePlan。
 * 去敏(與 deid.spec/Batch4 權威一致)：指向人員的 Reference.display=員工姓名→一律英碼(名單外真名亦擋)；
 *   Patient 結構化 name 保留；任何自由文字(含 Communication.payload.contentString)過 deny-list/PII。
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
const PSEUDONYM = /^~[a-z0-9]+$/; // keyed 英碼假名完整形；$ 錨點杜絕 `~xxx真名` 尾綴假綠

describe('Batch5 排班/派工/交班 CRUD (共用 FhirController 代理)', () => {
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

  // ── BB5-1：五型別「完整」CRUD(建/讀/查到/更新/刪) + 綁個案/人員/計畫 + 租戶隔離 ──
  describe('BB5-1 Schedule/Slot/Appointment/Task/Communication 完整 CRUD；租戶隔離', () => {
    const TYPES = [
      { rt: 'Schedule', body: { active: true, actor: [{ reference: 'Practitioner/prac-1' }] }, upd: { key: 'active', val: false } },
      { rt: 'Slot', body: { status: 'free', schedule: { reference: 'Schedule/sch-1' }, start: '2026-11-01T09:00:00Z', end: '2026-11-01T10:00:00Z' }, upd: { key: 'status', val: 'busy' } },
      { rt: 'Appointment', body: { status: 'booked', participant: [{ actor: { reference: 'Patient/pat-A1' }, status: 'accepted' }, { actor: { reference: 'Practitioner/prac-1' }, status: 'accepted' }] }, upd: { key: 'status', val: 'fulfilled' } },
      { rt: 'Task', body: { status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' }, owner: { reference: 'Practitioner/prac-1' }, basedOn: [{ reference: 'CarePlan/cp-1' }] }, upd: { key: 'status', val: 'completed' } },
      { rt: 'Communication', body: { status: 'completed', subject: { reference: 'Patient/pat-A1' }, sender: { reference: 'Practitioner/prac-1' }, payload: [{ contentString: '交班：生命徵象穩定' }] }, upd: { key: 'status', val: 'in-progress' } },
    ];

    it.each(TYPES)('$rt：建→讀→查得到→更新→刪→查無；蓋本租戶；跨租戶 B 讀→403', async ({ rt, body, upd }) => {
      const c = await create(supA(), rt, body);
      expect([200, 201]).toContain(c.status);
      const id = c.body.id as string;
      expect(tenantCodes(c.body)).toContain(TENANT_A); // 蓋本租戶
      expect((await read(supA(), rt, id)).status).toBe(200);
      const s = await search(supA(), rt);
      expect(s.body.resourceType).toBe('Bundle');
      const ids = (s.body.entry ?? []).map((e: any) => e.resource?.id);
      expect(ids).toContain(id); // 查得到剛建那筆
      const u = await put(supA(), rt, id, { ...body, [upd.key]: upd.val });
      expect([200, 201]).toContain(u.status);
      expect((((await read(supA(), rt, id)).body) as any)[upd.key]).toBe(upd.val); // 更新生效
      const rb = await read(supB(), rt, id);
      expect(rb.status).toBe(403); // 跨租戶不可見
      expect(rb.body.code).toBe(AuthzCode.CROSS_TENANT); // 精確碼
      const d = await del(supA(), rt, id);
      expect([200, 204]).toContain(d.status);
      expect((await read(supA(), rt, id)).body?.resourceType).toBe('OperationOutcome'); // 刪後查無
    });

    it('綁定參照保留：Appointment.participant(個案+人員)、Task.basedOn=CarePlan、Communication.subject/sender', async () => {
      const appt = await create(supA(), 'Appointment', { status: 'booked', participant: [{ actor: { reference: 'Patient/pat-A1' }, status: 'accepted' }, { actor: { reference: 'Practitioner/prac-1' }, status: 'accepted' }] });
      const j = JSON.stringify(appt.body.participant);
      expect(j).toContain('Patient/pat-A1'); // 綁個案
      expect(j).toContain('Practitioner/prac-1'); // 綁人員
      const task = await create(supA(), 'Task', { status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' }, owner: { reference: 'Practitioner/prac-1' }, basedOn: [{ reference: 'CarePlan/cp-1' }] });
      expect(JSON.stringify(task.body.basedOn)).toContain('CarePlan/cp-1'); // 派工綁照護計畫
      const com = await create(supA(), 'Communication', { status: 'completed', subject: { reference: 'Patient/pat-A1' }, sender: { reference: 'Practitioner/prac-1' }, payload: [{ contentString: '交班內容' }] });
      expect(com.body.subject.reference).toBe('Patient/pat-A1'); // 交班綁個案
      expect(com.body.sender.reference).toBe('Practitioner/prac-1'); // 交班綁人員
    });
  });

  // ── BB5-2：fail-closed + 去敏 + allow/deny/dependency ──
  describe('BB5-2 fail-closed + 去敏 + allow/deny/dependency(故意違規被擋)', () => {
    it('🔴 deny：無 token → 403', async () => {
      const r = await request(app.getHttpServer()).post('/fhir/Appointment').send({ resourceType: 'Appointment', status: 'booked' });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.MISSING_TOKEN); // 精確碼
    });

    it('🔴 deny：scope 不足(唯讀) 建 Appointment → 403 精確碼 INSUFFICIENT-SCOPE', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await create(ro, 'Appointment', { status: 'booked', participant: [{ actor: { reference: 'Patient/pat-A1' }, status: 'accepted' }] });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.INSUFFICIENT_SCOPE);
    });

    it('🔴 deny：寫入夾帶他租戶標籤 → 403 精確碼 CROSS-TENANT；儲存層零落地(create 未被呼叫)', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), 'Communication', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' }, payload: [{ contentString: '交班' }],
        meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] },
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_TENANT);
      expect(spy).not.toHaveBeenCalled(); // 🔴 QF-08 硬證：違規「寫入前」即擋，零副作用
      spy.mockRestore();
    });

    it('🔴 dependency 負向：patient-scope token Appointment.participant.actor=他病人 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Appointment.cruds' } });
      const r = await create(fam, 'Appointment', { status: 'booked', participant: [{ actor: { reference: 'Patient/pat-OTHER' }, status: 'accepted' }] });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled(); // 🔴 零落地(巢狀 participant.actor 亦被遞迴攔)
      spy.mockRestore();
    });

    it('allow：patient-scope token Appointment 綁本 launch patient → 放行', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Appointment.cruds' } });
      const r = await create(fam, 'Appointment', { status: 'booked', participant: [{ actor: { reference: 'Patient/pat-A1' }, status: 'accepted' }] });
      expect([200, 201]).toContain(r.status);
    });

    it('🔴 de-id：交班 Communication.payload PII 抹除；Appointment.participant.actor(人員)display 英碼', async () => {
      const com = await create(supA(), 'Communication', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' },
        payload: [{ contentString: '交班：家屬電話 0912345678 請回撥' }],
      });
      expect([200, 201]).toContain(com.status);
      expect(JSON.stringify(com.body.payload)).not.toContain('0912345678'); // PII 抹除

      const appt = await create(supA(), 'Appointment', {
        status: 'booked',
        participant: [
          { actor: { reference: 'Patient/pat-A1', display: '林小華' }, status: 'accepted' }, // 病人 display(名單外)保留
          { actor: { reference: 'Practitioner/prac-1', display: 'Alice Smith' }, status: 'accepted' }, // 員工 display 英碼
        ],
      });
      expect([200, 201]).toContain(appt.status);
      const pts = appt.body.participant as any[];
      const staff = pts.find((p) => String(p.actor.reference).startsWith('Practitioner/'));
      const pat = pts.find((p) => String(p.actor.reference).startsWith('Patient/'));
      expect(String(staff.actor.display)).not.toContain('Alice Smith');
      expect(String(staff.actor.display)).toMatch(PSEUDONYM); // 員工姓名英碼
      expect(pat.actor.display).toBe('林小華'); // 病人 display 名單外保留
    });

    it('🔴 de-id：Task.owner(人員)display 英碼；contained Practitioner 姓名英碼', async () => {
      const task = await create(supA(), 'Task', {
        status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' },
        owner: { reference: 'Practitioner/prac-1', display: 'Bob Jones' },
        contained: [{ resourceType: 'Practitioner', id: 'p1', name: [{ text: '王大明', family: '王' }] }],
        requester: { reference: '#p1', display: 'Carol Lee' },
      });
      expect([200, 201]).toContain(task.status);
      expect(String(task.body.owner.display)).not.toContain('Bob Jones');
      expect(String(task.body.owner.display)).toMatch(PSEUDONYM);
      const prac = task.body.contained.find((x: any) => x.resourceType === 'Practitioner');
      expect(JSON.stringify(prac.name)).not.toContain('王大明');
      expect(String(prac.name[0].family)).toMatch(PSEUDONYM);
      expect(String(task.body.requester.display)).not.toContain('Carol Lee'); // contained #id→staff→display 英碼
      expect(String(task.body.requester.display)).toMatch(PSEUDONYM);
    });
  });

  // ── BB5-2 進階：logical/contained 參照 fail-closed (Codex b5 Critical/Major 回歸) ──
  describe('BB5-2+ logical/contained 參照 fail-closed (跨病人繞過、員工去敏繞過)', () => {
    const fam = () => mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Appointment.cruds' } });

    it('🔴 Critical：patient-scope 以 logical Reference(type:Patient+identifier) 夾帶他病人 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(fam(), 'Appointment', {
        status: 'booked',
        participant: [
          { actor: { reference: 'Patient/pat-A1' }, status: 'accepted' },
          { actor: { type: 'Patient', identifier: { system: 'urn:mrn', value: 'pat-OTHER' }, display: 'Other' }, status: 'accepted' },
        ],
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 Critical：patient-scope 以 contained Patient(+#ref) 夾帶他病人 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(fam(), 'Appointment', {
        status: 'booked',
        contained: [{ resourceType: 'Patient', id: 'p2', name: [{ text: '他人' }] }],
        participant: [
          { actor: { reference: 'Patient/pat-A1' }, status: 'accepted' },
          { actor: { reference: '#p2' }, status: 'accepted' },
        ],
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('allow：patient-scope 僅 literal 綁本 launch patient(無夾帶) → 放行(未誤殺)', async () => {
      const r = await create(fam(), 'Appointment', { status: 'booked', participant: [{ actor: { reference: 'Patient/pat-A1' }, status: 'accepted' }] });
      expect([200, 201]).toContain(r.status);
    });

    it('🔴 Major：員工 logical Reference(type:Practitioner+identifier) 之 display → 英碼(非 deny-list 名)', async () => {
      const r = await create(supA(), 'Communication', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' },
        sender: { type: 'Practitioner', identifier: { system: 'urn:staff', value: 's1' }, display: 'Alice Smith' },
        payload: [{ contentString: '交班' }],
      });
      expect([200, 201]).toContain(r.status);
      expect(String(r.body.sender.display)).not.toContain('Alice Smith');
      expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
    });

    it('🔴 Major：員工版本化 Reference(Practitioner/x/_history/n) 之 display → 英碼', async () => {
      const r = await create(supA(), 'Task', {
        status: 'requested', intent: 'order', for: { reference: 'Patient/pat-A1' },
        owner: { reference: 'Practitioner/prac-1/_history/3', display: 'Bob Jones' },
      });
      expect([200, 201]).toContain(r.status);
      expect(String(r.body.owner.display)).not.toContain('Bob Jones');
      expect(String(r.body.owner.display)).toMatch(PSEUDONYM);
    });

    it('allow：指向病人的 logical display(名單外) 不被英碼(僅人員 ref 英碼)', async () => {
      const r = await create(supA(), 'Communication', {
        status: 'completed',
        subject: { reference: 'Patient/pat-A1', display: '林小華' },
        payload: [{ contentString: '交班' }],
      });
      expect([200, 201]).toContain(r.status);
      expect(r.body.subject.display).toBe('林小華'); // 病人 display 名單外保留(非人員 ref)
    });

    // ── R2 再補：更多可明確判定的參照形態 fail-closed ──
    it.each([
      ['type:Patient display-only(無 literal) 夾帶他病人', { participant: [{ actor: { reference: 'Patient/pat-A1' } }, { actor: { type: 'Patient', display: '他人' } }] }],
      ['extension.valueReference 夾帶他病人 literal', { participant: [{ actor: { reference: 'Patient/pat-A1' } }], extension: [{ url: 'x', valueReference: { reference: 'Patient/pat-OTHER' } }] }],
    ])('🔴 Critical：patient-scope %s → 403 CROSS-PATIENT；零落地', async (_label, extra) => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(fam(), 'Appointment', { status: 'booked', ...(extra as Record<string, unknown>) });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 Major：員工 display-only Reference(type:Practitioner, 無 reference/identifier) → display 英碼', async () => {
      const r = await create(supA(), 'Communication', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' },
        sender: { type: 'Practitioner', display: 'Alice Smith' },
        payload: [{ contentString: '交班' }],
      });
      expect([200, 201]).toContain(r.status);
      expect(String(r.body.sender.display)).not.toContain('Alice Smith');
      expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
    });
  });

  // ── BB5-2++ 控制中心裁示：解析器歧義「結構性」根治(統一 reference 正規化白名單) + link 不橋接 scope ──
  describe('BB5-2++ reference 歧義穿越 fail-closed(400) + Patient.link 不橋接 patient-scope', () => {
    const fam = () => mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Appointment.cruds' } });

    // 🔴 故意違規活證：穿越/歧義 reference 於寫入前即擋(所有寫入路徑、所有 scope)。突變證明：
    // 移除 write-pipeline 的 assertSafeReferences → 下列由 400 變綠落地(即此關為唯一攔截點)。
    it.each([
      ['Patient dot-segment ../他病人(授權穿越)', 'Appointment', { participant: [{ actor: { reference: 'Patient/pat-A1/../pat-OTHER' } }] }],
      ['%2e%2e 編碼穿越', 'Appointment', { participant: [{ actor: { reference: 'Patient/pat-A1/%2e%2e/pat-OTHER' } }] }],
      ['指他處的絕對 URL', 'Appointment', { participant: [{ actor: { reference: 'https://evil/fhir/Patient/pat-A1/Patient/pat-OTHER' } }] }],
      ['員工 dot-segment(去敏穿越)', 'Communication', { status: 'completed', subject: { reference: 'Patient/pat-A1' }, sender: { reference: 'Practitioner/prac-A/../prac-B', display: 'Alice Smith' }, payload: [{ contentString: 'x' }] }],
    ])('🔴 %s → 400 UNSAFE-REFERENCE；零落地', async (_label, rt, body) => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), rt, body as Record<string, unknown>);
      expect(r.status).toBe(400);
      expect(String(r.body.message ?? '')).toContain(UNSAFE_REFERENCE_CODE);
      expect(spy).not.toHaveBeenCalled(); // 寫入前攔截，零落地
      spy.mockRestore();
    });

    it('allow：乾淨相對/版本化/contained/urn 參照不被誤殺', async () => {
      // 相對 + 版本化 + contained（urn 由 intake transaction 測試覆蓋）
      const r = await create(supA(), 'Task', {
        status: 'requested', intent: 'order',
        for: { reference: 'Patient/pat-A1' },
        owner: { reference: 'Practitioner/prac-1/_history/3' },
        contained: [{ resourceType: 'Practitioner', id: 'p1' }],
        requester: { reference: '#p1' },
      });
      expect([200, 201]).toContain(r.status);
    });

    it('🔴 link 不橋接：patient-scope 寫 Patient.link.other=他病人 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const famPat = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.cruds' } });
      const r = await create(famPat, 'Patient', {
        id: 'pat-A1', name: [{ text: '本人' }],
        link: [{ type: 'seealso', other: { reference: 'Patient/pat-OTHER' } }],
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    const URN = 'urn:uuid:550e8400-e29b-41d4-a716-446655440000';

    it('🔴 Critical：patient-scope 以 urn 參照(型別不可靜態解析) 夾帶 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const famRp = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/RelatedPerson.cruds' } });
      // patient 綁定欄位放 urn(不可解析)、另塞一個 launch literal 企圖讓 scope 誤判通過 → urn 哨兵→拒
      const r = await create(famRp, 'RelatedPerson', {
        patient: { reference: URN },
        extension: [{ url: 'x', valueReference: { reference: 'Patient/pat-A1' } }],
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 Major：Bundle 內 urn(fullUrl 解析為 Practitioner) 之 sender.display → 英碼(urn 員工去敏)', async () => {
      const r = await create(supA(), 'Bundle', {
        type: 'collection',
        entry: [
          { fullUrl: URN, resource: { resourceType: 'Practitioner', id: 'pr1', name: [{ family: 'X' }] } },
          { resource: { resourceType: 'Communication', status: 'completed', sender: { reference: URN, display: 'Alice Smith' }, payload: [{ contentString: '交班' }] } },
        ],
      });
      expect([200, 201]).toContain(r.status);
      const sender = r.body.entry[1].resource.sender;
      expect(String(sender.display)).not.toContain('Alice Smith');
      expect(String(sender.display)).toMatch(PSEUDONYM);
    });

    it('allow：FHIR 合法前導 `.`/`-` id 不被誤殺(400)', async () => {
      const r = await create(supA(), 'Task', {
        status: 'requested', intent: 'order',
        for: { reference: 'Patient/.abc' }, owner: { reference: 'Practitioner/-xyz' },
      });
      expect([200, 201]).toContain(r.status); // 非 400(字元集未誤殺)
    });

    // 控制中心裁定(fail-closed)：型別無法安全解析的 logical reference(identifier-only / type:'' /
    // reference:null 且無非空 type)一律 400。(有非空 type 者交後段;其誤標 type 精確判定歸型別驅動線。)
    it.each([
      ['identifier-only(病人綁定欄位)', 'RelatedPerson', { patient: { identifier: { system: 'urn:mrn', value: 'pat-OTHER' } }, extension: [{ url: 'x', valueReference: { reference: 'Patient/pat-A1' } }] }],
      ['identifier-only 員工(帶 display)', 'Communication', { status: 'completed', subject: { reference: 'Patient/pat-A1' }, sender: { identifier: { system: 'urn:staff', value: 's1' }, display: 'Alice Smith' }, payload: [{ contentString: 'x' }] }],
      ['reference:null + identifier(鍵存在值 null)', 'RelatedPerson', { patient: { reference: null, identifier: { system: 'urn:mrn', value: 'pat-OTHER' } } }],
      ['type:"" 空字串 + identifier', 'RelatedPerson', { patient: { type: '', identifier: { system: 'urn:mrn', value: 'pat-OTHER' } } }],
      ['偽造 resourceType 字串(病人欄位夾帶)', 'RelatedPerson', { patient: { resourceType: 'Observation', identifier: { system: 'urn:mrn', value: 'pat-OTHER' } } }],
      ['偽造 resourceType 員工(帶 display)', 'Communication', { status: 'completed', subject: { reference: 'Patient/pat-A1' }, sender: { resourceType: 'Observation', identifier: { system: 'urn:staff', value: 's1' }, display: 'Alice Smith' }, payload: [{ contentString: 'x' }] }],
    ])('🔴 fail-closed：%s(型別不可解析) → 400 UNSAFE-REFERENCE；零落地', async (_label, rt, body) => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), rt, body as Record<string, unknown>);
      expect(r.status).toBe(400);
      expect(String(r.body.message ?? '')).toContain(UNSAFE_REFERENCE_CODE);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('allow：有「非空 type」的 logical reference 不被 gate 攔(交後段;type:Patient→patient-scope、type:Practitioner→deid)', async () => {
      // type:Practitioner + identifier(無 reference) → gate 放行、deid 英碼 display
      const r = await create(supA(), 'Communication', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' },
        sender: { type: 'Practitioner', identifier: { system: 'urn:staff', value: 's1' }, display: 'Alice Smith' },
        payload: [{ contentString: 'x' }],
      });
      expect([200, 201]).toContain(r.status); // 未被 gate 400
      expect(String(r.body.sender.display)).toMatch(PSEUDONYM); // deid 英碼
    });

    it('🔴 Major：standalone 不可解析 urn + display(員工) → display fail-closed 英碼', async () => {
      const r = await create(supA(), 'Communication', {
        status: 'completed', subject: { reference: 'Patient/pat-A1' },
        sender: { reference: URN, display: 'Alice Smith' }, // 無 Bundle 可解析 → fail-closed 英碼
        payload: [{ contentString: '交班' }],
      });
      expect([200, 201]).toContain(r.status);
      expect(String(r.body.sender.display)).not.toContain('Alice Smith');
      expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
    });

    it('🔴 Major：寫入的 Bundle「外層」蓋本租戶標籤；跨租戶 B 讀 → 403(不因外層未標而放行)', async () => {
      const c = await create(supA(), 'Bundle', { type: 'collection', entry: [{ resource: { resourceType: 'Basic', code: { text: 'x' } } }] });
      expect([200, 201]).toContain(c.status);
      expect(tenantCodes(c.body)).toContain(TENANT_A); // Bundle 外層已蓋 A
      const rb = await read(supB(), 'Bundle', c.body.id);
      expect(rb.status).toBe(403); // 外層標籤使跨租戶讀被擋
    });
  });
});
