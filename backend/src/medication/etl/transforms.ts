import { DrugConcept } from './drug-master.types';

/** 從 23715「藥品代碼超連結」解析 FDA 數字 licId（licId=01048663）。無則空字串。 */
export function extractLicId(fdaLink: string): string {
  const m = /[?&]licId=([0-9A-Za-z]+)/.exec(fdaLink ?? '');
  return m ? m[1] : '';
}

/**
 * 正規化藥名供 best-effort join：去前後空白、去成對/裝飾引號(" ' 〝〞「」《》“”)、
 * 摺疊多重空白、轉大寫（英名比對用）。僅供比對、不改官方原值。
 */
export function normalizeName(s: string | undefined): string {
  if (!s) return '';
  return s
    .replace(/["'〝〞「」《》“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/** 民國日期字串比較用：轉數字（空白/非數字 → -1）。官方格式如 '1001130'、'  981001'、'9991231'。 */
function rocNum(s: string): number {
  const t = (s ?? '').trim();
  return /^\d+$/.test(t) ? parseInt(t, 10) : -1;
}

/**
 * 23715 一藥品代號多列（支付價歷史分段）→ dedupe 到「現行列」。
 * 現行判定：優先 有效迄日==='9991231'（無結束）；其次 有效迄日最大；同迄日取 有效起日最大。
 * 預設回傳每碼在 asOf 的一筆代表列；includeFuture 時另保留所有未來生效列，
 * 讓服務可在週更間跨日切換而不出現空窗。官方值不改。
 */
export function dedupeNhiCurrent(
  rows: Array<Record<string, string>>,
  asOf = new Date(),
  opts: { includeFuture: boolean } = { includeFuture: false },
): DrugConcept[] {
  const byCode = new Map<string, Array<Record<string, string>>>();
  for (const r of rows) {
    const code = (r['藥品代號'] ?? '').trim();
    if (code === '') continue;
    const arr = byCode.get(code) ?? [];
    arr.push(r);
    byCode.set(code, arr);
  }
  const out: DrugConcept[] = [];
  const currentRoc = taipeiRocDay(asOf);
  for (const [code, arr] of byCode) {
    const effective = arr.filter((r) => {
      const from = rocNum(r['有效起日'] ?? '');
      const to = rocNum(r['有效迄日'] ?? '');
      return from >= 0 && to >= 0 && from <= currentRoc && currentRoc <= to;
    });
    const future = arr
      .filter((r) => rocNum(r['有效起日'] ?? '') > currentRoc)
      .sort((a, b) => rocNum(a['有效起日'] ?? '') - rocNum(b['有效起日'] ?? ''));
    const candidates = effective.length > 0 ? effective : (future.length > 0 ? future : arr);
    let best = candidates[0];
    for (const r of candidates) {
      if (isMoreCurrent(r, best)) best = r;
    }
    const selected = opts.includeFuture
      ? [best, ...future.filter((r) => r !== best)]
      : [best];
    for (const row of selected) out.push(toConcept(code, row, arr.length));
  }
  return out;
}

function toConcept(code: string, row: Record<string, string>, historyRows: number): DrugConcept {
  const fdaLink = (row['藥品代碼超連結'] ?? '').trim();
  return {
      nhiCode: code,
      nameZh: (row['藥品中文名稱'] ?? '').trim(),
      nameEn: (row['藥品英文名稱'] ?? '').trim(),
      ingredient: (row['成分'] ?? '').trim(),
      strengthValue: (row['規格量'] ?? '').trim(),
      strengthUnit: (row['規格單位'] ?? '').trim(),
      compound: (row['單複方'] ?? '').trim(),
      nhiPrice: (row['支付價'] ?? '').trim(),
      validFrom: (row['有效起日'] ?? '').trim(),
      validTo: (row['有效迄日'] ?? '').trim(),
      vendor: (row['藥商'] ?? '').trim(),
      manufacturer: (row['製造廠名稱'] ?? '').trim(),
      doseForm: (row['劑型'] ?? '').trim(),
      drugClass: (row['藥品分類'] ?? '').trim(),
      classGroup: (row['分類分組名稱'] ?? '').trim(),
      atc: (row['ATC代碼'] ?? '').trim(),
      payRuleChapter: (row['給付規定章節'] ?? '').trim(),
      payRulePdfUrl: (row['給付規定章節連結'] ?? '').trim(),
      fdaLink,
      fdaLicId: extractLicId(fdaLink),
      priceHistoryRows: historyRows,
  };
}

function taipeiRocDay(value: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (get('year') - 1911) * 10000 + get('month') * 100 + get('day');
}

/** a 是否比 b「更現行」：9991231 優先；否則 有效迄日大者；同迄日 有效起日大者。 */
function isMoreCurrent(a: Record<string, string>, b: Record<string, string>): boolean {
  const aTo = rocNum(a['有效迄日'] ?? '');
  const bTo = rocNum(b['有效迄日'] ?? '');
  const aOpen = aTo === 9991231;
  const bOpen = bTo === 9991231;
  if (aOpen !== bOpen) return aOpen; // 無結束日者優先
  if (aTo !== bTo) return aTo > bTo;
  return rocNum(a['有效起日'] ?? '') > rocNum(b['有效起日'] ?? '');
}

/** 9122 註銷狀態是否「有效(未註銷)」：官方「註銷狀態」欄空或非「已註銷」視為有效。 */
export function isTfdaActive(revokeStatus: string): boolean {
  const s = (revokeStatus ?? '').trim();
  return s === '' || !s.includes('註銷');
}

/**
 * 建 TFDA 名稱索引（正規化中/英品名 → 許可證字號清單）。
 * 多筆同名 → 清單含多個，join 時視為 ambiguous 不綁（避免硬湊）。
 * 預設只索引「有效(未註銷)」品項（快選預設只顯示有效；註銷保留於原始另查）。
 */
export function buildTfdaNameIndex(
  rows: Array<Record<string, string>>,
  opts: { activeOnly: boolean } = { activeOnly: true },
): { byZh: Map<string, string[]>; byEn: Map<string, string[]> } {
  const byZh = new Map<string, string[]>();
  const byEn = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, key: string, lic: string) => {
    if (key === '') return;
    const arr = m.get(key) ?? [];
    if (!arr.includes(lic)) arr.push(lic);
    m.set(key, arr);
  };
  for (const r of rows) {
    if (opts.activeOnly && !isTfdaActive(r['註銷狀態'] ?? '')) continue;
    const lic = (r['許可證字號'] ?? '').trim();
    if (lic === '') continue;
    add(byZh, normalizeName(r['中文品名']), lic);
    add(byEn, normalizeName(r['英文品名']), lic);
  }
  return { byZh, byEn };
}
