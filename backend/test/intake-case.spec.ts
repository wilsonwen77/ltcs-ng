import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';
import { INTAKE_IDEMPOTENCY_SYSTEM } from '../src/intake/intake.controller';
import {
  CAREGIVER_ROLE_EXT, CAREGIVER_NATIONAL_ID_EXT, DISABILITY_LEVEL_EXT, PATIENT_WELFARE_STATUS_EXT,
  INDIGENOUS_EXT, FACILITY_MILEAGE_EXT, GENOGRAM_EXT, GEOLOCATION_EXT,
} from '../src/intake/caseprofile.contract';
import { FieldCryptoService } from '../src/deid/field-crypto.service';
import { EncryptTransformService } from '../src/deid/encrypt-transform.service';
import { PII_FIELD_POLICY } from '../src/deid/pii-policy';

/**
 * Batch1-2 r2：POST /intake/case 交易性開案聚合端點驗收 (worker-b)。
 * IC1 交易全成功/中途失敗整體回滾；IC2 租戶蓋章+fail-closed+Idempotency-Key 去重+跨租戶不可見；
 * IC3 回應去敏(病人姓名保留、PII 抹除)+契約欄位(方案 A)。確定性 FakeFhirStore(非 leaky、空種子)。
 */
async function makeApp(): Promise<{ app: INestApplication; store: FakeFhirStore }> {
  const store = new FakeFhirStore(false, []);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT)
    .useValue(store)
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return { app, store };
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

const fullIntake = () => ({
  patient: { name: [{ text: '林小華' }], gender: 'female' },
  relatedPerson: { name: [{ text: '林大哥' }], relationship: [{ text: '兄' }] },
  episodeOfCare: { cmsLevel: 'CMS-3' },
  coverage: { payor: [{ display: '長照給付' }] },
  bedAssignment: { period: { start: '2026-10-23' } },
});

const postCase = (app: INestApplication, tok: string, key: string, body: object) =>
  request(app.getHttpServer()).post('/intake/case').set(bearer(tok)).set('Idempotency-Key', key).send(body);

