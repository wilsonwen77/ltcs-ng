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
const ORIG_LINE = "export const NO_FALLBACK = MOCK_MODE === 'false';";
const MUTATED_LINE = 'export const NO_FALLBACK = false; /* QF-08 MUTATION */';
const TARGET_SUITE = 'fail-closed.test.ts';
const ASSERTION_MARK = /AssertionError|expected|toBe|toThrow|rejects/i;
// 綁定「預期被 mutation 擊殺」的測試（Codex 退修 M-1）：NO_FALLBACK=false 應讓 PROD 禁退 mock 的
// fail-closed 守門測試失敗；用祖先/標題關鍵字鎖定，避免把無關失敗錯誤歸因為擊殺。
const EXPECTED_KILL = /fail-closed|禁退 mock|拋錯/;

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

/** 真斷言擊殺：目標測試檔內有 status=failed 且 failureMessages 帶明確斷言標記。 */
function isGenuineAssertionKill(report) {
  const suites = Array.isArray(report.testResults) ? report.testResults : [];
  for (const suite of suites) {
    const name = String(suite.name ?? '');
    if (!name.includes(TARGET_SUITE)) continue;
    const asserts = Array.isArray(suite.assertionResults) ? suite.assertionResults : [];
    for (const a of asserts) {
      if (a.status !== 'failed') continue;
      const msg = (a.failureMessages ?? []).join('\n');
      const titleCtx = [...(a.ancestorTitles ?? []), a.title ?? '', a.fullName ?? ''].join(' ');
      // 必須：有明確斷言標記 且 命中預期的 fail-closed 守門測試（非任一無關失敗）。
      if (ASSERTION_MARK.test(msg) && EXPECTED_KILL.test(titleCtx)) return true;
    }
  }
  return false;
}

const original = readFileSync(CONFIG, 'utf8');
if (!original.includes(ORIG_LINE)) {
  console.error('[mutation-proof] 找不到預期的 fail-closed 原始行，請確認 config.ts 未被改動。');
  process.exit(1);
}

let exitCode = 1;
try {
  // (A) 中性對照：未 mutation 必須乾淨綠。
  const base = runVitestJson('基線 / 中性對照，應 0 失敗');
  if (!base.ran) {
    console.error('[mutation-proof] ❌ 證明不成立：基線無法產生 JSON 報告（基礎設施問題），不等於守門有效。');
  } else if (!isCleanGreen(base.report)) {
    console.error(`[mutation-proof] ❌ 證明不成立：基線非乾淨綠（failed=${base.report.numFailedTests}, passed=${base.report.numPassedTests}）。`);
  } else {
    // (B) 注入破壞性 mutation，應因「明確斷言失敗」而被擊殺。
    writeFileSync(CONFIG, original.replace(ORIG_LINE, MUTATED_LINE), 'utf8');
    const mut = runVitestJson('已注入破壞性 mutation（NO_FALLBACK=false），應真斷言擊殺');
    writeFileSync(CONFIG, original, 'utf8'); // 還原後再做中性對照
    const killed = mut.ran && mut.report.numFailedTests > 0 && isGenuineAssertionKill(mut.report);

    // (C) 中性對照（Codex 最終驗證 FAIL#4-3）：注入「無害 mutation」（純註解，不改行為），
    //     測試應維持乾淨綠；若反而被擊殺，表示判定會錯殺＝永遠紅的假證明。
    writeFileSync(CONFIG, `${original}\n// neutral-mutation-control: 行為中性，不應觸發擊殺\n`, 'utf8');
    const neutral = runVitestJson('中性 mutation（純註解），應維持 0 失敗');
    const neutralClean = neutral.ran && isCleanGreen(neutral.report);

    if (!mut.ran) {
      console.error('[mutation-proof] ❌ 證明不成立：破壞性 mutation 後無法產生 JSON 報告（spawn/執行器失敗）。');
    } else if (!killed) {
      console.error(
        `\n[mutation-proof] ❌ 證明不成立：破壞性 mutation 未見目標測試的明確斷言失敗（failed=${mut.report.numFailedTests}）。`,
      );
    } else if (!neutral.ran || !neutralClean) {
      console.error(
        `\n[mutation-proof] ❌ 證明不成立：中性 mutation 不應被擊殺，卻出現失敗（failed=${neutral.report?.numFailedTests ?? 'n/a'}）＝判定會錯殺。`,
      );
    } else {
      console.log(
        `\n[mutation-proof] ✅ 證明成立：基線乾淨綠 + 破壞性 mutation 被 ${TARGET_SUITE} 明確斷言擊殺（failed=${mut.report.numFailedTests}）+ 中性 mutation 不被擊殺（failed=0）。守門 load-bearing、判定非永遠紅。`,
      );
      exitCode = 0;
    }
  }
} finally {
  writeFileSync(CONFIG, original, 'utf8');
  console.log('[mutation-proof] 已還原 config.ts 原檔。');
}
process.exit(exitCode);
