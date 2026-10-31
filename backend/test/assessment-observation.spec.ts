import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B } from './fixtures';
import {
  ASSESSMENT_SYSTEM, BARTHEL_CODE, CMS_CODE, CMS_LEVEL_CODES, CMS_LEVEL_SYSTEM,
  IADL_CODE, SPMSQ_CODE, AD8_CODE, GDS15_CODE, EAT10_CODE, PAIN_CODE, NUMERIC_ASSESSMENT_DOMAINS,
} from '../src/assessment/assessment-codes';

/**
 * Batch3 評估後端驗收 (worker-b)：巴氏量表/CMS 失能等級以標準 FHIR Observation 建「開案後評估」CRUD。
 * 共用優先——Observation CRUD 由既有通用 FhirController(/fhir/Observation) 代理(租戶 token→scope→去敏→出口 enforce)，
 * 未另建端點；評估碼用 src/assessment/assessment-codes.ts 單一真相。確定性 FakeFhirStore(非 leaky、空種子)。
 */
async function makeApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, [])).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const tenantCodes = (b: any): string[] => (b?.meta?.security ?? []).map((s: any) => s.code);

const barthel = (patientRef: string, score: number) => ({
  resourceType: 'Observation', status: 'final',
  code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] },
  subject: { reference: patientRef },
  valueQuantity: { value: score, unit: 'score' },
  effectiveDateTime: '2026-10-23',
});
// CMS 照顧管理等級＝coded(CMSLevel 碼為內容雜湊 CMSLevel-<8hex>，見 CMS_LEVEL_CODES)，以 valueCodeableConcept 承載。
const cms = (patientRef: string, levelCode: string) => ({
  resourceType: 'Observation', status: 'final',
  code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] },
  subject: { reference: patientRef },
  valueCodeableConcept: { coding: [{ system: CMS_LEVEL_SYSTEM, code: levelCode }] },
});

