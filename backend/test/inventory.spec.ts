import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { INVENTORY_CODE_SYSTEM, INVENTORY_EXT } from '../src/inventory/inventory.contract';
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
});
