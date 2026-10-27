import { pinyin } from 'pinyin-pro';

/**
 * 中文藥名 → 注音/拼音索引鍵（功能①，搜尋用）。
 * - 拼音：由 pinyin-pro（MIT）原生產生：全拼音（無聲調、無空白）＋首字母。
 * - 注音：pinyin-pro 不直接輸出注音，故以「漢語拼音→注音」標準演算法轉換（聲母表＋y/w/ü 正規化＋
 *   介/韻母表）。只用於搜尋鍵比對、不改臨床/官方值；轉換器以單元測試鎖正確性。
 */

/** 聲母 → 注音。 */
const INITIAL: Record<string, string> = {
  b: 'ㄅ', p: 'ㄆ', m: 'ㄇ', f: 'ㄈ', d: 'ㄉ', t: 'ㄊ', n: 'ㄋ', l: 'ㄌ',
  g: 'ㄍ', k: 'ㄎ', h: 'ㄏ', j: 'ㄐ', q: 'ㄑ', x: 'ㄒ',
  zh: 'ㄓ', ch: 'ㄔ', sh: 'ㄕ', r: 'ㄖ', z: 'ㄗ', c: 'ㄘ', s: 'ㄙ',
};

/** 韻母（含介母）→ 注音。鍵為「正規化後」的韻母（y/w/ü 已轉為 i/u/ü 介母形式）。 */
const FINAL: Record<string, string> = {
  a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ê: 'ㄝ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ',
  an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', er: 'ㄦ', ng: 'ㄫ',
  i: 'ㄧ', ia: 'ㄧㄚ', io: 'ㄧㄛ', ie: 'ㄧㄝ', iao: 'ㄧㄠ', iou: 'ㄧㄡ', iu: 'ㄧㄡ',
  ian: 'ㄧㄢ', in: 'ㄧㄣ', iang: 'ㄧㄤ', ing: 'ㄧㄥ', iong: 'ㄩㄥ',
  u: 'ㄨ', ua: 'ㄨㄚ', uo: 'ㄨㄛ', uai: 'ㄨㄞ', uei: 'ㄨㄟ', ui: 'ㄨㄟ',
  uan: 'ㄨㄢ', uen: 'ㄨㄣ', un: 'ㄨㄣ', uang: 'ㄨㄤ', ueng: 'ㄨㄥ', ong: 'ㄨㄥ',
  ü: 'ㄩ', üe: 'ㄩㄝ', üan: 'ㄩㄢ', ün: 'ㄩㄣ',
};

const INITIAL_KEYS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's'];

/** 把 y/w 開頭音節正規化為介母形式（yi→i、wu→u、yu→ü、ye→ie、wa→ua…）。 */
function normalizeYW(syllable: string): string {
  let s = syllable;
  if (s.startsWith('yu')) return 'ü' + s.slice(2); // yu→ü, yue→üe, yuan→üan, yun→ün
  if (s.startsWith('y')) {
    const rest = s.slice(1);
    if (rest === '' ) return 'i';
    if (rest.startsWith('i')) return rest; // yi→i, yin→in, ying→ing
    return 'i' + rest; // ya→ia, ye→ie, yao→iao, you→iou, yan→ian, yang→iang, yong→iong, yo→io
  }
  if (s.startsWith('w')) {
    const rest = s.slice(1);
    if (rest === '') return 'u';
    if (rest.startsWith('u')) return rest; // wu→u
    return 'u' + rest; // wa→ua, wo→uo, wai→uai, wei→uei, wan→uan, wen→uen, wang→uang, weng→ueng
  }
  return s;
}

/**
 * 單一「無聲調拼音音節」→ 注音。無法對映時回空字串（不猜、不污染索引）。
 * zh/ch/sh/r/z/c/s + i（空韻 ㄓㄔㄕㄖㄗㄘㄙ 的 i）→ 只回聲母注音。
 */
export function pinyinSyllableToZhuyin(raw: string): string {
  const syl = (raw || '').toLowerCase().replace(/v/g, 'ü').trim();
  if (syl === '') return '';
  if (syl === 'er') return 'ㄦ';
  // 聲母切出。
  let initial = '';
  for (const k of INITIAL_KEYS) {
    if (syl.startsWith(k)) { initial = k; break; }
  }
  let finalRaw = syl.slice(initial.length);
  // 空韻：zh/ch/sh/r/z/c/s 後的 i 不發 ㄧ，注音只有聲母。
  if (finalRaw === 'i' && ['zh', 'ch', 'sh', 'r', 'z', 'c', 's'].includes(initial)) {
    return INITIAL[initial];
  }
  // j/q/x + u 實為 ü。
  if (['j', 'q', 'x'].includes(initial) && finalRaw.startsWith('u')) finalRaw = 'ü' + finalRaw.slice(1);
  // 無聲母的 y/w/ü 正規化。
  if (initial === '') finalRaw = normalizeYW(finalRaw);
  const finalZ = FINAL[finalRaw];
  if (finalZ === undefined) return ''; // 未知韻母 → 不猜
  return (initial ? INITIAL[initial] : '') + finalZ;
}

/** 中文字串 → {全拼音(無空白), 拼音首字母, 注音(無空白), 注音首碼}。非中文字元略過。 */
export function toPhoneticKeys(zh: string): {
  pinyin: string;
  pinyinInitials: string;
  zhuyin: string;
  zhuyinInitials: string;
} {
  const text = (zh || '').trim();
  if (text === '') return { pinyin: '', pinyinInitials: '', zhuyin: '', zhuyinInitials: '' };
  const syllables = pinyin(text, { toneType: 'none', type: 'array', nonZh: 'removed' }) as string[];
  const pinyinFull = syllables.join('').toLowerCase();
  const pinyinInitials = syllables.map((s) => (s[0] || '')).join('').toLowerCase();
  let zhuyinFull = '';
  let zhuyinInitials = '';
  for (const s of syllables) {
    const z = pinyinSyllableToZhuyin(s);
    zhuyinFull += z;
    if (z) zhuyinInitials += z[0];
  }
  return { pinyin: pinyinFull, pinyinInitials, zhuyin: zhuyinFull, zhuyinInitials };
}

/** 查詢字串是否「看起來是注音」（含注音符號 ㄅ–ㄩ / ˉˊˇˋ˙）。 */
export function isZhuyinQuery(q: string): boolean {
  return /[ㄅ-ㄩ]/.test(q);
}

/** 查詢字串是否「看起來是純拼音」（僅 a–z，長度≥1）。 */
export function isPinyinQuery(q: string): boolean {
  return /^[a-z]+$/.test(q);
}