describe('Batch3 評估 Observation CRUD (共用 FhirController 代理)', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await makeApp(); });
  afterAll(async () => app?.close());

  const create = (tok: string, body: object) =>
    request(app.getHttpServer()).post('/fhir/Observation').set(bearer(tok)).send(body);
  const read = (tok: string, id: string) =>
    request(app.getHttpServer()).get(`/fhir/Observation/${id}`).set(bearer(tok));

  // ── BB3-1：巴氏/CMS 評估 CRUD + 綁個案 + 租戶隔離 ──
  describe('BB3-1 評估 CRUD：建/讀/查綁個案；蓋本租戶；跨租戶不可見', () => {
    it('巴氏量表 Observation 建→讀→查；綁個案(subject=Patient)；蓋本租戶', async () => {
      const c = await create(supA(), barthel('Patient/pat-A1', 85));
      expect([200, 201]).toContain(c.status);
      const id = c.body.id as string;
      expect(id).toBeTruthy();
      expect(tenantCodes(c.body)).toContain(TENANT_A);
      expect(c.body.subject.reference).toBe('Patient/pat-A1'); // 綁個案
      expect(JSON.stringify(c.body.code)).toContain(BARTHEL_CODE);
      const r = await read(supA(), id);
      expect(r.status).toBe(200);
      expect(r.body.valueQuantity.value).toBe(85);
      // 查：Bundle 確實「含」剛建立的那筆(非只驗 Bundle 外形)
      const s = await request(app.getHttpServer()).get('/fhir/Observation?_count=50').set(bearer(supA()));
      expect(s.status).toBe(200);
      expect(s.body.resourceType).toBe('Bundle');
      expect((s.body.entry ?? []).some((e: any) => e?.resource?.id === id)).toBe(true);
    });

    it('CMS 照顧管理等級 Observation(coded CMSLevel) 建→讀回', async () => {
      const lvl2 = CMS_LEVEL_CODES[3]; // 第2級 的實際 CMSLevel 碼
      const c = await create(supA(), cms('Patient/pat-A1', lvl2));
      expect([200, 201]).toContain(c.status);
      expect(JSON.stringify(c.body.code)).toContain(CMS_CODE);
      expect(JSON.stringify(c.body.valueCodeableConcept)).toContain(lvl2);
      const r = await read(supA(), c.body.id);
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body.valueCodeableConcept)).toContain(lvl2); // 讀回儲存層確認
    });

    it('跨租戶不可見：A 建評估(A 讀得到=存在) → B 讀該評估 → 403(隔離既有資源)', async () => {
      const c = await create(supA(), barthel('Patient/pat-A1', 70));
      const ra = await read(supA(), c.body.id);
      expect(ra.status).toBe(200); // A 讀得到 → 證資源確實存在
      const rb = await read(supB(), c.body.id);
      expect(rb.status).toBe(403); // B 擋下既有資源(非資源不存在)
      expect(JSON.stringify(rb.body)).not.toContain('pat-A1');
    });
  });

  // ── BB3-2：fail-closed + 去敏 + allow/deny/dependency ──
  describe('BB3-2 fail-closed + 去敏 + allow/deny/dependency(故意違規被擋)', () => {
    it('🔴 deny：無 token → 403', async () => {
      const r = await request(app.getHttpServer()).post('/fhir/Observation').send(barthel('Patient/pat-A1', 50));
      expect(r.status).toBe(403);
    });

    it('🔴 deny：scope 不足(唯讀 user/*.rs) 建評估 → 403 INSUFFICIENT-SCOPE', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await create(ro, barthel('Patient/pat-A1', 50));
      expect(r.status).toBe(403);
      expect(String(r.body.code ?? '')).toMatch(/SCOPE/);
    });

    it('🔴 de-id：note PII 抹為 [REDACTED-PHONE](節點保留非刪除)；contained 人員姓名→~base36 假名', async () => {
      const obs: any = barthel('Patient/pat-A1', 60);
      obs.note = [{ text: '評估員聯絡 0912345678' }]; // 自由文字 PII
      obs.contained = [{ resourceType: 'Practitioner', id: 'p1', name: [{ text: '王大明', family: '王' }] }];
      obs.performer = [{ reference: '#p1' }];
      const c = await create(supA(), obs);
      expect([200, 201]).toContain(c.status);
      // 正向證明：note 節點「保留」(非整段刪掉)且電話被抹為 [REDACTED-PHONE]
      expect(Array.isArray(c.body.note)).toBe(true);
      expect(c.body.note.length).toBe(1);
      expect(String(c.body.note[0].text)).toContain('[REDACTED-PHONE]');
      expect(String(c.body.note[0].text)).not.toContain('0912345678');
      // 正向證明：contained Practitioner「保留」且姓名為 ~base36 keyed 假名、原字全消
      expect(Array.isArray(c.body.contained)).toBe(true);
      const prac = c.body.contained.find((x: any) => x.resourceType === 'Practitioner');
      expect(prac).toBeTruthy();
      expect(String(prac.name[0].family)).toMatch(/^~[a-z0-9]+/);
      expect(JSON.stringify(prac.name)).not.toContain('王大明');
      expect(JSON.stringify(prac.name)).not.toContain('王');
    });

    it('allow：病人姓名「不」亂碼(若評估夾帶 subject 展開之 contained Patient，照護保留)', async () => {
      const obs: any = barthel('Patient/pat-A1', 90);
      obs.contained = [{ resourceType: 'Patient', id: 'px', name: [{ text: '林小華' }] }];
      const c = await create(supA(), obs);
      expect(JSON.stringify(c.body.contained)).toContain('林小華'); // 病人姓名保留
    });

    it('🔴 dependency 負向：patient-scope token 建「參照他病人」評估 → 403 CROSS-PATIENT', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.cruds' } });
      const r = await create(fam, barthel('Patient/pat-OTHER', 50));
      expect(r.status).toBe(403);
      expect(String(r.body.code ?? '')).toMatch(/PATIENT/);
    });

    it('allow：patient-scope token 建「本 launch patient」評估 → 放行', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.cruds' } });
      const r = await create(fam, barthel('Patient/pat-A1', 55));
      expect([200, 201]).toContain(r.status);
    });
  });

  // ── 值域 runtime 驗證 (資料完整性；越界→400) ──
  describe('評估值域 runtime 驗證 (越界→拒、邊界放行)', () => {
    it('🔴 故意違規：Barthel=150(>100) → 拒 400', async () => {
      const r = await create(supA(), barthel('Patient/pat-A1', 150));
      expect(r.status).toBe(400);
    });
    it('🔴 故意違規：Barthel=-1(<0) → 拒 400', async () => {
      const r = await create(supA(), barthel('Patient/pat-A1', -1));
      expect(r.status).toBe(400);
    });
    it('🔴 故意違規：CMS 等級碼 "9"(非 CMSLevel 碼) → 拒 400', async () => {
      const r = await create(supA(), cms('Patient/pat-A1', '9'));
      expect(r.status).toBe(400);
    });
    it('🔴 故意違規：CMS 等級碼 "0"(非 CMSLevel 碼) → 拒 400', async () => {
      const r = await create(supA(), cms('Patient/pat-A1', '0'));
      expect(r.status).toBe(400);
    });
    it('🔴 故意違規：CMS 用 valueInteger(非 coded 表述) → 拒 400', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] },
        subject: { reference: 'Patient/pat-A1' }, valueInteger: 2,
      };
      expect((await create(supA(), obs)).status).toBe(400); // CMS 僅允許 valueCodeableConcept
    });
    it('allow：Barthel 邊界 0 / 100 放行', async () => {
      expect([200, 201]).toContain((await create(supA(), barthel('Patient/pat-A1', 0))).status);
      expect([200, 201]).toContain((await create(supA(), barthel('Patient/pat-A1', 100))).status);
    });
    it('allow：CMS「全部 10 個」真實 CMSLevel 雜湊碼 放行', async () => {
      for (const lvl of CMS_LEVEL_CODES) {
        expect([200, 201]).toContain((await create(supA(), cms('Patient/pat-A1', lvl))).status);
      }
    });

    it('🔴 舊序號碼(1a/1b/1-8)全部拒 400(證無殘留舊碼、未綁不存在碼)', async () => {
      for (const legacy of ['1a', '1b', '1', '2', '3', '4', '5', '6', '7', '8']) {
        expect((await create(supA(), cms('Patient/pat-A1', legacy))).status).toBe(400);
      }
    });

    it('🔴 繞過防護：合法 valueQuantity 同時夾帶越界 valueInteger → 仍拒 400', async () => {
      const obs: any = barthel('Patient/pat-A1', 50); // valueQuantity 合法
      obs.valueInteger = 150; // 另塞越界 valueInteger
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('🔴 value[x] 互斥：Barthel 同送兩個「皆合法」value[x](valueQuantity=50 + valueInteger=60) → 仍拒 400(因互斥、非越界)', async () => {
      const obs: any = barthel('Patient/pat-A1', 50); // valueQuantity=50
      obs.valueInteger = 60; // 兩者皆在 0–100；但 FHIR value[x] 0..1 互斥 → 須拒(非因越界)
      const r = await create(supA(), obs);
      expect(r.status).toBe(400);
      expect(String(r.body.message ?? '')).toContain('互斥'); // 確認是互斥拒、非其他 400 假綠
    });

    it('🔴 value[x] 互斥：component 同送兩個合法 value[x] → 拒 400', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: 'panel' }] },
        subject: { reference: 'Patient/pat-A1' },
        component: [{ code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] }, valueQuantity: { value: 50 }, valueInteger: 60 }],
      };
      const r = await create(supA(), obs);
      expect(r.status).toBe(400);
      expect(String(r.body.message ?? '')).toContain('互斥');
    });

    it('🔴 繞過防護：component 夾帶越界評估值 → 拒 400', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: 'panel' }] },
        subject: { reference: 'Patient/pat-A1' },
        component: [{ code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] }, valueQuantity: { value: 999 } }],
      };
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('🔴 CMS 假雜湊碼(CMSLevel-deadbeef，非集合成員) → 拒 400', async () => {
      const r = await create(supA(), cms('Patient/pat-A1', 'CMSLevel-deadbeef'));
      expect(r.status).toBe(400);
    });

    it('🔴 fail-closed：Barthel 以 valueString 藏越界值 → 拒 400(不支援表述)', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] },
        subject: { reference: 'Patient/pat-A1' }, valueString: '150',
      };
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('🔴 fail-closed：合法 valueQuantity 同送非白名單 valueString → 仍拒 400(白名單外一律拒)', async () => {
      const obs: any = barthel('Patient/pat-A1', 50); // valueQuantity 合法
      obs.valueString = '150'; // 另塞非白名單 value*
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('🔴 fail-closed：Barthel 以 valueRange 藏越界值 → 拒 400(不支援表述)', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] },
        subject: { reference: 'Patient/pat-A1' }, valueRange: { high: { value: 150 } },
      };
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('allow：評估碼但「完全無 value[x]」(pending) → 不阻擋(無越界值落地)', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'registered',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] },
        subject: { reference: 'Patient/pat-A1' },
      };
      expect([200, 201]).toContain((await create(supA(), obs)).status);
    });
  });

  // ── Lane-G 6 個公開量表「結構性值域」runtime 驗證 (同 barthel 模型；只做上下界、無臨床切點) ──
  describe('Lane-G 6 公開量表結構性值域 (越界→拒、邊界放行、負值→拒)', () => {
    // 數值型評估 Observation 工廠(任意量表碼)：valueQuantity 承載整數總分。
    const numObs = (code: string, patientRef: string, score: number) => ({
      resourceType: 'Observation', status: 'final',
      code: { coding: [{ system: ASSESSMENT_SYSTEM, code }] },
      subject: { reference: patientRef },
      valueQuantity: { value: score, unit: 'score' },
      effectiveDateTime: '2026-10-23',
    });

    // 6 碼 + 其結構性上下界(由單一真相 NUMERIC_ASSESSMENT_DOMAINS 取 range，交叉核對 dispatch 接線)。
    const NEW_SCALES: Array<[string, string]> = [
      ['iadl', IADL_CODE], ['spmsq', SPMSQ_CODE], ['ad8', AD8_CODE],
      ['gds15', GDS15_CODE], ['eat10', EAT10_CODE], ['pain', PAIN_CODE],
    ];

    for (const [name, code] of NEW_SCALES) {
      const { min, max } = NUMERIC_ASSESSMENT_DOMAINS[code].range;
      it(`🔴 故意違規：${name}=${max + 1}(>${max}) → 拒 400`, async () => {
        expect((await create(supA(), numObs(code, 'Patient/pat-A1', max + 1))).status).toBe(400);
      });
      it(`🔴 故意違規：${name}=-1(<${min}) → 拒 400`, async () => {
        expect((await create(supA(), numObs(code, 'Patient/pat-A1', -1))).status).toBe(400);
      });
      it(`allow：${name} 邊界 ${min} / ${max} 放行`, async () => {
        expect([200, 201]).toContain((await create(supA(), numObs(code, 'Patient/pat-A1', min))).status);
        expect([200, 201]).toContain((await create(supA(), numObs(code, 'Patient/pat-A1', max))).status);
      });
    }

    // 明列任務指定之代表越界碼(文件化、非僅迴圈)：iadl=9 / spmsq=11 / ad8=9 / gds15=16 / eat10=41 / pain=11。
    it('🔴 代表越界被擋：iadl=9 / spmsq=11 / ad8=9 / gds15=16 / eat10=41 / pain=11 → 全拒 400', async () => {
      const cases: Array<[string, number]> = [
        [IADL_CODE, 9], [SPMSQ_CODE, 11], [AD8_CODE, 9], [GDS15_CODE, 16], [EAT10_CODE, 41], [PAIN_CODE, 11],
      ];
      for (const [code, score] of cases) {
        expect((await create(supA(), numObs(code, 'Patient/pat-A1', score))).status).toBe(400);
      }
    });

    it('🔴 繞過防護：iadl 合法 valueQuantity 同時夾帶越界 valueInteger → 仍拒 400', async () => {
      const obs: any = numObs(IADL_CODE, 'Patient/pat-A1', 4); // valueQuantity 合法
      obs.valueInteger = 99; // 另塞越界 valueInteger
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('🔴 fail-closed：pain 以 valueString 藏越界值 → 拒 400(不支援表述)', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: PAIN_CODE }] },
        subject: { reference: 'Patient/pat-A1' }, valueString: '11',
      };
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('🔴 繞過防護：component 夾帶越界 gds15 值(16) → 拒 400(遞迴驗 component)', async () => {
      const obs: any = {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: 'panel' }] },
        subject: { reference: 'Patient/pat-A1' },
        component: [{ code: { coding: [{ system: ASSESSMENT_SYSTEM, code: GDS15_CODE }] }, valueQuantity: { value: 16 } }],
      };
      expect((await create(supA(), obs)).status).toBe(400);
    });

    it('allow：6 碼評估碼但「完全無 value[x]」(pending) → 不阻擋', async () => {
      for (const [, code] of NEW_SCALES) {
        const obs: any = {
          resourceType: 'Observation', status: 'registered',
          code: { coding: [{ system: ASSESSMENT_SYSTEM, code }] },
          subject: { reference: 'Patient/pat-A1' },
        };
        expect([200, 201]).toContain((await create(supA(), obs)).status);
      }
    });
  });
});
