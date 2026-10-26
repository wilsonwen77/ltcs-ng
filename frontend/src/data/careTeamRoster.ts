// 照護團隊可指派人員名冊（去敏鐵規）。
// 🔴 人員一律以「後端提供的 opaque 代號(英碼)」呈現，絕不由真名推導、不含真名。
// PoC：後端 roster 端點未定前以此固定清單代替；真實整合時改由後端 GET（代號由後端發）。
export interface RosterMember {
  id: string; // opaque 人員 id（[A-Za-z0-9_-]）
  alias: string; // 顯示用英碼（非真名）
  roleLabel: string; // UI 角色標籤（非授權）
}

export const CARE_TEAM_ROSTER: RosterMember[] = [
  { id: 'prac-7f3a', alias: 'CG-7F3A', roleLabel: '照服員' },
  { id: 'prac-22b9', alias: 'CM-22B9', roleLabel: '個管師' },
  { id: 'prac-91de', alias: 'RN-91DE', roleLabel: '護理師' },
  { id: 'prac-4c08', alias: 'PT-4C08', roleLabel: '物理治療師' },
  { id: 'prac-6a15', alias: 'SW-6A15', roleLabel: '社工' },
];

const ROSTER_IDS = new Set(CARE_TEAM_ROSTER.map((m) => m.id));
export function isRosterMember(id: string): boolean {
  return ROSTER_IDS.has(id);
}
// 🔴 去敏：roster id 獨立「opaque 格式」守衛＝prac-<hex>，與成員白名單分離。
//    供測試獨立驗證「roster id 不含真名成分」，不以 CARE_TEAM_ROSTER 自證（Codex Minor）。
const ROSTER_ID_SHAPE = /^prac-[0-9a-f]{4,32}$/;
export function isOpaqueRosterId(id: unknown): id is string {
  return typeof id === 'string' && ROSTER_ID_SHAPE.test(id);
}
export function rosterAlias(id: string): string {
  return CARE_TEAM_ROSTER.find((m) => m.id === id)?.alias ?? '—';
}
