import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { BED_ASSIGNMENT_CODE_SYSTEM, BED_STATUS_SYSTEM } from '../src/bed-assignment/bed-assignment.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', bedLabel: '3F-305-A', status: 'assigned', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('BedAssignment（床位指派紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'ba-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/bed-assignments')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立指派：201、專屬碼＋床位(valueString)＋狀態(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: BED_ASSIGNMENT_CODE_SYSTEM, code: 'bed-assignment-record' });
    expect(first.body.resource.valueString).toBe('3F-305-A');
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: BED_STATUS_SYSTEM, code: 'assigned' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('狀態白名單；白名單外 → 400；缺 bedLabel → 400', async () => {
    expect((await submit(body({ status: 'transferred' }), 's-ok')).status).toBe(201);
    expect((await submit(body({ status: 'occupied' }), 's-bad')).status).toBe(400);
    expect((await submit(body({ bedLabel: '' }), 'b-empty')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/bed-assignments/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列指派：只回本病人床位碼（評估種子 obs-A1 非床位 → 排除）', async () => {
    await submit(body({ bedLabel: '3F-305-A' }), 'l-1');
    await submit(body({ bedLabel: '3F-306-B', status: 'transferred' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('bed-assignment-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  // ── 單位床位看板（跨住民） ──
  it('看板：回全租戶床位指派（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', bedLabel: '3F-307-A' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/bed-assignments/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.code.coding[0].code).toBe('bed-assignment-record');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/bed-assignments/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });

  // ── Codex 退修回歸：冪等衝突、去識別 readback、leaky 看板 ──
  it('冪等衝突：同 Idempotency-Key 但內容不同（含只改 note / 只改 effectiveDateTime）→ 409', async () => {
    const first = await submit(body({ status: 'assigned', bedLabel: '1F-101', note: 'x', effectiveDateTime: '2026-10-30T08:00:00Z' }), 'ba-conf');
    expect(first.status).toBe(201);
    // 改床位/狀態 → 409
    expect((await submit(body({ status: 'vacated', bedLabel: '9F-999', note: 'x', effectiveDateTime: '2026-10-30T08:00:00Z' }), 'ba-conf')).status).toBe(409);
    // 只改 note → 409
    expect((await submit(body({ status: 'assigned', bedLabel: '1F-101', note: 'y', effectiveDateTime: '2026-10-30T08:00:00Z' }), 'ba-conf')).status).toBe(409);
    // 只改 effectiveDateTime → 409
    expect((await submit(body({ status: 'assigned', bedLabel: '1F-101', note: 'x', effectiveDateTime: '2026-10-30T09:00:00Z' }), 'ba-conf')).status).toBe(409);
    // 完全相同內容重放 → 200 同一筆
    const again = await submit(body({ status: 'assigned', bedLabel: '1F-101', note: 'x', effectiveDateTime: '2026-10-30T08:00:00Z' }), 'ba-conf');
    expect(again.status).toBe(200);
    expect(again.body.resource.valueString).toBe('1F-101');
  });

  it('冪等正常重放：未指定 effectiveDateTime（伺服器預設當下）同內容重放仍 → 200（不誤判 now()）', async () => {
    const first = await submit(body({ status: 'assigned', bedLabel: '2F-202' }), 'ba-noeff');
    expect(first.status).toBe(201);
    const replay = await submit(body({ status: 'assigned', bedLabel: '2F-202' }), 'ba-noeff');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('落地完整性：下游竄改 valueString 卻保留指紋 → 拒（403，絕不回錯誤內容）', async () => {
    // 自訂 store：readback 時把 valueString 竄改、identifier（含指紋）保留 → 應被材料完整性擋下。
    class TamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const vs = (r as { valueString?: unknown }).valueString;
        if (rt === 'Observation' && typeof vs === 'string') {
          return { ...(r as Record<string, unknown>), valueString: `TAMPERED-${vs}` } as unknown as FhirResource;
        }
        return r;
      }
    }
    const tamper = new TamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(tamper).compile();
    const tApp = mr.createNestApplication();
    await tApp.init();
    const r = await request(tApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-tamper' }).send(body());
    expect(r.status).toBe(403);
    await tApp.close();
  });

  it('落地完整性（整資源）：下游竄改 note（指紋外欄位）卻保留指紋 → 拒（403）', async () => {
    class NoteTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Observation' && Array.isArray((r as { note?: unknown }).note)) {
          const copy = JSON.parse(JSON.stringify(r)) as Record<string, unknown>;
          copy.note = [{ text: 'TAMPERED' }];
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new NoteTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const nApp = mr.createNestApplication();
    await nApp.init();
    const r = await request(nApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-notetamper' })
      .send(body({ note: 'original' }));
    expect(r.status).toBe(403);
    await nApp.close();
  });

  it('落地完整性（分隔字元碰撞）：下游把 floor component 竄改成同舊`|`簽章但實不同 → 拒（403）', async () => {
    // 原 floor="A|B"（component code=floor/value=A|B）；竄改成 code=floor|A/value=B。
    // 舊 `|` 串接兩者簽章相同（會誤過）；新 JSON 序列化須判為不同 → 403。
    class CollisionStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const obj = r as { component?: Array<{ code?: { coding?: Array<{ code?: unknown }> }; valueString?: unknown }> };
        if (rt === 'Observation' && Array.isArray(obj.component)) {
          const copy = JSON.parse(JSON.stringify(r)) as typeof obj;
          for (const c of copy.component ?? []) {
            const cod = c.code?.coding?.[0];
            if (cod?.code === 'floor') { cod.code = 'floor|A'; c.valueString = 'B'; }
          }
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new CollisionStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const cApp = mr.createNestApplication();
    await cApp.init();
    const r = await request(cApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-collide' })
      .send(body({ floor: 'A|B' }));
    expect(r.status).toBe(403);
    await cApp.close();
  });

  it('落地完整性（replay 後竄改）：建立成功後下游竄改落地內容，重放仍須 403（非回舊值 200）', async () => {
    class LateTamperStore extends FakeFhirStore {
      tamperOn = false;
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const vs = (r as { valueString?: unknown }).valueString;
        if (this.tamperOn && rt === 'Observation' && typeof vs === 'string') {
          return { ...(r as Record<string, unknown>), valueString: `TAMPERED-${vs}` } as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new LateTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const lApp = mr.createNestApplication();
    await lApp.init();
    const payload = body({ bedLabel: '2F-202' });
    const first = await request(lApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-late' }).send(payload);
    expect(first.status).toBe(201);
    store.tamperOn = true; // 事後竄改落地內容
    const replay = await request(lApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-late' }).send(payload);
    expect(replay.status).toBe(403);
    await lApp.close();
  });

  it('落地完整性（profile）：下游竄改 meta.profile → 拒（403）', async () => {
    class ProfileTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Observation' && (r as { meta?: unknown }).meta) {
          const copy = JSON.parse(JSON.stringify(r)) as { meta?: { profile?: unknown } };
          if (copy.meta) copy.meta.profile = ['https://evil.invalid/Profile/Tampered'];
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new ProfileTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const pApp = mr.createNestApplication();
    await pApp.init();
    const r = await request(pApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-prof' }).send(body());
    expect(r.status).toBe(403);
    await pApp.close();
  });

  it('落地完整性（created 時間）：客戶端未提供時間、下游竄改落地 effectiveDateTime → created 拒（403）', async () => {
    class EffTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Observation' && typeof (r as { effectiveDateTime?: unknown }).effectiveDateTime === 'string') {
          return { ...(r as Record<string, unknown>), effectiveDateTime: '1999-01-01T00:00:00.000Z' } as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new EffTamperStore(false, [...SEED, patA2]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const eApp = mr.createNestApplication();
    await eApp.init();
    // 不提供 effectiveDateTime（伺服器預設當下）；下游把落地值竄改為 1999 → created 須 403。
    const r = await request(eApp.getHttpServer()).post('/bed-assignments')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'ba-efftamper' }).send(body());
    expect(r.status).toBe(403);
    await eApp.close();
  });

  it('看板 dependency（C-01 fail-closed）：leaky 下游跨租戶床位 → 403 CROSS-TENANT', async () => {
    const bBed: FhirResource = {
      resourceType: 'Observation', id: 'bed-b', status: 'final',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1' },
      code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: 'bed-assignment-record' }] },
      subject: { reference: 'Patient/pat-B1' }, valueString: 'B-1',
    } as FhirResource;
    const leaky = new FakeFhirStore(true, [...SEED, bBed]);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(leaky).compile();
    const leakyApp = mr.createNestApplication();
    await leakyApp.init();
    const board = await request(leakyApp.getHttpServer()).get('/bed-assignments/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(403);
    expect(JSON.stringify(board.body)).toContain('CROSS-TENANT');
    await leakyApp.close();
  });
});
