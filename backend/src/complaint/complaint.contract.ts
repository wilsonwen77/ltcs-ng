/**
 * 申訴（Complaint）子系統契約（長照機構申訴受理→處理→回覆）。
 *
 * 以標準 FHIR Task 承載（LtcsComplaint profile）：for=個案、Task.code 帶申訴專屬碼、
 * description=申訴內容、status 推進受理流程、note=處理回覆。病人隔離＋租戶＋內容指紋冪等。
 * 鏡像既有 handover-task（Task 狀態機）＋device（content-fingerprint 冪等）範式，不覆寫既有契約。
 *
 * 狀態機（Task.status 皆 FHIR-valid；語意對照）：
 *   received（受理，建立初始）→ in-progress（處理中）→ completed（已解決/回覆）| cancelled（結案/不受理）
 * 轉移規則（controller enforce；非法轉移→400）：
 *   received    → in-progress | cancelled
 *   in-progress → completed   | cancelled
 *   completed / cancelled     → 終態（不可再推進）
 */
export const COMPLAINT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsComplaint';

export const COMPLAINT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/complaint-idempotency';

/** 申訴專屬碼（標在 Task.code，供 readback 與看板辨識此 Task 為申訴）。 */
export const COMPLAINT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltcs-complaint';
export const COMPLAINT_CODE = 'complaint-case';

/** 申訴狀態（FHIR Task.status 子集）。建立時固定 received。 */
export const COMPLAINT_STATUSES = ['received', 'in-progress', 'completed', 'cancelled'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

/** 建立時可推進的目標狀態（不含 received＝初始）。 */
export const COMPLAINT_UPDATE_STATUSES = ['in-progress', 'completed', 'cancelled'] as const;
export type ComplaintUpdateStatus = (typeof COMPLAINT_UPDATE_STATUSES)[number];

/**
 * 合法狀態轉移表（from → 允許的 to 集合）。終態（completed/cancelled）映射空集合＝不可再推進。
 * controller 以此 enforce；任何不在集合中的目標→400（非法轉移）。
 */
export const COMPLAINT_TRANSITIONS: Readonly<Record<ComplaintStatus, readonly ComplaintUpdateStatus[]>> = {
  received: ['in-progress', 'cancelled'],
  'in-progress': ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** POST body（受理申訴；伺服器映射為 FHIR Task，status 固定 received）。 */
export interface SubmitComplaintBody {
  patientId?: unknown;
  /** 申訴內容自由文字（必填；經 write-pipeline 去識別）。 */
  description?: unknown;
  /** 受理人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
}

/** POST :id/status body（推進申訴狀態，可附回覆）。 */
export interface UpdateComplaintStatusBody {
  /** 目標狀態：in-progress | completed | cancelled（硬擋其他）。 */
  status?: unknown;
  /** 處理回覆/結案說明自由文字（選填；經 write-pipeline 去識別存 Task.note）。 */
  resolution?: unknown;
}
