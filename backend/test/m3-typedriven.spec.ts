import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

/**
 * M3 型別驅動去識別驗收 (worker-b)：以 Lane-G `fhir-type-table.json`(element path→targetBaseType) 驅動
 * 「哪個 Reference 指向人員需遮 display」，取代鍵名/ref-string 打地鼠。
 * 關鍵新能力：**display-only(無 reference/type/identifier) 的人員參照**——舊 ref-string 啟發式判不出
 * (曾為 Batch6 M2 殘留)，型別表依 element path(如 Communication.sender=staff-only) 可定判 → 英碼。
 * 誠實限制：型別表＝differential+ext、非完整 snapshot；base 繼承(HumanName/Quantity)仍由既有啟發式。
 */
async function makeApp(): Promise<INestApplication> {
  const store = new FakeFhirStore(false, []);
  const m = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = m.createNestApplication();
  await app.init();
  return app;
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const PSEUDONYM = /^~[a-z0-9]+$/;

describe('M3 型別驅動去識別 (types.json 驅動)', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await makeApp(); });
  afterAll(async () => app?.close());
  const create = (rt: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).post(`/fhir/${rt}`).set(bearer(supA())).send({ resourceType: rt, ...body });

  it('🔴 型別驅動(閉 Batch6 M2 殘留)：Communication.sender display-only(無 ref/type，名單外) → 英碼', async () => {
    // 舊 ref-string 啟發式對「只有 display」判不出人員 → 漏;型別表 Communication.sender=staff-only → 定判英碼。
    const r = await create('Communication', {
      status: 'completed', subject: { reference: 'Patient/pat-A1' },
      sender: { display: 'Carol Nurse' }, // 無 reference/type，純 display
      payload: [{ contentString: '交班' }],
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.sender.display)).not.toContain('Carol Nurse');
    expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
  });

  it('🔴 型別驅動：MedicationAdministration.performer.actor display-only → 英碼；劑量臨床值保留', async () => {
    const r = await create('MedicationAdministration', {
      status: 'completed', medicationCodeableConcept: { text: '降血壓藥' }, subject: { reference: 'Patient/pat-A1' },
      performer: [{ actor: { display: 'Dave Aide' } }], // display-only 人員
      dosage: { dose: { value: 500, unit: 'mg' } },
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.performer[0].actor.display)).not.toContain('Dave Aide');
    expect(String(r.body.performer[0].actor.display)).toMatch(PSEUDONYM);
    expect(r.body.dosage.dose.value).toBe(500); // 臨床值保留(非自由文字鍵)
  });

  it('🔴 型別驅動：CareTeam.participant.member display-only → 英碼(staff-only 路徑)', async () => {
    const r = await create('CareTeam', {
      status: 'active', subject: { reference: 'Patient/pat-A1' },
      participant: [{ member: { display: 'Erin RN' } }],
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.participant[0].member.display)).not.toContain('Erin RN');
    expect(String(r.body.participant[0].member.display)).toMatch(PSEUDONYM);
  });

  it('allow(型別驅動)：Observation.subject display(病人, 名單外) → 保留(patient 路徑, 不英碼)', async () => {
    const r = await create('Observation', {
      status: 'final', code: { text: '血壓' },
      subject: { reference: 'Patient/pat-A1', display: '林小華' }, // patient-only 路徑
      valueQuantity: { value: 120, unit: 'mmHg' },
    });
    expect([200, 201]).toContain(r.status);
    expect(r.body.subject.display).toBe('林小華'); // 病人 display 名單外保留
    expect(r.body.valueQuantity.value).toBe(120); // 臨床值保留
  });

  it('🔴 回歸(Codex b9m3 M2)：實際參照為準——Communication.sender.reference=Patient(名單外 display) → 保留(不因 path 誤遮)', async () => {
    const r = await create('Communication', {
      status: 'completed', subject: { reference: 'Patient/pat-A1' },
      sender: { reference: 'Patient/pat-A1', display: '林小華' }, // staff-only path 但實際指病人 → 保留
      payload: [{ contentString: 'x' }],
    });
    expect([200, 201]).toContain(r.status);
    expect(r.body.sender.display).toBe('林小華');
  });

  it('🔴 回歸(Codex b9m3 M2)：實際參照為準——MeasureReport.subject.reference=Practitioner(display) → 英碼(不因 path 漏遮)', async () => {
    const r = await create('MeasureReport', {
      status: 'complete', type: 'individual', measure: 'Measure/x',
      subject: { reference: 'Practitioner/p1', display: 'Frank Staff' }, // patient-only path 但實際指人員 → 英碼
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.subject.display)).not.toContain('Frank Staff');
    expect(String(r.body.subject.display)).toMatch(PSEUDONYM);
  });

  it('🔴 回歸(Codex m3-final)：解析不到的 #contained 人員參照(staff path) display → 仍英碼(回退型別表)', async () => {
    const r = await create('Communication', {
      status: 'completed', subject: { reference: 'Patient/pat-A1' },
      sender: { reference: '#missing', display: 'Contained Leak' }, // #missing 解析不到 → 回退 Communication.sender=staff 表
      payload: [{ contentString: 'x' }],
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.sender.display)).not.toContain('Contained Leak');
    expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
  });

  it('🔴 回歸(Codex m3-conf)：`#constructor`/原型鍵 contained 參照(staff path) → 英碼(不因原型誤判可解析)', async () => {
    const r = await create('Communication', {
      status: 'completed', subject: { reference: 'Patient/pat-A1' },
      sender: { reference: '#constructor', display: 'Proto Leak' },
      payload: [{ contentString: 'x' }],
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.sender.display)).not.toContain('Proto Leak');
    expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
  });

  it('🔴 回歸(Codex m3-conf)：`#missing`+聲稱 type:Patient(staff path) → 仍英碼(不信 type 聲稱)', async () => {
    const r = await create('Communication', {
      status: 'completed', subject: { reference: 'Patient/pat-A1' },
      sender: { reference: '#missing', type: 'Patient', display: 'Type Claim Leak' },
      payload: [{ contentString: 'x' }],
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.sender.display)).not.toContain('Type Claim Leak');
    expect(String(r.body.sender.display)).toMatch(PSEUDONYM);
  });

  it('🔴 回歸(Codex m3-conf2 P1)：重複 contained id(Patient 蓋 Practitioner) staff path → fail-closed 英碼', async () => {
    const r = await create('CareTeam', {
      status: 'active', subject: { reference: 'Patient/pat-A1' },
      contained: [
        { resourceType: 'Practitioner', id: 'p1', name: [{ family: '王' }] },
        { resourceType: 'Patient', id: 'p1', name: [{ text: '翻轉企圖' }] }, // 同 id 不同型別企圖翻轉
      ],
      participant: [{ member: { reference: '#p1', display: 'Dup Id Leak' } }],
    });
    expect([200, 201]).toContain(r.status);
    expect(String(r.body.participant[0].member.display)).not.toContain('Dup Id Leak');
    expect(String(r.body.participant[0].member.display)).toMatch(PSEUDONYM); // 衝突→fail-closed 英碼
  });

  it('故意違規活證：真名(deny-list)/身分證/電話 自由文字 → 遮；臨床值/劑量 → 留', async () => {
    const r = await create('Communication', {
      status: 'completed', subject: { reference: 'Patient/pat-A1' },
      payload: [{ contentString: '交班：TEST-SEED-NAME 身分證 A123456789 電話 0912-345-678 劑量 500mg 血壓 120/72' }],
    });
    expect([200, 201]).toContain(r.status);
    const txt = JSON.stringify(r.body.payload);
    expect(txt).not.toContain('TEST-SEED-NAME'); // deny-list 真名 → 假名
    expect(txt).not.toContain('A123456789'); // 身分證 → REDACTED
    expect(txt).not.toContain('0912-345-678'); // 電話 → REDACTED
    expect(txt).toContain('500mg'); // 臨床值保留
    expect(txt).toContain('120/72'); // 臨床值保留
  });
});
