// 健康報告趨勢圖 mock 資料（對齊 G 的 LtcsDiagnosticObservation profile）。
// 🔴 僅示範臨床量測；無真名/敏感個資。effectiveDateTime=yyyy-mm-dd；valueQuantity.system=UCUM。
// backend 好了後由 api/healthReport.ts 換接真資料，本檔僅 DEV/mock 用。
import type { DiagnosticObservation } from '../api/healthReport';

const UCUM = 'http://unitsofmeasure.org';
const LOINC = 'http://loinc.org';

// 空腹血糖（mg/dL，參考 70–99）、收縮壓（mmHg，90–120）、體重（kg，無參考範圍）跨 5 期。
export const HEALTH_REPORT_MOCK: DiagnosticObservation[] = [
  // 空腹血糖 fasting glucose（含兩個超出上界點，呈惡化後回穩）
  obs('1558-6', '空腹血糖', '2026-06-01', 96, 'mg/dL', 'mg/dL', 70, 99),
  obs('1558-6', '空腹血糖', '2026-07-01', 105, 'mg/dL', 'mg/dL', 70, 99),
  obs('1558-6', '空腹血糖', '2026-08-01', 118, 'mg/dL', 'mg/dL', 70, 99),
  obs('1558-6', '空腹血糖', '2026-09-01', 101, 'mg/dL', 'mg/dL', 70, 99),
  obs('1558-6', '空腹血糖', '2026-10-01', 94, 'mg/dL', 'mg/dL', 70, 99),
  // 收縮壓 systolic BP
  obs('8480-6', '收縮壓', '2026-06-01', 128, 'mmHg', 'mm[Hg]', 90, 120),
  obs('8480-6', '收縮壓', '2026-07-01', 134, 'mmHg', 'mm[Hg]', 90, 120),
  obs('8480-6', '收縮壓', '2026-08-01', 122, 'mmHg', 'mm[Hg]', 90, 120),
  obs('8480-6', '收縮壓', '2026-09-01', 118, 'mmHg', 'mm[Hg]', 90, 120),
  obs('8480-6', '收縮壓', '2026-10-01', 116, 'mmHg', 'mm[Hg]', 90, 120),
  // 體重 body weight（無 referenceRange）
  obsNoRange('29463-7', '體重', '2026-06-01', 58.2, 'kg', 'kg'),
  obsNoRange('29463-7', '體重', '2026-08-01', 57.1, 'kg', 'kg'),
  obsNoRange('29463-7', '體重', '2026-10-01', 56.4, 'kg', 'kg'),
];

function obs(
  code: string, display: string, date: string, value: number, unit: string, ucumCode: string,
  low: number, high: number,
): DiagnosticObservation {
  return {
    status: 'final',
    code: { system: LOINC, code, display },
    effective: date,
    valueQuantity: { value, unit, system: UCUM, code: ucumCode },
    referenceRange: { low: { value: low, unit, system: UCUM, code: ucumCode }, high: { value: high, unit, system: UCUM, code: ucumCode } },
  };
}
function obsNoRange(
  code: string, display: string, date: string, value: number, unit: string, ucumCode: string,
): DiagnosticObservation {
  return {
    status: 'final',
    code: { system: LOINC, code, display },
    effective: date,
    valueQuantity: { value, unit, system: UCUM, code: ucumCode },
  };
}
