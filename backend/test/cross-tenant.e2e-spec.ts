import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import {
  Account,
  FakeFhirStore,
  makeAccounts,
  mintToken,
  TENANT_A,
  TENANT_B,
  TENANT_SYSTEM,
} from './fixtures';
import type { FhirResource } from '../src/tenant/tenant-authz.service';
import {
  LOINC_SYSTEM,
  OBSERVATION_CATEGORY_SYSTEM,
  VITAL_SIGNS_CATEGORY,
  VITAL_TYPES,
} from '../src/vital-signs/vital-signs.contract';

/**
 * 🔴 雙租戶越權攻防 (Codex P0 必補 #2 ＝ QF 故意違規被擋實證)。
 *
 * 建 A/B 兩租戶與 family/caregiver/supervisor/system 四種帳號，
 * 對 read / search / _include / history / Bundle / export 做「互換 ID」。
 * 任一跨租戶可見 → 測試 FAIL。
 *
 * 關鍵：FakeFhirStore(leaky=true) 模擬下游 compartment 外洩 (回傳跨租戶資料)，
 * 以證明攔截來自 BFF「伺服器端逐物件授權」，而非僅靠 compartment/過濾。
 */

/** 以 leaky upstream 建 app：下游會吐跨租戶資料，全靠 BFF C-01 檢查擋下。 */
async function makeApp(leaky: boolean): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT)
    .useValue(new FakeFhirStore(leaky))
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

function auth(acc: Account) {
  return { Authorization: `Bearer ${acc.token}` };
}

/** 任何 entry 帶有非 caller 租戶 → 判定洩漏。 */
function bundleLeaks(body: any, callerTenant: string): boolean {
  const entries = body?.entry ?? [];
  return entries.some((e: any) => {
    const sec = e?.resource?.meta?.security ?? [];
    return sec.some((t: any) => t.code && t.code !== callerTenant);
  });
}

