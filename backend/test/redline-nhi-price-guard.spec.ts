import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * 🔴 紅線守衛（Wilson 2026-11-17 裁定 A）：
 *   藥品主檔官方健保藥價（nhi-price/nhiPrice）＋給付規定連結，只可作「臨床參考/藥事核對顯示」。
 *   **禁止任何請款/申報/計價路徑引用藥價去算帳或對外申報。**
 *   引用即視為紅線違規，本守衛 fail（穩定錯誤碼 LTCS-REDLINE-NHI-PRICE-IN-BILLING）。
 *
 * 這是預防性回歸閘：目前碼庫除 medication ETL 自身外零引用藥價（已實測）。
 * 守衛確保未來沒有人把藥價接進金流/申報路徑。
 */

const BILLING_DIRS = ['charge-item', 'charge-reference', 'claims'];
const PRICE_TOKENS = ['nhiPrice', 'nhi-price', 'nhi_price', 'payRulePdfUrl', 'nhi-pay-rule'];
const SRC_ROOT = join(__dirname, '..', 'src');
const REDLINE_CODE = 'LTCS-REDLINE-NHI-PRICE-IN-BILLING';

interface Violation { file: string; token: string; line: number; code: string }

/** 掃一段檔案內容找藥價 token（可餵真實檔或合成內容，供故意違規測試）。 */
export function scanForDrugPriceRefs(relPath: string, content: string): Violation[] {
  const out: Violation[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((ln, i) => {
    // 註解行豁免：僅記錄「不做/排除」的紅線說明不算違規（與既有 charge-reference 唯讀註解相容）。
    const isComment = /^\s*(\/\/|\*|\/\*)/.test(ln);
    for (const tok of PRICE_TOKENS) {
      if (ln.includes(tok) && !isComment) {
        out.push({ file: relPath, token: tok, line: i + 1, code: REDLINE_CODE });
      }
    }
  });
  return out;
}

function walk(dir: string, rel: string, acc: Array<{ rel: string; content: string }>): void {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const e of entries) {
    const full = join(dir, e);
    const r = `${rel}/${e}`;
    if (statSync(full).isDirectory()) walk(full, r, acc);
    else if (e.endsWith('.ts')) acc.push({ rel: r, content: readFileSync(full, 'utf8') });
  }
}

describe('🔴 紅線守衛：藥價不得進入請款/申報路徑（Wilson 2026-11-17 裁定 A）', () => {
  it('allow：請款/申報模組實際源碼零引用官方藥價 token（預防性回歸閘）', () => {
    const files: Array<{ rel: string; content: string }> = [];
    for (const d of BILLING_DIRS) walk(join(SRC_ROOT, d), `src/${d}`, files);
    const violations = files.flatMap((f) => scanForDrugPriceRefs(f.rel, f.content));
    expect(violations).toEqual([]);
  });

  it('🔴 故意違規被擋：請款路徑引用藥價算帳 → 守衛偵測並回穩定紅線碼', () => {
    const evil = 'export function charge(qty: number, concept: { nhiPrice: string }) {\n'
      + '  return qty * Number(concept.nhiPrice); // 拿藥價算帳＝紅線\n}';
    const violations = scanForDrugPriceRefs('src/charge-item/evil-billing.ts', evil);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0].code).toBe(REDLINE_CODE);
    expect(violations[0].token).toBe('nhiPrice');
    expect(violations[0].line).toBe(1);
  });

  it('陰性對照：請款模組不含藥價 token 的正常內容 → 不誤報', () => {
    const benign = 'export function estimate(cms: number, qty: number) {\n  return cms * qty;\n}';
    expect(scanForDrugPriceRefs('src/charge-item/ok.ts', benign)).toEqual([]);
  });

  it('陰性對照：註解裡寫「不引用藥價」的紅線說明 → 不算違規', () => {
    const commented = '// 本模組不得引用 nhiPrice 算帳（紅線）\nexport const x = 1;';
    expect(scanForDrugPriceRefs('src/charge-reference/note.ts', commented)).toEqual([]);
  });
});
