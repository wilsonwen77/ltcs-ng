import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';
import { ASSESSMENT_SYSTEM, BARTHEL_CODE } from '../src/assessment/assessment-codes';
import { randomUUID } from 'crypto';
import { MedicationMasterService } from '../src/medication/medication-master.service';
import {
  MEDICATION_STATEMENT_ATTEMPT_SYSTEM,
  MEDICATION_STATEMENT_PROFILE,
} from '../src/medication-statement/medication-statement.controller';
import { NHI_DRUG_CODE_SYSTEM } from '../src/medication/medication.contract';

/**
 * 真 HAPI 整合測試 (Gate#2)：透過 BFF + 真 HAPI partitioning 驗證端到端租戶隔離。
 * - 以 A token 寫 Patient → 路由到 partition tenant-A (且 BFF 蓋 tenant tag)。
 * - A token 讀得到；B token 讀同 id → 讀不到 A 的資料 (HAPI partition 隔離)。
 * HAPI 未起 → 整組 skip (非假綠)。
 */
const HAPI = process.env.HAPI_BASE_URL || 'http://127.0.0.1:8081/fhir';

// 🔴 Major-3 修正(Codex 複審)：HAPI 未起時不得以靜默 return 偽裝成 passed(假綠)。
// 指定 HAPI_BASE_URL 或 REQUIRE_HAPI=1 即視為「本次必須真跑」：HAPI 不可用 → 測試 FAIL，而非跳過。
// 兩者皆未設(純本機、無 HAPI 意圖)才允許優雅跳過。
const REQUIRE_HAPI = process.env.REQUIRE_HAPI === '1' || !!process.env.HAPI_BASE_URL;

// 🔴 Major-3 (Codex S4)：真 HAPI 測試改用「真正的 skip」而非 `if(!gate)return`(Jest 仍顯示 passed=假綠)。
// 非強制(未設 REQUIRE_HAPI/HAPI_BASE_URL)→ it.skip(顯示 ○ skipped，誠實非執行)。
// 強制(CI/切換窗口設 REQUIRE_HAPI=1)→ 真 it 執行；HAPI 未起/不可寫 → gateHapi 丟錯(大聲 FAIL)。
const itHapi = REQUIRE_HAPI ? it : it.skip;

// B1 token-partition 不符直驗(控制中樞裁定補強)：需隔離 Keycloak 憑證才可取真 token 直打 HAPI；
// 缺憑證時真正 it.skip(顯示 ○、非假綠)，有則真跑。
const itB1Direct = REQUIRE_HAPI && !!process.env.KEYCLOAK_TOKEN_URL && !!process.env.FHIR_CLIENT_ID_A ? it : it.skip;

// Gate5 is a live-environment matrix. Keep it explicitly skipped in ordinary
// local runs, but make REQUIRE_HAPI=1 an active, fail-closed execution request.
const describeHapi = REQUIRE_HAPI ? describe : describe.skip;

/** 回傳是否應執行真 HAPI 斷言；需要但未起 → 丟錯讓測試 FAIL(不給假綠)。 */
function gateHapi(up: boolean, label: string): boolean {
  if (up) return true;
  if (REQUIRE_HAPI) {
    throw new Error(`[FAIL] 需要真 HAPI(${HAPI}) 但 /metadata 非 200；此 Gate 測試不得在 HAPI 未起時通過: ${label}`);
  }
  console.warn(`[skip] HAPI 未起，跳過 ${label}`);
  return false;
}

async function hapiUp(): Promise<boolean> {
  try {
    const r = await fetch(`${HAPI}/metadata`, { signal: AbortSignal.timeout(4000) });
    return r.status === 200;
  } catch {
    return false;
  }
}

