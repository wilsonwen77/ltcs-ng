// QF-08 可重現實證：故意破壞 fail-closed 守門，證明測試會以「明確斷言失敗」擋下。
// 用法：node scripts/mutation-proof.mjs（或 npm run test:mutation-proof）
//
// 防假綠（Codex R2 M-4 + 控制中樞最終驗證 finding-3）：
//   (A) 中性對照：先跑未 mutation 的 vitest，必須「乾淨綠(0 失敗、>0 通過)」才繼續。
//   (B) 結構化擊殺判定：不看 exit code 字串、不看 "failed" 文字；改解析 vitest JSON 報告，
//       要求 mutation 後「我們的 fail-closed 測試」出現狀態 failed 且 failureMessages 帶
//       明確斷言標記（AssertionError / expected …），才算真擊殺。
//       → 執行器崩潰/spawn 失敗/無 JSON 報告一律判「不成立」，不得冒充擊殺。
// 流程：備份 config.ts → 基線跑(需乾淨綠) → 注入 mutation(NO_FALLBACK=false) → 再跑(需真斷言擊殺) →
//        無論成敗一律還原原檔。
// 退出碼：0 = 證明成立；1 = 證明不成立/失敗。
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');
const CONFIG = resolve(here, '../src/config.ts');
const FHIR = resolve(here, '../src/api/fhir.ts');
const ASSERTION_MARK = /AssertionError|expected|toBe|toThrow|rejects/i;

// 多個「故意破壞 → 必被明確斷言擊殺」的 case（Codex 退修 Major 3：去敏守衛也要有對題 mutation）。
//  每個 case 綁定自己的目標檔、原始片段、破壞後片段、預期擊殺的測試檔與標題關鍵字，
//  避免把無關失敗錯誤歸因為擊殺。
const CASES = [
  {
    name: 'fallback 守衛（NO_FALLBACK）',
    file: CONFIG,
    orig: "export const NO_FALLBACK = MOCK_MODE === 'false';",
    mutated: 'export const NO_FALLBACK = false; /* QF-08 MUTATION */',
    killSuite: 'fail-closed.test.ts',
    killTitle: /fail-closed|禁退 mock|拋錯/,
  },
  {
    // 整合 task1 去敏（分層）：把病患 id 語法守衛鬆成 catch-all → CJK/注入字元放行 → name-mask fail-closed deny 測試須擊殺。
    name: '病患 id 語法守衛（PATIENT_ID 正則）',
    file: FHIR,
    orig: 'pat-[A-Za-z0-9]{1,60}',
    mutated: '[^]*',
    killSuite: 'name-mask.test.ts',
    // 精確綁定 deny it.each 標題（只有 deny 測試含「fail-closed）」；describe 的「注入」字樣不算，避免誤算擊殺）。
    killTitle: /false（fail-closed）/,
  },
  {
    // F4 邊界：放寬 pat- 後綴長度上限 → pat-<61 位> 溢位值被放行 → name-mask 溢位 deny 測試須擊殺（證明 {1,60} 承重）。
    name: '病患 id 長度上限（PATIENT_ID pat- 後綴 {1,60}）',
    file: FHIR,
    orig: 'pat-[A-Za-z0-9]{1,60}',
    mutated: 'pat-[A-Za-z0-9]{1,200}',
    killSuite: 'name-mask.test.ts',
    killTitle: /false（fail-closed）/,
  },
];

