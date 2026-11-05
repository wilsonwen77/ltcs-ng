import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { INVENTORY_CODE_SYSTEM, INVENTORY_EXT, INVENTORY_MOVEMENT_EXT } from '../src/inventory/inventory.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Basic.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ name: '成人紙尿褲 L', category: 'medical-supply', quantity: 120, unit: '件', ...overrides });

describe('Inventory（倉儲庫存品項）endpoint', () => {
  let app: INestApplication;

  async function boot(leaky: boolean, seed: FhirResource[] = SEED): Promise<void> {
    const store = new FakeFhirStore(leaky, seed);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }
  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'inv-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/inventory-items')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立品項：201、Basic＋專屬碼＋品名/類別/數量/單位(extension)；同 key 重放→200 同一筆', async () => {
    await boot(false);
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Basic');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: INVENTORY_CODE_SYSTEM, code: 'inventory-item' });
    const ext = first.body.resource.extension as Array<{ url: string; valueString?: string; valueCode?: string; valueInteger?: number }>;
    expect(ext.find((e) => e.url === INVENTORY_EXT.name)?.valueString).toBe('成人紙尿褲 L');
    expect(ext.find((e) => e.url === INVENTORY_EXT.category)?.valueCode).toBe('medical-supply');
    expect(ext.find((e) => e.url === INVENTORY_EXT.quantity)?.valueInteger).toBe(120);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('硬擋：類別白名單外/數量非整數或負/缺品名或單位 → 400', async () => {
    await boot(false);
    expect((await submit(body({ category: 'weapon' }), 'c-bad')).status).toBe(400);
    expect((await submit(body({ quantity: -1 }), 'q-neg')).status).toBe(400);
    expect((await submit(body({ quantity: 1.5 }), 'q-frac')).status).toBe(400);
    expect((await submit(body({ name: '' }), 'n-empty')).status).toBe(400);
    expect((await submit(body({ unit: '' }), 'u-empty')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；到期日格式錯 → 400', async () => {
    await boot(false);
    const noKey = await request(app.getHttpServer()).post('/inventory-items')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ expiry: '2026/1/1' }), 'e-bad')).status).toBe(400);
    expect((await submit(body({ expiry: '2026-12-31' }), 'e-ok')).status).toBe(201);
  });

  it('deny：缺 Basic.c 或 .r → 403', async () => {
    await boot(false);
    expect((await submit(body(), 'dn-1', 'user/Basic.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Basic.c')).status).toBe(403);
  });

  it('列庫存：回全租戶庫存品項（機構層）', async () => {
    await boot(false);
    await submit(body({ name: 'A' }), 'l-1');
    await submit(body({ name: 'B', category: 'linen' }), 'l-2');
    const r = await request(app.getHttpServer()).get('/inventory-items')
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.code.coding[0].code).toBe('inventory-item');
  });

  it('Major1 退修：patient 層 token 不得讀機構庫存 → 403（POST 與 GET 皆拒）', async () => {
    await boot(false);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Basic.cr' } });
    const post = await request(app.getHttpServer()).post('/inventory-items')
      .set({ Authorization: `Bearer ${patientToken}`, 'Idempotency-Key': 'pt-1' }).send(body());
    expect(post.status).toBe(403);
    const get = await request(app.getHttpServer()).get('/inventory-items').set({ Authorization: `Bearer ${patientToken}` });
    expect(get.status).toBe(403);
  });

  it('Major2 退修：同 Idempotency-Key 但內容不同 → 409（不得靜默回舊值）', async () => {
    await boot(false);
    const first = await submit(body({ name: 'A', quantity: 10 }), 'inv-conf');
    expect(first.status).toBe(201);
    const conflict = await submit(body({ name: 'A', quantity: 999 }), 'inv-conf');
    expect(conflict.status).toBe(409);
    const again = await submit(body({ name: 'A', quantity: 10 }), 'inv-conf');
    expect(again.status).toBe(200);
  });

  it('Minor1 退修：不存在的到期日（2026-02-30）→ 400', async () => {
    await boot(false);
    expect((await submit(body({ expiry: '2026-02-30' }), 'e-imposs')).status).toBe(400);
    expect((await submit(body({ expiry: '2026-13-01' }), 'e-mon')).status).toBe(400);
  });

  it('落地完整性：下游竄改 name extension 卻保留指紋 → 拒（403）', async () => {
    class NameTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const ext = (r as { extension?: Array<{ url?: unknown; valueString?: unknown }> }).extension;
        if (rt === 'Basic' && Array.isArray(ext)) {
          const copy = JSON.parse(JSON.stringify(r)) as { extension?: Array<{ url?: unknown; valueString?: unknown }> };
          for (const e of copy.extension ?? []) {
            if (e.url === INVENTORY_EXT.name) e.valueString = 'TAMPERED';
          }
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new NameTamperStore(false);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const nApp = mr.createNestApplication();
    await nApp.init();
    const r = await request(nApp.getHttpServer()).post('/inventory-items')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'inv-tamper' }).send(body({ expiry: '2026-12-31' }));
    expect(r.status).toBe(403);
    await nApp.close();
  });

  it('落地完整性（created）：下游竄改 created 卻保留指紋 → created 路徑拒（403）', async () => {
    class CreatedTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        if (rt === 'Basic' && typeof (r as { created?: unknown }).created === 'string') {
          return { ...(r as Record<string, unknown>), created: '1999-01-01' } as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new CreatedTamperStore(false);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const cApp = mr.createNestApplication();
    await cApp.init();
    const r = await request(cApp.getHttpServer()).post('/inventory-items')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'inv-createdtamper' }).send(body());
    expect(r.status).toBe(403);
    await cApp.close();
  });

  it('dependency（租戶隔離，C-01 fail-closed）：下游外洩(leaky) 跨租戶 Basic → 列表 403 CROSS-TENANT', async () => {
    const bInv: FhirResource = {
      resourceType: 'Basic', id: 'inv-b',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1' },
      code: { coding: [{ system: INVENTORY_CODE_SYSTEM, code: 'inventory-item' }] },
    } as FhirResource;
    await boot(true, [...SEED, bInv]);
    const r = await request(app.getHttpServer()).get('/inventory-items')
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  // ---- 庫存進出異動（append-only 流水帳；落版門檻「庫存異動」）----
  const createItem = async (qty = 120, idemKey = 'inv-mv-item'): Promise<string> => {
    const r = await submit(body({ quantity: qty }), idemKey);
    return r.body.resource.id as string;
  };
  const move = (itemId: string, payload: Record<string, unknown>, idemKey: string, scope = 'user/Basic.cr') =>
    request(app.getHttpServer())
      .post(`/inventory-items/${itemId}/movements`)
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);
  const listMoves = (itemId: string) =>
    request(app.getHttpServer()).get(`/inventory-items/${itemId}/movements`)
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });

  it('庫存異動：out/in/adjust 改變餘額；GET 回流水帳＋目前庫存', async () => {
    await boot(false);
    const id = await createItem(120);
    expect((await move(id, { type: 'out', quantity: 20 }, 'mv-out')).body.balanceAfter).toBe(100);
    expect((await move(id, { type: 'in', quantity: 30 }, 'mv-in')).body.balanceAfter).toBe(130);
    expect((await move(id, { type: 'adjust', delta: -5 }, 'mv-adj')).body.balanceAfter).toBe(125);
    const list = await listMoves(id);
    expect(list.status).toBe(200);
    expect(list.body.base).toBe(120);
    expect(list.body.balance).toBe(125);
    expect(list.body.total).toBe(3);
  });

  it('庫存異動防呆：扣超過現有 → 409 INSUFFICIENT-STOCK（不落帳）', async () => {
    await boot(false);
    const id = await createItem(10);
    const over = await move(id, { type: 'out', quantity: 11 }, 'mv-over');
    expect(over.status).toBe(409);
    expect(JSON.stringify(over.body)).toContain('INSUFFICIENT-STOCK');
    const list = await listMoves(id);
    expect(list.body.balance).toBe(10);
    expect(list.body.total).toBe(0);
  });

  it('庫存異動冪等：同 Idempotency-Key 重放只扣一次', async () => {
    await boot(false);
    const id = await createItem(100);
    expect((await move(id, { type: 'out', quantity: 40 }, 'mv-dup')).body.balanceAfter).toBe(60);
    const replay = await move(id, { type: 'out', quantity: 40 }, 'mv-dup');
    expect(replay.status).toBe(200);
    expect(replay.body.created).toBe(false);
    const list = await listMoves(id);
    expect(list.body.balance).toBe(60);
    expect(list.body.total).toBe(1);
  });

  it('庫存異動冪等衝突：同 key 不同內容 → 409 IDEMPOTENCY-CONFLICT', async () => {
    await boot(false);
    const id = await createItem(100);
    await move(id, { type: 'out', quantity: 40 }, 'mv-cf');
    const conflict = await move(id, { type: 'out', quantity: 10 }, 'mv-cf');
    expect(conflict.status).toBe(409);
    expect(JSON.stringify(conflict.body)).toContain('IDEMPOTENCY-CONFLICT');
  });

  it('庫存異動硬擋：型別外/量非正整數/adjust delta=0 → 400；不存在品項 → 400 NOT-FOUND', async () => {
    await boot(false);
    const id = await createItem(50);
    expect((await move(id, { type: 'teleport', quantity: 1 }, 'mv-bt')).status).toBe(400);
    expect((await move(id, { type: 'out', quantity: 0 }, 'mv-bq')).status).toBe(400);
    expect((await move(id, { type: 'out', quantity: 1.5 }, 'mv-bf')).status).toBe(400);
    expect((await move(id, { type: 'adjust', delta: 0 }, 'mv-ba')).status).toBe(400);
    const notFound = await move('nonexistent-item', { type: 'in', quantity: 5 }, 'mv-nf');
    expect(notFound.status).toBe(400);
    expect(JSON.stringify(notFound.body)).toContain('NOT-FOUND');
  });

  it('庫存異動 deny：patient 層 → 403；缺 Basic.c → 403', async () => {
    await boot(false);
    const id = await createItem(50);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Basic.cr' } });
    const pt = await request(app.getHttpServer()).post(`/inventory-items/${id}/movements`)
      .set({ Authorization: `Bearer ${patientToken}`, 'Idempotency-Key': 'mv-pt' }).send({ type: 'in', quantity: 1 });
    expect(pt.status).toBe(403);
    expect((await move(id, { type: 'in', quantity: 1 }, 'mv-noc', 'user/Basic.r')).status).toBe(403);
  });

  it('庫存異動租戶隔離：A 對 B 租戶品項記異動 → 403 CROSS-TENANT（逐物件授權擋）', async () => {
    const bInv: FhirResource = {
      resourceType: 'Basic', id: 'inv-b1',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1' },
      code: { coding: [{ system: INVENTORY_CODE_SYSTEM, code: 'inventory-item' }] },
      extension: [{ url: INVENTORY_EXT.quantity, valueInteger: 50 }],
    } as FhirResource;
    await boot(false, [...SEED, bInv]);
    const r = await move('inv-b1', { type: 'out', quantity: 1 }, 'mv-xt');
    expect(r.status).toBe(403); // 讀回 B 品項 → enforce 擋跨租戶
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('異質審 #1 退修：同 Idempotency-Key 用於不同品項互不干擾（不跨品項誤命中、不靜默遺失）', async () => {
    await boot(false);
    const x = await createItem(50, 'item-x');
    const y = await createItem(50, 'item-y');
    const mx = await move(x, { type: 'out', quantity: 5 }, 'shared-key');
    const my = await move(y, { type: 'in', quantity: 30 }, 'shared-key');
    expect(mx.status).toBe(201);
    expect(my.status).toBe(201); // 不因同 key 被 X 的異動命中而回 created:false
    expect(mx.body.balanceAfter).toBe(45);
    expect(my.body.balanceAfter).toBe(80);
    expect((await listMoves(x)).body.balance).toBe(45);
    expect((await listMoves(y)).body.balance).toBe(80); // Y 的 +30 未遺失
  });

  it('異質審 #2 退修：下游竄改異動 delta 卻保留識別碼 → 拒（403）', async () => {
    class DeltaTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const ext = (r as { extension?: Array<{ url?: unknown; valueInteger?: unknown }> }).extension;
        if (rt === 'Basic' && Array.isArray(ext) && ext.some((e) => e.url === INVENTORY_MOVEMENT_EXT.delta)) {
          const copy = JSON.parse(JSON.stringify(r)) as { extension?: Array<{ url?: unknown; valueInteger?: unknown }> };
          for (const e of copy.extension ?? []) if (e.url === INVENTORY_MOVEMENT_EXT.delta) e.valueInteger = -999;
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new DeltaTamperStore(false);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const nApp = mr.createNestApplication();
    await nApp.init();
    const createRes = await request(nApp.getHttpServer()).post('/inventory-items')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'dt-item' }).send(body({ quantity: 50 }));
    const id = createRes.body.resource.id as string;
    const r = await request(nApp.getHttpServer()).post(`/inventory-items/${id}/movements`)
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'dt-mv' }).send({ type: 'out', quantity: 5 });
    expect(r.status).toBe(403);
    await nApp.close();
  });
});
