import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_SYSTEM } from './fixtures';
import { DeidentificationService } from '../src/deid/deidentification.service';
import type { AppConfig } from '../src/config/configuration';
import type { FhirResource } from '../src/tenant/tenant-authz.service';

/**
 * M3 去識別 Gate 測試 (Codex 複審後強化)。
 * 故意違規實證：真名/PII 自由文字 → 落地(讀回儲存層)後查無；臨床值 120/72、量表分數保留。
 */
const NAME = '王大明';
const NAME2 = 'Alice Chen';

function svc(enabled = true, deny: string[] = [NAME, NAME2], salt = 'unit-salt'): DeidentificationService {
  return new DeidentificationService({ deid: { enabled, nameDenyList: deny, salt } } as AppConfig);
}

describe('DeidentificationService (單元)', () => {
  it('deny-list 人名 → keyed 假名；臨床值 120/72、量表 15 分保留', () => {
    const out = svc().redact(`個案 ${NAME} 血壓 120/72、量表 15 分`);
    expect(out).not.toContain(NAME);
    expect(out).toContain('120/72');
    expect(out).toContain('15 分');
    expect(out).toMatch(/~[0-9a-z]{1,8}/);
  });

  it('穩定 (同名→同假名) 與冪等；salt 不同 → 假名不同 (防字典反查)', () => {
    expect(svc().redact(NAME)).toBe(svc().redact(NAME));
    const p = svc().redact(NAME);
    expect(svc().redact(p)).toBe(p); // 假名不再被抹
    expect(svc(true, [NAME], 'saltA').redact(NAME)).not.toBe(svc(true, [NAME], 'saltB').redact(NAME));
  });

  it('PII 樣式：身分證(含小寫)/多格式電話(+886/分隔)/email → REDACTED；120/72 不誤殺', () => {
    const out = svc(true, ['zzz-unused']).redact(
      '身分證 a123456789 電話 0912-345-678 市話 02-1234-5678 國際 +886912345678 email a.b@x.com 血壓 120/72',
    );
    expect(out).toContain('[REDACTED-ID]');
    expect(out).toContain('[REDACTED-EMAIL]');
    expect(out).not.toContain('a123456789');
    expect(out).not.toContain('0912-345-678');
    expect(out).not.toContain('+886912345678');
    expect(out).not.toContain('02-1234-5678');
    expect(out).toContain('120/72');
  });

  it('全字串掃描：valueString/text/display/note/conclusion/contentString 等皆去識別 (無鍵名缺口)', () => {
    const r: FhirResource = {
      resourceType: 'DiagnosticReport',
      valueString: `${NAME} A`,
      code: { text: `${NAME} B` },
      subject: { reference: 'Patient/pat-A1', display: NAME },
      note: [{ text: `照會 ${NAME2}` }],
      conclusion: `${NAME} 結論`,
      presentedForm: [{ contentString: `${NAME} 附件` }],
    } as unknown as FhirResource;
    svc().deidentify(r);
    const j = JSON.stringify(r);
    expect(j).not.toContain(NAME);
    expect(j).not.toContain(NAME2);
  });

  it('結構化身分 name(HumanName 陣列)/identifier/telecom 物件 → 保留；但字串藏值 → 仍抹 (防繞過)', () => {
    const r: FhirResource = {
      resourceType: 'Patient',
      name: [{ text: NAME, family: NAME }], // 物件 → 保留
      identifier: [{ system: 'x', value: 'A123456789' }], // 物件 → 保留
      telecom: [{ system: 'phone', value: '0912345678' }], // 物件 → 保留
    } as unknown as FhirResource;
    svc().deidentify(r);
    expect((r.name as any)[0].text).toBe(NAME);
    expect((r.identifier as any)[0].value).toBe('A123456789');

    // 繞過嘗試：把 PII 塞進「名為 name 的字串」(非 HumanName) → 仍須被抹
    const r2: FhirResource = { resourceType: 'Observation', name: `${NAME} 藏值` } as unknown as FhirResource;
    svc().deidentify(r2);
    expect(r2.name).not.toContain(NAME);
  });

  it('覆蓋 *Markdown / diagnostics 等自由文字鍵', () => {
    const r: FhirResource = {
      resourceType: 'OperationOutcome',
      valueMarkdown: `**${NAME}** 說明`,
      contentMarkdown: `附件 ${NAME2}`,
      issue: [{ diagnostics: `診斷訊息含 ${NAME}` }],
    } as unknown as FhirResource;
    svc().deidentify(r);
    const j = JSON.stringify(r);
    expect(j).not.toContain(NAME);
    expect(j).not.toContain(NAME2);
  });

  it('結構/機器欄位保留 FHIR 關聯完整性 (reference/code/system/url/id 不被改寫)', () => {
    const r: FhirResource = {
      resourceType: 'Observation',
      id: 'obs-1',
      status: 'final',
      code: { coding: [{ system: 'http://loinc.org', code: '85354-9', display: 'BP' }] },
      subject: { reference: 'Patient/A123456789' }, // reference 含像身分證的 id → 不得被當 PII 抹掉
    } as unknown as FhirResource;
    svc().deidentify(r);
    expect((r.subject as any).reference).toBe('Patient/A123456789'); // 關聯完整
    expect((r.code as any).coding[0].code).toBe('85354-9');
    expect((r.code as any).coding[0].system).toBe('http://loinc.org');
    expect(r.id).toBe('obs-1');
  });

  it('巢狀自由文字 (identifier.type.text / contact.relationship.text) 仍去識別 (非整棵跳過)', () => {
    const r: FhirResource = {
      resourceType: 'Patient',
      identifier: [{ system: 'x', value: 'A123456789', type: { text: `經辦 ${NAME}` } }],
      contact: [{ relationship: [{ text: `聯絡人 ${NAME2}` }], name: { family: NAME } }],
    } as unknown as FhirResource;
    svc().deidentify(r);
    expect((r.identifier as any)[0].type.text).not.toContain(NAME); // 巢狀 text 抹除
    expect((r.identifier as any)[0].value).toBe('A123456789'); // 結構化 id 值保留
    expect((r.contact as any)[0].relationship[0].text).not.toContain(NAME2); // 巢狀 text 抹除
    expect((r.contact as any)[0].name.family).toBe(NAME); // HumanName 保留
  });

  it('🔴 Batch1-2：人員(Practitioner) HumanName → 英文亂碼假名 (family/given/text 皆抹，不留真名)', () => {
    const r: FhirResource = {
      resourceType: 'Practitioner',
      name: [{ text: '王大明', family: '王', given: ['大明'] }],
    } as unknown as FhirResource;
    svc().deidentify(r);
    const s = JSON.stringify((r as any).name);
    expect(s).not.toContain('王大明');
    expect(s).not.toContain('王');
    expect(s).not.toContain('大明');
    expect(s).toMatch(/~[a-z0-9]+/); // keyed 英文亂碼假名
  });

  it('🔴 Batch1-2：Patient 姓名「不」亂碼 (照護需求保留；僅人員身分亂碼)', () => {
    const r: FhirResource = { resourceType: 'Patient', name: [{ text: '林小華', family: '林' }] } as unknown as FhirResource;
    svc().deidentify(r);
    expect((r as any).name[0].text).toBe('林小華');
    expect((r as any).name[0].family).toBe('林');
  });

  it('Batch1-2：人員姓名亂碼穩定 (同名→同假名，供去識別後比對)', () => {
    const mk = (): FhirResource => ({ resourceType: 'Practitioner', name: [{ family: 'Chen' }] }) as unknown as FhirResource;
    const a = mk(); svc().deidentify(a);
    const b = mk(); svc().deidentify(b);
    expect((a as any).name[0].family).toBe((b as any).name[0].family); // 穩定(同名同假名)
    expect((a as any).name[0].family).not.toBe('Chen');
  });

  it('🔴 Critical(Codex)：人員 name 以 ~ 開頭的「真名」不得繞過亂碼 (無條件亂碼)', () => {
    const r: FhirResource = { resourceType: 'Practitioner', name: [{ family: '~王大明' }] } as unknown as FhirResource;
    svc().deidentify(r);
    expect((r as any).name[0].family).not.toContain('王大明'); // 仍被亂碼，不因 ~ 前綴放行
  });

  it('🔴 Critical(Codex)：Bundle 內「巢狀」Practitioner 的 name 也要亂碼 (遞迴，不漏巢狀真名)', () => {
    const bundle: FhirResource = {
      resourceType: 'Bundle',
      entry: [
        { resource: { resourceType: 'Practitioner', name: [{ text: '王大明', family: '王', given: ['大明'] }] } },
        { resource: { resourceType: 'Patient', name: [{ text: '林小華' }] } }, // 病人保留
      ],
    } as unknown as FhirResource;
    svc().deidentify(bundle);
    const prac = (bundle as any).entry[0].resource;
    const pat = (bundle as any).entry[1].resource;
    expect(JSON.stringify(prac.name)).not.toContain('王大明');
    expect(JSON.stringify(prac.name)).not.toContain('王');
    expect(JSON.stringify(prac.name)).not.toContain('大明');
    expect(pat.name[0].text).toBe('林小華'); // 巢狀病人姓名仍保留
  });

  it('enabled=false → 不改任何欄位', () => {
    const r: FhirResource = { resourceType: 'Observation', valueString: `${NAME} x` } as unknown as FhirResource;
    svc(false).deidentify(r);
    expect(r.valueString).toBe(`${NAME} x`);
  });
});