describe('雙租戶越權攻防 (leaky upstream → BFF 逐物件授權必須擋下)', () => {
  let app: INestApplication;
  let accounts: Record<string, Account>;

  beforeAll(async () => {
    app = await makeApp(true); // leaky：下游外洩，考驗 BFF
    accounts = makeAccounts();
  });
  afterAll(async () => app?.close());

  const roles: Array<[string, string]> = [
    ['familyA', 'pat-A1'],
    ['caregiverA', 'pat-A1'],
    ['supervisorA', 'pat-A1'],
    ['systemA', 'pat-A1'],
  ];

  describe('read 互換 ID：A 租戶帳號取 B 租戶資源 → 403', () => {
    it.each(roles)('%s 讀 B 租戶 Patient/pat-B1 → 403 CROSS-TENANT', async (key) => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/pat-B1')
        .set(auth(accounts[key]));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
    });

    it('同租戶 read 正常：familyA 讀 pat-A1 → 200 且只見 A', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/pat-A1')
        .set(auth(accounts.familyA));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe('pat-A1');
      expect(res.body.meta.security[0].code).toBe(TENANT_A);
    });

    it('未標租戶資源 → 403 UNTAGGED (fail-closed)', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/pat-untagged')
        .set(auth(accounts.supervisorA));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('UNTAGGED');
    });
  });

  describe('search 互換：leaky 下游吐 A+B，BFF 必須攔下任何跨租戶可見', () => {
    it.each(['familyA', 'caregiverA', 'supervisorA', 'systemA'])(
      '%s search Patient → 不得見到 B 租戶 (否則 FAIL)',
      async (key) => {
        const res = await request(app.getHttpServer())
          .get('/fhir/Patient')
          .set(auth(accounts[key]));
        // leaky upstream 含 B → BFF 逐物件授權應回 403；若回 200 則 body 絕不可含 B
        if (res.status === 200) {
          expect(bundleLeaks(res.body, TENANT_A)).toBe(false);
        } else {
          expect(res.status).toBe(403);
          expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
        }
      },
    );

    it('B 帳號 search 也不得見 A', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Observation')
        .set(auth(accounts.supervisorB));
      if (res.status === 200) {
        expect(bundleLeaks(res.body, TENANT_B)).toBe(false);
      } else {
        expect(res.status).toBe(403);
      }
    });
  });

  describe('history / _include / Bundle / export 互換 (框架到位)', () => {
    it('history 互換：A 讀 B 的 _history → 403', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/pat-B1/_history')
        .set(auth(accounts.supervisorA));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
    });

    it('export 互換：leaky $export 含跨租戶 → 403', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/$export')
        .set(auth(accounts.supervisorA));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
    });

    // Gate#6 Bulk Data：system / group level $export 同樣逐行 enforce，leaky 跨租戶 → 403。
    it('system $export (GET /fhir/$export) leaky 含跨租戶 → 403 CROSS-TENANT', async () => {
      const res = await request(app.getHttpServer()).get('/fhir/$export').set(auth(accounts.supervisorA));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
    });
    it('group $export (GET /fhir/Group/:id/$export) leaky 含跨租戶 → 403 CROSS-TENANT', async () => {
      const res = await request(app.getHttpServer()).get('/fhir/Group/g1/$export').set(auth(accounts.supervisorA));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
    });
    it('🔴 patient-level token 不得批次匯出：family $export → 403 INSUFFICIENT-SCOPE', async () => {
      const r1 = await request(app.getHttpServer()).get('/fhir/Patient/$export').set(auth(accounts.familyA));
      const r2 = await request(app.getHttpServer()).get('/fhir/$export').set(auth(accounts.familyA));
      expect(r1.status).toBe(403);
      expect(r2.status).toBe(403);
      expect(JSON.stringify(r1.body) + JSON.stringify(r2.body)).toContain('INSUFFICIENT-SCOPE');
    });

    // _include/_revinclude、chained search：BFF 將 include 進來的資源視為同一 Bundle entry
    // 逐物件檢查 (見 TenantAuthzService.enforce)。下方以 Bundle 含 include 資源驗證。
    it('_include 外洩：Bundle 內含 B 租戶 include 資源 → 403', async () => {
      // 直接驗 enforce 行為：search 回來的 leaky Bundle 已含跨租戶，等同 include 洩漏情境
      const res = await request(app.getHttpServer())
        .get('/fhir/Observation?_include=Observation:subject')
        .set(auth(accounts.caregiverA));
      expect([403, 200]).toContain(res.status);
      if (res.status === 200) expect(bundleLeaks(res.body, TENANT_A)).toBe(false);
      else expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
    });

    // chained search / _include 的授權面：下游把「被參照的目標資源」(include-mode) 一併帶回時，
    // 即使 match 資源全屬本租戶，只要 include 進來的目標跨租戶，BFF 逐物件授權仍須擋下。
    // (chained 語意本身的 HAPI 實跑驗證另見 integration.hapi.spec.ts。)
    it('_include 目標跨租戶：match 全屬 A、但 include 帶進 B 租戶 Patient → 403 CROSS-TENANT', async () => {
      // 建一個「match 乾淨、include 髒」的情境：A 的 Observation 參照到 B 租戶的 Patient。
      const chainSeed: FhirResource[] = [
        { resourceType: 'Patient', id: 'pat-A1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
        { resourceType: 'Patient', id: 'pat-B1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } },
        // A 的 Observation(本租戶)但 subject 指向 B 的 Patient → chained/_include 的洩漏載體
        {
          resourceType: 'Observation',
          id: 'obs-A-xref',
          meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] },
          subject: { reference: 'Patient/pat-B1' },
        },
      ];
      const leakyApp = await (async () => {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(FHIR_CLIENT)
          .useValue(new FakeFhirStore(true, chainSeed))
          .compile();
        const a = moduleRef.createNestApplication();
        await a.init();
        return a;
      })();
      try {
        const res = await request(leakyApp.getHttpServer())
          .get('/fhir/Observation?_include=Observation:subject')
          .set(auth(accounts.supervisorA));
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
      } finally {
        await leakyApp.close();
      }
    });

    it('_include 同租戶正常：match 與 include 目標皆屬 A → 200、含 include-mode entry、無洩漏', async () => {
      const cleanSeed: FhirResource[] = [
        { resourceType: 'Patient', id: 'pat-A1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
        {
          resourceType: 'Observation',
          id: 'obs-A-ok',
          meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] },
          subject: { reference: 'Patient/pat-A1' },
        },
      ];
      const cleanApp = await (async () => {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(FHIR_CLIENT)
          .useValue(new FakeFhirStore(false, cleanSeed))
          .compile();
        const a = moduleRef.createNestApplication();
        await a.init();
        return a;
      })();
      try {
        const res = await request(cleanApp.getHttpServer())
          .get('/fhir/Observation?_include=Observation:subject')
          .set(auth(accounts.supervisorA));
        expect(res.status).toBe(200);
        expect(bundleLeaks(res.body, TENANT_A)).toBe(false);
        // chain 有解析：include-mode 的 Patient 必須在 bundle 內 (證明不是靠「全擋」達成隔離)
        const hasInclude = (res.body.entry ?? []).some(
          (e: any) => e?.search?.mode === 'include' && e?.resource?.resourceType === 'Patient',
        );
        expect(hasInclude).toBe(true);
      } finally {
        await cleanApp.close();
      }
    });
  });
});

