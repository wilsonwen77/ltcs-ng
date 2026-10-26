import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { DeidentificationService } from '../src/deid/deidentification.service';
import { AppConfig, loadConfig } from '../src/config/configuration';
import { FhirResource } from '../src/tenant/tenant-authz.service';

/**
 * 以子類覆寫 readTypeTableRaw seam 模擬「型別表缺失/壞檔」，直接驗 loadTypeTable 的 catch/fail-closed
 * 路徑（不 mock fs——fs.readFileSync 屬性不可重定義）。覆寫的 prototype 方法在 super() 建構期即生效（虛擬分派）。
 */
class MissingTableDeid extends DeidentificationService {
  protected readTypeTableRaw(): string {
    throw new Error('simulated missing type table');
  }
}

/**
 * M3 prod 打包活證 (worker-b 獨立子批)：證明型別表(fhir-type-table.json)會確實進入正式產物，
 * 且「正式環境」缺表時 fail-closed 拒啟（不靜默退回舊鍵名啟發式），本機/測試環境則容忍退回。
 *
 * 分工：
 * - docker build 階段的 `RUN test -f dist/deid/fhir-type-table.json`＝image 層打包活證（Dockerfile）。
 * - 本檔＝runtime 層活證：來源檔存在且可解析、prod 模式載表「非 fallback」行為、缺表 fail-closed 故意違規。
 *
 * 關鍵判準「非 fallback」：display-only 人員參照（無 reference/type）只有型別表(element path)能定判為員工並英碼；
 * 若退回舊啟發式則判不出、display 原樣保留。故「display 被英碼」= 型別表確實載入且生效。
 */
describe('M3 prod 打包與 fail-closed 活證', () => {
  // 去識別啟用所需：啟用 + 名單 + salt（否則建構子本身即 fail-closed，與本測試無關）。
  const cfg: AppConfig = loadConfig({ DEID_NAME_DENYLIST: 'TEST-SEED-NAME', DEID_SALT: 'prod-pack-test-salt' });
  const PSEUDONYM = /^~[a-z0-9]+$/;
  const srcTable = join(__dirname, '..', 'src', 'deid', 'fhir-type-table.json');
  const distTable = join(__dirname, '..', 'dist', 'deid', 'fhir-type-table.json');

  // display-only 人員參照（舊啟發式判不出，僅型別表 Communication.sender=staff-only 能定判）。
  const staffDisplayOnly = (): FhirResource => ({
    resourceType: 'Communication',
    status: 'completed',
    subject: { reference: 'Patient/pat-A1' },
    sender: { display: 'Prod Pack Nurse' }, // 無 reference/type → 僅型別表可判為員工
    payload: [{ contentString: 'x' }],
  } as unknown as FhirResource);

  it('🔴 來源活證：src/deid/fhir-type-table.json 存在且 flat 非空（assets 複製的來源）', () => {
    expect(existsSync(srcTable)).toBe(true);
    const parsed = JSON.parse(readFileSync(srcTable, 'utf8')) as { flat?: unknown[] };
    expect(Array.isArray(parsed.flat)).toBe(true);
    expect((parsed.flat ?? []).length).toBeGreaterThan(0);
  });

  it('🔴 產物活證：dist/deid/fhir-type-table.json 若已建置則存在且可解析（docker build 另有 RUN 斷言兜底）', () => {
    if (!existsSync(distTable)) {
      // 純 src 測試回合、未先 `npm run build`：由 Dockerfile build 階段的 RUN test 作為 image 層硬性活證。
      // 報告前會實跑一次 build 讓此路徑實際被檢查（見交付證據）。
      return;
    }
    const parsed = JSON.parse(readFileSync(distTable, 'utf8')) as { flat?: unknown[] };
    expect(Array.isArray(parsed.flat)).toBe(true);
    expect((parsed.flat ?? []).length).toBeGreaterThan(0);
  });

  it('🔴 prod 模式載表成功＝非 fallback：NODE_ENV=production 下 display-only 員工參照 → 英碼', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const svc = new DeidentificationService(cfg); // 表存在 → 不拋
      const out = svc.deidentify(staffDisplayOnly()) as unknown as Record<string, any>;
      // 型別表生效才會英碼；若退回舊啟發式（display-only 無 ref/type）則判不出、原樣保留。
      expect(String(out.sender.display)).not.toContain('Prod Pack Nurse');
      expect(String(out.sender.display)).toMatch(PSEUDONYM);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('🔴 故意違規活證：NODE_ENV=production + 型別表缺失 → 建構子 fail-closed 拋錯（拒啟、不靜默退回）', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => new MissingTableDeid(cfg)).toThrow(/fail-closed|型別表載入失敗/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('陰性對照：NODE_ENV=test + 型別表缺失 → 容忍退回（不拋），且 display-only 員工參照原樣保留（證明前案英碼確來自型別表）', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      let svc!: DeidentificationService;
      expect(() => { svc = new MissingTableDeid(cfg); }).not.toThrow(); // 本機/測試容忍
      const out = svc.deidentify(staffDisplayOnly()) as unknown as Record<string, any>;
      // 無型別表 → display-only（無 ref/type）判不出員工 → 原樣保留（與 prod 載表案成對比）。
      expect(String(out.sender.display)).toBe('Prod Pack Nurse');
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});