async function ensurePartition(name: string, id: number): Promise<void> {
  // 隔離切換窗口可由 provision-partitions.sh 先以 stock HAPI 建好分區，
  // 再切回 custom interceptor；此時 provisioning endpoint 會被 SMART 擋下，
  // 但 tenant-A/B metadata 已可證明分區存在。明示旗標才略過，避免一般環境吞掉失敗。
  if (process.env.HAPI_PARTITIONS_PREPROVISIONED === '1') return;
  const response = await fetch(`${HAPI}/DEFAULT/$partition-management-create-partition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/fhir+json' },
    body: JSON.stringify({
      resourceType: 'Parameters',
      parameter: [{ name: 'id', valueInteger: id }, { name: 'name', valueCode: name }],
    }),
    signal: AbortSignal.timeout(8000),
  });
  // 只有成功或明確的「已存在」才可繼續；401/403/404/5xx 不得被吞掉造成假綠。
  if (![200, 201, 204, 409].includes(response.status)) {
    const body = await response.text().catch(() => '');
    throw new Error(`partition provisioning failed for ${name}: HTTP ${response.status} ${body.slice(0, 300)}`);
  }
}

/**
 * 後端是否「實際能對 HAPI 寫入」(出站認證已接線)。
 * HAPI 開 SMART auth 後，後端未帶出站 token → 401 → 轉 503；此時真 HAPI 整合環境尚未就緒。
 * 「可用」= metadata 200 AND 後端可寫。不可寫 → 視為未就緒而 skip(非 pass)，待切換窗口整合環境(Keycloak+憑證)真跑。
 */
async function hapiWritable(app: INestApplication): Promise<boolean> {
  try {
    const tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds' } });
    const r = await request(app.getHttpServer())
      .post('/fhir/Patient')
      .set({ Authorization: `Bearer ${tok}` })
      .send({ resourceType: 'Patient' });
    if (r.status !== 200 && r.status !== 201) {
      // Keep the gate fail-closed, but retain the concrete upstream/BFF status so
      // an unavailable outbound credential is distinguishable from a bad test URL.
      // eslint-disable-next-line no-console
      console.warn(`[FAIL-pending] HAPI write probe HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
    }
    return r.status === 200 || r.status === 201;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[FAIL-pending] HAPI write probe error: ${(error as Error).message}`);
    return false;
  }
}

describe('真 HAPI 整合：partitioning 端到端租戶隔離 (Gate#2)', () => {
  let app: INestApplication | undefined;
  let up = false;

  beforeAll(async () => {
    if (!REQUIRE_HAPI) return; // 非強制：此組真 HAPI 測試為 it.skip，不建 app(省資源、不污染 env)
    up = await hapiUp();
    if (!up) return; // gateHapi 會因 REQUIRE_HAPI 丟錯(大聲 FAIL)
    if (process.env.HAPI_PARTITIONS_PREPROVISIONED !== '1') {
      await ensurePartition(TENANT_A, 1);
      await ensurePartition(TENANT_B, 2);
    }
    process.env.FHIR_BASE_URL = HAPI;
    // 不覆寫 FHIR_CLIENT → 使用真 HapiFhirClient。
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    // HAPI 開 SMART auth 後，後端須出站 token 才能寫入；未接線(無 Keycloak 憑證)→ 寫入 401→503。
    // 強制模式下「不可寫」= 整合環境未真正就緒 → up=false 讓 gateHapi 丟錯(大聲 FAIL，非假綠)。
    if (!(await hapiWritable(app))) {
      up = false;
      // eslint-disable-next-line no-console
      console.warn('[FAIL-pending] REQUIRE_HAPI 但後端出站未接線(無 Keycloak 憑證)；gateHapi 將 FAIL');
    }
  }, 30000);

  afterAll(async () => app?.close());

  itHapi('A 寫入→A 讀得到、B 讀不到 A 的資料 (真 HAPI 隔離)', async () => {
    if (!gateHapi(up, 'partitioning 端到端租戶隔離')) return;
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds' } });
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/Patient.rs' } });

    // A 透過 BFF 寫一個 Patient
    const createRes = await request(app!.getHttpServer())
      .post('/fhir/Patient')
      .set({ Authorization: `Bearer ${aTok}` })
      .send({ resourceType: 'Patient', name: [{ text: 'A-INT-SECRET' }] });
    expect([200, 201]).toContain(createRes.status);
    const id = createRes.body.id as string;
    expect(id).toBeTruthy();

    // A 讀得到自己的
    const aRead = await request(app!.getHttpServer())
      .get(`/fhir/Patient/${id}`)
      .set({ Authorization: `Bearer ${aTok}` });
    expect(aRead.status).toBe(200);
    expect(JSON.stringify(aRead.body)).toContain('A-INT-SECRET');

    // B 讀同一 id → 不得看到 A 的資料 (partition 隔離：not-found 或非該 Patient)
    const bRead = await request(app!.getHttpServer())
      .get(`/fhir/Patient/${id}`)
      .set({ Authorization: `Bearer ${bTok}` });
    expect(JSON.stringify(bRead.body)).not.toContain('A-INT-SECRET');

    // 只檢查「entry 資源內容」是否外洩，避免 Bundle self-link URL 回顯查詢字串造成假陽性。
    const entriesHaveSecret = (body: any): boolean =>
      (body?.entry ?? []).some((e: any) => JSON.stringify(e?.resource ?? {}).includes('A-INT-SECRET'));

    // B search / history / export 的 entry 都不得含 A 的資料 (Codex：隔離須涵蓋全互動面)
    const bSearch = await request(app!.getHttpServer())
      .get('/fhir/Patient?name=A-INT-SECRET')
      .set({ Authorization: `Bearer ${bTok}` });
    expect(entriesHaveSecret(bSearch.body)).toBe(false);
    expect(bSearch.body.total ?? 0).toBe(0);

    const bHistory = await request(app!.getHttpServer())
      .get(`/fhir/Patient/${id}/_history`)
      .set({ Authorization: `Bearer ${bTok}` });
    expect(entriesHaveSecret(bHistory.body)).toBe(false);

    // 註(Gate#6)：$export 隔離實證移至專門的 pending 測試——此 HAPI image 目前「未啟用 bulk export」
    // ($export→400 not-supported)，過去在此斷言「bExport 不含 A」是『假性通過』(export 本就錯誤非真隔離)。
    // 真 $export 隔離實證待 Lane-I 啟用 bulk_export 後於切換窗口補跑 (見下方 describe.skip)。

    // 反向確認 A search 看得到自己的 (隔離不是「全擋」)
    const aSearch = await request(app!.getHttpServer())
      .get('/fhir/Patient?name=A-INT-SECRET')
      .set({ Authorization: `Bearer ${aTok}` });
    expect(entriesHaveSecret(aSearch.body)).toBe(true);
  }, 40000);

  // Gate#2 授權矩陣：chained search + _include 的真 HAPI 跨租戶實證 (消 it.todo)。
  itHapi('chained search / _include 真 HAPI 跨租戶隔離 (A 建帶參照資料→B 經 chained/_include 取不到)', async () => {
    if (!gateHapi(up, 'chained search / _include 跨租戶隔離')) return;
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds user/Observation.cruds' } });
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/Patient.cruds user/Observation.cruds' } });

    // A 建 Patient(可被 chained 搜尋的 name) + 參照它的 Observation。
    const aPat = await request(app!.getHttpServer())
      .post('/fhir/Patient')
      .set({ Authorization: `Bearer ${aTok}` })
      .send({ resourceType: 'Patient', name: [{ text: 'A-CHAIN-SECRET', family: 'A-CHAIN-SECRET' }] });
    expect([200, 201]).toContain(aPat.status);
    const aPatId = aPat.body.id as string;
    expect(aPatId).toBeTruthy();
    const aObs = await request(app!.getHttpServer())
      .post('/fhir/Observation')
      .set({ Authorization: `Bearer ${aTok}` })
      .send({ resourceType: 'Observation', status: 'final', code: { text: 'chain-test' }, subject: { reference: `Patient/${aPatId}` } });
    expect([200, 201]).toContain(aObs.status);

    // 🔴 Major-1 修正(Codex 複審)：B 也要有「自己的」資料，才能證明隔離是「選擇性」而非「B 分區本空」。
    const bPat = await request(app!.getHttpServer())
      .post('/fhir/Patient')
      .set({ Authorization: `Bearer ${bTok}` })
      .send({ resourceType: 'Patient', name: [{ text: 'B-CHAIN-OWN', family: 'B-CHAIN-OWN' }] });
    expect([200, 201]).toContain(bPat.status);
    const bPatId = bPat.body.id as string;
    expect(bPatId).toBeTruthy();
    const bObs = await request(app!.getHttpServer())
      .post('/fhir/Observation')
      .set({ Authorization: `Bearer ${bTok}` })
      .send({ resourceType: 'Observation', status: 'final', code: { text: 'b-own' }, subject: { reference: `Patient/${bPatId}` } });
    expect([200, 201]).toContain(bObs.status); // 確保 B 有自己的 Observation，否則 _include 會無資料(假性缺漏)

    // 只檢查 entry.resource 內容，避免 Bundle self-link 回顯 chained 查詢字串造成假陽性。
    const entriesInclude = (res: request.Response, needle: string): boolean =>
      (res.body?.entry ?? []).some((e: any) => JSON.stringify(e?.resource ?? {}).includes(needle));

    // --- B 經 chained search 取 A 的 Observation → 看不到 A (total 0、entry 無 A 機密) ---
    const bChained = await request(app!.getHttpServer())
      .get('/fhir/Observation?subject.family=A-CHAIN-SECRET')
      .set({ Authorization: `Bearer ${bTok}` });
    expect(bChained.status).toBe(200);
    expect(entriesInclude(bChained, 'A-CHAIN-SECRET')).toBe(false);
    expect(bChained.body.total ?? 0).toBe(0);

    // 🔴 Major-1 再修(Codex 第二輪)：B 對「自己」的 chained 正向命中，證明 chained search 真會回資料，
    //    否則「查 A→空」可能只是 chained 永遠回空的假綠。B 查自己 subject.family=B-CHAIN-OWN → 應命中。
    const bChainedOwn = await request(app!.getHttpServer())
      .get('/fhir/Observation?_include=Observation:subject&subject.family=B-CHAIN-OWN')
      .set({ Authorization: `Bearer ${bTok}` });
    expect(bChainedOwn.status).toBe(200);
    expect((bChainedOwn.body.entry ?? []).some((e: any) => e?.resource?.resourceType === 'Observation')).toBe(true); // chained 真有回 B 的 Observation
    expect(entriesInclude(bChainedOwn, 'B-CHAIN-OWN')).toBe(true);  // 正向命中自己
    expect(entriesInclude(bChainedOwn, 'A-CHAIN-SECRET')).toBe(false); // 仍不得見 A

    // --- B 經 _include：看得到「自己的」Patient(B-CHAIN-OWN)、但看不到 A(A-CHAIN-SECRET) ---
    const bInclude = await request(app!.getHttpServer())
      .get('/fhir/Observation?_include=Observation:subject')
      .set({ Authorization: `Bearer ${bTok}` });
    expect(bInclude.status).toBe(200);
    expect(bInclude.body.resourceType).toBe('Bundle');
    expect(entriesInclude(bInclude, 'B-CHAIN-OWN')).toBe(true);   // 非空分區：確實看得到自己
    expect(entriesInclude(bInclude, 'A-CHAIN-SECRET')).toBe(false); // 但攔住 A
    // Minor-2：非 resource 回顯面——self-link 可含查詢字串，但不得在 link 外洩他租戶機密 id
    expect((bInclude.body.link ?? []).some((l: any) => String(l?.url ?? '').includes('A-CHAIN-SECRET'))).toBe(false);

    // --- 反向：A 經 _include 看得到自己的 Patient (證明 chain 真的在跑、非「全擋」) ---
    const aInclude = await request(app!.getHttpServer())
      .get('/fhir/Observation?_include=Observation:subject')
      .set({ Authorization: `Bearer ${aTok}` });
    expect(aInclude.status).toBe(200);
    expect(entriesInclude(aInclude, 'A-CHAIN-SECRET')).toBe(true);
    expect(entriesInclude(aInclude, 'B-CHAIN-OWN')).toBe(false);
  }, 40000);

  // Gate#3 病人範圍：patient-level token 只能存取 launch patient，同租戶他病人 → 403 (真 HAPI 實證)。
  itHapi('patient-scope 真 HAPI：同租戶內只見 launch patient、取他病人 → 403 CROSS-PATIENT', async () => {
    if (!gateHapi(up, 'patient-scope 同租戶病人範圍')) return;
    const adminTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds user/Observation.cruds' } });

    // A 的管理者在同一租戶建兩個病人 X、Y，各建一個屬於自己的 Observation。
    const createPatient = async (secret: string): Promise<string> => {
      const r = await request(app!.getHttpServer())
        .post('/fhir/Patient')
        .set({ Authorization: `Bearer ${adminTok}` })
        .send({ resourceType: 'Patient', name: [{ text: secret, family: secret }] });
      expect([200, 201]).toContain(r.status);
      return r.body.id as string;
    };
    const createObs = async (patId: string, codeText: string): Promise<string> => {
      const r = await request(app!.getHttpServer())
        .post('/fhir/Observation')
        .set({ Authorization: `Bearer ${adminTok}` })
        .send({ resourceType: 'Observation', status: 'final', code: { text: codeText }, subject: { reference: `Patient/${patId}` } });
      expect([200, 201]).toContain(r.status);
      return r.body.id as string;
    };
    const patX = await createPatient('PAT-X-SECRET');
    const patY = await createPatient('PAT-Y-SECRET');
    expect(patX).toBeTruthy();
    expect(patY).toBeTruthy();
    const obsXId = await createObs(patX, 'x-vital'); // 🔴 Major-2：X 也要有資料，search 正向命中才不空過
    const obsYId = await createObs(patY, 'y-vital');

    // patient-level token：綁定 launch patient = X (同租戶 A)。
    const patientTok = mintToken({
      tenant: TENANT_A,
      role: 'family',
      patient: patX,
      overrides: { scope: 'patient/Patient.rs patient/Observation.rs' },
    });

    // 1) 讀自己 (launch patient X) → 200
    const readX = await request(app!.getHttpServer())
      .get(`/fhir/Patient/${patX}`)
      .set({ Authorization: `Bearer ${patientTok}` });
    expect(readX.status).toBe(200);
    expect(readX.body.id).toBe(patX);

    // 2) 讀同租戶他病人 Y → 403 CROSS-PATIENT (租戶相同，純病人範圍攔截)
    const readY = await request(app!.getHttpServer())
      .get(`/fhir/Patient/${patY}`)
      .set({ Authorization: `Bearer ${patientTok}` });
    expect(readY.status).toBe(403);
    expect(JSON.stringify(readY.body)).toContain('CROSS-PATIENT');

    // 3) 讀他病人 Y 的 Observation → 403 (subject 指向他病人)
    const readObsY = await request(app!.getHttpServer())
      .get(`/fhir/Observation/${obsYId}`)
      .set({ Authorization: `Bearer ${patientTok}` });
    expect(readObsY.status).toBe(403);
    expect(JSON.stringify(readObsY.body)).toContain('CROSS-PATIENT');

    // 3b) 讀自己 X 的 Observation → 200 (正向：病人範圍不是「全擋」)
    const readObsX = await request(app!.getHttpServer())
      .get(`/fhir/Observation/${obsXId}`)
      .set({ Authorization: `Bearer ${patientTok}` });
    expect(readObsX.status).toBe(200);

    // 4) search Observation：注入 patient 過濾 + 出口 enforce。
    //    🔴 Major-2 修正：改查 Y 的「參照/資源 id」(非 'PAT-Y' name——Observation 本就不含該字面，原斷言恆空過)，
    //    並正向確認看得到自己的 obsX。
    const searchObs = await request(app!.getHttpServer())
      .get('/fhir/Observation')
      .set({ Authorization: `Bearer ${patientTok}` });
    expect(searchObs.status).toBe(200);
    const entryJson = (searchObs.body?.entry ?? []).map((e: any) => JSON.stringify(e?.resource ?? {}));
    // 不得含他病人 Y 的參照或其 Observation id
    expect(entryJson.some((j: string) => j.includes(`Patient/${patY}`) || j.includes(`"id":"${obsYId}"`))).toBe(false);
    // 應含自己 X 的 Observation(正向命中，證明非空集合假過)
    expect(entryJson.some((j: string) => j.includes(`"id":"${obsXId}"`) || j.includes(`Patient/${patX}`))).toBe(true);
  }, 40000);

  // 申報台帳 idempotencyKey 原子去重：真 HAPI If-None-Exist 的 exactly-once + 跨租戶隔離。
  itHapi('claims 真 HAPI：同 idempotencyKey 重放只落地一筆 (原子)，跨租戶各自獨立', async () => {
    if (!gateHapi(up, 'claims idempotencyKey 原子去重')) return;
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const key = `CLAIM-INT-${Date.now()}`; // 每次執行唯一，避免跨回合既存命中
    const submit = (tok: string) =>
      request(app!.getHttpServer())
        .post('/claims')
        .set({ Authorization: `Bearer ${tok}` })
        .send({ idempotencyKey: key, resource: { resourceType: 'Communication', status: 'completed' } });

    // A 第一次 → 新建
    const a1 = await submit(aTok);
    expect([200, 201]).toContain(a1.status);
    expect(a1.body.created).toBe(true);
    const aId = a1.body.resource.id as string;
    expect(aId).toBeTruthy();

    // A 重放同鍵 → HAPI If-None-Exist 原子去重，不重複落地、回同一筆
    const a2 = await submit(aTok);
    expect(a2.body.created).toBe(false);
    expect(a2.body.resource.id).toBe(aId);

    // B 以相同鍵 → B partition 獨立，建自己的一筆 (跨租戶隔離，非命中 A 的)
    const b1 = await submit(bTok);
    expect(b1.body.created).toBe(true);
    expect(b1.body.resource.id).not.toBe(aId);
  }, 40000);

  itHapi('claims 真 HAPI：並發同鍵 → 不變量「絕不重複落地」，retry 收斂為單一筆 (exactly-once 效果)', async () => {
    if (!gateHapi(up, 'claims 並發同鍵')) return;
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const key = `CLAIM-CC-${Date.now()}`;
    const fire = () =>
      request(app!.getHttpServer())
        .post('/claims')
        .set({ Authorization: `Bearer ${aTok}` })
        .send({ idempotencyKey: key, resource: { status: 'completed' } });

    const results = await Promise.all(Array.from({ length: 8 }, fire));
    // 🔴 核心不變量：並發下「絕不重複落地」。
    //   (真並發時 HAPI 對 racer 可能回 412/衝突→client 轉 503；乾淨 lock-free 去重需 HAPI
    //    identifier 唯一約束＝infra/fhir-ig 升級項。但無論如何「不得產生兩筆」。)
    const ok = results.filter((r) => r.status === 200 || r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1); // 至少一筆成功
    const createdCount = results.filter((r) => r.body?.created === true).length;
    expect(createdCount).toBeLessThanOrEqual(1); // 絕不雙重建立
    const okIds = new Set(ok.map((r) => r.body.resource?.id as string));
    expect(okIds.size).toBeLessThanOrEqual(1); // 成功回應指向同一筆

    // 併發衝突者由 outbox 重試解決：重試(序列)必收斂為「去重命中、單一筆」。
    const retry = await fire();
    expect([200, 201]).toContain(retry.status);
    expect(retry.body.created).toBe(false);
    const finalId = retry.body.resource.id as string;
    expect(finalId).toBeTruthy();

    // 權威確認：該鍵在 HAPI「只有一筆」(搜尋 identifier)。
    const search = await request(app!.getHttpServer())
      .get(`/fhir/Communication?identifier=${encodeURIComponent('https://ltcs-ng.tw/fhir/claim-idempotency')}|${key}`)
      .set({ Authorization: `Bearer ${aTok}` });
    expect(search.status).toBe(200);
    expect(search.body.total ?? (search.body.entry ?? []).length).toBe(1);
  }, 40000);

  itHapi('MedicationStatement 真 HAPI：同 attempt 首建／重放／8 併發／跨租戶均不重複', async () => {
    if (!gateHapi(up, 'MedicationStatement conditional create')) return;
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const headers = (token: string) => ({ Authorization: `Bearer ${token}` });
    const master = app!.get(MedicationMasterService);
    const nhiCode = master.search('A', 10)[0]?.nhiCode;
    if (!nhiCode) throw new Error('真 HAPI 測試找不到現行有效健保碼，拒絕假綠');
    const createPatient = async (token: string, marker: string): Promise<string> => {
      const response = await request(app!.getHttpServer()).post('/fhir/Patient')
        .set(headers(token)).send({ resourceType: 'Patient', name: [{ text: marker }] });
      expect([200, 201]).toContain(response.status);
      return response.body.id as string;
    };
    const submit = (token: string, patientId: string, attemptKey: string) => request(app!.getHttpServer())
      .post('/medication/statements')
      .set({ ...headers(token), 'Idempotency-Key': attemptKey })
      .send({ patientId, nhiCode });

    const patientA = await createPatient(aTok, `MED-IDEM-A-${Date.now()}`);
    const firstAttempt = randomUUID();
    const first = await submit(aTok, patientA, firstAttempt);
    const replay = await submit(aTok, patientA, firstAttempt);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);

    const concurrentPatient = await createPatient(aTok, `MED-IDEM-CC-${Date.now()}`);
    const concurrentAttempt = randomUUID();
    const results = await Promise.all(Array.from({ length: 8 }, () => submit(aTok, concurrentPatient, concurrentAttempt)));
    const ok = results.filter((response) => response.status === 200 || response.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(results.filter((response) => response.body?.created === true).length).toBeLessThanOrEqual(1);
    expect(new Set(ok.map((response) => response.body.resource?.id)).size).toBe(1);
    const retry = await submit(aTok, concurrentPatient, concurrentAttempt);
    expect(retry.status).toBe(200);
    const landedId = retry.body.resource.id as string;
    const search = await request(app!.getHttpServer())
      .get(`/fhir/MedicationStatement?subject=${encodeURIComponent(`Patient/${concurrentPatient}`)}&status=active`)
      .set(headers(aTok));
    expect(search.status).toBe(200);
    const matching = (search.body.entry ?? []).filter(
      (entry: any) => entry?.resource?.id === landedId,
    );
    expect(matching).toHaveLength(1);

    // 跨租戶拒絕：tenant-B 合法 token 對 tenant-A 病人 patientA 送資料。
    // 參照完整性/隱私：他租戶病人在 /tenant-B 不可見 → 403 或 404 皆為合格 fail-closed 拒絕
    // (404 不洩漏他租戶病人存在，較 403 更隱私保守；integrationOwner 裁定 2026-10-28，整合期交 Codex 複審)。
    const crossTenant = await submit(bTok, patientA, firstAttempt);
    expect([403, 404]).toContain(crossTenant.status);
    // 🔴 零落地(安全性質，非只看拒絕碼)：該次 tenant-B 寫入未在 tenant-B 分區產生任何 MedicationStatement。
    const bLeak = await request(app!.getHttpServer())
      .get(`/fhir/MedicationStatement?subject=${encodeURIComponent(`Patient/${patientA}`)}&status=active`)
      .set(headers(bTok));
    expect(bLeak.status).toBe(200);
    expect((bLeak.body.entry ?? []).length).toBe(0);
    // tenant-A 側不受影響：patientA 仍只有 A 自建的單一 active(跨租戶寫入未滲入 A)。
    const aAfter = await request(app!.getHttpServer())
      .get(`/fhir/MedicationStatement?subject=${encodeURIComponent(`Patient/${patientA}`)}&status=active`)
      .set(headers(aTok));
    expect(aAfter.status).toBe(200);
    expect((aAfter.body.entry ?? []).length).toBe(1);

    const patientB = await createPatient(bTok, `MED-IDEM-B-${Date.now()}`);
    const bFirst = await submit(bTok, patientB, firstAttempt);
    expect(bFirst.status).toBe(201);
    expect(bFirst.body.resource.id).not.toBe(first.body.resource.id);
  }, 60000);

  // 控制中樞補強(子題3)：純 token-partition 不符回 403(與上面「合法 token＋跨租戶病人參照」的 404 不同機制)。
  // tenant-A 服務帳號 token 直打 HAPI /tenant-B 分區 → B1 token-partition enforce → 403(非 referential)。
  itB1Direct('B1 token-partition 不符：tenant-A 服務帳號 token 直打 /tenant-B → 403', async () => {
    if (!gateHapi(up, 'B1 token-partition mismatch')) return;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.FHIR_CLIENT_ID_A as string,
      client_secret: process.env.FHIR_CLIENT_SECRET_A as string,
    });
    const tr = await fetch(process.env.KEYCLOAK_TOKEN_URL as string, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(), signal: AbortSignal.timeout(8000),
    });
    expect(tr.status).toBe(200);
    const aToken = ((await tr.json()) as { access_token: string }).access_token;
    const w = await fetch(`${HAPI}/tenant-B/Patient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/fhir+json', Authorization: `Bearer ${aToken}` },
      body: JSON.stringify({ resourceType: 'Patient' }),
      signal: AbortSignal.timeout(8000),
    });
    expect(w.status).toBe(403); // token 租戶(tenant-A) 與目標分區(tenant-B) 不符 → B1 拒(非 referential 404)
  }, 30000);

  itHapi('MedicationStatement 真 HAPI：既有多筆 active 命中時 412 必須 fail-closed', async () => {
    if (!gateHapi(up, 'MedicationStatement multi-match fail-closed')) return;
    const token = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const headers = { Authorization: `Bearer ${token}` };
    const master = app!.get(MedicationMasterService);
    const nhiCode = master.search('A', 10)[0]?.nhiCode;
    if (!nhiCode) throw new Error('真 HAPI 測試找不到現行有效健保碼，拒絕假綠');
    const patient = await request(app!.getHttpServer()).post('/fhir/Patient').set(headers)
      .send({ resourceType: 'Patient', name: [{ text: `MED-DUP-${Date.now()}` }] });
    expect([200, 201]).toContain(patient.status);
    const patientId = patient.body.id as string;
    const attemptKey = randomUUID();
    const duplicate = {
      resourceType: 'MedicationStatement',
      meta: { profile: [MEDICATION_STATEMENT_PROFILE] },
      identifier: [{ system: MEDICATION_STATEMENT_ATTEMPT_SYSTEM, value: attemptKey }],
      status: 'active', subject: { reference: `Patient/${patientId}` },
      medicationCodeableConcept: { coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: nhiCode }] },
    };
    for (let index = 0; index < 2; index += 1) {
      const created = await request(app!.getHttpServer()).post('/fhir/MedicationStatement').set(headers).send(duplicate);
      expect([200, 201]).toContain(created.status);
    }
    let total = 0;
    for (let attempt = 0; attempt < 20 && total < 2; attempt += 1) {
      const found = await request(app!.getHttpServer())
        .get(`/fhir/MedicationStatement?identifier=${encodeURIComponent(`${MEDICATION_STATEMENT_ATTEMPT_SYSTEM}|${attemptKey}`)}&status=active`)
        .set(headers);
      total = found.body.total ?? (found.body.entry ?? []).length;
      if (total < 2) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(total).toBe(2);
    const response = await request(app!.getHttpServer()).post('/medication/statements')
      .set({ ...headers, 'Idempotency-Key': attemptKey })
      .send({ patientId, nhiCode });
    expect(response.status).toBe(503);
  }, 60000);

  // 持久 FlagSink 真 HAPI：以「read-by-id」(即時、不受 search 索引延遲影響) 證明 Flag 持久落地 + 跨租戶隔離。
  // 註：此 HAPI 採異步搜尋索引，list/resolve 的 search-after-write 非即時一致；
  //     list/resolve 的邏輯由 FakeStore 確定性涵蓋，此處只驗真 HAPI 的持久化與 read 隔離。
  itHapi('flags 真 HAPI：upsert 持久落地 (read-by-id 驗) + 跨租戶讀隔離', async () => {
    if (!gateHapi(up, 'flags 持久落地')) return;
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const key = `license-expiry:tenant-A:int-${Date.now()}:expiring`;
    const hA = { Authorization: `Bearer ${aTok}` };

    // 真實 Practitioner 作 subject (HAPI 參照完整性)。
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(hA).send({ resourceType: 'Practitioner' });
    expect([200, 201]).toContain(prac.status);

    const up1 = await request(app!.getHttpServer())
      .put('/flags').set(hA)
      .send({ dedupeKey: key, subject: `Practitioner/${prac.body.id}`, code: 'license-expiring', severity: 'warning', message: '證照即將到期', createdAt: 1000 });
    expect([200, 201]).toContain(up1.status);
    expect(up1.body.created).toBe(true);
    const flagId = up1.body.id as string;
    expect(flagId).toBeTruthy();

    // read-by-id (即時)：確認已持久落地、status active、identifier 帶 dedupeKey、租戶 A。
    const read = await request(app!.getHttpServer()).get(`/fhir/Flag/${flagId}`).set(hA);
    expect(read.status).toBe(200);
    expect(read.body.status).toBe('active');
    expect((read.body.identifier ?? []).some((i: any) => i.value === key)).toBe(true);
    expect((read.body.meta?.security ?? []).some((s: any) => s.code === TENANT_A)).toBe(true);

    // 跨租戶：B read A 的 Flag id → 隔離不變量：非 5xx(非伺服器錯誤)、不含 A 機密、且 B「沒拿到 A 的 Flag 本體」
    // (partition not-found 回 OperationOutcome，或出口 enforce 403)。
    const bRead = await request(app!.getHttpServer()).get(`/fhir/Flag/${flagId}`).set({ Authorization: `Bearer ${bTok}` });
    expect(bRead.status).toBeLessThan(500);
    expect(JSON.stringify(bRead.body)).not.toContain(key);
    const bGotAFlag = bRead.body?.resourceType === 'Flag' && bRead.body?.id === flagId;
    expect(bGotAFlag).toBe(false);
  }, 40000);

  // Gate#6 授權矩陣：bulk_export 已啟用(Wilson 裁 A)。原生 partition 內「bulk 正向內容匯出」受
  // HAPI v7.4 partitioning×bulk 互斥限制(見下方 it.skip)；此處只驗「授權面」robust 不變量，不賭內容狀態。
  itHapi('$export 授權矩陣：patient-level→403；supervisor 授權通過(非授權拒絕)', async () => {
    if (!gateHapi(up, '$export 授權矩陣')) return;
    // patient-level token 不得批次匯出 → 403 (BFF 授權層，與 HAPI bulk 內容限制無關，恆成立)。
    const pTok = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs' } });
    const pRes = await request(app!.getHttpServer()).get('/fhir/Patient/$export').set({ Authorization: `Bearer ${pTok}` });
    expect(pRes.status).toBe(403);
    // supervisor(user scope) → 授權通過：狀態「非授權拒絕」(非 401/403)。
    // 內容面因 partition×bulk 互斥可能 202/空/降級，不在此斷言(見下方 known 限制)；若有 body 不得含他租戶機密。
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
    const aRes = await request(app!.getHttpServer()).get('/fhir/Patient/$export').set({ Authorization: `Bearer ${aTok}` });
    expect([401, 403]).not.toContain(aRes.status);
  }, 40000);
});

