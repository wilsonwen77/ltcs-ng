import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EStampModule } from '../src/estamp/estamp.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { E_STAMP_CODE, E_STAMP_TYPE_SYSTEM } from '../src/estamp/estamp.contract';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

function stampDoc(id: string, tenant: string): FhirResource {
  return {
    resourceType: 'DocumentReference', id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    status: 'current', type: { coding: [{ system: E_STAMP_TYPE_SYSTEM, code: E_STAMP_CODE }] },
    content: [{ attachment: { url: 'Binary/img-x' } }],
  } as FhirResource;
}
class HistoryStore extends FakeFhirStore { async search(): Promise<FhirResource> { return { resourceType: 'Bundle', type: 'history', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] }, entry: [] } as unknown as FhirResource; } }

async function boot(store: FakeFhirStore): Promise<INestApplication> {
  const ref = await Test.createTestingModule({ imports: [AppModule, EStampModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = ref.createNestApplication(); await app.init(); return app;
}

describe('E-stamp (facility-level DocumentReference, reference-only)', () => {
  let app: INestApplication;
  beforeEach(async () => { app = await boot(new FakeFhirStore(false)); });
  afterEach(async () => app?.close());

  const auth = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/DocumentReference.crs' } })}`;
  const submit = (body: Record<string, unknown> = {}, key = 'st-1') => request(app.getHttpServer()).post('/e-stamps').set({ Authorization: auth, 'Idempotency-Key': key }).send({ title: '機構官防', imageRef: 'Binary/stamp-123', ...body });

  it('allow：建立電子章(存參照)＋冪等重放；readback 帶 attachment.url 參照', async () => {
    const first = await submit(); const replay = await submit();
    expect(first.status).toBe(201); expect(first.body.resource.resourceType).toBe('DocumentReference');
    expect(first.body.resource.content[0].attachment.url).toBe('Binary/stamp-123');
    expect(replay.status).toBe(200); expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('🔴 冪等衝突：同 key 換 title → 409', async () => {
    expect((await submit({ title: '甲章' }, 'st-c')).status).toBe(201);
    const conflict = await submit({ title: '乙章' }, 'st-c');
    expect(conflict.status).toBe(409); expect(conflict.body.code).toBe('LTCS-E-STAMP-409-IDEMPOTENCY-CONFLICT');
  });

  it('🔴 deny：缺 title→400；外部 URL/實體檔 imageRef→400(紅線只收參照)；缺 scope→403；patient-scope→403', async () => {
    expect((await submit({ title: '' }, 'st-x')).status).toBe(400);
    expect((await submit({ imageRef: 'https://evil.example/stamp.png' }, 'st-u')).status).toBe(400);
    expect((await submit({ imageRef: 'data:image/png;base64,AAAA' }, 'st-d')).status).toBe(400);
    const noCreate = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/DocumentReference.rs' } })}`;
    expect((await request(app.getHttpServer()).post('/e-stamps').set({ Authorization: noCreate, 'Idempotency-Key': 'st-ns' }).send({ title: 'x', imageRef: 'Binary/y' })).status).toBe(403);
    const fam = `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1' })}`;
    const r = await request(app.getHttpServer()).post('/e-stamps').set({ Authorization: fam, 'Idempotency-Key': 'st-fp' }).send({ title: 'x', imageRef: 'Binary/y' });
    expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-PATIENT');
  });

  it('list：只回本租戶電子章', async () => {
    await submit({}, 'st-l');
    const r = await request(app.getHttpServer()).get('/e-stamps/active').set({ Authorization: auth });
    expect(r.status).toBe(200); expect(r.body.total).toBe(1); expect(r.body.entries[0].type.coding[0].code).toBe('e-stamp');
  });

  it('list 租戶隔離：leaky 下游含 B 租戶→403 CROSS-TENANT', async () => {
    const leaky = await boot(new FakeFhirStore(true, [...SEED, stampDoc('st-B1', TENANT_B)]));
    try {
      const r = await request(leaky.getHttpServer()).get('/e-stamps/active').set({ Authorization: auth });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    } finally { await leaky.close(); }
  });

  it('🔴 dependency(list)：type:history(非 searchset)→503', async () => {
    const h = await boot(new HistoryStore(false));
    try { expect((await request(h.getHttpServer()).get('/e-stamps/active').set({ Authorization: auth })).status).toBe(503); } finally { await h.close(); }
  });
});
