import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT, IFhirClient } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B } from './fixtures';
import type { FhirResource } from '../src/tenant/tenant-authz.service';

/**
 * 持久 FlagSink (FHIR Flag 投影) + reconcile 完整 per-tenant 快照 測試。
 */
describe('持久 FlagSink /flags', () => {
  let app: INestApplication;
  let aTok: string;
  let bTok: string;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, [])).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  const h = (t: string) => ({ Authorization: `Bearer ${t}` });
  const put = (t: string, flag: any) => request(app.getHttpServer()).put('/flags').set(h(t)).send(flag);
  const list = (t: string) => request(app.getHttpServer()).get('/flags').set(h(t));

  it('upsert 新 flag → created:true/201', async () => {
    const r = await put(aTok, { dedupeKey: 'license-expiry:tenant-A:p1:expiring', subject: 'Practitioner/p1', code: 'license-expiring', severity: 'warning', message: '證照即將到期', createdAt: 1000 });
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(true);
  });

  it('🔴 upsert 同 dedupeKey → created:false、保留首見 createdAt、刷新內容', async () => {
    const r = await put(aTok, { dedupeKey: 'license-expiry:tenant-A:p1:expiring', subject: 'Practitioner/p1', code: 'license-expiring', severity: 'critical', message: '證照已更新訊息', createdAt: 9999 });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(false);
    const l = await list(aTok);
    const f = l.body.flags.find((x: any) => x.dedupeKey === 'license-expiry:tenant-A:p1:expiring');
    expect(f.createdAt).toBe(1000); // 保留首見 createdAt (非 9999)
    expect(f.message).toBe('證照已更新訊息'); // 內容刷新
    expect(f.severity).toBe('critical');
  });

  it('list → 完整 per-tenant active 快照 (domain Flag 形態、complete:true)', async () => {
    const l = await list(aTok);
    expect(l.status).toBe(200);
    expect(l.body.complete).toBe(true);
    expect(l.body.tenant).toBe(TENANT_A);
    expect(Array.isArray(l.body.flags)).toBe(true);
    expect(l.body.flags.every((f: any) => typeof f.dedupeKey === 'string')).toBe(true);
  });

  it('resolve → status=inactive，之後不在 active 快照', async () => {
    await put(aTok, { dedupeKey: 'incident-deadline:tenant-A:i9:v1:warn', subject: 'Patient/9', code: 'incident-warn', severity: 'warning', message: '通報期限', createdAt: 2000 });
    const before = await list(aTok);
    expect(before.body.flags.some((f: any) => f.dedupeKey === 'incident-deadline:tenant-A:i9:v1:warn')).toBe(true);

    const res = await request(app.getHttpServer()).post('/flags/resolve').set(h(aTok)).send({ dedupeKey: 'incident-deadline:tenant-A:i9:v1:warn' });
    expect([200, 201]).toContain(res.status);
    expect(res.body.resolved).toBe(true);

    const after = await list(aTok);
    expect(after.body.flags.some((f: any) => f.dedupeKey === 'incident-deadline:tenant-A:i9:v1:warn')).toBe(false);
  });

  it('resolve 不存在的 key → resolved:false', async () => {
    const res = await request(app.getHttpServer()).post('/flags/resolve').set(h(aTok)).send({ dedupeKey: 'license-expiry:tenant-A:nope:expiring' });
    expect(res.body.resolved).toBe(false);
  });

  it('🔴 Minor：重複 resolve 同一 key → 第二次 resolved:false (僅真關閉回 true)', async () => {
    await put(aTok, { dedupeKey: 'license-expiry:tenant-A:dup:expiring', message: 'x', createdAt: 5000 });
    const r1 = await request(app.getHttpServer()).post('/flags/resolve').set(h(aTok)).send({ dedupeKey: 'license-expiry:tenant-A:dup:expiring' });
    expect(r1.body.resolved).toBe(true);
    const r2 = await request(app.getHttpServer()).post('/flags/resolve').set(h(aTok)).send({ dedupeKey: 'license-expiry:tenant-A:dup:expiring' });
    expect(r2.body.resolved).toBe(false); // 已 inactive，非真關閉
  });

  it('🔴 跨租戶：B 的 list 看不到 A 的 flag (快照嚴格單租戶)', async () => {
    const l = await list(bTok);
    expect(l.body.flags.every((f: any) => !String(f.dedupeKey).includes('tenant-A'))).toBe(true);
  });

  it('scope 不足 (無 Flag.c/u) → upsert 403', async () => {
    const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
    const r = await put(ro, { dedupeKey: 'license-expiry:tenant-A:x:expiring' });
    expect(r.status).toBe(403);
  });

  it('dedupeKey 含注入字元 → 403', async () => {
    const r = await put(aTok, { dedupeKey: 'k&_security=x|tenant-B', message: 'x' });
    expect(r.status).toBe(403);
  });
});

