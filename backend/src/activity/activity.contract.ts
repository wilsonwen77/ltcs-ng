/**
 * 長照活動記錄骨架（純照護活動；非給付/非計價/非申報）。
 * 一筆 Observation 承載「活動生命週期」三階段(phase)：scheduled 排程 / checked-in 簽到 / outcome 成效。
 * 對齊既有 LtcsActivityRecord（Observation profile）；不覆寫看板契約、不與既有碼衝突。
 */
export const ACTIVITY_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsActivityRecord';
export const ACTIVITY_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-activity';
export const ACTIVITY_CODE = 'activity-record';
export const ACTIVITY_PHASE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-activity-phase';
export const ACTIVITY_PHASE_MARKER = 'activity-phase';
export const ACTIVITY_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/activity-idempotency';

/** 活動類型白名單（純照護/復能活動；🔴 不含任何計價/給付/申報項目）。 */
export const ACTIVITY_TYPES = [
  'physical-exercise', 'cognitive-training', 'social-group', 'music-therapy',
  'art-craft', 'horticulture', 'reminiscence', 'outdoor-walk',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/**
 * 活動生命週期階段：排程 / 簽到 / 成效記錄。
 * 🔴 phase 為「獨立階段標記」、非順序狀態機：三階段各自是一筆獨立 Observation（各自冪等鍵），
 *    不強制 scheduled→checked-in→outcome 順序、不跨筆校驗前置狀態。
 *    （如未來需嚴格狀態機，另以獨立 workflow 模組承載，非本記錄骨架職責。）
 */
export const ACTIVITY_PHASES = ['scheduled', 'checked-in', 'outcome'] as const;
export type ActivityPhase = (typeof ACTIVITY_PHASES)[number];

export interface SubmitActivityBody {
  patientId?: unknown;
  activityType?: unknown;
  phase?: unknown;
  recordedAt?: unknown;
  note?: unknown;
}