describe('正常下游 (非 leaky)：同租戶 search 僅見自身租戶', () => {
  let app: INestApplication;
  let accounts: Record<string, Account>;
  beforeAll(async () => {
    app = await makeApp(false);
    accounts = makeAccounts();
  });
  afterAll(async () => app?.close());

  it('supervisorA search Patient → 200 且僅 A', async () => {
    const res = await request(app.getHttpServer())
      .get('/fhir/Patient')
      .set(auth(accounts.supervisorA));
    expect(res.status).toBe(200);
    expect(res.body.resourceType).toBe('Bundle');
    expect(bundleLeaks(res.body, TENANT_A)).toBe(false);
    expect(res.body.entry.length).toBeGreaterThan(0);
  });

  it('supervisorB export Observation → 僅 B 資料', async () => {
    const res = await request(app.getHttpServer())
      .get('/fhir/Observation/$export')
      .set(auth(accounts.supervisorB));
    expect(res.status).toBe(200);
    const lines = res.text.split('\n').filter((l) => l.trim());
    for (const line of lines) {
      const r = JSON.parse(line);
      expect(r.meta.security[0].code).toBe(TENANT_B);
    }
  });

  it('system $export (GET /fhir/$export) 非 leaky：supervisorA → 200、僅 A、且非空(正向)', async () => {
    const res = await request(app.getHttpServer()).get('/fhir/$export').set(auth(accounts.supervisorA));
    expect(res.status).toBe(200);
    const lines = res.text.split('\n').filter((l) => l.trim());
    expect(lines.length).toBeGreaterThan(0); // 正向非空，證明不是「全擋/空匯出」假綠
    for (const line of lines) {
      const r = JSON.parse(line);
      expect(r.meta.security.some((t: any) => t.code === TENANT_A)).toBe(true);
      expect(r.meta.security.some((t: any) => t.code === TENANT_B)).toBe(false);
    }
  });
});

describe('無授權一律 403 (fail-closed)', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await makeApp(false); });
  afterAll(async () => app?.close());

  it('缺 Bearer → 403', async () => {
    const res = await request(app.getHttpServer()).get('/fhir/Patient/pat-A1');
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('MISSING-TOKEN');
  });
});

