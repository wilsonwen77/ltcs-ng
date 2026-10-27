import { MedicationMasterService } from '../src/medication/medication-master.service';
import { DrugConcept } from '../src/medication/etl/drug-master.types';
import { toPhoneticKeys, pinyinSyllableToZhuyin, isZhuyinQuery, isPinyinQuery } from '../src/medication/phonetic';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

function concept(overrides: Partial<DrugConcept> = {}): DrugConcept {
  return {
    nhiCode: 'A100000001',
    nameZh: '有效測試藥',
    nameEn: 'Active test medicine',
    ingredient: 'ingredient',
    strengthValue: '5',
    strengthUnit: 'mg',
    compound: '單方',
    nhiPrice: '1.00',
    validFrom: '1150101',
    validTo: '9991231',
    vendor: 'vendor',
    manufacturer: 'manufacturer',
    doseForm: '錠劑',
    drugClass: '',
    classGroup: '',
    atc: 'A01AA01',
    payRuleChapter: '',
    payRulePdfUrl: '',
    fdaLink: '',
    fdaLicId: '',
    priceHistoryRows: 1,
    ...overrides,
  };
}

describe('MedicationMasterService effective-date and integrity gates', () => {
  const asOf = new Date('2026-10-27T00:00:00.000Z');

  it('rejects future and expired rows but accepts boundary dates and 9991231', () => {
    const service = new MedicationMasterService();
    service.indexConcepts([
      concept({ nhiCode: 'BOUNDARY', validFrom: '1151027', validTo: '1151027' }),
      concept({ nhiCode: 'FUTURE', validFrom: '1151028' }),
      concept({ nhiCode: 'EXPIRED', validTo: '1151026' }),
      concept({ nhiCode: 'OPENEND', validTo: '9991231' }),
    ]);

    expect(service.getByCode('BOUNDARY', asOf)?.nhiCode).toBe('BOUNDARY');
    expect(service.getByCode('OPENEND', asOf)?.nhiCode).toBe('OPENEND');
    expect(service.getByCode('FUTURE', asOf)).toBeUndefined();
    expect(service.getByCode('EXPIRED', asOf)).toBeUndefined();
  });

  it('uses the Taiwan calendar day at the UTC+8 midnight boundary', () => {
    const service = new MedicationMasterService();
    service.indexConcepts([concept({ nhiCode: 'TAIPEI', validFrom: '1151027', validTo: '1151027' })]);
    expect(service.getByCode('TAIPEI', new Date('2026-10-26T16:30:00Z'))?.nhiCode).toBe('TAIPEI');
    expect(service.getByCode('TAIPEI', new Date('2026-10-27T16:00:00Z'))).toBeUndefined();
  });

  it('switches to a preloaded future version at the next effective day without a rebuild gap', () => {
    const service = new MedicationMasterService();
    service.indexConcepts([
      concept({ nhiCode: 'ROLLOVER', nameZh: '舊品項', validFrom: '1150101', validTo: '1151027' }),
      concept({ nhiCode: 'ROLLOVER', nameZh: '新品項', validFrom: '1151028', validTo: '9991231' }),
    ]);
    expect(service.getByCode('ROLLOVER', new Date('2026-10-27T04:00:00Z'))?.nameZh).toBe('舊品項');
    expect(service.getByCode('ROLLOVER', new Date('2026-10-27T16:00:00Z'))?.nameZh).toBe('新品項');
  });

  it('does not index blank codes, blank Chinese names, or malformed dates', () => {
    const service = new MedicationMasterService();
    service.indexConcepts([
      concept(),
      concept({ nhiCode: '', nameZh: '缺碼' }),
      concept({ nhiCode: 'BLANKNAME', nameZh: '  ' }),
      concept({ nhiCode: 'BADDATE', validFrom: 'not-a-date' }),
    ]);

    expect(service.size()).toBe(1);
    expect(service.search('有效', 10, asOf)).toHaveLength(1);
  });

  it.each([
    ['malformed JSON', '{not-json}\n'],
    ['non-empty whitespace', '   \n'],
    ['valid JSON with no usable row', '{"nhiCode":"","nameZh":"","validFrom":"bad","validTo":"bad"}\n'],
  ])('refuses application startup for %s master content', (_label, content) => {
    const dir = mkdtempSync(join(tmpdir(), 'ltcs-med-master-'));
    const path = join(dir, 'master.ndjson');
    writeFileSync(path, content, 'utf8');
    const previous = process.env.DRUG_MASTER_PATH;
    process.env.DRUG_MASTER_PATH = path;
    try {
      expect(() => new MedicationMasterService().onModuleInit()).toThrow(/拒絕啟動/);
    } finally {
      if (previous === undefined) delete process.env.DRUG_MASTER_PATH;
      else process.env.DRUG_MASTER_PATH = previous;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns only the public DTO allowlist and no internal price/join fields', () => {
    const service = new MedicationMasterService();
    service.indexConcepts([concept()]);
    const [result] = service.search('有效', 10, asOf);

    expect(Object.keys(result).sort()).toEqual([
      'atcCode', 'atcLabel', 'controlled', 'dose', 'doseUnit', 'form', 'highAlert',
      'manufacturer', 'nameEn', 'nameZh', 'nhiCode',
    ].sort());
    expect(result).not.toHaveProperty('nhiPrice');
    expect(result).not.toHaveProperty('tfda');
  });

  it('keeps real-master search p95 below 150ms when the local ETL artifact is available', () => {
    const path = join(__dirname, '..', 'data', 'drug-master', 'master.ndjson');
    if (!existsSync(path)) return;
    const service = new MedicationMasterService();
    const concepts = readFileSync(path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as DrugConcept);
    service.indexConcepts(concepts);
    const elapsed: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const started = performance.now();
      service.search(i % 2 === 0 ? '錠' : 'A', 10, asOf);
      elapsed.push(performance.now() - started);
    }
    elapsed.sort((a, b) => a - b);
    const p95 = elapsed[Math.ceil(elapsed.length * 0.95) - 1];
    expect(p95).toBeLessThan(150);
  });
});

