import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FieldCryptoService } from '../src/deid/field-crypto.service';
import { EncryptTransformService } from '../src/deid/encrypt-transform.service';
import { PiiUnmaskService } from '../src/deid/pii-unmask.service';
import { PII_FIELD_POLICY } from '../src/deid/pii-policy';
import { CAREGIVER_NATIONAL_ID_EXT } from '../src/intake/caseprofile.contract';
import { parseScopeList } from '../src/auth/scope';
import { SmartContext } from '../src/auth/smart-context';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * CR-18 R2.4 讀路徑解密閘＋匯出遮罩（控制 session 於 fhir.controller 接線）驗收＋故意違規被擋活證。
 * 落點：GET read/search/history 回應套解密閘（授權解密、否則遮罩）；$export 一律遮罩。
 */
const NID = 'A123456789';

/** 以測試 KEK（jest.setup 注入）造一筆「身分證已加密」的 RelatedPerson。 */
function encryptedRp(id: string, patientId: string, nid: string): FhirResource {
  const crypto = new FieldCryptoService({ enabled: true, kek: process.env.LTCS_FIELD_KEK! });
  const xform = new EncryptTransformService(crypto);
  const rp: FhirResource = {
    resourceType: 'RelatedPerson', id,
    meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' },
    patient: { reference: `Patient/${patientId}` },
    extension: [{ url: CAREGIVER_NATIONAL_ID_EXT, valueString: nid }],
  } as FhirResource;
  xform.encryptResourcePii(rp, PII_FIELD_POLICY);
  return rp;
}

const adminCtx = {
  tenant: TENANT_A, subject: 'admin-A', patient: undefined,
  scopes: parseScopeList('user/PiiUnmaskAssignment.c'),
} as unknown as SmartContext;

const nidOf = (rp: any) => (rp.extension ?? []).find((e: any) => e.url === CAREGIVER_NATIONAL_ID_EXT);

async function boot(seed: FhirResource[]): Promise<INestApplication> {
  const store = new FakeFhirStore(false, seed);
  const ref = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = ref.createNestApplication(); await app.init();
  return app;
}

describe('CR-18 R2.4 讀路徑解密閘＋匯出遮罩', () => {
  let app: INestApplication;
  beforeEach(async () => { app = await boot([...SEED, encryptedRp('rp-enc', 'pat-A1', NID)]); });
  afterEach(async () => app?.close());

  // principal＝ctx.subject＝token.fhirUser（smart-token.service：fhirUser ?? sub）。
  const SUP_PRINCIPAL = `Practitioner/supervisor-${TENANT_A}`;
  const supA = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor' })}`;             // fhirUser=SUP_PRINCIPAL
  const supB = `Bearer ${mintToken({ tenant: TENANT_B, role: 'supervisor' })}`;
  const unassignedA = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { fhirUser: `Practitioner/nobody-${TENANT_A}` } })}`;

  function grant() {
    const pii = app.get(PiiUnmaskService);
    pii.assign(adminCtx, SUP_PRINCIPAL);
    pii.linkServiceRelationship(adminCtx, SUP_PRINCIPAL, 'pat-A1');
  }

  it('🔴 allow：被指派＋有服務關係者 GET → 解密見原號', async () => {
    grant();
    const r = await request(app.getHttpServer()).get('/fhir/RelatedPerson/rp-enc').set({ Authorization: supA });
    expect(r.status).toBe(200);
    expect(nidOf(r.body).valueString).toBe(NID);
  });

  it('🔴 deny（故意違規被擋）：未被指派者 GET → 遮罩，絕不見原號', async () => {
    const r = await request(app.getHttpServer()).get('/fhir/RelatedPerson/rp-enc').set({ Authorization: unassignedA });
    expect(r.status).toBe(200);
    expect(nidOf(r.body).valueString).toBe('[REDACTED-ID]');
    expect(JSON.stringify(r.body)).not.toContain(NID);
  });

  it('🔴 deny：被指派但無該住民服務關係 → 遮罩（F6 收斂服務關係）', async () => {
    app.get(PiiUnmaskService).assign(adminCtx, SUP_PRINCIPAL); // 指派但不 link
    const r = await request(app.getHttpServer()).get('/fhir/RelatedPerson/rp-enc').set({ Authorization: supA });
    expect(r.status).toBe(200);
    expect(nidOf(r.body).valueString).toBe('[REDACTED-ID]');
    expect(JSON.stringify(r.body)).not.toContain(NID);
  });

  it('🔴 deny：跨租戶 GET（B token 取 A 資源）→ 403 CROSS-TENANT（連密文都不外送）', async () => {
    grant();
    const r = await request(app.getHttpServer()).get('/fhir/RelatedPerson/rp-enc').set({ Authorization: supB });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    expect(JSON.stringify(r.body)).not.toContain(NID);
  });

  it('🔴 匯出遮罩：$export 一律遮罩（即使授權者），NDJSON 不含原號', async () => {
    grant();
    const r = await request(app.getHttpServer()).get('/fhir/RelatedPerson/$export').set({ Authorization: supA });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(NID);
    expect(r.text).toContain('[REDACTED-ID]');
  });

  it('🔴 Bundle 多住民逐資源：search 只解有服務關係住民，他住民仍遮罩', async () => {
    const local = await boot([...SEED, encryptedRp('rp-enc', 'pat-A1', NID), encryptedRp('rp-enc-a2', 'pat-A2', 'B223456788')]);
    try {
      const pii = local.get(PiiUnmaskService);
      pii.assign(adminCtx, SUP_PRINCIPAL);
      pii.linkServiceRelationship(adminCtx, SUP_PRINCIPAL, 'pat-A1'); // 只與 pat-A1 有關係
      const r = await request(local.getHttpServer()).get('/fhir/RelatedPerson').set({ Authorization: supA });
      expect(r.status).toBe(200);
      const body = JSON.stringify(r.body);
      expect(body).toContain(NID);               // pat-A1 有關係 → 解密
      expect(body).not.toContain('B223456788');  // pat-A2 無關係 → 遮罩
    } finally { await local.close(); }
  });
});
