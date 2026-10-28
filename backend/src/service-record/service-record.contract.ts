/**
 * 服務紀錄／每日照護紀錄（Procedure，LtcsServiceRecord profile）子系統契約（MODULE-MATRIX 行 63，M 級）。
 *
 * 用途：機構對住民「服務執行留痕」——護理/照服員實際做了哪項照護活動。
 * 服務活動類別＝**營運型活動碼**（身體清潔/翻身/進食協助…），非政府**給付碼 A/BA/BB**
 * （給付碼屬獨立 L 級給付金流模組，見 SPEC-BASELINE v2.3）。
 * 同一活動同日可重複（翻身多次），故以 Idempotency-Key 做重放保護，非內容去重。
 */
export const SERVICE_RECORD_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsServiceRecord';

export const SERVICE_RECORD_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/service-record-idempotency';

/** 照護活動類別 CodeSystem（營運型；Procedure.code 綁定、硬擋白名單外）。 */
export const SERVICE_ACTIVITY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-service-activity';

/** 常見長照日常照護活動（白名單；未知類別硬擋）。 */
export const SERVICE_ACTIVITIES = [
  'bathing', // 身體清潔／洗澡
  'repositioning', // 翻身拍背
  'feeding', // 進食協助
  'toileting', // 如廁協助
  'medication-assist', // 服藥協助／提醒
  'vital-signs', // 生命徵象量測
  'rehab-assist', // 活動／復健協助
  'escort', // 陪同就醫／外出
  'companionship', // 陪伴
] as const;
export type ServiceActivity = (typeof SERVICE_ACTIVITIES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Procedure）。 */
export interface SubmitServiceRecordBody {
  patientId?: unknown;
  /** 活動類別：須為 SERVICE_ACTIVITIES 之一（硬擋）。 */
  activity?: unknown;
  /** 執行時間 ISO8601（選填；省略＝伺服器當下）。 */
  performedDateTime?: unknown;
  /** 執行人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 備註自由文字（選填；經 write-pipeline 去識別）。 */
  note?: unknown;
}
