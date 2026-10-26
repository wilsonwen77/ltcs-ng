import { BadRequestException } from '@nestjs/common';
import { FhirResource } from '../tenant/tenant-authz.service';

/**
 * 🔴 紅線(控制中心)：統計報表(Measure/MeasureReport)為「純統計」，**不得含任何金額**
 * (請款/給付/申報屬 Batch7 紅線、待 Wilson)。通用寫入端點不知語意，可夾帶金額 → 本 guard 在寫入
 * 管線對報表型別強制「無金額」，命中 → BadRequestException(400, 穩定碼)。
 *
 * 偵測(Codex b9m3 M3 實證向量)：
 * - Money 資料型別：鍵以 `Money` 結尾(valueMoney…)、或物件帶 `currency`、或 system=ISO4217。
 * - 偽裝：Quantity 以貨幣碼為 unit/code(如 {value:1200, unit:"TWD"})。
 * 註：此為針對報表紅線的目標式 guard(非完整 FHIR 語意型別判定);完整型別驗證＝官方 validator(殘留)。
 */
const MONEY_REPORT_TYPES = new Set(['Measure', 'MeasureReport']);
const ISO4217_SYSTEM = 'urn:iso:std:iso:4217';
// 🔴 Major(Codex m3-conf2)：撤回「unit 形狀判貨幣」——Codex 證實形狀既漏($/NT$/usd)又誤殺臨床單位(MET)。
// 改以「Money 資料型別」定論信號攔截(valueMoney/Money.currency/ISO4217 system)——精準、不誤殺臨床 Quantity。
// ⚠️ 殘留(升級)：以「Quantity.unit 為自由文字貨幣」(如 {value,unit:'$'})偽裝之金額，語意不可由結構判定,
//    需貨幣 ValueSet(Lane-G)或官方 validator 判——同型別驅動線。

export const NO_MONEY_CODE = 'LTCS-REPORT-001-MONEY-NOT-ALLOWED';

export function assertReportNoMoney(resource: FhirResource): void {
  if (!resource || typeof resource !== 'object') return;

  const failFor = (rt: string, why: string): never => {
    throw new BadRequestException(`${NO_MONEY_CODE}: ${rt} 為純統計、不得含金額(${why});請款/給付屬紅線`);
  };

  // 對「以報表資源為根的子樹」掃金額。
  const scanMoney = (node: unknown, rt: string): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((n) => scanMoney(n, rt)); return; }
    const obj = node as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (k.endsWith('Money')) failFor(rt, `金額鍵 ${k}`); // valueMoney 等
      if (k === 'currency' && typeof v === 'string') failFor(rt, 'Money.currency');
      if (k === 'system' && v === ISO4217_SYSTEM) failFor(rt, 'ISO4217 貨幣 system');
      if (v && typeof v === 'object') scanMoney(v, rt);
    }
  };

  // 🔴 Major(Codex m3-final)：遞迴找「任一」報表資源(含 Bundle.entry.resource / contained 巢狀)，
  // 對其子樹強制無金額——杜絕以 Bundle/contained 外殼夾帶 MeasureReport.valueMoney 繞過。
  const findReports = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(findReports); return; }
    const obj = node as Record<string, unknown>;
    const rt = obj.resourceType;
    if (typeof rt === 'string' && MONEY_REPORT_TYPES.has(rt)) scanMoney(obj, rt);
    for (const v of Object.values(obj)) if (v && typeof v === 'object') findReports(v);
  };
  findReports(resource);
}
