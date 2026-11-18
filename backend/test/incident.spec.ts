import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import {
  INCIDENT_ACCIDENT_CATEGORY_DISPLAY,
  INCIDENT_ACCIDENT_CATEGORY_SYSTEM,
  INCIDENT_BODYSITE_COORD_SYSTEM,
  INCIDENT_BODYSITE_SYSTEM,
  INCIDENT_CODE_SYSTEM,
  INCIDENT_EXT_ASSESSOR,
  INCIDENT_EXT_ASSESSMENT_DATE,
  INCIDENT_EXT_FOLLOWUP,
  INCIDENT_EXT_SUPERVISOR,
  INCIDENT_GPS_SYSTEM,
  INCIDENT_INJURY_SEVERITY_SYSTEM,
  INCIDENT_TASK_BUSINESS_ACK,
  INCIDENT_TASK_BUSINESS_AWAITING,
  INCIDENT_TASK_CODE_SYSTEM,
  INCIDENT_TYPE_SYSTEM,
  INCIDENT_VOICE_SYSTEM,
} from '../src/incident/incident.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

// 需顯式帶 create/update scope（預設 supervisor 僅 r+s）。
const token = (scope = 'user/Patient.r user/Observation.cr user/Task.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', incidentType: 'choking', severity: 'moderate', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Incident（意外快報①＋事件編排②）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED, patA2]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'inc-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/incidents')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  // ── ① 快捷捕捉層 ──
  it('建立意外：201、專屬碼＋類型(component)＋嚴重度(valueString)；自動建通知 Task 並連結；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: INCIDENT_CODE_SYSTEM, code: 'incident-report' });
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: INCIDENT_TYPE_SYSTEM, code: 'choking' });
    expect(first.body.resource.valueString).toBe('moderate');
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(first.body.resource.performer[0].display).toBeTruthy(); // 自動蓋章 who
    // ② 自動建 Task，focus 連回 incident、businessStatus=awaiting-ack、升級計時器 period.end 已設、嚴重→urgent
    const task = first.body.task;
    expect(task.resourceType).toBe('Task');
    expect(task.code.coding[0]).toMatchObject({ system: INCIDENT_TASK_CODE_SYSTEM, code: 'incident-notify' });
    expect(task.focus.reference).toBe(`Observation/${first.body.resource.id}`);
    expect(task.for.reference).toBe('Patient/pat-A1');
    expect(task.businessStatus.text).toBe(INCIDENT_TASK_BUSINESS_AWAITING);
    expect(typeof task.restriction.period.end).toBe('string');
    expect(task.priority).toBe('urgent');
    // 重放冪等：incident 同一筆
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('選填欄位：身體部位＋座標＋GPS＋照片 DocumentReference＋語音稿皆正確承載', async () => {
    const r = await submit(body({
      incidentType: 'fall', severity: 'severe',
      where: 'bathroom', gpsLat: 25.03, gpsLng: 121.56,
      bodySite: 'hip', bodySiteX: 0.4, bodySiteY: 0.6,
      narrative: '浴室滑倒', actionTaken: '已扶起並通知護理',
      photoDocumentReferenceId: 'doc-1', voiceTranscript: '王先生在浴室跌倒',
    }), 'inc-opt');
    expect(r.status).toBe(201);
    const obs = r.body.resource;
    expect(obs.bodySite.coding[0]).toMatchObject({ system: INCIDENT_BODYSITE_SYSTEM, code: 'hip' });
    expect(obs.derivedFrom[0].reference).toBe('DocumentReference/doc-1');
    const sys = (obs.component as Array<{ code: { coding: Array<{ system: string }> }; valueString: string }>);
    expect(sys.some((c) => c.code.coding[0].system === INCIDENT_GPS_SYSTEM && c.valueString === '25.03,121.56')).toBe(true);
    expect(sys.some((c) => c.code.coding[0].system === INCIDENT_BODYSITE_COORD_SYSTEM && c.valueString === '0.4,0.6')).toBe(true);
    expect(sys.some((c) => c.code.coding[0].system === INCIDENT_VOICE_SYSTEM && c.valueString === '王先生在浴室跌倒')).toBe(true);
    expect(obs.note[0].text).toBe('浴室滑倒');
  });

  it('白名單硬擋＋陰性對照：合法→201；類型/嚴重度/地點/部位白名單外→400', async () => {
    expect((await submit(body({ incidentType: 'conflict', severity: 'minor' }), 'inc-ok')).status).toBe(201); // 陰性對照
    expect((await submit(body({ incidentType: 'earthquake' }), 'inc-t')).status).toBe(400);
    expect((await submit(body({ severity: 'fatal' }), 'inc-s')).status).toBe(400);
    expect((await submit(body({ where: 'rooftop' }), 'inc-w')).status).toBe(400);
    expect((await submit(body({ bodySite: 'tail' }), 'inc-b')).status).toBe(400);
  });

  it('fail-closed：未選類型→400、未選住民→400、缺 Idempotency-Key→400；座標缺部位/GPS 不成對→400', async () => {
    expect((await submit({ patientId: 'pat-A1', severity: 'minor' }, 'inc-nt')).status).toBe(400); // 未選類型
    expect((await submit({ incidentType: 'choking', severity: 'minor' }, 'inc-np')).status).toBe(400); // 未選住民
    const noKey = await request(app.getHttpServer()).post('/incidents')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400); // 缺冪等鍵
    expect((await submit(body({ bodySiteX: 0.3, bodySiteY: 0.3 }), 'inc-c')).status).toBe(400); // 座標缺 bodySite
    expect((await submit(body({ gpsLat: 25 }), 'inc-g')).status).toBe(400); // GPS 不成對
    expect((await submit(body({ patientId: '../x' }), 'inc-p')).status).toBe(400); // 非法 patientId
  });

  it('deny：缺 Observation.c／Observation.r／Task.c → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r user/Task.cr')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c user/Task.cr')).status).toBe(403);
    expect((await submit(body(), 'dn-3', 'user/Patient.r user/Observation.cr user/Task.r')).status).toBe(403);
  });

  it('病人隔離＋陰性對照：patient 層對本住民→201、對他住民→403', async () => {
    const patientToken = (patient: string) =>
      mintToken({ tenant: TENANT_A, role: 'family', patient, overrides: { scope: 'patient/Patient.r patient/Observation.cr patient/Task.cr' } });
    const own = await request(app.getHttpServer()).post('/incidents')
      .set({ Authorization: `Bearer ${patientToken('pat-A1')}`, 'Idempotency-Key': 'iso-ok' }).send(body());
    expect(own.status).toBe(201); // 陰性對照：本住民可送
    const other = await request(app.getHttpServer()).post('/incidents')
      .set({ Authorization: `Bearer ${patientToken('pat-A1')}`, 'Idempotency-Key': 'iso-x' }).send(body({ patientId: 'pat-A2' }));
    expect(other.status).toBe(403); // 跨住民擋下
  });

  // ── 個案清單／看板 ──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/incidents/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列個案意外：只回本病人意外碼（種子 obs-A1 非意外→排除）', async () => {
    await submit(body({ incidentType: 'fall', severity: 'minor' }), 'l-1');
    await submit(body({ incidentType: 'wander', severity: 'none' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('incident-report');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  it('意外看板：回全租戶意外（跨住民）；patient 層→403', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/incidents/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/incidents/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });

  // ── ② 事件編排：確認狀態機＋通知看板 ──
  it('確認 Task：awaiting-ack→acknowledged（readback）；缺 Task.u→403；找不到→400', async () => {
    const created = await submit(body(), 'ack-1');
    const taskId = created.body.task.id;
    const ok = await request(app.getHttpServer()).post(`/incidents/tasks/${taskId}/ack`)
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.ur')}` });
    expect(ok.status).toBe(200);
    expect(ok.body.resource.businessStatus.text).toBe(INCIDENT_TASK_BUSINESS_ACK);
    expect(ok.body.resource.status).toBe('in-progress');
    // deny：缺 Task.u
    const denied = await request(app.getHttpServer()).post(`/incidents/tasks/${taskId}/ack`)
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.r')}` });
    expect(denied.status).toBe(403);
    // 找不到
    const nf = await request(app.getHttpServer()).post('/incidents/tasks/no-such/ack')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.ur')}` });
    expect(nf.status).toBe(400);
  });

  it('通知看板：列意外 Task（跨住民）附 overdue 旗標；新建非逾時；overdue=true 過濾；patient 層→403', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'tb-1');
    await submit(body({ patientId: 'pat-A2', escalateAfterMinutes: 30 }), 'tb-2');
    const board = await request(app.getHttpServer()).get('/incidents/tasks/board')
      .set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.overdue).toBe(false); // 新建皆未逾時
    const overdueOnly = await request(app.getHttpServer()).get('/incidents/tasks/board?overdue=true')
      .set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(overdueOnly.body.total).toBe(0); // 無逾時
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Task.r' } });
    expect((await request(app.getHttpServer()).get('/incidents/tasks/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });

  // ── 退修回歸（Codex 審查 R1）──
  it('Major-1：個案通知清單不用無效 Task `subject` 參數，且嚴格只回該病人 Task（跨住民不回）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'm1-1');
    await submit(body({ patientId: 'pat-A2' }), 'm1-2'); // 他住民，不應出現
    const spy = jest.spyOn(store, 'search');
    const r = await request(app.getHttpServer()).get('/incidents/tasks/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].for.reference).toBe('Patient/pat-A1');
    const taskSearch = spy.mock.calls.find((c) => c[1] === 'Task');
    expect(taskSearch).toBeTruthy();
    expect(taskSearch![2]).not.toHaveProperty('subject'); // R4 Task 無 subject 搜尋參數（原 bug）
    spy.mockRestore();
  });

  it('Major-2：同 Idempotency-Key 不同內容(類型/嚴重度)→409；相同內容→200 真冪等', async () => {
    const first = await submit(body({ incidentType: 'choking', severity: 'moderate' }), 'm2-1');
    expect(first.status).toBe(201);
    expect((await submit(body({ incidentType: 'fall', severity: 'moderate' }), 'm2-1')).status).toBe(409); // 類型衝突
    expect((await submit(body({ incidentType: 'choking', severity: 'severe' }), 'm2-1')).status).toBe(409); // 嚴重度衝突
    const sameReplay = await submit(body({ incidentType: 'choking', severity: 'moderate' }), 'm2-1');
    expect(sameReplay.status).toBe(200); // 內容相同＝真冪等
    expect(sameReplay.body.resource.id).toBe(first.body.resource.id);
  });

  it('Minor-2：相同內容重放後，通知 Task 仍只有一筆（不重複建）', async () => {
    await submit(body(), 'min-1');
    await submit(body(), 'min-1');
    const board = await request(app.getHttpServer()).get('/incidents/tasks/board')
      .set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(board.body.total).toBe(1);
  });

  // ── CR-17 法規事件單骨架（對齊 esis EmergencyAccidentReport）──
  const reg = (overrides: Record<string, unknown> = {}) => ({
    accidentCategory: 'medication', injurySeverity: 'severe',
    assessorId: 'prac-1', assessmentDate: '2026-11-18',
    effectiveDateTime: '2026-11-18T09:30:00Z', ...overrides, // 法規單模式發生時間明確必填
  });

  it('A1 事件類別 9 類＋陰性對照：合法→201＋官方中文 display round-trip；白名單外→400', async () => {
    const ok = await submit(body(reg({ accidentCategory: 'violence' })), 'cr17-a1');
    expect(ok.status).toBe(201);
    const cat = (ok.body.resource.component as Array<{ code: { coding: Array<{ system: string; code: string; display?: string }> } }>)
      .find((c) => c.code.coding[0].system === INCIDENT_ACCIDENT_CATEGORY_SYSTEM);
    expect(cat?.code.coding[0]).toMatchObject({ code: 'violence', display: INCIDENT_ACCIDENT_CATEGORY_DISPLAY.violence });
    expect((await submit(body(reg({ accidentCategory: 'earthquake' })), 'cr17-a1x')).status).toBe(400); // 白名單外
  });

  it('A2 傷害嚴重程度 6 級＋陰性對照：合法(含死亡/無法判定)→201；白名單外→400', async () => {
    expect((await submit(body(reg({ injurySeverity: 'death' })), 'cr17-a2a')).status).toBe(201);
    expect((await submit(body(reg({ injurySeverity: 'undetermined' })), 'cr17-a2b')).status).toBe(201);
    const ok = await submit(body(reg({ injurySeverity: 'mild' })), 'cr17-a2c');
    const sev = (ok.body.resource.component as Array<{ code: { coding: Array<{ system: string; code: string }> } }>)
      .find((c) => c.code.coding[0].system === INCIDENT_INJURY_SEVERITY_SYSTEM);
    expect(sev?.code.coding[0].code).toBe('mild');
    expect((await submit(body(reg({ injurySeverity: 'critical' })), 'cr17-a2x')).status).toBe(400); // 白名單外
  });

  it('法規單模式必填：提供法規欄位但缺 類別/嚴重度/評估人員/評估日期 任一→400', async () => {
    expect((await submit(body({ accidentCategory: 'fall', injurySeverity: 'severe', assessmentDate: '2026-11-18' }), 'cr17-r1')).status).toBe(400); // 缺 assessorId
    expect((await submit(body({ accidentCategory: 'fall', assessorId: 'prac-1', assessmentDate: '2026-11-18' }), 'cr17-r2')).status).toBe(400); // 缺 injurySeverity
    expect((await submit(body({ injurySeverity: 'severe', assessorId: 'prac-1', assessmentDate: '2026-11-18' }), 'cr17-r3')).status).toBe(400); // 缺 accidentCategory
    expect((await submit(body(reg({ assessmentDate: '2026/11/18' })), 'cr17-r4')).status).toBe(400); // 日期格式錯
    // 只提供「後續追蹤」也進法規單模式→四必填缺→400
    expect((await submit(body({ followUp: '持續觀察' }), 'cr17-r5')).status).toBe(400);
  });

  it('法規單模式發生日期/時間明確必填：缺 effectiveDateTime→400；明確提供→201（快捷①②仍預設當下）', async () => {
    // 法規單模式（含四必填但不帶 effectiveDateTime）→400
    const noWhen = { patientId: 'pat-A1', incidentType: 'fall', severity: 'severe', accidentCategory: 'fall', injurySeverity: 'severe', assessorId: 'prac-1', assessmentDate: '2026-11-18' };
    expect((await submit(noWhen, 'cr17-when0')).status).toBe(400);
    // 明確提供 effectiveDateTime→201（陰性對照）
    expect((await submit(body(reg({ effectiveDateTime: '2026-11-18T08:00:00Z' })), 'cr17-when1')).status).toBe(201);
    // 快捷①②模式（不帶法規欄位）省略 effectiveDateTime 仍→201（auto-stamp 不受影響）
    expect((await submit(body(), 'cr17-when2')).status).toBe(201);
  });

  it('A3 骨架欄位 round-trip：評估人員/評估日期/後續追蹤/原因分析/檢討改善/機構主管簽核 落地可讀回', async () => {
    const r = await submit(body(reg({
      followUp: '一週後追蹤', followUpDate: '2026-11-25',
      rootCauseAnalysis: '給藥流程未雙核', improvement: '導入雙人核對',
      supervisorId: 'prac-9',
    })), 'cr17-a3');
    expect(r.status).toBe(201);
    const ext = r.body.resource.extension as Array<{ url: string; valueReference?: { reference: string }; valueDate?: string; valueString?: string }>;
    const byUrl = (u: string) => ext.find((e) => e.url === u);
    expect(byUrl(INCIDENT_EXT_ASSESSOR)?.valueReference?.reference).toBe('Practitioner/prac-1');
    expect(byUrl(INCIDENT_EXT_ASSESSMENT_DATE)?.valueDate).toBe('2026-11-18');
    expect(byUrl(INCIDENT_EXT_FOLLOWUP)?.valueString).toBe('一週後追蹤');
    expect(byUrl(INCIDENT_EXT_SUPERVISOR)?.valueReference?.reference).toBe('Practitioner/prac-9');
  });

  it('A4 既有不回歸：純快捷快報(不帶法規欄位)→201、無法規 component/extension', async () => {
    const r = await submit(body(), 'cr17-a4');
    expect(r.status).toBe(201);
    const comps = r.body.resource.component as Array<{ code: { coding: Array<{ system: string }> } }>;
    expect(comps.some((c) => c.code.coding[0].system === INCIDENT_ACCIDENT_CATEGORY_SYSTEM)).toBe(false);
    expect(r.body.resource.extension).toBeUndefined();
  });

  it('A5 冪等/隔離不破壞：帶法規欄位的冪等重放→200 同筆', async () => {
    const first = await submit(body(reg()), 'cr17-a5');
    const replay = await submit(body(reg()), 'cr17-a5');
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  // ── CR-17 退修第 1 輪 ──
  it('退修 Major：法規欄位納入冪等指紋——同鍵換 事件類別/傷害嚴重度→409；快捷↔法規互換→409；同內容→200', async () => {
    const first = await submit(body(reg({ accidentCategory: 'medication' })), 'fp-1');
    expect(first.status).toBe(201);
    expect((await submit(body(reg({ accidentCategory: 'fall' })), 'fp-1')).status).toBe(409); // 換事件類別
    expect((await submit(body(reg({ injurySeverity: 'death' })), 'fp-1')).status).toBe(409); // 換傷害嚴重度
    expect((await submit(body(reg({ assessorId: 'prac-2' })), 'fp-1')).status).toBe(409); // 換評估人員
    expect((await submit(body(), 'fp-1')).status).toBe(409); // 法規→快捷 模式互換
    expect((await submit(body(reg({ accidentCategory: 'medication' })), 'fp-1')).status).toBe(200); // 同內容真冪等
  });

  it('退修 Minor-1：法規 injurySeverity death/severe 自動升級內部通知 Task→urgent（即使快捷 severity 不升級）', async () => {
    const death = await submit(body({ ...reg({ injurySeverity: 'death' }), severity: 'none' }), 'up-1');
    expect(death.status).toBe(201);
    expect(death.body.task.priority).toBe('urgent'); // 死亡→升級
    const severe = await submit(body({ ...reg({ injurySeverity: 'severe' }), severity: 'none' }), 'up-2');
    expect(severe.body.task.priority).toBe('urgent'); // 重度→升級
    const mild = await submit(body({ ...reg({ injurySeverity: 'mild' }), severity: 'none' }), 'up-3');
    expect(mild.body.task.priority).toBe('routine'); // 輕度＋快捷 none→不升級（陰性對照）
  });
});