/** 🔴 Critical：findByKey 出口 enforce——leaky 撈到他租戶 Flag 時，upsert/resolve 必 403 (防跨租戶奪取)。 */
describe('/flags Critical：跨租戶奪取防護 (findByKey 出口 enforce)', () => {
  let app: INestApplication;
  let bTok: string;
  beforeAll(async () => {
    // 種一筆 A 租戶 Flag；leaky store 搜尋無視 _security → 會把 A 的 Flag 回給 B。
    const aFlag: FhirResource = {
      resourceType: 'Flag',
      id: 'flagA',
      status: 'active',
      meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] },
      identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'license-expiry:tenant-A:p1:expiring' }],
    } as unknown as FhirResource;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(true, [aFlag])).compile(); // leaky=true
    app = moduleRef.createNestApplication();
    await app.init();
    bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('B 以 A 的 dedupeKey upsert → findByKey 撈到 A 的 Flag → 403 CROSS-TENANT (不得奪取)', async () => {
    const res = await request(app.getHttpServer())
      .put('/flags').set({ Authorization: `Bearer ${bTok}` })
      .send({ dedupeKey: 'license-expiry:tenant-A:p1:expiring', message: 'takeover attempt' });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
  });
});

/** Minor：upsert/resolve 的 findByKey 遇「不完整集合」→ 直接 fail-closed(無法確認不存在)。 */
describe('/flags upsert/resolve findByKey 不完整 → fail-closed', () => {
  let app: INestApplication;
  let tok: string;
  beforeAll(async () => {
    const partial: Partial<IFhirClient> = {
      async search(): Promise<FhirResource> {
        // 回「total=5 但只給 2 筆」→ 集合不完整，且不含目標 key。
        return {
          resourceType: 'Bundle', total: 5,
          entry: [
            { resource: { resourceType: 'Flag', id: 'x1', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'other' }] }, search: { mode: 'match' } },
            { resource: { resourceType: 'Flag', id: 'x2', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'other2' }] }, search: { mode: 'match' } },
          ],
        } as FhirResource;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(partial).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('upsert 新 key 但 findByKey 集合不完整 → 503 (不得當不存在而建立)', async () => {
    const res = await request(app.getHttpServer()).put('/flags').set({ Authorization: `Bearer ${tok}` }).send({ dedupeKey: 'missing-key', message: 'x' });
    expect(res.status).toBe(503);
  });
  it('resolve key 但 findByKey 集合不完整 → 503', async () => {
    const res = await request(app.getHttpServer()).post('/flags/resolve').set({ Authorization: `Bearer ${tok}` }).send({ dedupeKey: 'missing-key' });
    expect(res.status).toBe(503);
  });
});

/** Minor：resolve 僅 active→inactive；entered-in-error／缺 status 一律 resolved:false。 */
describe('/flags resolve 僅對 active 生效', () => {
  let app: INestApplication;
  let tok: string;
  beforeAll(async () => {
    const tag = [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }];
    const seed: FhirResource[] = [
      { resourceType: 'Flag', id: 'e1', status: 'entered-in-error', meta: { security: tag }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'eie-key' }] } as unknown as FhirResource,
      { resourceType: 'Flag', id: 'n1', meta: { security: tag }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'nostatus-key' }] } as unknown as FhirResource,
    ];
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, seed)).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('entered-in-error → resolved:false (非 active)', async () => {
    const res = await request(app.getHttpServer()).post('/flags/resolve').set({ Authorization: `Bearer ${tok}` }).send({ dedupeKey: 'eie-key' });
    expect(res.body.resolved).toBe(false);
  });
  it('缺 status → resolved:false', async () => {
    const res = await request(app.getHttpServer()).post('/flags/resolve').set({ Authorization: `Bearer ${tok}` }).send({ dedupeKey: 'nostatus-key' });
    expect(res.body.resolved).toBe(false);
  });
});