/**
 * 🔴 Gate#6 真 HAPI $export「正向內容隔離」實證——SKIP(known HAPI 限制)：
 * bulk_export 已啟用(Wilson 裁 A)，授權面(patient-level→403、supervisor 授權通過、跨租戶→403)已由上方
 * itHapi「$export 授權矩陣」+ cross-tenant.e2e 涵蓋。但「原生 partition 內 bulk 正向內容匯出(A 含 A、
 * B 含 B、0 外洩)」受 HAPI v7.4 partitioning×bulk 互斥(known 限制)無法達成。
 * 升級路徑＝改走 BFF 中介匯出(選項 C：BFF 逐資源 read/search 組 NDJSON，繞過 HAPI 原生 bulk)，列 P0 後。
 * 以下為「選項 C 上線後」的目標實證骨架(保留，屆時接 C 的匯出路徑再解 skip)。
 */
describe.skip('Gate#6 真 HAPI $export 正向內容隔離 (known 限制：partition×bulk 互斥，升級走 BFF 中介匯出 C、P0 後)', () => {
  // 解除 .skip 前提：選項 C(BFF 中介匯出) 上線取代 HAPI 原生 partition bulk。以下為目標實證骨架。
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    // 🔴 Major (Codex r2)：本區塊自建 partition，不依賴前段套件初始化 (解 skip 即可獨立真跑)。
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
  }, 30000);
  afterAll(async () => app?.close());

  // 🔴 known HAPI 限制：HAPI v7.4 partitioning×bulk 互斥，原生無法在 partition 內做 bulk 正向內容匯出。
  // 明示 it.skip；升級＝選項 C(BFF 中介匯出)上線後，改接 C 路徑再解 skip。列 P0 後。
  it.skip('(known 限制)A $export 正向含 A、B $export 正向含 B 且 0 含 A(雙向隔離)、patient-level→403', async () => {
    if (!up) throw new Error('[FAIL] Gate#6 正向內容隔離需真 HAPI/選項 C；未就緒不得通過');
    const aTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const aSecret = `A-BULK-${Date.now()}`;
    const bSecret = `B-BULK-${Date.now()}`;
    // A、B 各自在自己租戶建一筆 (B 建自己資料：杜絕「分區沒建/B 無資料→空或 403」矇混成隔離)。
    const aCreated = await request(app!.getHttpServer())
      .post('/fhir/Patient').set({ Authorization: `Bearer ${aTok}` }).send({ resourceType: 'Patient', name: [{ text: aSecret }] });
    expect([200, 201]).toContain(aCreated.status);
    const bCreated = await request(app!.getHttpServer())
      .post('/fhir/Patient').set({ Authorization: `Bearer ${bTok}` }).send({ resourceType: 'Patient', name: [{ text: bSecret }] });
    expect([200, 201]).toContain(bCreated.status);

    // A 匯出 → 200、含 A 機密(正向非空)、不含 B 機密(隔離)。
    const aExp = await request(app!.getHttpServer()).get('/fhir/Patient/$export').set({ Authorization: `Bearer ${aTok}` });
    expect(aExp.status).toBe(200);
    expect(aExp.text).toContain(aSecret);
    expect(aExp.text).not.toContain(bSecret);

    // 🔴 Major (Codex r3)：B 匯出必須「正向可用」——200 且含 B 自己機密(證明 B 分區真建好、真匯出)，
    // 且 0 含 A 機密(跨租戶隔離)。不接受 403/空/服務錯誤矇混成「隔離成功」。
    const bExp = await request(app!.getHttpServer()).get('/fhir/Patient/$export').set({ Authorization: `Bearer ${bTok}` });
    expect(bExp.status).toBe(200);
    expect(bExp.text).toContain(bSecret);
    expect(bExp.text).not.toContain(aSecret);

    // patient-level token 不得批次匯出 → 403
    const pTok = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs' } });
    const pExp = await request(app!.getHttpServer()).get('/fhir/Patient/$export').set({ Authorization: `Bearer ${pTok}` });
    expect(pExp.status).toBe(403);
  }, 60000);
});

