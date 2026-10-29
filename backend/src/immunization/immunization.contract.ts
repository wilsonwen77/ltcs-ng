/**
 * 疫苗接種（Immunization）子系統契約（住民健康管理，M 級）。
 *
 * 用途：記錄住民疫苗接種（流感、COVID-19、肺炎鏈球菌等），供機構疫苗覆蓋率與通報。
 * 以標準 FHIR Immunization 承載：patient=住民、status=completed|not-done、
 * vaccineCode.text=疫苗名稱（自由文字，經去識別）、occurrenceDateTime=接種時間、
 * lotNumber（選填）。not-done 需附原因。病人隔離＋租戶＋Idempotency 重放。
 */
export const IMMUNIZATION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsImmunization';

export const IMMUNIZATION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/immunization-idempotency';

/** 接種狀態白名單（Immunization.status 子集）。 */
export const IMMUNIZATION_STATUSES = ['completed', 'not-done'] as const;
export type ImmunizationStatus = (typeof IMMUNIZATION_STATUSES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Immunization）。 */
export interface SubmitImmunizationBody {
  patientId?: unknown;
  /** 疫苗名稱（必填；經 write-pipeline 去識別）。 */
  vaccine?: unknown;
  /** 狀態（選填；預設 completed）。not-done 需附 notDoneReason。 */
  status?: unknown;
  /** 接種時間 ISO8601（選填；省略＝伺服器當下）。 */
  occurrenceDateTime?: unknown;
  /** 批號（選填）。 */
  lotNumber?: unknown;
  /** 未接種原因（status=not-done 時必填）。 */
  notDoneReason?: unknown;
  /** 接種人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
}