/** 🔴 M2：並發下 conditionalCreate 命中既有(created:false) → 必須 fall-through 刷新內容，不遺失本次 upsert。 */
describe('/flags 並發 create 命中既有 → 刷新 (created:false)', () => {
  let app: INestApplication;
  let tok: string;
  let updateCalled: boolean;
  beforeAll(async () => {
    updateCalled = false;
    const tenantTag = [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }];
    const existing: FhirResource = {
      resourceType: 'Flag', id: 'existing-1', status: 'active',
      meta: { security: tenantTag }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'race-key' }],
      period: { start: '1970-01-01T00:00:01.000Z' },
    } as unknown as FhirResource;
    const raceClient: Partial<IFhirClient> = {
      // findByKey：回完整空集 → 走 create 路徑。
      async search(): Promise<FhirResource> {
        return { resourceType: 'Bundle', total: 0, entry: [] } as FhirResource;
      },
      // 模擬並發：他請求已先建 → 回既有、created:false。
      async conditionalCreate() {
        return { resource: existing, created: false };
      },
      async update(_p, _rt, _id, resource): Promise<FhirResource> {
        updateCalled = true; // 刷新被呼叫
        return { ...resource, id: 'existing-1' } as FhirResource;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(raceClient).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('conditionalCreate created:false → 回 created:false 且有做 refresh(update)', async () => {
    const res = await request(app.getHttpServer())
      .put('/flags').set({ Authorization: `Bearer ${tok}` })
      .send({ dedupeKey: 'race-key', message: '刷新內容', createdAt: 9999 });
    expect([200, 201]).toContain(res.status);
    expect(res.body.created).toBe(false);
    expect(updateCalled).toBe(true); // 命中既有仍刷新，不遺失本次 upsert
  });
});

/** 🔴🔴 GET /flags 完整性 fail-closed：HAPI 回傳數 < total → 拒交部分快照 (丟錯)。 */
describe('/flags 快照不完整 → fail-closed (保護 reconcile 不誤關)', () => {
  let app: INestApplication;
  let tok: string;
  beforeAll(async () => {
    // 以 stub client 模擬「total=5 但只回 2 筆」的分頁不全情形。
    const partialClient: Partial<IFhirClient> = {
      async search(): Promise<FhirResource> {
        return {
          resourceType: 'Bundle',
          total: 5,
          entry: [
            { resource: { resourceType: 'Flag', id: 'f1', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'k1' }] } },
            { resource: { resourceType: 'Flag', id: 'f2', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'k2' }] } },
          ],
        } as FhirResource;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(partialClient).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('回傳數(2) < total(5) → 503，絕不交出部分快照', async () => {
    const res = await request(app.getHttpServer()).get('/flags').set({ Authorization: `Bearer ${tok}` });
    expect(res.status).toBe(503);
  });
});

/** 🔴🔴 即使回傳數==total，只要有 next 分頁連結 → 仍 fail-closed (還有下一頁)。 */
describe('/flags 有 next 分頁連結 → fail-closed', () => {
  let app: INestApplication;
  let tok: string;
  beforeAll(async () => {
    const nextLinkClient: Partial<IFhirClient> = {
      async search(): Promise<FhirResource> {
        return {
          resourceType: 'Bundle',
          total: 2,
          link: [{ relation: 'next', url: 'http://hapi/Flag?_getpages=xyz' }],
          entry: [
            { resource: { resourceType: 'Flag', id: 'f1', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'k1' }] } },
            { resource: { resourceType: 'Flag', id: 'f2', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'k2' }] } },
          ],
        } as FhirResource;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(nextLinkClient).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('有 next link → 503 (還有下一頁、不得當完整快照)', async () => {
    const res = await request(app.getHttpServer()).get('/flags').set({ Authorization: `Bearer ${tok}` });
    expect(res.status).toBe(503);
  });
});

/** 🔴🔴 缺 total (無法證明完整) → fail-closed。 */
describe('/flags 缺 total → fail-closed', () => {
  let app: INestApplication;
  let tok: string;
  beforeAll(async () => {
    const noTotalClient: Partial<IFhirClient> = {
      async search(): Promise<FhirResource> {
        return {
          resourceType: 'Bundle',
          // 刻意無 total 欄位
          entry: [
            { resource: { resourceType: 'Flag', id: 'f1', status: 'active', meta: { security: [{ system: 'https://ltcs-ng.tw/fhir/tenant', code: TENANT_A }] }, identifier: [{ system: 'https://ltcs-ng.tw/fhir/flag-dedupe', value: 'k1' }] } },
          ],
        } as FhirResource;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(noTotalClient).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  it('無 total → 503 (無法證明完整快照)', async () => {
    const res = await request(app.getHttpServer()).get('/flags').set({ Authorization: `Bearer ${tok}` });
    expect(res.status).toBe(503);
  });
});
