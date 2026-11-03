// 室內定位告警看板 mock（FHIR Flag shape）。backend 好了由 api/location.ts 換接真資料。
// 🔴 隱私：僅含事件碼＋嚴重度＋樓層/區域脈絡，不含任何原始座標（對齊看板北極星）。
const LOCATION_EVENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-location-event';
const FLAG_SEVERITY_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-severity';
const FLAG_DATA_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-data';

function flag(opts: {
  id: string; event: string; subject: string; severity: string; floor?: string; zone?: string; start: string; note?: string;
}): Record<string, unknown> {
  const ext: Array<{ url: string; valueString: string }> = [{ url: FLAG_SEVERITY_EXT, valueString: opts.severity }];
  const data: Record<string, string> = {};
  if (opts.floor) data.floor = opts.floor; // 🔴 僅樓層/區域脈絡，無座標
  if (opts.zone) data.zone = opts.zone;
  if (Object.keys(data).length) ext.push({ url: FLAG_DATA_EXT, valueString: JSON.stringify(data) });
  return {
    resourceType: 'Flag', id: opts.id, status: 'active',
    subject: { reference: opts.subject },
    period: { start: opts.start },
    code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: opts.event }] },
    extension: ext,
    ...(opts.note ? { note: [{ text: opts.note }] } : {}),
  };
}

export const LOCATION_BOARD_MOCK: Record<string, unknown>[] = [
  flag({ id: 'loc-demo-fall', event: 'fall-suspected', subject: 'Patient/pat-demo-1', severity: 'critical', floor: '3F', zone: 'A 區走廊', start: '2026-11-03T08:12:00Z', note: '感測器偵測疑似跌倒，請就近照服員確認' }),
  flag({ id: 'loc-demo-sos', event: 'sos', subject: 'Patient/pat-demo-2', severity: 'critical', floor: '2F', zone: 'B 區浴室', start: '2026-11-03T08:05:00Z', note: '住民按下求救鈴' }),
  flag({ id: 'loc-demo-geofence', event: 'geofence-exit', subject: 'Patient/pat-demo-3', severity: 'warning', floor: '1F', zone: '大門', start: '2026-11-03T07:50:00Z', note: '離開安全範圍（失智照護區）' }),
  flag({ id: 'loc-demo-dispatch', event: 'dispatch-available', subject: 'Practitioner/prac-demo-1', severity: 'info', floor: '3F', zone: 'A 區', start: '2026-11-03T08:10:00Z', note: '可即時調度支援' }),
];