// --- Codex 模組審重現的 controller 層繞過 → 修後必 403 ---
describe('Codex 模組審繞過修正 (controller e2e)', () => {
  const tag = (code: string) => ({ system: TENANT_SYSTEM, code });
  const seed: FhirResource[] = [
    { resourceType: 'Patient', id: 'pat-A1', meta: { security: [tag(TENANT_A)] } },
    { resourceType: 'Patient', id: 'pat-A2', meta: { security: [tag(TENANT_A)] } },
    { resourceType: 'Patient', id: 'pat-B1', meta: { security: [tag(TENANT_B)] } },
  ];
  let app: INestApplication;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT)
      .useValue(new FakeFhirStore(false, seed))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => app?.close());

  it('混合 scope(patient+user) 讀同租戶他病人 → 403(不得 200)', async () => {
    const mixed = mintToken({
      tenant: TENANT_A, role: 'family', patient: 'pat-A1',
      overrides: { scope: 'patient/Patient.r user/Observation.r' },
    });
    const res = await request(app.getHttpServer())
      .get('/fhir/Patient/pat-A2')
      .set({ Authorization: `Bearer ${mixed}` });
    expect(res.status).toBe(403);
  });

  it('A 租戶 PUT 覆蓋 B 資源 → 403(不得接管)', async () => {
    const updater = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.u' } });
    const res = await request(app.getHttpServer())
      .put('/fhir/Patient/pat-B1')
      .set({ Authorization: `Bearer ${updater}` })
      .send({ resourceType: 'Patient', id: 'pat-B1' });
    expect(res.status).toBe(403);
  });
});

// --- C-01 殘留收束：業務「領域端點」在 leaky upstream 下仍須逐物件授權擋下跨租戶 ---
// 上方矩陣已證泛用 /fhir/* 代理；此處補代表性「領域端點」(生命徵象=臨床)，證明即使下游
// compartment 外洩，領域端點自身的 BFF 逐物件授權仍 fail-closed 擋下。
// (其餘領域端點 medication-*/dashboard/stats/intake/flags… 的 leaky 覆蓋為後續殘留。)
describe('領域端點 leaky 攻防 (下游外洩 → 領域端點 BFF 授權必須擋下)', () => {
  const tag = (code: string) => ({ system: TENANT_SYSTEM, code });
  // 刻意種一筆「B 租戶、卻掛在 A 病人名下、status=final」的生理量測：
  // leaky 下游會把它吐進 A 帳號的搜尋結果 (模擬 compartment 外洩)，考驗端點逐物件 enforce。
  const seed: FhirResource[] = [
    { resourceType: 'Patient', id: 'pat-A1', meta: { security: [tag(TENANT_A)] } },
    { resourceType: 'Patient', id: 'pat-B1', meta: { security: [tag(TENANT_B)] } },
    {
      resourceType: 'Observation',
      id: 'obs-leak-B',
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: VITAL_SIGNS_CATEGORY }] }],
      code: { coding: [{ system: LOINC_SYSTEM, code: VITAL_TYPES.temperature.loinc }] },
      subject: { reference: 'Patient/pat-A1' },
      meta: { security: [tag(TENANT_B)] },
    },
  ];
  let app: INestApplication;
  const tokA = mintToken({ tenant: TENANT_A, role: 'supervisor' }); // user/*.rs：含 Patient.r + Observation.r/s
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT)
      .useValue(new FakeFhirStore(true, seed)) // leaky：下游吐跨租戶
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => app?.close());

  it('生命徵象：A 租戶直接列 B 租戶病人量測 (patientId=pat-B1) → 403 CROSS-TENANT (跨租戶病人讀取)', async () => {
    const res = await request(app.getHttpServer())
      .get('/vital-signs/active?patientId=pat-B1')
      .set({ Authorization: `Bearer ${tokA}` });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
  });

  it('生命徵象：A 租戶列自家病人、但 leaky 下游把 B 租戶 Observation 混入結果 → 403 CROSS-TENANT (縱深防禦：結果 bundle 逐物件擋)', async () => {
    const res = await request(app.getHttpServer())
      .get('/vital-signs/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${tokA}` });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('CROSS-TENANT');
  });
});
