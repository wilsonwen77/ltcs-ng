import {
  CHARGE_CODE_PRICES,
  ChargeCodePrice,
} from '../src/charge-item/charge-codes-official';

/**
 * CR-10 B 給付碼表擴充驗收（G1/G2）。
 * 只 append 3 真新 C 系碼（CA07/CB02/CC01）→ 66→69；既存 5 碼（CA08/CB01a/CB03/CB04/CD02）值不動；
 * 值完全照 packet verifiedCodes（控制中樞附表四 PDF＋異質審＋NG0 四方交叉）。
 */

const byCode = (code: string): ChargeCodePrice | undefined =>
  CHARGE_CODE_PRICES.find((p) => p.code === code);

describe('CR-10 B 給付碼表擴充（charge-codes-official）', () => {
  it('G1 append 3 真新碼值相符（CA07/CB02/CC01）', () => {
    expect(byCode('CA07')).toEqual({ code: 'CA07', unitPrice: 4500, remoteIslandPrice: 5400 });
    expect(byCode('CB02')).toEqual({ code: 'CB02', unitPrice: 9000, remoteIslandPrice: 10800 });
    expect(byCode('CC01')).toEqual({ code: 'CC01', unitPrice: 2000, remoteIslandPrice: 2400 });
  });

  it('G1 既存 5 碼仍在且值不變（CA08/CB01a/CB03/CB04/CD02，零改值）', () => {
    expect(byCode('CA08')).toEqual({ code: 'CA08', unitPrice: 6000, remoteIslandPrice: 7200 });
    expect(byCode('CB01a')).toEqual({ code: 'CB01a', unitPrice: 4500, remoteIslandPrice: 5400 });
    expect(byCode('CB03')).toEqual({ code: 'CB03', unitPrice: 4500, remoteIslandPrice: 5400 });
    expect(byCode('CB04')).toEqual({ code: 'CB04', unitPrice: 9000, remoteIslandPrice: 10800 });
    expect(byCode('CD02')).toEqual({ code: 'CD02', unitPrice: 6000, remoteIslandPrice: 7200 });
  });

  it('G1 陣列 66→69 且無重複碼', () => {
    expect(CHARGE_CODE_PRICES.length).toBe(69);
    const codes = CHARGE_CODE_PRICES.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length); // 無重複
    // 3 新碼只各出現一次（確認既存 5 碼未被重複 append）。
    for (const c of ['CA07', 'CB02', 'CC01', 'CA08', 'CB01a', 'CB03', 'CB04', 'CD02']) {
      expect(codes.filter((x) => x === c).length).toBe(1);
    }
  });

  it('G2 合理性自檢：每碼 remoteIslandPrice >= unitPrice 且 1<=值<=99999', () => {
    for (const p of CHARGE_CODE_PRICES) {
      expect(Number.isInteger(p.unitPrice)).toBe(true);
      expect(Number.isInteger(p.remoteIslandPrice)).toBe(true);
      expect(p.unitPrice).toBeGreaterThanOrEqual(1);
      expect(p.unitPrice).toBeLessThanOrEqual(99999);
      expect(p.remoteIslandPrice).toBeGreaterThanOrEqual(1);
      expect(p.remoteIslandPrice).toBeLessThanOrEqual(99999);
      expect(p.remoteIslandPrice).toBeGreaterThanOrEqual(p.unitPrice); // 原民離島價 >= 一般價
    }
  });

  it('G2 3 新碼的合理性邊界（原民≥一般、正值域）', () => {
    for (const c of ['CA07', 'CB02', 'CC01']) {
      const p = byCode(c)!;
      expect(p.remoteIslandPrice).toBeGreaterThanOrEqual(p.unitPrice);
      expect(p.unitPrice).toBeGreaterThanOrEqual(1);
      expect(p.remoteIslandPrice).toBeLessThanOrEqual(99999);
    }
  });
});