/** 跑 vitest 並取結構化 JSON 報告。回傳 {ran, status, report}。 */
function runVitestJson(label) {
  console.log(`\n[mutation-proof] ---- 跑 vitest（${label}）----`);
  const outFile = join(tmpdir(), `vitest-mp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  const r = spawnSync('npx', ['vitest', 'run', '--reporter=json', '--outputFile', outFile], {
    cwd: ROOT,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (r.stdout) console.log(r.stdout.slice(-2000));
  if (r.stderr) console.log(r.stderr.slice(-2000));
  let report = null;
  try {
    report = JSON.parse(readFileSync(outFile, 'utf8'));
  } catch {
    report = null;
  }
  try {
    unlinkSync(outFile);
  } catch {
    /* ignore */
  }
  const ran = !r.error && typeof r.status === 'number' && report != null;
  if (!ran) {
    console.error(`[mutation-proof] ⚠ vitest 未能正常產生 JSON 報告（${label}）：`, r.error?.message ?? `status=${r.status}`);
  }
  return { ran, status: r.status, report };
}

/** 乾淨綠：0 失敗且 >0 通過。 */
function isCleanGreen(report) {
  return report.numFailedTests === 0 && report.numPassedTests > 0;
}

/** 真斷言擊殺：指定測試檔內有 status=failed 且 failureMessages 帶明確斷言標記、且命中預期標題。 */
function isGenuineAssertionKill(report, killSuite, killTitle) {
  const suites = Array.isArray(report.testResults) ? report.testResults : [];
  for (const suite of suites) {
    const name = String(suite.name ?? '');
    if (!name.includes(killSuite)) continue;
    const asserts = Array.isArray(suite.assertionResults) ? suite.assertionResults : [];
    for (const a of asserts) {
      if (a.status !== 'failed') continue;
      const msg = (a.failureMessages ?? []).join('\n');
      const titleCtx = [...(a.ancestorTitles ?? []), a.title ?? '', a.fullName ?? ''].join(' ');
      // 必須：有明確斷言標記 且 命中預期的守門測試（非任一無關失敗）。
      if (ASSERTION_MARK.test(msg) && killTitle.test(titleCtx)) return true;
    }
  }
  return false;
}

// 預讀各 case 原檔並驗證原始片段存在（fail-closed：找不到片段＝檔案已改動，不可冒充）。
const originals = new Map();
for (const c of CASES) {
  const content = readFileSync(c.file, 'utf8');
  if (!content.includes(c.orig)) {
    console.error(`[mutation-proof] 找不到 case「${c.name}」的原始片段，請確認 ${c.file} 未被改動。`);
    process.exit(1);
  }
  originals.set(c.file, content);
}

/** 還原所有 case 檔案到原始內容。 */
function restoreAll() {
  for (const [file, content] of originals) writeFileSync(file, content, 'utf8');
}

let exitCode = 1;
try {
  // (A) 基線：未 mutation 必須乾淨綠。
  const base = runVitestJson('基線 / 中性對照，應 0 失敗');
  if (!base.ran) {
    console.error('[mutation-proof] ❌ 證明不成立：基線無法產生 JSON 報告（基礎設施問題），不等於守門有效。');
  } else if (!isCleanGreen(base.report)) {
    console.error(`[mutation-proof] ❌ 證明不成立：基線非乾淨綠（failed=${base.report.numFailedTests}, passed=${base.report.numPassedTests}）。`);
  } else {
    // (B) 逐一注入破壞性 mutation，每個都必須被其目標測試「明確斷言失敗」擊殺。
    let allKilled = true;
    for (const c of CASES) {
      const content = originals.get(c.file);
      writeFileSync(c.file, content.replace(c.orig, c.mutated), 'utf8');
      const mut = runVitestJson(`已注入破壞性 mutation（${c.name}），應真斷言擊殺`);
      writeFileSync(c.file, content, 'utf8'); // 立即還原
      const killed = mut.ran && mut.report.numFailedTests > 0 && isGenuineAssertionKill(mut.report, c.killSuite, c.killTitle);
      if (!mut.ran) {
        console.error(`[mutation-proof] ❌ 證明不成立：case「${c.name}」mutation 後無法產生 JSON 報告（spawn/執行器失敗）。`);
        allKilled = false;
        break;
      }
      if (!killed) {
        console.error(
          `\n[mutation-proof] ❌ 證明不成立：case「${c.name}」未見 ${c.killSuite} 的明確斷言失敗（failed=${mut.report.numFailedTests}）。`,
        );
        allKilled = false;
        break;
      }
      console.log(`[mutation-proof] ✓ case「${c.name}」被 ${c.killSuite} 明確斷言擊殺（failed=${mut.report.numFailedTests}）。`);
    }

    // (C) 中性對照（Codex 最終驗證 FAIL#4-3）：注入「無害 mutation」（純註解，不改行為），
    //     測試應維持乾淨綠；若反而被擊殺，表示判定會錯殺＝永遠紅的假證明。
    const neutralBase = originals.get(CONFIG);
    writeFileSync(CONFIG, `${neutralBase}\n// neutral-mutation-control: 行為中性，不應觸發擊殺\n`, 'utf8');
    const neutral = runVitestJson('中性 mutation（純註解），應維持 0 失敗');
    writeFileSync(CONFIG, neutralBase, 'utf8');
    const neutralClean = neutral.ran && isCleanGreen(neutral.report);

    if (allKilled && neutral.ran && neutralClean) {
      console.log(
        `\n[mutation-proof] ✅ 證明成立：基線乾淨綠 + ${CASES.length} 個破壞性 mutation 皆被對應測試明確斷言擊殺 + 中性 mutation 不被擊殺（failed=0）。守門 load-bearing、判定非永遠紅。`,
      );
      exitCode = 0;
    } else if (allKilled && (!neutral.ran || !neutralClean)) {
      console.error(
        `\n[mutation-proof] ❌ 證明不成立：中性 mutation 不應被擊殺，卻出現失敗（failed=${neutral.report?.numFailedTests ?? 'n/a'}）＝判定會錯殺。`,
      );
    }
  }
} finally {
  restoreAll();
  console.log('[mutation-proof] 已還原所有 case 原檔。');
}
process.exit(exitCode);