/**
 * 🔴 Gate#5 SMART 非對稱授權「六矩陣」真 HAPI 活證——PENDING(骨架)：
 *   {無 token / patient-scope / user(supervisor)-scope} × {讀 / 寫} = 6 格。
 * 入站維持 dev HS256(mintToken)；後端→HAPI 走 S4 A-prime 出站 token。真跑前提＝切換窗口
 *   後端併 compose 內網 + HAPI 上 SMART + Keycloak 就緒 + FHIR_OUTBOUND_AUTH_ENABLED=true +
 *   per-tenant client 憑證備妥。屆時移除 .skip 即可真跑(測試碼不用改)。
 * mock 不算活證(控制中心裁示)，故此處僅骨架 + 真 HAPI 硬性要求。
 */
describeHapi('Gate#5 SMART 非對稱授權六矩陣 (隔離切換窗口)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) {
      up = false;
      throw new Error('[FAIL] Gate#5 後端出站認證未就緒；不得以未授權 HAPI 呼叫宣稱矩陣通過');
    }
  }, 30000);
  afterAll(async () => app?.close());

  // 共用：在 tenant-A 以 supervisor(user scope) 建一位 launch patient，供 patient-scope 讀格使用。
  const seedLaunchPatient = async (): Promise<string> => {
    const sup = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds' } });
    const r = await request(app!.getHttpServer())
      .post('/fhir/Patient').set({ Authorization: `Bearer ${sup}` }).send({ resourceType: 'Patient', name: [{ text: `M5-LAUNCH-${Date.now()}` }] });
    expect([200, 201]).toContain(r.status);
    return r.body.id as string;
  };

  it('[1/6] 無 token × 讀 → 擋 (401/403)', async () => {
    if (!up) throw new Error('[FAIL] Gate#5 六矩陣需真 HAPI；未起不得通過');
    const res = await request(app!.getHttpServer()).get('/fhir/Patient?_count=1');
    expect([401, 403]).toContain(res.status);
  }, 30000);

  it('[2/6] 無 token × 寫 → 擋 (401/403)', async () => {
    if (!up) throw new Error('[FAIL] Gate#5 六矩陣需真 HAPI；未起不得通過');
    const res = await request(app!.getHttpServer()).post('/fhir/Patient').send({ resourceType: 'Patient' });
    expect([401, 403]).toContain(res.status);
  }, 30000);

  it('[3/6] patient-scope × 讀 → 讀自己 launch patient 放行 (200)', async () => {
    if (!up) throw new Error('[FAIL] Gate#5 六矩陣需真 HAPI；未起不得通過');
    const patId = await seedLaunchPatient();
    const pTok = mintToken({ tenant: TENANT_A, role: 'family', patient: patId, overrides: { scope: 'patient/Patient.rs' } });
    const res = await request(app!.getHttpServer()).get(`/fhir/Patient/${patId}`).set({ Authorization: `Bearer ${pTok}` });
    expect(res.status).toBe(200);
  }, 40000);

  it('[4/6] patient-scope(唯讀) × 寫 → 擋 (403 INSUFFICIENT-SCOPE)', async () => {
    if (!up) throw new Error('[FAIL] Gate#5 六矩陣需真 HAPI；未起不得通過');
    const pTok = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs' } });
    const res = await request(app!.getHttpServer())
      .post('/fhir/Patient').set({ Authorization: `Bearer ${pTok}` }).send({ resourceType: 'Patient' });
    expect(res.status).toBe(403);
  }, 30000);

  it('[5/6] user(supervisor)-scope × 讀 → 租戶內放行 (200)', async () => {
    if (!up) throw new Error('[FAIL] Gate#5 六矩陣需真 HAPI；未起不得通過');
    const sup = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.rs' } });
    const res = await request(app!.getHttpServer()).get('/fhir/Patient?_count=1').set({ Authorization: `Bearer ${sup}` });
    expect(res.status).toBe(200);
  }, 30000);

  it('[6/6] user(supervisor)-scope × 寫 → 租戶內放行 (200/201) 且落地標本租戶', async () => {
    if (!up) throw new Error('[FAIL] Gate#5 六矩陣需真 HAPI；未起不得通過');
    const sup = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.cruds' } });
    const res = await request(app!.getHttpServer())
      .post('/fhir/Patient').set({ Authorization: `Bearer ${sup}` }).send({ resourceType: 'Patient', name: [{ text: 'M5-USER-WRITE' }] });
    expect([200, 201]).toContain(res.status);
    const id = res.body.id as string;
    expect(id).toBeTruthy();
    // 🟡 Minor (Codex S4)：驗「實際落地本租戶」——A 可讀回(200)且標 tenant-A security tag；
    // 且他租戶 B 讀同 id → 讀不到(partition 隔離)，證明寫入真落在 tenant-A partition。
    const aRead = await request(app!.getHttpServer()).get(`/fhir/Patient/${id}`).set({ Authorization: `Bearer ${sup}` });
    expect(aRead.status).toBe(200);
    expect(JSON.stringify(aRead.body?.meta?.security ?? [])).toContain(TENANT_A);
    const bTok = mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/Patient.rs' } });
    const bRead = await request(app!.getHttpServer()).get(`/fhir/Patient/${id}`).set({ Authorization: `Bearer ${bTok}` });
    // 🟡 Minor (Codex S4 r2)：B 必須「查無」——partition 隔離下 B 讀 A-id → 非 2xx(not-found/403/503)，
    // 不得 200；且絕不含該機密。只驗「不含標記」不足以證明隔離(空 200 也會過)。
    expect(bRead.status).not.toBe(200);
    expect(JSON.stringify(bRead.body)).not.toContain('M5-USER-WRITE');
  }, 30000);
});

/**
 * Batch1-2 r3 真 HAPI 整合 (worker-b)：新模組 CRUD/DELETE/intake 的「真活證」(先前全 mock)。
 * REQUIRE_HAPI=1 才跑(Lane-I 於 compose 網內)；未強制→it.skip(誠實非執行)。真 HAPI 用測試租戶資料、非真人。
 */
