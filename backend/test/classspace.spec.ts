import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ClassSpaceModule } from '../src/classspace/classspace.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { CLASS_SPACE_CODE, CLASS_SPACE_TYPE_SYSTEM } from '../src/classspace/classspace.contract';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

function spaceLoc(id: string, name: string, tenant: string): FhirResource {
  return {
    resourceType: 'Location', id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    status: 'active', name, type: [{ coding: [{ system: CLASS_SPACE_TYPE_SYSTEM, code: CLASS_SPACE_CODE }] }],
  } as FhirResource;
}
class HistoryStore extends FakeFhirStore { async search(): Promise<FhirResource> { return { resourceType: 'Bundle', type: 'history', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] }, entry: [] } as unknown as FhirResource; } }

async function boot(store: FakeFhirStore): Promise<INestApplication> {
  const ref = await Test.createTestingModule({ imports: [AppModule, ClassSpaceModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = ref.createNestApplication(); await app.init(); return app;
}

describe('Class space (facility-level Location)', () => {
  let app: INestApplication;
  beforeEach(async () => { app = await boot(new FakeFhirStore(false)); });
  afterEach(async () => app?.close());

  const auth = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Location.crs' } })}`;
  const submit = (body: Record<string, unknown> = {}, key = 'cs-1') => request(app.getHttpServer()).post('/class-spaces').set({ Authorization: auth, 'Idempotency-Key': key }).send({ name: 'A 班教室', capacity: 20, ...body });

  it('allow：建立班級空間＋冪等重放；readback 帶 class-space type', async () => {
    const first = await submit(); const replay = await submit();
    expect(first.status).toBe(201); expect(first.body.resource.resourceType).toBe('Location');
    expect(first.body.resource.type[0].coding[0]).toMatchObject({ system: CLASS_SPACE_TYPE_SYSTEM, code: 'class-space' });
    expect(replay.status).toBe(200); expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('🔴 冪等衝突：同 key 換 capacity → 409', async () => {
    expect((await submit({ capacity: 10 }, 'cs-c')).status).toBe(201);
    const conflict = await submit({ capacity: 30 }, 'cs-c');
    expect(conflict.status).toBe(409); expect(conflict.body.code).toBe('LTCS-CLASS-SPACE-409-IDEMPOTENCY-CONFLICT');
  });

  it('deny：缺 name→400；非法 capacity→400；缺 Location.c→403；patient-scope→403 CROSS-PATIENT', async () => {
    expect((await submit({ name: '' }, 'cs-x')).status).toBe(400);
    expect((await submit({ capacity: -5 }, 'cs-y')).status).toBe(400);
    const noCreate = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Location.rs' } })}`;
    expect((await request(app.getHttpServer()).post('/class-spaces').set({ Authorization: noCreate, 'Idempotency-Key': 'cs-ns' }).send({ name: 'B' })).status).toBe(403);
    const fam = `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1' })}`;
    const r = await request(app.getHttpServer()).post('/class-spaces').set({ Authorization: fam, 'Idempotency-Key': 'cs-fp' }).send({ name: 'C' });
    expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-PATIENT');
  });

  it('list：只回本租戶班級空間', async () => {
    await submit({}, 'cs-l');
    const r = await request(app.getHttpServer()).get('/class-spaces/active').set({ Authorization: auth });
    expect(r.status).toBe(200); expect(r.body.total).toBe(1); expect(r.body.entries[0].type[0].coding[0].code).toBe('class-space');
  });

  it('list 租戶隔離：leaky 下游含 B 租戶→403 CROSS-TENANT', async () => {
    const leaky = await boot(new FakeFhirStore(true, [...SEED, spaceLoc('cs-B1', 'B班', TENANT_B)]));
    try {
      const r = await request(leaky.getHttpServer()).get('/class-spaces/active').set({ Authorization: auth });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    } finally { await leaky.close(); }
  });

  it('🔴 dependency(list)：type:history(非 searchset)→503', async () => {
    const h = await boot(new HistoryStore(false));
    try { expect((await request(h.getHttpServer()).get('/class-spaces/active').set({ Authorization: auth })).status).toBe(503); } finally { await h.close(); }
  });
});
