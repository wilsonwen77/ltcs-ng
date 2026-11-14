import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import {
  INCIDENT_BODYSITE_COORD_SYSTEM,
  INCIDENT_BODYSITE_SYSTEM,
  INCIDENT_CODE_SYSTEM,
  INCIDENT_GPS_SYSTEM,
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
  it('Major-1：個案通知清單用 R4 合法 Task 參數 `patient`（非 subject）並回該病人 Task', async () => {
    await submit(body(), 'm1-1');
    const spy = jest.spyOn(store, 'search');
    const r = await request(app.getHttpServer()).get('/incidents/tasks/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    const taskSearch = spy.mock.calls.find((c) => c[1] === 'Task');
    expect(taskSearch).toBeTruthy();
    expect(taskSearch![2]).toHaveProperty('patient', 'Patient/pat-A1');
    expect(taskSearch![2]).not.toHaveProperty('subject'); // R4 Task 無 subject 搜尋參數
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
});