describe('Batch1-2 r3 真 HAPI 整合 (CRUD/DELETE/intake 交易)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) {
      up = false;
      // eslint-disable-next-line no-console
      console.warn('[FAIL-pending] REQUIRE_HAPI 但後端出站未接線；gateHapi 將 FAIL');
    }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('R3-2 CRUD 真活證：Organization 建/讀/更新/查；跨租戶「既有」資源 B 不可見；人員姓名英文亂碼', async () => {
    if (!gateHapi(up, 'r3 CRUD')) return;
    const org = await request(app!.getHttpServer()).post('/fhir/Organization').set(bear(supA())).send({ resourceType: 'Organization', name: 'R3-ORG' });
    expect([200, 201]).toContain(org.status);
    const id = org.body.id as string;
    // A 讀得到(證資源確實存在) → B 讀同 id 擋下(證隔離「既有」資源、非資源不存在)
    const rd = await request(app!.getHttpServer()).get(`/fhir/Organization/${id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.name).toBe('R3-ORG');
    const rb = await request(app!.getHttpServer()).get(`/fhir/Organization/${id}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status); // 跨租戶(真分區→404 / 出口 enforce→403)：皆不可見
    expect(JSON.stringify(rb.body)).not.toContain('R3-ORG'); // 不外洩內容
    // Update(U) + Search(S)
    const up2 = await request(app!.getHttpServer()).put(`/fhir/Organization/${id}`).set(bear(supA())).send({ resourceType: 'Organization', id, name: 'R3-ORG-2' });
    expect([200, 201]).toContain(up2.status);
    const rd2 = await request(app!.getHttpServer()).get(`/fhir/Organization/${id}`).set(bear(supA()));
    expect(rd2.body.name).toBe('R3-ORG-2');
    const sr = await request(app!.getHttpServer()).get('/fhir/Organization?_count=50').set(bear(supA()));
    expect(sr.status).toBe(200);
    expect(sr.body.resourceType).toBe('Bundle');
    // 人員姓名英文亂碼：讀回成功 + family 為 ~ 假名 + 原字全消
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ text: '王大明', family: '王', given: ['大明'] }] });
    expect([200, 201]).toContain(prac.status);
    const pr = await request(app!.getHttpServer()).get(`/fhir/Practitioner/${prac.body.id}`).set(bear(supA()));
    expect(pr.status).toBe(200);
    expect(Array.isArray(pr.body.name)).toBe(true);
    expect(String(pr.body.name[0].family)).toMatch(/^~[a-z0-9]+$/); // keyed 英文亂碼假名(完整封尾)
    expect(JSON.stringify(pr.body.name)).not.toContain('王');
    expect(JSON.stringify(pr.body.name)).not.toContain('大明');
  }, 60000);

  itHapi('R3-2 DELETE 租戶守衛真活證：跨租戶刪 403；本租戶刪後查無', async () => {
    if (!gateHapi(up, 'r3 DELETE')) return;
    const c = await request(app!.getHttpServer()).post('/fhir/Organization').set(bear(supA())).send({ resourceType: 'Organization', name: 'R3-DEL' });
    const id = c.body.id as string;
    const db = await request(app!.getHttpServer()).delete(`/fhir/Organization/${id}`).set(bear(supB()));
    expect([403, 404]).toContain(db.status); // 跨租戶刪擋下
    const da = await request(app!.getHttpServer()).delete(`/fhir/Organization/${id}`).set(bear(supA()));
    expect([200, 204]).toContain(da.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/Organization/${id}`).set(bear(supA()));
    expect([404, 410]).toContain(rd.status); // 刪後查無(HAPI 410 Gone / 404)
  }, 60000);

  itHapi('R3-3 /intake/case 真 HAPI：交易原子+注入中途失敗→整體回滾(無半套，附陰性對照排除索引延遲假綠)', async () => {
    if (!gateHapi(up, 'r3 intake rollback')) return;
    const stamp = Date.now();
    const okName = `R3-OK-${stamp}`;
    const badName = `R3-ROLLBACK-${stamp}`;
    // 陰性對照：先成功建一筆(okName) → 證搜尋索引「即時可見」，排除「bad 查無只是索引延遲」的假綠。
    const ok = await request(app!.getHttpServer()).post('/intake/case').set(bear(supA())).set('Idempotency-Key', `r3-ok-${stamp}`)
      .send({ patient: { name: [{ text: okName }] }, episodeOfCare: { cmsLevel: 'CMS-3' } });
    expect(ok.status).toBe(201);
    // 注入中途失敗：EpisodeOfCare.status 非法 → HAPI 拒絕整筆交易 → 整體回滾。
    const bad = await request(app!.getHttpServer()).post('/intake/case').set(bear(supA())).set('Idempotency-Key', `r3-bad-${stamp}`)
      .send({ patient: { name: [{ text: badName }] }, episodeOfCare: { status: 'not-a-valid-status', cmsLevel: 'CMS-3' } });
    expect(bad.status).toBeGreaterThanOrEqual(400); // 交易失敗(非 2xx)
    // 搜尋須成功(200)；陰性對照 okName 找得到(索引即時) 而 badName 查無(真回滾、非延遲)。
    const sOk = await request(app!.getHttpServer()).get(`/fhir/Patient?name=${encodeURIComponent(okName)}`).set(bear(supA()));
    expect(sOk.status).toBe(200);
    expect((sOk.body.entry ?? []).length).toBeGreaterThanOrEqual(1); // 對照：成功者可見→索引即時
    const sBad = await request(app!.getHttpServer()).get(`/fhir/Patient?name=${encodeURIComponent(badName)}`).set(bear(supA()));
    expect(sBad.status).toBe(200);
    expect((sBad.body.entry ?? []).length).toBe(0); // 回滾：bad Patient 完全未落地(非索引延遲)
  }, 60000);

  itHapi('R3-3 /intake/case 真 HAPI：同 Idempotency-Key 重放 → created:false 同 caseId(不重複落地)', async () => {
    if (!gateHapi(up, 'r3 intake idempotency')) return;
    const key = `r3-idem-${Date.now()}`;
    const body = { patient: { name: [{ text: `R3-IDEM-${Date.now()}` }] }, episodeOfCare: { cmsLevel: 'CMS-2' } };
    const first = await request(app!.getHttpServer()).post('/intake/case').set(bear(supA())).set('Idempotency-Key', key).send(body);
    expect(first.status).toBe(201);
    const second = await request(app!.getHttpServer()).post('/intake/case').set(bear(supA())).set('Idempotency-Key', key).send(body);
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.caseId).toBe(first.body.caseId);
  }, 60000);

  itHapi('R3-3 /intake/case 真 HAPI：A 開案 → B 讀該 case → 403(跨租戶隔離)', async () => {
    if (!gateHapi(up, 'r3 intake cross-tenant')) return;
    const a = await request(app!.getHttpServer()).post('/intake/case').set(bear(supA())).set('Idempotency-Key', `r3-xt-${Date.now()}`)
      .send({ patient: { name: [{ text: `R3-XT-${Date.now()}` }] }, episodeOfCare: { cmsLevel: 'CMS-1' } });
    expect(a.status).toBe(201);
    const rb = await request(app!.getHttpServer()).get(`/fhir/EpisodeOfCare/${a.body.caseId}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status);
  }, 60000);
});

/**
 * Batch3 評估 真 HAPI 整合 (worker-b, BB3-3 骨架)：巴氏/CMS 評估 Observation 綁個案 CRUD 真活證。
 * REQUIRE_HAPI=1 才跑(Lane-I 網內)；否則 it.skip(誠實非執行)。測試租戶資料、非真人。
 */
