import { parseCsv, parseCsvObjects } from '../src/medication/etl/csv';
import {
  extractLicId, normalizeName, dedupeNhiCurrent, isTfdaActive, buildTfdaNameIndex,
} from '../src/medication/etl/transforms';

/**
 * P1 ②ETL 純轉換單元測試（官方值不改、dedupe/join/解析正確性）。
 * 不下載真資料；以小 fixture 驗 CSV 解析、現行列 dedupe、名稱索引 ambiguous、licId 解析、註銷判定。
 */
describe('藥品 ETL CSV 解析', () => {
  it('去 BOM、引號欄、欄內逗號、跳脫引號("")、欄內換行', () => {
    const csv = '﻿a,b,c\n"x,1","he said ""hi""","line1\nline2"\n';
    const rows = parseCsv(csv);
    expect(rows[0]).toEqual(['a', 'b', 'c']);
    expect(rows[1]).toEqual(['x,1', 'he said "hi"', 'line1\nline2']);
  });

  it('parseCsvObjects：表頭對應、欄數不足補空字串', () => {
    const objs = parseCsvObjects('h1,h2,h3\nv1,v2\n');
    expect(objs).toHaveLength(1);
    expect(objs[0]).toEqual({ h1: 'v1', h2: 'v2', h3: '' });
  });

  it('不把結尾換行當成額外空列', () => {
    expect(parseCsv('a\nb\n')).toEqual([['a'], ['b']]);
  });
});

describe('藥品 ETL 轉換', () => {
  it('extractLicId：從 FDA 連結解析 licId', () => {
    expect(extractLicId('https://lmspiq.fda.gov.tw/web/DRPIQ/DRPIQ1000Result?licId=01048727')).toBe('01048727');
    expect(extractLicId('https://x/y?a=1&licId=ABC123&z=2')).toBe('ABC123');
    expect(extractLicId('')).toBe('');
    expect(extractLicId('https://x/no-param')).toBe('');
  });

  it('normalizeName：去裝飾引號、摺疊空白、大寫（供比對、不改原值）', () => {
    expect(normalizeName('  "安星"利腦明  膠囊 ')).toBe('安星利腦明 膠囊');
    expect(normalizeName('Syntam   Granules')).toBe('SYNTAM GRANULES');
    expect(normalizeName(undefined)).toBe('');
  });

  it('isTfdaActive：空或非「已註銷」為有效；「已註銷」為無效', () => {
    expect(isTfdaActive('')).toBe(true);
    expect(isTfdaActive('   ')).toBe(true);
    expect(isTfdaActive('已註銷')).toBe(false);
  });

  it('🔴 dedupeNhiCurrent：一藥品代號多支付價列 → 取現行(9991231)、記歷史列數、官方值不改', () => {
    const rows: Array<Record<string, string>> = [
      { 藥品代號: 'A01', 藥品中文名稱: '藥甲', 支付價: '1.22', 有效起日: '981001', 有效迄日: '1001130', ATC代碼: 'N06BX03' },
      { 藥品代號: 'A01', 藥品中文名稱: '藥甲', 支付價: '0.00', 有效起日: '1040301', 有效迄日: '9991231', ATC代碼: 'N06BX03' },
      { 藥品代號: 'A01', 藥品中文名稱: '藥甲', 支付價: '1.12', 有效起日: '1001201', 有效迄日: '1030630', ATC代碼: 'N06BX03' },
    ];
    const out = dedupeNhiCurrent(rows);
    expect(out).toHaveLength(1);
    expect(out[0].nhiCode).toBe('A01');
    expect(out[0].validTo).toBe('9991231'); // 取無結束日之現行列
    expect(out[0].nhiPrice).toBe('0.00');
    expect(out[0].atc).toBe('N06BX03');
    expect(out[0].priceHistoryRows).toBe(3);
  });

  it('dedupeNhiCurrent：無 9991231 時取有效迄日最大者', () => {
    const rows: Array<Record<string, string>> = [
      { 藥品代號: 'B9', 有效起日: '950101', 有效迄日: '980930' },
      { 藥品代號: 'B9', 有效起日: '981001', 有效迄日: '1001130' },
    ];
    const out = dedupeNhiCurrent(rows);
    expect(out[0].validTo).toBe('1001130');
  });

  it('dedupeNhiCurrent：忽略空藥品代號列', () => {
    const out = dedupeNhiCurrent([{ 藥品代號: '', 藥品中文名稱: '無碼' }]);
    expect(out).toHaveLength(0);
  });

  it('dedupeNhiCurrent：未來才生效的開放列不得蓋掉指定日期的現行列', () => {
    const rows: Array<Record<string, string>> = [
      { 藥品代號: 'FUTURE1', 藥品中文名稱: '目前品項', 有效起日: '1150101', 有效迄日: '1151231' },
      { 藥品代號: 'FUTURE1', 藥品中文名稱: '未來品項', 有效起日: '1160101', 有效迄日: '9991231' },
    ];
    const out = dedupeNhiCurrent(rows, new Date('2026-10-27T04:00:00Z'));
    expect(out[0].nameZh).toBe('目前品項');
    expect(out[0].validFrom).toBe('1150101');

    const scheduled = dedupeNhiCurrent(rows, new Date('2026-10-27T04:00:00Z'), { includeFuture: true });
    expect(scheduled.map((row) => row.validFrom)).toEqual(['1150101', '1160101']);
  });

  it('🔴 buildTfdaNameIndex：唯一名→單一許可證；同名多證→ambiguous(清單多個)；預設過濾已註銷', () => {
    const rows: Array<Record<string, string>> = [
      { 許可證字號: '衛署藥製字第048727號', 中文品名: '郝智', 英文品名: 'Syntam', 註銷狀態: '' },
      { 許可證字號: '衛署藥製字第000001號', 中文品名: '同名藥', 英文品名: 'DupName', 註銷狀態: '' },
      { 許可證字號: '衛署藥製字第000002號', 中文品名: '同名藥', 英文品名: 'DupName', 註銷狀態: '' },
      { 許可證字號: '衛署藥製字第999999號', 中文品名: '退場藥', 英文品名: 'GoneDrug', 註銷狀態: '已註銷' },
    ];
    const { byZh, byEn } = buildTfdaNameIndex(rows, { activeOnly: true });
    expect(byEn.get('SYNTAM')).toEqual(['衛署藥製字第048727號']); // 唯一命中
    expect(byZh.get('同名藥')).toHaveLength(2); // ambiguous → join 不綁
    expect(byEn.get('GONEDRUG')).toBeUndefined(); // 已註銷不索引
  });
});
