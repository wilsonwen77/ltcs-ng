import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';
import { CLAIM_IDEMPOTENCY_SYSTEM } from '../src/claims/claims.controller';

/**
 * 申報台帳投影 + idempotencyKey 原子去重 (exactly-once 最後一哩) 測試。
 * at-least-once 送達 (同鍵重放) → 只落地一筆台帳 (exactly-once 效果)。
 */
const NAME = '王大明';

describe('申報台帳 /claims (idempotencyKey 原子去重)', () => {
  let app: INestApplication;
  let tok: string;
  let prevDeny: string | undefined;
  beforeAll(async () => {
    prevDeny = process.env.DEID_NAME_DENYLIST;
    process.env.DEID_NAME_DENYLIST = NAME;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, [])).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => {
    await app?.close();
    if (prevDeny !== undefined) process.env.DEID_NAME_DENYLIST = prevDeny;
    else delete process.env.DEID_NAME_DENYLIST;
  });

  const hdr = () => ({ Authorization: `Bearer ${tok}` });
  const submit = (idempotencyKey: string, resource: any = { resourceType: 'Communication', status: 'completed' }) =>
    request(app.getHttpServer()).post('/claims').set(hdr()).send({ idempotencyKey, resource });

  it('🔴 同 idempotencyKey 重放 → 只落地一筆 (1st created:true/201、2nd created:false/200、同 id)', async () => {
    const r1 = await submit('CLAIM-K1');
    expect(r1.status).toBe(201);
    expect(r1.body.created).toBe(true);
    const id1 = r1.body.resource.id;
    expect(id1).toBeTruthy();

    const r2 = await submit('CLAIM-K1'); // 重放 (模擬 at-least-once 重送)
    expect(r2.status).toBe(200);
    expect(r2.body.created).toBe(false); // 去重命中既有
    expect(r2.body.resource.id).toBe(id1); // 同一筆台帳、未重複

    const r3 = await submit('CLAIM-K1'); // 再重放一次
    expect(r3.body.created).toBe(false);
    expect(r3.body.resource.id).toBe(id1);
  });

  it('不同 idempotencyKey → 不同台帳 (皆 created:true)', async () => {
    const a = await submit('CLAIM-A');
    const b = await submit('CLAIM-B');
    expect(a.body.created).toBe(true);
    expect(b.body.created).toBe(true);
    expect(a.body.resource.id).not.toBe(b.body.resource.id);
  });

  it('idempotencyKey 蓋為 business identifier (去重鍵可查)', async () => {
    const r = await submit('CLAIM-ID-CHECK');
    const ids = (r.body.resource.identifier ?? []) as Array<{ system?: string; value?: string }>;
    expect(ids.some((i) => i.system === CLAIM_IDEMPOTENCY_SYSTEM && i.value === 'CLAIM-ID-CHECK')).toBe(true);
  });

  it('缺 idempotencyKey → 403', async () => {
    const res = await request(app.getHttpServer())
      .post('/claims').set(hdr()).send({ resource: { resourceType: 'Communication' } });
    expect(res.status).toBe(403);
  });

  it('🔴 idempotencyKey 含注入字元 (&/|) → 403 (防查詢注入竄改租戶約束)', async () => {
    const res = await request(app.getHttpServer())
      .post('/claims').set(hdr())
      .send({ idempotencyKey: 'k&_security=x|tenant-B', resource: { resourceType: 'Communication', status: 'completed' } });
    expect(res.status).toBe(403);
  });

  it('缺 resource/resourceType → 403', async () => {
    const res = await request(app.getHttpServer()).post('/claims').set(hdr()).send({ idempotencyKey: 'K' });
    expect(res.status).toBe(403);
  });

  it('scope 不足 (無 create) → 403', async () => {
    const roTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
    const res = await request(app.getHttpServer())
      .post('/claims').set({ Authorization: `Bearer ${roTok}` })
      .send({ idempotencyKey: 'K-RO', resource: { resourceType: 'Communication' } });
    expect(res.status).toBe(403);
  });

  it('patient-scope：claim 參照他病人 → 403；參照 launch patient → 放行 (共用管線 patient 綁定)', async () => {
    const pTok = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Communication.cruds' } });
    const foreign = await request(app.getHttpServer())
      .post('/claims').set({ Authorization: `Bearer ${pTok}` })
      .send({ idempotencyKey: 'CLAIM-PT-FOREIGN', resource: { status: 'completed', subject: { reference: 'Patient/pat-OTHER' } } });
    expect(foreign.status).toBe(403);
    expect(JSON.stringify(foreign.body)).toContain('CROSS-PATIENT');

    const own = await request(app.getHttpServer())
      .post('/claims').set({ Authorization: `Bearer ${pTok}` })
      .send({ idempotencyKey: 'CLAIM-PT-OWN', resource: { status: 'completed', subject: { reference: 'Patient/pat-A1' } } });
    expect([200, 201]).toContain(own.status);
  });

  it('🔴 C-01 補洞：patient-scope 同鍵重放命中「同租戶他病人」既有台帳 → 403 CROSS-PATIENT (回傳物件也須綁 launch patient)', async () => {
    // 先由 user-scope(無 patient 綁定)建一筆綁 pat-A2 的台帳 (既有台帳)。
    const seedOther = await submit('CLAIM-XPAT-DEDUPE', {
      resourceType: 'Communication',
      status: 'completed',
      subject: { reference: 'Patient/pat-A2' },
    });
    expect([200, 201]).toContain(seedOther.status);

    // patient-scope(launch pat-A1) 以「同鍵」重放：輸入綁本人可過輸入端 patient-scope，
    // 但 If-None-Exist 去重命中的既有台帳綁 pat-A2 → 出口必須再綁 launch patient 擋下，
    // 否則 patient-scope token 可經同鍵重放取回「同租戶他病人」台帳 (跨病人洩漏)。
    const pTok = mintToken({
      tenant: TENANT_A,
      role: 'family',
      patient: 'pat-A1',
      overrides: { scope: 'patient/Communication.cruds' },
    });
    const replay = await request(app.getHttpServer())
      .post('/claims')
      .set({ Authorization: `Bearer ${pTok}` })
      .send({ idempotencyKey: 'CLAIM-XPAT-DEDUPE', resource: { status: 'completed', subject: { reference: 'Patient/pat-A1' } } });
    expect(replay.status).toBe(403);
    expect(JSON.stringify(replay.body)).toContain('CROSS-PATIENT');
  });

  it('caller 指定的 resourceType 被忽略 → 一律投影為固定台帳型別 Communication (消注入/跨型別重複)', async () => {
    const r = await submit('CLAIM-FIXED-TYPE', { resourceType: 'Patient', status: 'completed' });
    expect([200, 201]).toContain(r.status);
    expect(r.body.resource.resourceType).toBe('Communication');
  });

  it('台帳投影經共用寫入管線：去識別自由文字 + 蓋租戶', async () => {
    const r = await submit('CLAIM-DEID', {
      resourceType: 'Communication',
      status: 'completed',
      payload: [{ contentString: `申報人 ${NAME} 備註` }],
    });
    expect([200, 201]).toContain(r.status);
    expect(JSON.stringify(r.body.resource)).not.toContain(NAME); // 去識別
    const sec = (r.body.resource.meta?.security ?? []) as Array<{ code?: string }>;
    expect(sec.some((s) => s.code === TENANT_A)).toBe(true); // 蓋本租戶
  });
});
