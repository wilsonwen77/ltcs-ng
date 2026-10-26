import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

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
