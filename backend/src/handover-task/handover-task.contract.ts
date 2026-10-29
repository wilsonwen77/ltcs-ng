/**
 * 交班待辦（Task）子系統契約（MODULE-MATRIX 行 58「交班」的待辦半部，S/M 級）。
 *
 * 用途：換班時交出未完成事項（如「3 床傷口下班前換藥」），下一班可標完成/取消。
 * 以標準 FHIR Task 承載：for=個案、status 由護理人員推進（requested→completed/cancelled）、
 * priority=routine|urgent、description=待辦內容。病人隔離＋租戶＋Idempotency 重放。
 *
 * 與交班紀錄（Communication/handover）互補：Communication 記「本班狀況」，Task 記「待辦事項」。
 */
export const HANDOVER_TASK_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsHandoverTask';

export const HANDOVER_TASK_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/handover-task-idempotency';

/** 待辦狀態（FHIR Task.status 子集）。建立時固定 requested；之後可推進。 */
export const TASK_STATUSES = ['requested', 'in-progress', 'completed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** 建立時可指定的推進目標（不含 requested；requested 為建立初始狀態）。 */
export const TASK_UPDATE_STATUSES = ['in-progress', 'completed', 'cancelled'] as const;
export type TaskUpdateStatus = (typeof TASK_UPDATE_STATUSES)[number];

export const TASK_PRIORITIES = ['routine', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** POST body（建立待辦；伺服器映射為 FHIR Task，status 固定 requested）。 */
export interface SubmitTaskBody {
  patientId?: unknown;
  /** 待辦內容自由文字（必填；經 write-pipeline 去識別）。 */
  description?: unknown;
  /** 優先度（選填；預設 routine）。 */
  priority?: unknown;
  /** 建立人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
}

/** PATCH/POST status body（推進待辦狀態）。 */
export interface UpdateTaskStatusBody {
  /** 目標狀態：in-progress | completed | cancelled（硬擋其他）。 */
  status?: unknown;
}