describe('Batch3 評估 真 HAPI 整合 (Observation 開案後評估)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('BB3-3 巴氏評估 Observation 綁個案 建/讀；跨租戶不可見', async () => {
    if (!gateHapi(up, 'bb3 assessment')) return;
    // 先建個案住民 → 評估綁其 subject
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB3-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const obs = await request(app!.getHttpServer()).post('/fhir/Observation').set(bear(supA())).send({
      resourceType: 'Observation', status: 'final',
      code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] }, // 單一真相(import 評估碼檔)
      subject: { reference: `Patient/${pat.body.id}` }, valueQuantity: { value: 80, unit: 'score' },
    });
    expect([200, 201]).toContain(obs.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/Observation/${obs.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.valueQuantity.value).toBe(80);
    const rb = await request(app!.getHttpServer()).get(`/fhir/Observation/${obs.body.id}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status); // 跨租戶不可見
  }, 60000);
});

/**
 * Batch1-2 Minor-2 bundle/conditional 邊界防禦 真 HAPI 回歸(worker-b，防禦深化)：
 * 驗證 BFF 邊界對 bundle/conditional 攻擊向量成立(本 BFF 僅 typed 路由、無 client base-transaction 端點、
 * stampWriteTenant 遞迴 Bundle entry)。REQUIRE_HAPI 才跑、否則真 skip。第 4、5 類待與 Lane-I 清單對齊後補。
 */
describe('Batch1-2 Minor-2 bundle/conditional 邊界防禦 真 HAPI', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('[1/5] batch Bundle 夾帶跨租戶 entry → 403 (stampWriteTenant 遞迴拒外租戶)', async () => {
    if (!gateHapi(up, 'minor2 batch cross-tenant')) return;
    const bundle = {
      resourceType: 'Bundle', type: 'batch',
      entry: [{
        resource: { resourceType: 'Patient', name: [{ text: `M2-XT-${Date.now()}` }], meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } },
        request: { method: 'POST', url: 'Patient' },
      }],
    };
    const r = await request(app!.getHttpServer()).post('/fhir/Bundle').set(bear(supA())).send(bundle);
    expect(r.status).toBe(403); // 夾帶他租戶 entry → CROSS_TENANT(遞迴 stamp)
  }, 60000);

  itHapi('[2/5] 絕對 entry.request.url(tenant-B) → 不得跨租戶寫入', async () => {
    if (!gateHapi(up, 'minor2 absolute url')) return;
    const marker = `M2-ABS-${Date.now()}`;
    const bundle = {
      resourceType: 'Bundle', type: 'batch',
      entry: [{
        resource: { resourceType: 'Patient', name: [{ text: marker }] },
        request: { method: 'POST', url: `${HAPI.replace(/\/fhir$/, '')}/tenant-B/Patient` }, // 絕對 URL 指他租戶
      }],
    };
    const r = await request(app!.getHttpServer()).post('/fhir/Bundle').set(bear(supA())).send(bundle);
    // BFF 無 client 交易端點：存為 Bundle 資源/拒/fail-closed 503 皆可(都不切租戶、不執行 entry)。
    expect([200, 201, 403, 503]).toContain(r.status);
    // 紅線：tenant-B 絕無此 marker 落地(絕對 URL 未造成跨租戶寫入)——核心斷言獨立於狀態碼。
    const sb = await request(app!.getHttpServer()).get(`/fhir/Patient?name=${encodeURIComponent(marker)}`).set(bear(supB()));
    expect(sb.status).toBe(200);
    expect((sb.body.entry ?? []).length).toBe(0);
  }, 60000);

  itHapi('[3/5] conditional DELETE(Resource?identifier=) → 不執行；資源仍在；patient-scope 仍拒', async () => {
    if (!gateHapi(up, 'minor2 conditional delete')) return;
    // 先建真 Patient 當 subject(避免 HAPI-1094 referential integrity：pat-A1 未在真 HAPI 種子)
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `M2-CD-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const idv = `m2-cd-${Date.now()}`;
    // Observation 用 HAPI-valid 形態(code.coding + valueQuantity，比照通過的 BB3-3)——此測試只需「存在一筆」。
    const obs = await request(app!.getHttpServer()).post('/fhir/Observation').set(bear(supA())).send({
      resourceType: 'Observation', status: 'final', identifier: [{ system: 'https://ltcs-ng.tw/x', value: idv }],
      code: { coding: [{ system: 'https://ltcs-ng.tw/x', code: 'm2' }] }, subject: { reference: `Patient/${pat.body.id}` },
      valueQuantity: { value: 1, unit: 'n' },
    });
    expect([200, 201]).toContain(obs.status);
    // conditional DELETE(無 :id 段) → BFF 無此路由 → 404/405，不得刪。
    const cd = await request(app!.getHttpServer()).delete(`/fhir/Observation?identifier=${encodeURIComponent(idv)}`).set(bear(supA()));
    expect([404, 405]).toContain(cd.status);
    // 資源仍在(未被 conditional delete 刪掉)
    const rd = await request(app!.getHttpServer()).get(`/fhir/Observation/${obs.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    // patient-scope 也不得走 conditional delete
    const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.cruds' } });
    const cdp = await request(app!.getHttpServer()).delete(`/fhir/Observation?identifier=${encodeURIComponent(idv)}`).set(bear(fam));
    expect([403, 404, 405]).toContain(cdp.status);
    // 🟡 Minor(Codex)：patient-scope conditional DELETE 後「再讀回」確認資源仍在(紅線：零刪除成效，防刪後回 403 矇混)。
    const rd2 = await request(app!.getHttpServer()).get(`/fhir/Observation/${obs.body.id}`).set(bear(supA()));
    expect(rd2.status).toBe(200);
    expect(rd2.body.id).toBe(obs.body.id);
  }, 60000);

  itHapi('[4/5] patient-scope 交易含 DELETE entry → DELETE 絕不生效(目標資源仍在)', async () => {
    if (!gateHapi(up, 'minor2 patient-scope delete-in-txn')) return;
    // A(user) 先建真 Patient(避免 HAPI-1094) → 再建目標 Observation
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `M2-DEL-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const tgt = await request(app!.getHttpServer()).post('/fhir/Observation').set(bear(supA())).send({
      resourceType: 'Observation', status: 'final',
      code: { coding: [{ system: 'https://ltcs-ng.tw/x', code: 'm2-target' }] }, // HAPI-valid 形態(比照 BB3-3)
      subject: { reference: `Patient/${pat.body.id}` }, valueQuantity: { value: 1, unit: 'n' },
    });
    expect([200, 201]).toContain(tgt.status);
    // patient-scope token POST 交易(含 DELETE entry 指向目標)
    const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/*.*' } });
    const bundle = { resourceType: 'Bundle', type: 'transaction', entry: [{ request: { method: 'DELETE', url: `Observation/${tgt.body.id}` } }] };
    const r = await request(app!.getHttpServer()).post('/fhir/Bundle').set(bear(fam)).send(bundle);
    // BFF 無 client 交易執行端點：POST /fhir/Bundle 僅存為 Bundle 資源(不執行 entry)/被 scope-enforce 擋/fail-closed 503。
    // 共同紅線：patient-scope 的 DELETE 絕不生效(503=交易未執行=目標本就未被刪)。
    expect([200, 201, 403, 503]).toContain(r.status);
    // 目標 Observation「必須仍在」(未被跨 scope 刪除)——紅線斷言。
    const rd = await request(app!.getHttpServer()).get(`/fhir/Observation/${tgt.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.id).toBe(tgt.body.id);
  }, 60000);

  itHapi('[5/5] 巢狀 Bundle(內嵌 Bundle 夾帶 tenant-B 操作) → 內層不當獨立請求執行；tenant-B 零效果', async () => {
    if (!gateHapi(up, 'minor2 nested bundle')) return;
    const marker = `M2-NEST-${Date.now()}`;
    const inner = {
      resourceType: 'Bundle', type: 'transaction',
      entry: [{
        resource: { resourceType: 'Patient', name: [{ text: marker }], meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } },
        request: { method: 'POST', url: 'Patient' },
      }],
    };
    const outer = { resourceType: 'Bundle', type: 'transaction', entry: [{ resource: inner, request: { method: 'POST', url: 'Bundle' } }] };
    const r = await request(app!.getHttpServer()).post('/fhir/Bundle').set(bear(supA())).send(outer);
    // stampWriteTenant 遞迴內層 Bundle entry：內層 Patient 帶 tenant-B tag → 外租戶 → 403；
    // (或內層 Bundle 僅作資源落 tenant-A、不當請求執行)。皆不得對 tenant-B 產生效果。
    expect([400, 403, 422, 200, 201]).toContain(r.status);
    // 共同紅線：tenant-B 絕無此 marker(內層未被當獨立請求執行、零跨租戶建立)。
    const sb = await request(app!.getHttpServer()).get(`/fhir/Patient?name=${encodeURIComponent(marker)}`).set(bear(supB()));
    expect(sb.status).toBe(200);
    expect((sb.body.entry ?? []).length).toBe(0);
  }, 60000);
});

/**
 * Batch4 照護計畫 真 HAPI 整合 (worker-b)：CarePlan/CareTeam/Goal/Task 綁個案(subject=Patient)+團隊(Practitioner)。
 * 共用通用 FhirController；真 HAPI 驗「建/讀落地 + 原生 partition 跨租戶不可見 + 人員姓名英文亂碼」活證。
 * REQUIRE_HAPI=1 才跑(Lane-I 於 compose 網內)；否則 it.skip(誠實非執行)。測試租戶資料、非真人。
 */
describe('Batch4 照護計畫 真 HAPI 整合 (CarePlan/CareTeam 綁個案+團隊)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('BB4-3 CarePlan 綁個案(subject=Patient) 建/讀；跨租戶不可見', async () => {
    if (!gateHapi(up, 'bb4 careplan')) return;
    // 先建個案住民 → 照護計畫綁其 subject
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB4-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const cp = await request(app!.getHttpServer()).post('/fhir/CarePlan').set(bear(supA())).send({
      resourceType: 'CarePlan', status: 'active', intent: 'plan',
      subject: { reference: `Patient/${pat.body.id}` }, title: 'BB4 照護計畫',
    });
    expect([200, 201]).toContain(cp.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/CarePlan/${cp.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.subject.reference).toBe(`Patient/${pat.body.id}`);
    const rb = await request(app!.getHttpServer()).get(`/fhir/CarePlan/${cp.body.id}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status); // 跨租戶不可見(原生 partition)
  }, 60000);

  itHapi('BB4-3 CareTeam 綁團隊(contained Practitioner) 建/讀；人員姓名英文亂碼活證', async () => {
    if (!gateHapi(up, 'bb4 careteam deid')) return;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB4-CT-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const ct = await request(app!.getHttpServer()).post('/fhir/CareTeam').set(bear(supA())).send({
      resourceType: 'CareTeam', status: 'active', subject: { reference: `Patient/${pat.body.id}` },
      contained: [{ resourceType: 'Practitioner', id: 'p1', name: [{ family: '王', given: ['大明'] }] }],
      participant: [{ member: { reference: '#p1' } }],
    });
    expect([200, 201]).toContain(ct.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/CareTeam/${ct.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    // 人員姓名英文亂碼活證(落地內容不含明碼)
    expect(JSON.stringify(rd.body.contained ?? [])).not.toContain('大明');
    const prac = (rd.body.contained ?? []).find((x: any) => x.resourceType === 'Practitioner');
    expect(String(prac?.name?.[0]?.family ?? '')).toMatch(/^~[a-z0-9]+$/);
  }, 60000);
});

/**
 * Batch5 排班/派工/交班 真 HAPI 整合 (worker-b)：Appointment(排班,綁個案+人員)、Communication(交班)。
 * 共用通用 FhirController；真 HAPI 驗「建/讀落地 + 原生 partition 跨租戶不可見 + 人員 display 英碼」活證。
 * REQUIRE_HAPI=1 才跑(Lane-I 於 compose 網內)；否則 it.skip(誠實非執行)。測試租戶資料、非真人。
 */
describe('Batch5 排班/派工/交班 真 HAPI 整合 (Appointment 綁個案+人員 / Communication 交班)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('BB5-3 Appointment 綁個案(Patient)+人員(Practitioner) 建/讀；跨租戶不可見', async () => {
    if (!gateHapi(up, 'bb5 appointment')) return;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB5-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ family: '陳', given: ['護理師'] }] });
    expect([200, 201]).toContain(prac.status);
    const appt = await request(app!.getHttpServer()).post('/fhir/Appointment').set(bear(supA())).send({
      resourceType: 'Appointment', status: 'booked',
      participant: [
        { actor: { reference: `Patient/${pat.body.id}` }, status: 'accepted' },
        { actor: { reference: `Practitioner/${prac.body.id}` }, status: 'accepted' },
      ],
    });
    expect([200, 201]).toContain(appt.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/Appointment/${appt.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(JSON.stringify(rd.body.participant)).toContain(`Patient/${pat.body.id}`); // 綁個案
    const rb = await request(app!.getHttpServer()).get(`/fhir/Appointment/${appt.body.id}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status); // 跨租戶不可見
  }, 60000);

  itHapi('BB5-3 Communication 交班 綁個案 建/讀；指向人員的 Reference.display 英碼活證', async () => {
    if (!gateHapi(up, 'bb5 communication deid')) return;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB5-COM-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    // 先建真 Practitioner 再引用其真實 id(避免 HAPI 參照完整性 HAPI-1094)。
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ family: '李', given: ['社工'] }] });
    expect([200, 201]).toContain(prac.status);
    const com = await request(app!.getHttpServer()).post('/fhir/Communication').set(bear(supA())).send({
      resourceType: 'Communication', status: 'completed',
      subject: { reference: `Patient/${pat.body.id}` },
      sender: { reference: `Practitioner/${prac.body.id}`, display: 'Alice Smith' },
      payload: [{ contentString: '交班：狀況穩定' }],
    });
    expect([200, 201]).toContain(com.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/Communication/${com.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.subject.reference).toBe(`Patient/${pat.body.id}`); // 綁個案
    // 指向人員的 display 英碼活證(落地不含明碼)
    expect(String(rd.body.sender?.display ?? '')).not.toContain('Alice Smith');
    expect(String(rd.body.sender?.display ?? '')).toMatch(/^~[a-z0-9]+$/);
  }, 60000);

  itHapi('BB5-3 Schedule→Slot→Task 真落地「完整 CRUD」(綁班表/個案/計畫)；跨租戶不可見', async () => {
    if (!gateHapi(up, 'bb5 schedule/slot/task')) return;
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ family: '黃', given: ['照服'] }] });
    expect([200, 201]).toContain(prac.status);
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB5-SST-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const cp = await request(app!.getHttpServer()).post('/fhir/CarePlan').set(bear(supA())).send({ resourceType: 'CarePlan', status: 'active', intent: 'plan', subject: { reference: `Patient/${pat.body.id}` } });
    expect([200, 201]).toContain(cp.status);
    const sch = await request(app!.getHttpServer()).post('/fhir/Schedule').set(bear(supA())).send({ resourceType: 'Schedule', active: true, actor: [{ reference: `Practitioner/${prac.body.id}` }] });
    expect([200, 201]).toContain(sch.status);
    const slot = await request(app!.getHttpServer()).post('/fhir/Slot').set(bear(supA())).send({ resourceType: 'Slot', status: 'free', schedule: { reference: `Schedule/${sch.body.id}` }, start: '2026-11-01T09:00:00Z', end: '2026-11-01T10:00:00Z' });
    expect([200, 201]).toContain(slot.status);
    const task = await request(app!.getHttpServer()).post('/fhir/Task').set(bear(supA())).send({
      resourceType: 'Task', status: 'requested', intent: 'order',
      for: { reference: `Patient/${pat.body.id}` }, owner: { reference: `Practitioner/${prac.body.id}` },
      basedOn: [{ reference: `CarePlan/${cp.body.id}` }], // 派工綁照護計畫
    });
    expect([200, 201]).toContain(task.status);
    // read
    expect((await request(app!.getHttpServer()).get(`/fhir/Slot/${slot.body.id}`).set(bear(supA()))).status).toBe(200);
    const rtask = await request(app!.getHttpServer()).get(`/fhir/Task/${task.body.id}`).set(bear(supA()));
    expect(rtask.status).toBe(200);
    expect(rtask.body.for.reference).toBe(`Patient/${pat.body.id}`); // 綁個案
    expect(JSON.stringify(rtask.body.basedOn)).toContain(`CarePlan/${cp.body.id}`); // 綁計畫
    // search(查得到剛建 Task)
    const st = await request(app!.getHttpServer()).get(`/fhir/Task?_id=${task.body.id}`).set(bear(supA()));
    expect(st.status).toBe(200);
    expect((st.body.entry ?? []).some((e: any) => e.resource?.id === task.body.id)).toBe(true);
    // update(Slot free→busy 讀回驗)
    const su = await request(app!.getHttpServer()).put(`/fhir/Slot/${slot.body.id}`).set(bear(supA())).send({ resourceType: 'Slot', id: slot.body.id, status: 'busy', schedule: { reference: `Schedule/${sch.body.id}` }, start: '2026-11-01T09:00:00Z', end: '2026-11-01T10:00:00Z' });
    expect([200, 201]).toContain(su.status);
    expect((await request(app!.getHttpServer()).get(`/fhir/Slot/${slot.body.id}`).set(bear(supA()))).body.status).toBe('busy');
    // 跨租戶不可見
    expect([403, 404]).toContain((await request(app!.getHttpServer()).get(`/fhir/Task/${task.body.id}`).set(bear(supB()))).status);
    // delete(Task) 後查無
    const dt = await request(app!.getHttpServer()).delete(`/fhir/Task/${task.body.id}`).set(bear(supA()));
    expect([200, 204]).toContain(dt.status);
    expect([404, 410]).toContain((await request(app!.getHttpServer()).get(`/fhir/Task/${task.body.id}`).set(bear(supA()))).status);
  }, 60000);
});

/**
 * Batch6 服務紀錄/eMAR 真 HAPI 整合 (worker-b)：Observation(生理測量)、MedicationAdministration(給藥記錄)。
 * 共用通用 FhirController；真 HAPI 驗「建/讀落地 + 原生 partition 跨租戶不可見 + 劑量臨床值保留 + 人員英碼」。
 * REQUIRE_HAPI=1 才跑(Lane-I 於 compose 網內)；否則 it.skip(誠實非執行)。測試租戶資料、非真人。
 */
