// 喘息服務紀錄 mock（FHIR Observation shape）。backend 好了由 api/respite.ts 換接真資料。
// 🔴 僅示範服務型態＋時段＋戶外延伸旗標；不含給付碼/金額/額度/部分負擔（紅線）。
const RESPITE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-respite';
const RESPITE_CODE = 'respite-service-record';
const SERVICE_SETTING_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/RespiteServiceSetting';
const OUTDOOR_EXTENSION_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-respite-outdoor-extension';

function obs(opts: { id: string; setting: string; start: string; end: string; outdoor?: boolean; note?: string }): Record<string, unknown> {
  return {
    resourceType: 'Observation',
    id: opts.id,
    status: 'final',
    code: { coding: [{ system: RESPITE_CODE_SYSTEM, code: RESPITE_CODE }], text: '喘息服務' },
    effectivePeriod: { start: opts.start, end: opts.end },
    component: [{ code: { coding: [{ system: SERVICE_SETTING_SYSTEM, code: opts.setting }] }, valueString: opts.setting }],
    ...(opts.outdoor ? { extension: [{ url: OUTDOOR_EXTENSION_URL, valueBoolean: true }] } : {}),
    ...(opts.note ? { note: [{ text: opts.note }] } : {}),
  };
}

export const RESPITE_MOCK: Record<string, unknown>[] = [
  obs({ id: 'resp-demo-home', setting: 'home', start: '2026-11-02T09:00:00Z', end: '2026-11-02T13:00:00Z', outdoor: true, note: '居家喘息並延伸至社區公園散步（長照3.0 戶外延伸）' }),
  obs({ id: 'resp-demo-daycare', setting: 'day-care', start: '2026-10-30T08:30:00Z', end: '2026-10-30T16:30:00Z', note: '日間照顧據點全日喘息' }),
  obs({ id: 'resp-demo-residential', setting: 'residential', start: '2026-10-25T10:00:00Z', end: '2026-10-28T10:00:00Z', note: '短期住宿喘息三日' }),
];
