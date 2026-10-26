// 驗證 CodeSystem code 為「內容衍生」而非陣列序號：同 display 永遠同碼、重排不跑號。
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const a = JSON.parse(readFileSync('output/CodeSystem-Religion.json', 'utf8'));
const h = (t, d) => t + '-' + createHash('sha256').update(t + '|' + d).digest('hex').slice(0, 8);
let ok = true;
for (const c of a.concept) {
  if (!/\(/.test(c.display)) {
    const exp = h('Religion', c.display);
    if (exp !== c.code) { ok = false; console.log('MISMATCH', c.display, c.code, exp); }
  }
}
const hasOrdinal = a.concept.some((c) => /-\d\d$/.test(c.code));
console.log('穩定性(內容→固定碼,與順序無關):', ok ? 'PASS' : 'FAIL');
console.log('殘留序號碼(Table-01式):', hasOrdinal ? '仍有' : '無');
process.exitCode = ok && !hasOrdinal ? 0 : 1;