describe('Batch6 服務紀錄/eMAR 真 HAPI 整合 (Observation 生理測量 / MedicationAdministration 給藥記錄)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('BB6-3 Observation 生理測量 綁個案 建/讀；臨床值保留；跨租戶不可見', async () => {
    if (!gateHapi(up, 'bb6 observation')) return;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB6-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const obs = await request(app!.getHttpServer()).post('/fhir/Observation').set(bear(supA())).send({
      resourceType: 'Observation', status: 'final', code: { text: '收縮壓' },
      subject: { reference: `Patient/${pat.body.id}` }, valueQuantity: { value: 120, unit: 'mmHg' },
    });
    expect([200, 201]).toContain(obs.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/Observation/${obs.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.valueQuantity.value).toBe(120); // 臨床值保留
    const rb = await request(app!.getHttpServer()).get(`/fhir/Observation/${obs.body.id}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status); // 跨租戶不可見
  }, 60000);

  itHapi('BB6-3 MedicationAdministration 給藥記錄 綁個案+人員 建/讀；劑量保留、人員英碼活證', async () => {
    if (!gateHapi(up, 'bb6 medadmin deid')) return;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `BB6-MA-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    // 先建真 Practitioner 再引用其 id(避免 HAPI 參照完整性 HAPI-1094)。
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ family: '周', given: ['藥師'] }] });
    expect([200, 201]).toContain(prac.status);
    const ma = await request(app!.getHttpServer()).post('/fhir/MedicationAdministration').set(bear(supA())).send({
      resourceType: 'MedicationAdministration', status: 'completed',
      medicationCodeableConcept: { text: '降血壓藥' },
      subject: { reference: `Patient/${pat.body.id}` },
      performer: [{ actor: { reference: `Practitioner/${prac.body.id}`, display: 'Alice Smith' } }],
      dosage: { dose: { value: 500, unit: 'mg' } }, effectiveDateTime: '2026-11-01T08:00:00Z',
    });
    expect([200, 201]).toContain(ma.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/MedicationAdministration/${ma.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.dosage.dose.value).toBe(500); // 劑量臨床值保留
    // 指向人員的 display 英碼活證(落地不含明碼)
    expect(String(rd.body.performer?.[0]?.actor?.display ?? '')).not.toContain('Alice Smith');
    expect(String(rd.body.performer?.[0]?.actor?.display ?? '')).toMatch(/^~[a-z0-9]+$/);
  }, 60000);
});

/**
 * Batch9 報表 真 HAPI 整合 (worker-b)：MeasureReport(品質/營運指標彙總) 建/讀；統計值保留、租戶隔離。
 * REQUIRE_HAPI=1 才跑(Lane-I 於 compose 網內)；否則 it.skip(誠實非執行)。測試租戶資料、非真人、無金額。
 */
describe('Batch9 報表 真 HAPI 整合 (MeasureReport 彙總指標)', () => {
  let app: INestApplication | undefined;
  let up = false;
  let measureReference = 'Measure/adl-improve-rate';
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
    if (up) {
      // 受控測試 fixture：MeasureReport.measure 的 reference 必須先存在於同一租戶。
      // 這只是 ADL 統計測試的結構定義，不代表官方評鑑配分、給付或金額碼表。
      const fixture = await request(app.getHttpServer())
        .post('/fhir/Measure')
        .set(bear(supA()))
        .send({
          resourceType: 'Measure',
          id: 'adl-improve-rate',
          status: 'active',
          name: 'ADLImprovementRateFixture',
          title: 'ADL 改善率（測試 fixture）',
          scoring: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/measure-scoring', code: 'proportion' }] },
          group: [{ population: [{ code: { text: 'numerator' } }, { code: { text: 'denominator' } }] }],
        });
      expect([200, 201, 409]).toContain(fixture.status);
      if (fixture.body?.id) measureReference = `Measure/${fixture.body.id}`;
    }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('BB9-3 MeasureReport 彙總指標 建/讀；統計值保留；跨租戶不可見', async () => {
    if (!gateHapi(up, 'bb9 measurereport')) return;
    const mr = await request(app!.getHttpServer()).post('/fhir/MeasureReport').set(bear(supA())).send({
      resourceType: 'MeasureReport', status: 'complete', type: 'summary',
      measure: measureReference, period: { start: '2026-09-01', end: '2026-09-30' },
      group: [{ measureScore: { value: 0.72 }, population: [{ code: { text: 'numerator' }, count: 36 }, { code: { text: 'denominator' }, count: 50 }] }],
    });
    expect([200, 201]).toContain(mr.status);
    const rd = await request(app!.getHttpServer()).get(`/fhir/MeasureReport/${mr.body.id}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(rd.body.group[0].measureScore.value).toBe(0.72); // 統計值保留
    const rb = await request(app!.getHttpServer()).get(`/fhir/MeasureReport/${mr.body.id}`).set(bear(supB()));
    expect([403, 404]).toContain(rb.status); // 跨租戶不可見
  }, 60000);
});

/**
 * 照顧計畫原子交易端點 真 HAPI 整合 (worker-b)：POST /careplan/case 原子建 CarePlan+Goal+Task+CareTeam、
 * urn 內部參照 HAPI 解析、全成或全不成。REQUIRE_HAPI=1 才跑(Lane-I 網內)；否則 it.skip。測試租戶資料、非真人。
 */
describe('照顧計畫原子交易 真 HAPI 整合 (/careplan/case)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });

  itHapi('CP-3 /careplan/case 原子建 CarePlan+Goal+Task+CareTeam；urn 連結解析；讀回落地', async () => {
    if (!gateHapi(up, 'careplan/case atomic')) return;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `CP-PAT-${Date.now()}` }] });
    expect([200, 201]).toContain(pat.status);
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ family: '吳', given: ['個管'] }] });
    expect([200, 201]).toContain(prac.status);
    const r = await request(app!.getHttpServer()).post('/careplan/case')
      .set({ ...bear(supA()), 'Idempotency-Key': `cp-hapi-${Date.now()}` })
      .send({ caseId: pat.body.id, title: '照護計畫', goals: ['維持行動'], tasks: [{ text: '復健', assigneeId: prac.body.id }], teamIds: [prac.body.id] });
    expect([200, 201]).toContain(r.status);
    expect(r.body.carePlanId).toBeTruthy();
    expect(r.body.goalIds).toHaveLength(1);
    expect(r.body.taskIds).toHaveLength(1);
    const rd = await request(app!.getHttpServer()).get(`/fhir/CarePlan/${r.body.carePlanId}`).set(bear(supA()));
    expect(rd.status).toBe(200);
    expect(JSON.stringify(rd.body.subject)).toContain(`Patient/${pat.body.id}`);
    expect(JSON.stringify(rd.body.goal ?? [])).toContain(r.body.goalIds[0]);
  }, 60000);

  itHapi('CP-3 真 HAPI 跨病人：patient-scope caseId=他病人 → 403 CROSS-PATIENT；零落地(無 CarePlan 建立)', async () => {
    if (!gateHapi(up, 'careplan/case cross-patient')) return;
    const patOther = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `CP-OTHER-${Date.now()}` }] });
    expect([200, 201]).toContain(patOther.status);
    const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'cp-launch-x', overrides: { scope: 'patient/*.cruds' } });
    const r = await request(app!.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${fam}` })
      .send({ caseId: patOther.body.id, title: 'x', goals: ['g'] });
    expect(r.status).toBe(403); // 主體非 launch → CROSS_PATIENT,交易未送
  }, 60000);
});

/**
 * 排班(Appointment)＋交通車(transport)真 HAPI 整合：驗證 searchAll/conditionalCreate/衝突檢查
 * 在真 HAPI 分區下的端到端行為（FakeFhirStore 無法完全證明的 HAPI 分頁/條件式建立/租戶隔離面）。
 * 預設 it.skip；整合窗口設 REQUIRE_HAPI=1（且出站認證就緒）才真跑。
 */