describe('POST /intake/case 交易性開案聚合 (Batch1-2 r2)', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  beforeEach(async () => { ({ app, store } = await makeApp()); });
  afterEach(async () => { await app?.close(); });

  // ─────────── IC1：交易全成功 / 中途失敗整體回滾 ───────────
  describe('IC1 交易性建檔 + 回滾', () => {
    it('全成功：一次 POST 串接 Patient+RelatedPerson+EpisodeOfCare+Coverage+BedAssignment → 201、各 id 齊、蓋本租戶', async () => {
      const r = await postCase(app, supA(), 'case-key-1', fullIntake());
      expect(r.status).toBe(201);
      expect(r.body.created).toBe(true);
      expect(r.body.caseId).toBeTruthy();
      expect(r.body.patientId).toBeTruthy();
      expect(r.body.episodeOfCareId).toBeTruthy();
      expect(r.body.relatedPersonId).toBeTruthy();
      expect(r.body.coverageId).toBeTruthy();
      expect(r.body.bedAssignmentId).toBeTruthy();
      // 每個建立的資源皆蓋本租戶 tag
      for (const res of r.body.resources) {
        const codes = (res.meta?.security ?? []).map((s: any) => s.code);
        expect(codes).toContain(TENANT_A);
      }
      // 開案參照住民、CMS 等級落地
      const eoc = r.body.resources.find((x: any) => x.resourceType === 'EpisodeOfCare');
      expect(JSON.stringify(eoc.patient.reference)).toContain(`Patient/${r.body.patientId}`);
      expect(JSON.stringify(eoc.type)).toContain('CMS-3');
      // 完整 5 資源皆建立
      expect(r.body.resources.length).toBe(5);
    });

    it('🔴 中途失敗 → 整體回滾(不留半套)：交易在 Coverage 失敗 → 503 且事後查無 Patient', async () => {
      store.failTransactionOnType = 'Coverage'; // 模擬 HAPI 於 Coverage 拒絕
      const r = await postCase(app, supA(), 'case-key-rollback', fullIntake());
      expect(r.status).toBe(503); // 交易失敗 → FhirUnavailable 503 (不留半套)
      // 事後查詢：Patient 與 EpisodeOfCare 皆完全沒有落地(原子回滾，非只回滾 Coverage)
      const sp = await request(app.getHttpServer()).get('/fhir/Patient').set(bearer(supA()));
      expect(sp.status).toBe(200);
      expect((sp.body.entry ?? []).length).toBe(0); // 零 Patient
      const se = await request(app.getHttpServer()).get('/fhir/EpisodeOfCare').set(bearer(supA()));
      expect((se.body.entry ?? []).length).toBe(0); // 零 EpisodeOfCare
    });
  });

  // ─────────── IC2：租戶蓋章 / fail-closed / 冪等 / 跨租戶 ───────────
  describe('IC2 租戶蓋章 + fail-closed + Idempotency-Key 去重 + 跨租戶不可見', () => {
    it('🔴 deny：無 token → 403', async () => {
      const r = await request(app.getHttpServer()).post('/intake/case').set('Idempotency-Key', 'k').send(fullIntake());
      expect(r.status).toBe(403);
    });

    it('🔴 deny：缺 Idempotency-Key → 403', async () => {
      const r = await request(app.getHttpServer()).post('/intake/case').set(bearer(supA())).send(fullIntake());
      expect(r.status).toBe(403);
    });

    it('🔴 deny：patient-level token 不得開新案 → 403', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/*.cruds' } });
      const r = await postCase(app, fam, 'case-key-pt', fullIntake());
      expect(r.status).toBe(403);
    });

    it('🔴 deny：patient 夾帶「他租戶」標籤 → 403 CROSS-TENANT (不信前端 tenant)', async () => {
      const body = { ...fullIntake(), patient: { name: [{ text: '林小華' }], meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } } };
      const r = await postCase(app, supA(), 'case-key-spoof', body);
      expect(r.status).toBe(403);
    });

    it('🔴 deny：scope 不足(唯讀) → 403', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await postCase(app, ro, 'case-key-ro', fullIntake());
      expect(r.status).toBe(403);
    });

    it('🔴 deny：非法 Idempotency-Key(含空白/特殊字元) → 403 (防注入)', async () => {
      const r = await postCase(app, supA(), 'bad key & inject', fullIntake());
      expect(r.status).toBe(403);
    });

    it('冪等：同 Idempotency-Key 重放 → 第二次 created:false 且同 caseId (只落一套)', async () => {
      const first = await postCase(app, supA(), 'case-key-idem', fullIntake());
      expect(first.status).toBe(201);
      expect(first.body.created).toBe(true);
      const second = await postCase(app, supA(), 'case-key-idem', fullIntake());
      expect(second.status).toBe(200);
      expect(second.body.created).toBe(false);
      expect(second.body.caseId).toBe(first.body.caseId);
      // 原子去重：重放後「五型別各僅一筆」(全 reuse，不重複落地)
      for (const rt of ['Patient', 'RelatedPerson', 'EpisodeOfCare', 'Coverage', 'Basic']) {
        const s = await request(app.getHttpServer()).get(`/fhir/${rt}`).set(bearer(supA()));
        expect((s.body.entry ?? []).length).toBe(1);
      }
    });

    it('🔴 Major(Codex r2) 容錯：交易回應僅回 location(無 inline resource) → 仍正確解析 id、201', async () => {
      store.transactionLocationOnly = true;
      const r = await postCase(app, supA(), 'case-key-loconly', fullIntake());
      expect(r.status).toBe(201);
      expect(r.body.created).toBe(true);
      expect(r.body.caseId).toBeTruthy();
      expect(r.body.patientId).toBeTruthy();
      expect(r.body.episodeOfCareId).toBeTruthy();
    });

    it('🔴 Major(Codex r3) 嚴格驗：交易回應「缺 EpisodeOfCare」→ 503 (不假綠回 200)', async () => {
      store.transactionResponseOverride = {
        resourceType: 'Bundle', type: 'transaction-response',
        entry: [{ response: { status: '201 Created', location: 'Patient/1' } }],
      } as any;
      const r = await postCase(app, supA(), 'case-key-noeoc', fullIntake());
      expect(r.status).toBe(503);
    });

    const tagA = { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] }; // 帶本租戶 tag 以通過出口 enforce，專驗 EoC 嚴格驗

    it('🔴 Major(Codex r3) 嚴格驗：EoC 狀態碼異常(2000) → 503 (startsWith 誤判防護)', async () => {
      store.transactionResponseOverride = {
        resourceType: 'Bundle', type: 'transaction-response',
        entry: [{ resource: { resourceType: 'EpisodeOfCare', id: 'e1', meta: tagA }, response: { status: '2000 weird' } }],
      } as any;
      const r = await postCase(app, supA(), 'case-key-badstatus', fullIntake());
      expect(r.status).toBe(503);
    });

    it('🔴 Major(Codex r3) 嚴格驗：EoC 無 id(且無可解析 location) → 503', async () => {
      store.transactionResponseOverride = {
        resourceType: 'Bundle', type: 'transaction-response',
        entry: [{ resource: { resourceType: 'EpisodeOfCare', meta: tagA }, response: { status: '201 Created' } }],
      } as any;
      const r = await postCase(app, supA(), 'case-key-noid', fullIntake());
      expect(r.status).toBe(503);
    });

    it('跨租戶不可見：A 開案 → B 讀該 case → 403', async () => {
      const a = await postCase(app, supA(), 'case-key-xt', fullIntake());
      expect(a.status).toBe(201);
      const rb = await request(app.getHttpServer()).get(`/fhir/EpisodeOfCare/${a.body.caseId}`).set(bearer(supB()));
      expect(rb.status).toBe(403);
    });
  });

  // ─────────── IC3：去敏 + 契約(方案 A) ───────────
  describe('IC3 去敏 + 契約欄位(方案 A)', () => {
    it('病人姓名保留(照護)、自由文字 PII(電話)抹除', async () => {
      const body = {
        patient: { name: [{ text: '林小華' }] },
        episodeOfCare: { cmsLevel: 'CMS-2', text: '聯絡電話 0912345678' }, // 自由文字含 PII
      };
      const r = await postCase(app, supA(), 'case-key-deid', body);
      expect(r.status).toBe(201);
      const pat = r.body.resources.find((x: any) => x.resourceType === 'Patient');
      const eoc = r.body.resources.find((x: any) => x.resourceType === 'EpisodeOfCare');
      expect(JSON.stringify(pat.name)).toContain('林小華'); // 病人姓名保留
      expect(JSON.stringify(eoc)).not.toContain('0912345678'); // PII 抹除
    });

    it('家屬(RelatedPerson)姓名「保留」(照護聯絡人，非 staff；決策明訂)', async () => {
      const r = await postCase(app, supA(), 'case-key-related', {
        patient: { name: [{ text: '林小華' }] },
        relatedPerson: { name: [{ text: '林大哥' }] },
        episodeOfCare: { cmsLevel: 'CMS-2' },
      });
      expect(r.status).toBe(201);
      const rel = r.body.resources.find((x: any) => x.resourceType === 'RelatedPerson');
      expect(JSON.stringify(rel.name)).toContain('林大哥'); // 家屬姓名保留(照護聯絡)
    });

    it('🔵 R3 擴欄：便利欄位映射到 FHIR 屬性 (語言/居住/聯絡人電話+關係/服務型態/福利身份)', async () => {
      const r = await postCase(app, supA(), 'case-key-r3ext', {
        patient: { name: [{ text: '林小華' }], preferredLanguage: '台語', livingSituation: '獨居' },
        relatedPerson: { name: [{ text: '林大哥' }], phone: '02-1234-5678', relationship: '兄' },
        episodeOfCare: { cmsLevel: 'CMS-3', serviceType: 'home-care' },
        coverage: { welfareStatus: 'low-income' },
      });
      expect(r.status).toBe(201);
      const byType: Record<string, any> = {};
      for (const res of r.body.resources) byType[res.resourceType] = res;
      // 常用語言 → Patient.communication；居住狀況 → extension
      expect(JSON.stringify(byType.Patient.communication)).toContain('台語');
      expect(JSON.stringify(byType.Patient.extension)).toContain('獨居');
      // 聯絡人電話 → telecom(phone)；關係(字串) → relationship[{text}]
      expect(JSON.stringify(byType.RelatedPerson.telecom)).toContain('02-1234-5678');
      expect(JSON.stringify(byType.RelatedPerson.relationship)).toContain('兄');
      // 服務型態 + CMS 等級 → EpisodeOfCare.type coding
      expect(JSON.stringify(byType.EpisodeOfCare.type)).toContain('home-care');
      expect(JSON.stringify(byType.EpisodeOfCare.type)).toContain('CMS-3');
      // 福利身份 → Coverage.type coding
      expect(JSON.stringify(byType.Coverage.type)).toContain('low-income');
    });

    it('🔵 R3 擴欄：便利欄位「併入」既有 FHIR 結構、不覆蓋 (Coverage.type coding / Patient.communication)', async () => {
      const r = await postCase(app, supA(), 'case-key-r3merge', {
        patient: { name: [{ text: '林' }], communication: [{ language: { text: '國語' } }], preferredLanguage: '台語' },
        episodeOfCare: { cmsLevel: 'CMS-1' },
        coverage: { type: { coding: [{ system: 'https://existing', code: 'KEEP' }] }, welfareStatus: 'low-income' },
      });
      expect(r.status).toBe(201);
      const pat = r.body.resources.find((x: any) => x.resourceType === 'Patient');
      const cov = r.body.resources.find((x: any) => x.resourceType === 'Coverage');
      // 既有 communication 保留 + 新增台語
      expect(JSON.stringify(pat.communication)).toContain('國語');
      expect(JSON.stringify(pat.communication)).toContain('台語');
      // 既有 Coverage.type.coding(KEEP) 保留 + 併入 low-income(非覆蓋)
      expect(JSON.stringify(cov.type)).toContain('KEEP');
      expect(JSON.stringify(cov.type)).toContain('low-income');
    });

    it('🔵 R3 擴欄：便利欄位不污染 FHIR(原始 preferredLanguage/phone 等鍵不殘留於資源)', async () => {
      const r = await postCase(app, supA(), 'case-key-r3clean', {
        patient: { name: [{ text: '林' }], preferredLanguage: '台語' },
        episodeOfCare: { serviceType: 'day-care' },
      });
      expect(r.status).toBe(201);
      const pat = r.body.resources.find((x: any) => x.resourceType === 'Patient');
      const eoc = r.body.resources.find((x: any) => x.resourceType === 'EpisodeOfCare');
      expect(pat.preferredLanguage).toBeUndefined(); // 便利鍵已剝離
      expect(eoc.serviceType).toBeUndefined();
    });

    it('契約(方案 A)：回傳含 created/idempotencyKey/caseId/patientId/episodeOfCareId/resources', async () => {
      const r = await postCase(app, supA(), 'case-key-contract', { patient: { name: [{ text: '林' }] }, episodeOfCare: { cmsLevel: 'CMS-1' } });
      expect(r.status).toBe(201);
      expect(r.body).toEqual(expect.objectContaining({
        created: expect.any(Boolean),
        idempotencyKey: 'case-key-contract',
        caseId: expect.any(String),
        patientId: expect.any(String),
        episodeOfCareId: expect.any(String),
        resources: expect.any(Array),
      }));
    });
  });
});

/**
 * CR-13 個案主檔深欄位（Patient profile 擴充 + 照顧者/代理人 RelatedPerson）。
 * 擴充同一 /intake/case 交易聚合：深欄位 extension、照顧者/代理人多筆 RelatedPerson（獨立冪等、不塌成一筆）、
 * 強制 enum（障礙程度/福利身份）、家系圖/生態圖只收參照、🔴 身分證去識別 [REDACTED-ID]、姓名保留。
 */
describe('CR-13 個案主檔深欄位（Patient profile + 照顧者/代理人）', () => {
  let app: INestApplication;
  beforeEach(async () => { ({ app } = await makeApp()); });
  afterEach(async () => { await app?.close(); });

  const deepPatient = () => ({
    name: [{ text: '陳阿嬤' }],
    disabilityLevel: 'severe',
    welfareStatus: 'low-income',
    indigenous: true,
    indigenousPeople: 'amis', // 16 族官方碼待補 → vendor 承載、不強制
    geolocation: { latitude: 22.63, longitude: 120.33 },
    mileageToFacilityKm: 4.2,
    genogramRef: 'DocumentReference/geno-1',
    ecomapRef: 'Binary/eco-1',
  });
  const fullProfile = () => ({
    patient: deepPatient(),
    caregivers: {
      primary: { name: [{ text: '陳大兒' }], relationship: '子', phone: '07-123-4567', nationalId: 'A123456789' },
      secondary: { name: [{ text: '陳小女' }], relationship: '女' },
    },
    agent: { name: [{ text: '王律師' }], relationship: '委任代理', nationalId: 'B223456788' },
    episodeOfCare: { cmsLevel: 'CMS-5' },
  });

  it('allow：深欄位個案＋主要/次要照顧者＋代理人 → 201；extension/address 落地、3 RelatedPerson 皆蓋本租戶', async () => {
    const r = await postCase(app, supA(), 'cr13-full', fullProfile());
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(true);
    const pat = r.body.resources.find((x: any) => x.resourceType === 'Patient');
    const exts = JSON.stringify(pat.extension);
    expect(exts).toContain(DISABILITY_LEVEL_EXT);
    expect(exts).toContain('severe');
    expect(exts).toContain(PATIENT_WELFARE_STATUS_EXT);
    expect(exts).toContain(INDIGENOUS_EXT);
    expect(exts).toContain('amis');
    expect(exts).toContain(FACILITY_MILEAGE_EXT);
    expect(exts).toContain(GENOGRAM_EXT);
    expect(exts).toContain('DocumentReference/geno-1');
    // 服務地址經緯度 → HL7 geolocation extension 掛在 address
    expect(JSON.stringify(pat.address)).toContain(GEOLOCATION_EXT);
    expect(JSON.stringify(pat.address)).toContain('22.63');
    // 3 RelatedPerson（主要/次要照顧者＋代理人），皆蓋本租戶、各帶角色碼
    const rels = r.body.relatedPersons;
    expect(rels.length).toBe(3);
    const roles = rels.map((rp: any) => (rp.extension ?? []).find((e: any) => e.url === CAREGIVER_ROLE_EXT)?.valueCode).sort();
    expect(roles).toEqual(['agent', 'primary-caregiver', 'secondary-caregiver']);
    for (const rp of rels) expect((rp.meta?.security ?? []).map((s: any) => s.code)).toContain(TENANT_A);
  });

  it('🔴 去識別轉向(CR-18)：身分證→加密保留（密文信封＋盲索引；原值絕不明文持久化，授權可解回原號）', async () => {
    const r = await postCase(app, supA(), 'cr13-deid', fullProfile());
    expect(r.status).toBe(201);
    // 以測試 KEK（jest.setup 注入）建解密工具，驗「加密保留」。
    const crypto = new FieldCryptoService({ enabled: true, kek: process.env.LTCS_FIELD_KEK! });
    const xform = new EncryptTransformService(crypto);
    const nidExtOf = (rp: any) => (rp.extension ?? []).find((e: any) => e.url === CAREGIVER_NATIONAL_ID_EXT);

    const agent = r.body.relatedPersons.find((rp: any) => (rp.extension ?? []).some((e: any) => e.valueCode === 'agent'));
    const primary = r.body.relatedPersons.find((rp: any) => (rp.extension ?? []).some((e: any) => e.valueCode === 'primary-caregiver'));

    // 🔴 身分證＝密文複合 extension（非 [REDACTED-ID]、非明文），且帶盲索引（可查）。
    for (const rp of [agent, primary]) {
      const ext = nidExtOf(rp);
      expect(xform.isEncrypted(ext)).toBe(true);
      expect(ext.valueString).toBeUndefined();
      expect(xform.blindIndexOf(ext)).toMatch(/^[0-9a-f]{64}$/);
    }
    // 🔴 原始 ID 絕不明文持久化（整個回應 body 無原值子字串）。
    expect(JSON.stringify(r.body)).not.toContain('A123456789');
    expect(JSON.stringify(r.body)).not.toContain('B223456788');

    // 🔴 加密「保留」原值：授權解密還原原號（證明非抹除、為可逆加密保留）。
    const decAgent = JSON.parse(JSON.stringify(agent));
    xform.decryptResourcePii(decAgent, PII_FIELD_POLICY, () => true);
    expect(nidExtOf(decAgent).valueString).toBe('B223456788');
    const decPrimary = JSON.parse(JSON.stringify(primary));
    xform.decryptResourcePii(decPrimary, PII_FIELD_POLICY, () => true);
    expect(nidExtOf(decPrimary).valueString).toBe('A123456789');

    // 冪等 identifier.value 由 Idempotency-Key＋role 衍生、「不」由原始 ID 衍生。
    for (const rp of r.body.relatedPersons) {
      const idem = (rp.identifier ?? []).find((i: any) => i.system === INTAKE_IDEMPOTENCY_SYSTEM)?.value ?? '';
      expect(idem).toContain('cr13-deid');
      expect(idem).not.toContain('A123456789');
      expect(idem).not.toContain('B223456788');
    }
    // 持久層（stored）readback 亦查無原始 ID 明文（證明真的沒明文存下來）。
    const stored = await request(app.getHttpServer()).get('/fhir/RelatedPerson').set(bearer(supA()));
    expect(JSON.stringify(stored.body)).not.toContain('A123456789');
    expect(JSON.stringify(stored.body)).not.toContain('B223456788');
    // 姓名保留（照護聯絡人）、電話保留於 telecom（營運聯絡）。
    expect(JSON.stringify(agent.name)).toContain('王律師');
    expect(JSON.stringify(primary.telecom)).toContain('07-123-4567');
  });

  it('🔴 F5：客端自帶身分證「複合/加密形」→ 400 拒（ingest 只信服務自產信封）', async () => {
    const forged = {
      resourceType: 'RelatedPerson',
      patient: { reference: 'Patient/forge-1' },
      extension: [
        {
          url: CAREGIVER_NATIONAL_ID_EXT,
          extension: [
            { url: 'ciphertext', valueString: 'ZmFrZQ==' },
            { url: 'alg', valueString: 'AES-256-GCM' },
          ],
        },
      ],
    };
    const res = await request(app.getHttpServer()).post('/fhir/RelatedPerson').set(bearer(supA())).send(forged);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('LTCS-PII-400-CLIENT-ENVELOPE');
  });

  it('🔴 複驗A：兩個不同 case 各自的主要照顧者 → readback 兩筆、不塌縮（角色後綴冪等須綁 case key＋租戶）', async () => {
    const caseX = await postCase(app, supA(), 'cr13-caseX', { patient: { name: [{ text: '甲嬤' }] }, caregivers: { primary: { name: [{ text: 'X 子' }], relationship: '子' } }, episodeOfCare: { cmsLevel: 'CMS-2' } });
    const caseY = await postCase(app, supA(), 'cr13-caseY', { patient: { name: [{ text: '乙嬤' }] }, caregivers: { primary: { name: [{ text: 'Y 女' }], relationship: '女' } }, episodeOfCare: { cmsLevel: 'CMS-3' } });
    expect(caseX.status).toBe(201);
    expect(caseY.status).toBe(201);
    // 兩 case 的 primary-caregiver 應為兩筆獨立 RelatedPerson（不因同 role suffix 而塌成一筆）
    const s = await request(app.getHttpServer()).get('/fhir/RelatedPerson').set(bearer(supA()));
    const primaries = (s.body.entry ?? [])
      .map((e: any) => e.resource)
      .filter((rp: any) => (rp.extension ?? []).some((x: any) => x.url === CAREGIVER_ROLE_EXT && x.valueCode === 'primary-caregiver'));
    expect(primaries.length).toBe(2);
    expect(new Set(primaries.map((rp: any) => rp.id)).size).toBe(2); // 兩筆不同 id
    // 冪等值各綁各自 case key（caseX / caseY），不互相塌縮
    const idemVals = primaries.map((rp: any) => (rp.identifier ?? []).find((i: any) => i.system === INTAKE_IDEMPOTENCY_SYSTEM)?.value).sort();
    expect(idemVals).toEqual(['cr13-caseX:primary-caregiver', 'cr13-caseY:primary-caregiver']);
  });

  it('🔴 陰性對照（Major B）：移除角色後綴＝三照顧者共用同一冪等值 → 交易內塌成 1 筆（證後綴必要、賦予不塌測鑑別力）', async () => {
    // 直接以交易替身驗「同型別同 ifNoneExist」的塌縮：這正是缺陷版(controller 不加角色後綴)會產生的 bundle。
    // 若替身無此偵測，缺陷版也會假性存 3 筆 → 不塌測失去鑑別力(對抗審 Major B)。此測證明替身已具鑑別力。
    const store = new FakeFhirStore(false, []);
    const sameIne = `identifier=${INTAKE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent('caseZ')}&_security=${TENANT_SYSTEM}|${TENANT_A}`;
    const rp = (fullUrl: string, who: string) => ({
      fullUrl,
      resource: {
        resourceType: 'RelatedPerson',
        meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] },
        identifier: [{ system: INTAKE_IDEMPOTENCY_SYSTEM, value: 'caseZ' }], // 缺陷版：三筆共用同一冪等值(無角色後綴)
        name: [{ text: who }],
      },
      request: { method: 'POST', url: 'RelatedPerson', ifNoneExist: sameIne },
    });
    const bundle: any = { resourceType: 'Bundle', type: 'transaction', entry: [rp('urn:1', '主照'), rp('urn:2', '次照'), rp('urn:3', '代理')] };
    const resp: any = await store.transaction(TENANT_A, bundle);
    const created = resp.entry.filter((e: any) => String(e.response.status).startsWith('201'));
    const collapsed = resp.entry.filter((e: any) => String(e.response.status).startsWith('200'));
    expect(created.length).toBe(1); // 僅 1 筆實際建立
    expect(collapsed.length).toBe(2); // 另 2 筆塌縮命中同一筆
    expect(collapsed.every((e: any) => e.response.location === created[0].response.location)).toBe(true);
    // 持久層只落 1 筆 RelatedPerson（三照顧者塌成一筆＝資料靜默遺失，正是角色後綴要防的）
    const s: any = await store.search(TENANT_A, 'RelatedPerson', { _security: `${TENANT_SYSTEM}|${TENANT_A}` } as any);
    expect((s.entry ?? []).filter((e: any) => e.resource?.resourceType === 'RelatedPerson').length).toBe(1);
  });

  it('冪等重放：同 key → 200 created:false、同 caseId；3 RelatedPerson 各自 reuse（不塌成一筆、不重複落地）', async () => {
    const first = await postCase(app, supA(), 'cr13-idem', fullProfile());
    expect(first.status).toBe(201);
    expect(first.body.relatedPersons.length).toBe(3);
    const second = await postCase(app, supA(), 'cr13-idem', fullProfile());
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.caseId).toBe(first.body.caseId);
    // 重放後 RelatedPerson 仍為 3 筆（角色後綴冪等 → 各自命中、無新增）
    const s = await request(app.getHttpServer()).get('/fhir/RelatedPerson').set(bearer(supA()));
    expect((s.body.entry ?? []).length).toBe(3);
  });

  it('🔴 deny(enum 白名單外→400)：障礙程度非法 → 400；福利身份非法 → 400', async () => {
    const bad1 = await postCase(app, supA(), 'cr13-dis', { patient: { name: [{ text: '甲' }], disabilityLevel: '超重' }, episodeOfCare: { cmsLevel: 'CMS-1' } });
    expect(bad1.status).toBe(400);
    expect(bad1.body.code).toBe('LTCS-INTAKE-400-DISABILITY-LEVEL');
    const bad2 = await postCase(app, supA(), 'cr13-wel', { patient: { name: [{ text: '甲' }], welfareStatus: 'rich' }, episodeOfCare: { cmsLevel: 'CMS-1' } });
    expect(bad2.status).toBe(400);
    expect(bad2.body.code).toBe('LTCS-INTAKE-400-WELFARE-STATUS');
  });

  it('🔴 deny(家系圖/生態圖只收參照)：外部 URL→400；data:→400', async () => {
    const ext = await postCase(app, supA(), 'cr13-geno-u', { patient: { name: [{ text: '甲' }], genogramRef: 'https://evil.example/g.png' }, episodeOfCare: { cmsLevel: 'CMS-1' } });
    expect(ext.status).toBe(400);
    expect(ext.body.code).toBe('LTCS-INTAKE-400-GENOGRAM-REF');
    const data = await postCase(app, supA(), 'cr13-eco-d', { patient: { name: [{ text: '甲' }], ecomapRef: 'data:image/png;base64,AAAA' }, episodeOfCare: { cmsLevel: 'CMS-1' } });
    expect(data.status).toBe(400);
    expect(data.body.code).toBe('LTCS-INTAKE-400-ECOMAP-REF');
  });

  it('🔴 deny：有照顧者但缺 RelatedPerson.c scope → 403', async () => {
    const noRel = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds user/EpisodeOfCare.cruds' } });
    const r = await postCase(app, noRel, 'cr13-noscope', { patient: { name: [{ text: '甲' }] }, caregivers: { primary: { name: [{ text: '乙' }] } }, episodeOfCare: { cmsLevel: 'CMS-1' } });
    expect(r.status).toBe(403);
  });

  it('🔴 deny：patient 夾帶他租戶（含照顧者）→ 403 CROSS-TENANT（不信前端 tenant）', async () => {
    const body = { ...fullProfile(), patient: { ...deepPatient(), meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } } };
    const r = await postCase(app, supA(), 'cr13-spoof', body);
    expect(r.status).toBe(403);
  });

  it('🔴 dependency：交易回應缺 EpisodeOfCare（即使含照顧者）→ 503（不假綠）', async () => {
    const { app: a2, store: s2 } = await makeApp();
    s2.transactionResponseOverride = {
      resourceType: 'Bundle', type: 'transaction-response',
      entry: [{ response: { status: '201 Created', location: 'Patient/1' } }],
    } as any;
    try {
      const r = await postCase(a2, supA(), 'cr13-noeoc', fullProfile());
      expect(r.status).toBe(503);
    } finally { await a2.close(); }
  });
});
