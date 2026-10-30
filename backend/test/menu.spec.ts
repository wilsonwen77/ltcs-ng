import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { MENU_CODE_SYSTEM, MENU_EXT } from '../src/menu/menu.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Basic.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ date: '2026-11-01', meal: 'lunch', dish: '蒸魚配時蔬', dietType: 'regular', ...overrides });

describe('Menu（菜單排程）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'menu-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/menu-items')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立菜單：201、Basic＋專屬碼＋日期/餐別/菜色/飲食型態(extension)；同 key 重放→200 同一筆', async () => {
    await boot(false);
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Basic');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: MENU_CODE_SYSTEM, code: 'menu-item' });
    const ext = first.body.resource.extension as Array<{ url: string; valueString?: string; valueCode?: string; valueDate?: string }>;
    expect(ext.find((e) => e.url === MENU_EXT.meal)?.valueCode).toBe('lunch');
    expect(ext.find((e) => e.url === MENU_EXT.dish)?.valueString).toBe('蒸魚配時蔬');
    expect(ext.find((e) => e.url === MENU_EXT.dietType)?.valueCode).toBe('regular');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('硬擋：餐別/飲食型態白名單外、缺菜色、不存在日期 → 400', async () => {
    await boot(false);
    expect((await submit(body({ meal: 'brunch' }), 'm-bad')).status).toBe(400);
    expect((await submit(body({ dietType: 'keto' }), 'd-bad')).status).toBe(400);
    expect((await submit(body({ dish: '' }), 'dish-empty')).status).toBe(400);
    expect((await submit(body({ date: '2026-02-30' }), 'date-imposs')).status).toBe(400);
    expect((await submit(body({ date: '2026/11/01' }), 'date-fmt')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400', async () => {
    await boot(false);
    const noKey = await request(app.getHttpServer()).post('/menu-items')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
  });

  it('冪等衝突：同 Idempotency-Key 但內容不同 → 409', async () => {
    await boot(false);
    expect((await submit(body({ dish: 'A' }), 'menu-conf')).status).toBe(201);
    expect((await submit(body({ dish: 'B' }), 'menu-conf')).status).toBe(409);
    expect((await submit(body({ dish: 'A' }), 'menu-conf')).status).toBe(200);
  });

  it('deny：缺 Basic.c 或 .r → 403', async () => {
    await boot(false);
    expect((await submit(body(), 'dn-1', 'user/Basic.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Basic.c')).status).toBe(403);
  });

  it('deny：patient 層 token 不得建立/讀取機構菜單 → 403', async () => {
    await boot(false);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Basic.cr' } });
    const post = await request(app.getHttpServer()).post('/menu-items')
      .set({ Authorization: `Bearer ${patientToken}`, 'Idempotency-Key': 'pt-1' }).send(body());
    expect(post.status).toBe(403);
    const get = await request(app.getHttpServer()).get('/menu-items').set({ Authorization: `Bearer ${patientToken}` });
    expect(get.status).toBe(403);
  });

  it('列菜單：回全租戶菜單（機構層）', async () => {
    await boot(false);
    await submit(body({ dish: 'A' }), 'l-1');
    await submit(body({ dish: 'B', meal: 'dinner' }), 'l-2');
    const r = await request(app.getHttpServer()).get('/menu-items')
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.code.coding[0].code).toBe('menu-item');
  });

  it('落地完整性：下游竄改 dish extension 卻保留指紋 → 拒（403）', async () => {
    class DishTamperStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const ext = (r as { extension?: Array<{ url?: unknown; valueString?: unknown }> }).extension;
        if (rt === 'Basic' && Array.isArray(ext)) {
          const copy = JSON.parse(JSON.stringify(r)) as { extension?: Array<{ url?: unknown; valueString?: unknown }> };
          for (const e of copy.extension ?? []) {
            if (e.url === MENU_EXT.dish) e.valueString = 'TAMPERED';
          }
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new DishTamperStore(false);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const dApp = mr.createNestApplication();
    await dApp.init();
    const r = await request(dApp.getHttpServer()).post('/menu-items')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'menu-tamper' }).send(body());
    expect(r.status).toBe(403);
    await dApp.close();
  });

  it('落地完整性（型別替換）：下游把 date 由 valueDate 換成同值 valueString → 拒（403）', async () => {
    class TypeSwapStore extends FakeFhirStore {
      async read(p: string, rt: string, id: string): Promise<FhirResource> {
        const r = await super.read(p, rt, id);
        const ext = (r as { extension?: Array<{ url?: unknown; valueDate?: unknown }> }).extension;
        if (rt === 'Basic' && Array.isArray(ext)) {
          const copy = JSON.parse(JSON.stringify(r)) as { extension?: Array<Record<string, unknown>> };
          for (const e of copy.extension ?? []) {
            if (e.url === MENU_EXT.date && typeof e.valueDate === 'string') {
              e.valueString = e.valueDate; delete e.valueDate; // 同值、不同型別
            }
          }
          return copy as unknown as FhirResource;
        }
        return r;
      }
    }
    const store = new TypeSwapStore(false);
    const mr = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const tApp = mr.createNestApplication();
    await tApp.init();
    const r = await request(tApp.getHttpServer()).post('/menu-items')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'menu-typeswap' }).send(body());
    expect(r.status).toBe(403);
    await tApp.close();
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
    const r = await request(cApp.getHttpServer()).post('/menu-items')
      .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'menu-createdtamper' }).send(body());
    expect(r.status).toBe(403);
    await cApp.close();
  });

  it('dependency（租戶隔離，C-01 fail-closed）：leaky 跨租戶 Basic → 列表 403 CROSS-TENANT', async () => {
    const bMenu: FhirResource = {
      resourceType: 'Basic', id: 'menu-b',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1' },
      code: { coding: [{ system: MENU_CODE_SYSTEM, code: 'menu-item' }] },
    } as FhirResource;
    await boot(true, [...SEED, bMenu]);
    const r = await request(app.getHttpServer()).get('/menu-items')
      .set({ Authorization: `Bearer ${token('user/Basic.r')}` });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });
});