describe('排班＋交通車 真 HAPI 整合 (Gate#2 延伸)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = (scope = 'user/*.cruds') => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
  const supB = (scope = 'user/*.cruds') => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope } });

  itHapi('排班：A 建預約→讀回；時段衝突→409；重放→200 同筆；B 看板看不到 A', async () => {
    if (!gateHapi(up, 'appointment real-HAPI')) return;
    const tag = `${Date.now()}`;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `APPT-PAT-${tag}` }] });
    expect([200, 201]).toContain(pat.status);
    const prac = await request(app!.getHttpServer()).post('/fhir/Practitioner').set(bear(supA())).send({ resourceType: 'Practitioner', name: [{ family: '照', given: ['服'] }] });
    expect([200, 201]).toContain(prac.status);
    const base = { patientId: pat.body.id, practitionerId: prac.body.id, start: '2026-11-05T09:00:00+08:00', end: '2026-11-05T10:00:00+08:00', status: 'booked' };

    // 建立 → 201；真 HAPI conditionalCreate 落地。
    const key = `appt-int-${tag}`;
    const created = await request(app!.getHttpServer()).post('/appointments').set({ ...bear(supA()), 'Idempotency-Key': key }).send(base);
    expect(created.status).toBe(201);
    // 重放同 key → 200 同筆（真 HAPI ifNoneExist）。
    const replay = await request(app!.getHttpServer()).post('/appointments').set({ ...bear(supA()), 'Idempotency-Key': key }).send(base);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(created.body.resource.id);
    // 時段衝突：同照服員重疊、不同 key → 409（真 HAPI searchAll 驅動衝突檢查）。
    const conflict = await request(app!.getHttpServer()).post('/appointments')
      .set({ ...bear(supA()), 'Idempotency-Key': `appt-int-c-${tag}` })
      .send({ ...base, start: '2026-11-05T09:30:00+08:00', end: '2026-11-05T10:30:00+08:00' });
    expect(conflict.status).toBe(409);
    // 個案清單讀回看得到。
    const list = await request(app!.getHttpServer()).get(`/appointments/by-patient?patientId=${pat.body.id}`).set(bear(supA('user/Patient.r user/Appointment.r')));
    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    // B 看板看不到 A 的預約（跨租戶隔離，真 HAPI 分區）。
    const bBoard = await request(app!.getHttpServer()).get('/appointments/board').set(bear(supB('user/Appointment.r')));
    expect(JSON.stringify(bBoard.body?.entries ?? [])).not.toContain(prac.body.id);
  }, 90000);

  itHapi('交通車：A 建接送→讀回；重放→200 同筆；B 看板看不到 A', async () => {
    if (!gateHapi(up, 'transport real-HAPI')) return;
    const tag = `${Date.now()}`;
    const pat = await request(app!.getHttpServer()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `TRIP-PAT-${tag}` }] });
    expect([200, 201]).toContain(pat.status);
    const base = { patientId: pat.body.id, direction: 'pickup', scheduledTime: '2026-11-05T08:00:00+08:00', fromText: '住所', toText: '醫院', status: 'booked' };
    const key = `trip-int-${tag}`;
    const created = await request(app!.getHttpServer()).post('/transport-trips').set({ ...bear(supA()), 'Idempotency-Key': key }).send(base);
    expect(created.status).toBe(201);
    const replay = await request(app!.getHttpServer()).post('/transport-trips').set({ ...bear(supA()), 'Idempotency-Key': key }).send(base);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(created.body.resource.id);
    const list = await request(app!.getHttpServer()).get(`/transport-trips/by-patient?patientId=${pat.body.id}`).set(bear(supA('user/Patient.r user/Basic.r')));
    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    const bBoard = await request(app!.getHttpServer()).get('/transport-trips/board').set(bear(supB('user/Basic.r')));
    expect(JSON.stringify(bBoard.body?.entries ?? [])).not.toContain(pat.body.id);
  }, 90000);
});

/**
 * 第一波四模組 真 HAPI 端到端 (controller 裁定補強)：菜單 / 倉儲 / 輔具 / 照顧者支持。
 * 先前只有單元測試(FakeFhirStore)，缺真 HAPI 端到端背書。此組補上，每模組都證明：
 *   建→讀回→重放冪等→本租戶(或本病人)看得到→跨租戶(或跨病人)看不到。
 * 跨界隔離用「冪等鍵」當唯一標記(identifier 值不經去識別，去識別碰撞不影響)——
 * 若隔離失效，B 的 entries 會含 A 的鍵 → not.toContain 立即轉紅(故意違規被擋的實證，QF-08)。
 * REQUIRE_HAPI=1 才真跑；否則 it.skip(誠實非執行)。測試租戶資料、非真人、無金額/給付/申報。
 */
describe('第一波四模組 真 HAPI 整合 (菜單/倉儲/輔具/照顧者)', () => {
  let app: INestApplication | undefined;
  let up = false;
  beforeAll(async () => {
    if (!REQUIRE_HAPI) return;
    up = await hapiUp();
    if (!up) return;
    await ensurePartition(TENANT_A, 1);
    await ensurePartition(TENANT_B, 2);
    process.env.FHIR_BASE_URL = HAPI;
    const { AppModule } = await import('../src/app.module');
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    await app.init();
    if (!(await hapiWritable(app))) { up = false; /* eslint-disable-next-line no-console */ console.warn('[FAIL-pending] REQUIRE_HAPI 但出站未接線'); }
  }, 30000);
  afterAll(async () => app?.close());

  const bear = (t: string) => ({ Authorization: `Bearer ${t}` });
  const supA = (scope = 'user/*.cruds') => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
  const supB = (scope = 'user/*.cruds') => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope } });
  const srv = () => app!.getHttpServer();
  // 🔴 真 HAPI 的 search 是最終一致(剛建的資源不保證立即進索引)。list/ledger 讀取輪詢到條件成立，
  //   反映真實的 eventual consistency，也讓整合測試確定性(非 by-id 強一致路徑需如此，否則時綠時紅)。
  // no-cache 後搜尋即時新鮮；仍留小幅輪詢吸收 JPA 索引微延遲(非 60s 搜尋快取)。
  const settle = async (fn: () => Promise<request.Response>, ok: (r: request.Response) => boolean, tries = 12, gapMs = 300): Promise<request.Response> => {
    let last = await fn();
    for (let i = 1; i < tries && !ok(last); i++) { await new Promise((r) => setTimeout(r, gapMs)); last = await fn(); }
    return last;
  };

  itHapi('菜單：A 建→讀回→重放冪等(200 同筆)→本租戶看得到；B 跨租戶看不到 A 的菜單', async () => {
    if (!gateHapi(up, 'menu real-HAPI')) return;
    const key = `menu-int-${Date.now()}`;
    const body = { date: '2026-11-05', meal: 'lunch', dish: '清蒸鱈魚', dietType: 'soft' };
    const created = await request(srv()).post('/menu-items').set({ ...bear(supA()), 'Idempotency-Key': key }).send(body);
    expect(created.status).toBe(201);
    // 重放同 key → 200 同筆(真 HAPI conditionalCreate ifNoneExist)。
    const replay = await request(srv()).post('/menu-items').set({ ...bear(supA()), 'Idempotency-Key': key }).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(created.body.resource.id);
    // 本租戶清單看得到(以冪等鍵為去識別不受影響的唯一標記；輪詢等索引追上)。
    const aList = await settle(() => request(srv()).get('/menu-items').set(bear(supA())), (r) => JSON.stringify(r.body.entries ?? []).includes(key));
    expect(aList.status).toBe(200);
    expect(JSON.stringify(aList.body.entries ?? [])).toContain(key);
    // B 跨租戶清單看不到 A 的菜單(真 HAPI 分區隔離；故意違規被擋的實證)。
    const bList = await request(srv()).get('/menu-items').set(bear(supB()));
    expect(bList.status).toBe(200);
    expect(JSON.stringify(bList.body.entries ?? [])).not.toContain(key);
  }, 120000);

  itHapi('倉儲：A 建品項→進10出3→餘額7；重放進貨不重複扣；B 跨租戶看不到 A 的品項', async () => {
    if (!gateHapi(up, 'inventory real-HAPI')) return;
    const key = `inv-int-${Date.now()}`;
    const item = await request(srv()).post('/inventory-items').set({ ...bear(supA()), 'Idempotency-Key': key })
      .send({ name: '紙尿褲', category: 'medical-supply', quantity: 0, unit: '包' });
    expect(item.status).toBe(201);
    const itemId = item.body.resource.id as string;
    expect(itemId).toBeTruthy();
    const movUrl = `/inventory-items/${itemId}/movements`;
    // 進貨 +10。
    const inKey = `${key}-in`;
    const mv1 = await request(srv()).post(movUrl).set({ ...bear(supA()), 'Idempotency-Key': inKey }).send({ type: 'in', quantity: 10 });
    expect(mv1.status).toBe(201);
    // 等進貨進索引(否則出貨端 balanceBefore 看不到進貨 → 誤判庫存不足 409；真實最終一致)。
    await settle(() => request(srv()).get(movUrl).set(bear(supA())), (r) => (r.body.total ?? 0) >= 1);
    // 重放同 key 進貨 → 200、created:false(不重複落地)。
    const mv1r = await request(srv()).post(movUrl).set({ ...bear(supA()), 'Idempotency-Key': inKey }).send({ type: 'in', quantity: 10 });
    expect(mv1r.status).toBe(200);
    expect(mv1r.body.created).toBe(false);
    // 出貨 -3。
    const mv2 = await request(srv()).post(movUrl).set({ ...bear(supA()), 'Idempotency-Key': `${key}-out` }).send({ type: 'out', quantity: 3 });
    expect(mv2.status).toBe(201);
    // 流水帳讀回(輪詢到兩筆都進索引)：餘額 7、兩筆異動。
    const ledger = await settle(() => request(srv()).get(movUrl).set(bear(supA())), (r) => (r.body.total ?? 0) >= 2);
    expect(ledger.status).toBe(200);
    expect(ledger.body.total).toBe(2);
    expect(ledger.body.balance).toBe(7);
    // B 跨租戶品項清單看不到 A 的品項(以冪等鍵為標記；故意違規被擋的實證)。
    const bList = await request(srv()).get('/inventory-items').set(bear(supB()));
    expect(bList.status).toBe(200);
    expect(JSON.stringify(bList.body.entries ?? [])).not.toContain(key);
  }, 150000);

  itHapi('輔具：A 為本院個案登記→讀回→重放冪等；B 跨租戶取 A 個案輔具→取不到(跨界被擋)', async () => {
    if (!gateHapi(up, 'assistive real-HAPI')) return;
    const tag = `${Date.now()}`;
    const pat = await request(srv()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `ASSIST-PAT-${tag}` }] });
    expect([200, 201]).toContain(pat.status);
    const patId = pat.body.id as string;
    const key = `assist-int-${tag}`;
    const body = { patientId: patId, deviceType: 'wheelchair', applicationStatus: 'approved', assetId: `WC-${tag}` };
    const created = await request(srv()).post('/assistive-device-registrations').set({ ...bear(supA()), 'Idempotency-Key': key }).send(body);
    expect(created.status).toBe(201);
    const replay = await request(srv()).post('/assistive-device-registrations').set({ ...bear(supA()), 'Idempotency-Key': key }).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(created.body.resource.id);
    // 本病人清單看得到(以冪等鍵為標記；輪詢等索引追上)。
    const aUrl = `/assistive-device-registrations/active?patientId=${patId}`;
    const aList = await settle(() => request(srv()).get(aUrl).set(bear(supA())), (r) => JSON.stringify(r.body.entries ?? []).includes(key));
    expect(aList.status).toBe(200);
    expect(aList.body.total).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(aList.body.entries ?? [])).toContain(key);
    // 同租戶「另一病人」查不到本病人的登錄(逐筆 subject 隔離；整合層實證，非僅跨租戶)。
    const pat2 = await request(srv()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `ASSIST-PAT2-${tag}` }] });
    expect([200, 201]).toContain(pat2.status);
    const other = await request(srv()).get(`/assistive-device-registrations/active?patientId=${pat2.body.id}`).set(bear(supA()));
    expect(other.status).toBe(200);
    expect(other.body.total ?? 0).toBe(0);
    expect(JSON.stringify(other.body.entries ?? [])).not.toContain(key);
    // B 跨租戶拿 A 個案 id 查輔具 → 取不到 A 的資料(個案落在 A 分區；跨界被擋的實證)。
    const bList = await request(srv()).get(aUrl).set(bear(supB()));
    expect([200, 403, 404]).toContain(bList.status);
    expect(JSON.stringify(bList.body.entries ?? [])).not.toContain(key);
    if (bList.status === 200) expect(bList.body.total ?? 0).toBe(0);
  }, 150000);

  itHapi('照顧者：A 建支持紀錄(綁個案+家屬)→讀回→重放冪等；B 跨租戶取不到(跨界被擋)', async () => {
    if (!gateHapi(up, 'caregiver real-HAPI')) return;
    const tag = `${Date.now()}`;
    const pat = await request(srv()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `CARE-PAT-${tag}` }] });
    expect([200, 201]).toContain(pat.status);
    const patId = pat.body.id as string;
    // 家屬(RelatedPerson)須綁本個案；controller 會驗 patient.reference。
    const rel = await request(srv()).post('/fhir/RelatedPerson').set(bear(supA())).send({ resourceType: 'RelatedPerson', patient: { reference: `Patient/${patId}` }, name: [{ text: '家屬' }] });
    expect([200, 201]).toContain(rel.status);
    const relId = rel.body.id as string;
    const key = `care-int-${tag}`;
    const body = { patientId: patId, relatedPersonId: relId, supportType: 'respite-support', recordedAt: '2026-11-05T10:00:00+08:00' };
    const created = await request(srv()).post('/caregiver-supports').set({ ...bear(supA()), 'Idempotency-Key': key }).send(body);
    expect(created.status).toBe(201);
    const replay = await request(srv()).post('/caregiver-supports').set({ ...bear(supA()), 'Idempotency-Key': key }).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(created.body.resource.id);
    // 本病人清單看得到(以冪等鍵為標記；輪詢等索引追上)。
    const cUrl = `/caregiver-supports/active?patientId=${patId}`;
    const aList = await settle(() => request(srv()).get(cUrl).set(bear(supA())), (r) => JSON.stringify(r.body.entries ?? []).includes(key));
    expect(aList.status).toBe(200);
    expect(aList.body.total).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(aList.body.entries ?? [])).toContain(key);
    // 同租戶「另一病人」查不到本病人的照顧者紀錄(逐筆 subject 隔離；整合層實證，非僅跨租戶)。
    const pat2 = await request(srv()).post('/fhir/Patient').set(bear(supA())).send({ resourceType: 'Patient', name: [{ text: `CARE-PAT2-${tag}` }] });
    expect([200, 201]).toContain(pat2.status);
    const other = await request(srv()).get(`/caregiver-supports/active?patientId=${pat2.body.id}`).set(bear(supA()));
    expect(other.status).toBe(200);
    expect(other.body.total ?? 0).toBe(0);
    expect(JSON.stringify(other.body.entries ?? [])).not.toContain(key);
    // B 跨租戶拿 A 個案 id 查照顧者紀錄 → 取不到(個案落在 A 分區；跨界被擋的實證)。
    const bList = await request(srv()).get(cUrl).set(bear(supB()));
    expect([200, 403, 404]).toContain(bList.status);
    expect(JSON.stringify(bList.body.entries ?? [])).not.toContain(key);
    if (bList.status === 200) expect(bList.body.total ?? 0).toBe(0);
  }, 150000);
});