// ── 功能①：注音/拼音鍵轉換器（鎖正確性，表錯會被抓）──
describe('phonetic 注音/拼音鍵轉換', () => {
  it('🔴 單音節 → 注音（聲母/介韻母/空韻/y-w-ü/兒化）', () => {
    expect(pinyinSyllableToZhuyin('an')).toBe('ㄢ');
    expect(pinyinSyllableToZhuyin('xing')).toBe('ㄒㄧㄥ');
    expect(pinyinSyllableToZhuyin('jiao')).toBe('ㄐㄧㄠ');
    expect(pinyinSyllableToZhuyin('zhi')).toBe('ㄓ'); // 空韻
    expect(pinyinSyllableToZhuyin('shi')).toBe('ㄕ');
    expect(pinyinSyllableToZhuyin('yu')).toBe('ㄩ');
    expect(pinyinSyllableToZhuyin('yue')).toBe('ㄩㄝ');
    expect(pinyinSyllableToZhuyin('wu')).toBe('ㄨ');
    expect(pinyinSyllableToZhuyin('wang')).toBe('ㄨㄤ');
    expect(pinyinSyllableToZhuyin('er')).toBe('ㄦ');
    expect(pinyinSyllableToZhuyin('lü')).toBe('ㄌㄩ');
    expect(pinyinSyllableToZhuyin('lv')).toBe('ㄌㄩ');
    expect(pinyinSyllableToZhuyin('qu')).toBe('ㄑㄩ');
    expect(pinyinSyllableToZhuyin('')).toBe('');
    expect(pinyinSyllableToZhuyin('zzz')).toBe('');
  });

  it('🔴 整名 → 全拼音/首字母/注音/注音首碼', () => {
    const k = toPhoneticKeys('安星利腦明膠囊');
    expect(k.pinyin).toBe('anxinglinaomingjiaonang');
    expect(k.pinyinInitials).toBe('axlnmjn');
    expect(k.zhuyin).toBe('ㄢㄒㄧㄥㄌㄧㄋㄠㄇㄧㄥㄐㄧㄠㄋㄤ');
    expect(k.zhuyinInitials).toBe('ㄢㄒㄌㄋㄇㄐㄋ');
    expect(toPhoneticKeys('').pinyin).toBe('');
  });

  it('查詢型別判定', () => {
    expect(isZhuyinQuery('ㄒㄧㄥ')).toBe(true);
    expect(isZhuyinQuery('xing')).toBe(false);
    expect(isPinyinQuery('xing')).toBe(true);
    expect(isPinyinQuery('ㄒㄧㄥ')).toBe(false);
  });
});

// ── 功能①：MedicationMasterService 以注音/拼音查詢命中（既有查詢不回歸）──
describe('MedicationMasterService 注音/拼音搜尋', () => {
  const asOf = new Date('2026-10-27T00:00:00.000Z');
  const build = () => {
    const service = new MedicationMasterService();
    service.indexConcepts([concept({ nhiCode: 'A100000001', nameZh: '安星利腦明膠囊', nameEn: 'Linoopil' })]);
    return service;
  };

  it('🔴 allow：全拼音前綴命中', () => {
    expect(build().search('anxing', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
  });
  it('🔴 allow：拼音首字母命中（即打即搜）', () => {
    expect(build().search('axlnmjn', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
  });
  it('🔴 allow：注音前綴命中', () => {
    expect(build().search('ㄢㄒㄧㄥ', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
  });
  it('🔴 allow：注音首碼命中', () => {
    expect(build().search('ㄢㄒㄌ', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
  });
  it('🔴 deny：不相干拼音/注音 → 不命中', () => {
    expect(build().search('zzzz', 10, asOf)).toHaveLength(0);
    expect(build().search('ㄆㄆㄆ', 10, asOf)).toHaveLength(0);
  });
  it('既有查詢不回歸：中文名/健保碼/英名仍命中', () => {
    const s = build();
    expect(s.search('安星', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
    expect(s.search('A100000001', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
    expect(s.search('Linoopil', 10, asOf).map((d) => d.nhiCode)).toContain('A100000001');
  });
});