describe('fail-closed 啟動驗證 (service 建構子，Codex Major)', () => {
  const cfg = (deid: Partial<AppConfig['deid']>): AppConfig => ({ deid } as AppConfig);
  it('啟用但無 deny-list → 建構拋錯 (不得靜默空名單)', () => {
    expect(() => new DeidentificationService(cfg({ enabled: true, nameDenyList: [], salt: 'x' }))).toThrow();
  });
  it('啟用但無 salt → 建構拋錯 (keyed 假名需 salt)', () => {
    expect(() => new DeidentificationService(cfg({ enabled: true, nameDenyList: [NAME], salt: '' }))).toThrow();
  });
  it('停用 → 不要求名單/salt (可建構)', () => {
    expect(() => new DeidentificationService(cfg({ enabled: false, nameDenyList: [], salt: '' }))).not.toThrow();
  });
});

describe('M3 去識別 e2e (寫入落地 + 讀回儲存層驗證)', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  let tok: string;
  let prevDeny: string | undefined;
  const tag = (code: string) => ({ system: TENANT_SYSTEM, code });

  beforeAll(async () => {
    prevDeny = process.env.DEID_NAME_DENYLIST;
    process.env.DEID_NAME_DENYLIST = `${NAME},${NAME2}`;
    store = new FakeFhirStore(false, []); // 空儲存，create/update 推入供讀回
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => {
    await app?.close();
    if (prevDeny !== undefined) process.env.DEID_NAME_DENYLIST = prevDeny;
    else delete process.env.DEID_NAME_DENYLIST;
  });

  const hdr = () => ({ Authorization: `Bearer ${tok}` });

  it('🔴 POST Observation 含真名+PII → 讀回儲存層查無真名/PII、臨床值保留', async () => {
    const create = await request(app.getHttpServer())
      .post('/fhir/Observation')
      .set(hdr())
      .send({
        resourceType: 'Observation',
        status: 'final',
        code: { text: `${NAME} 的血壓` },
        valueString: `個案 ${NAME} 血壓 120/72、量表 15 分、身分證 A123456789`,
        note: [{ text: `照會 ${NAME2}、電話 0912-345-678` }],
      });
    expect([200, 201]).toContain(create.status);
    const id = create.body.id as string;

    // 真正讀回儲存層 (非只看 POST 回應)
    const read = await request(app.getHttpServer()).get(`/fhir/Observation/${id}`).set(hdr());
    expect(read.status).toBe(200);
    const landed = JSON.stringify(read.body);
    expect(landed).not.toContain(NAME);
    expect(landed).not.toContain(NAME2);
    expect(landed).not.toContain('A123456789');
    expect(landed).not.toContain('0912-345-678');
    expect(landed).toContain('120/72');
    expect(landed).toContain('15 分');
  });

  it('🔴 PUT 更新 含真名 → 讀回儲存層查無真名、臨床值保留', async () => {
    // 先建一筆 (本租戶)，再 PUT 覆蓋含 PII 的內容
    const create = await request(app.getHttpServer())
      .post('/fhir/Observation').set(hdr())
      .send({ resourceType: 'Observation', status: 'final', valueString: 'init' });
    const id = create.body.id as string;

    const put = await request(app.getHttpServer())
      .put(`/fhir/Observation/${id}`).set(hdr())
      .send({ resourceType: 'Observation', id, status: 'final', valueString: `${NAME} 更新 血壓 118/70` });
    expect([200, 201]).toContain(put.status);

    const read = await request(app.getHttpServer()).get(`/fhir/Observation/${id}`).set(hdr());
    expect(JSON.stringify(read.body)).not.toContain(NAME);
    expect(JSON.stringify(read.body)).toContain('118/70');
  });

  it('🔴 Bundle 巢狀 entry 自由文字含真名 → 落地後巢狀查無真名 (遞迴覆蓋)', async () => {
    const res = await request(app.getHttpServer())
      .post('/fhir/Bundle').set(hdr())
      .send({
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: { resourceType: 'Observation', status: 'final', valueString: `${NAME} 巢狀 血壓 120/72` } },
        ],
      });
    expect([200, 201]).toContain(res.status);
    const id = res.body.id as string;
    // 讀回儲存層 (非只看 POST 回應)：巢狀 entry 自由文字已去識別、臨床值保留。
    const read = await request(app.getHttpServer()).get(`/fhir/Bundle/${id}`).set(hdr());
    expect(read.status).toBe(200);
    const landed = JSON.stringify(read.body);
    expect(landed).not.toContain(NAME);
    expect(landed).toContain('120/72');
  });
});
