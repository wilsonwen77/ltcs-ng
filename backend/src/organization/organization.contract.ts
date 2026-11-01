/**
 * 機構（Organization）子系統契約（M 級）。
 *
 * 範圍：建立代表「本機構」的 FHIR Organization 資料，供 PractitionerRole.organization（必填）綁定。
 * 架構說明：本系統授權**不靠** Organization 階層/compartment（見 tenant-authz.service 註解），
 * 授權仍以每筆資源的租戶安全標籤（write-pipeline 蓋）為唯一攔截點。此處 Organization 僅為
 * 「資料」而非授權邊界——新增它不改動 C-01 逐物件授權的北極星。
 *
 * 對齊既有設計 profile：docs/deid fhir-type-table.json 的 LtcsOrganization
 * （identifier min 1、name min 1/max 1、partOf 選填 → Organization）。
 */
export const ORGANIZATION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsOrganization';

/** Idempotency-Key 投影到的 identifier.system（重放只落一筆）。 */
export const ORGANIZATION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/organization-idempotency';

/** v2.4 機構服務類型資料軸；comprehensive 由兩個以上基礎類型推導。 */
export const FACILITY_SERVICE_TYPES = ['home', 'community', 'residential', 'comprehensive'] as const;
export type FacilityServiceType = (typeof FACILITY_SERVICE_TYPES)[number];
export const FACILITY_SERVICE_TYPE_EXTENSION =
  'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type';

/** POST body（便利欄位；伺服器映射為 FHIR Organization）。 */
export interface SubmitOrganizationBody {
  /** 機構名稱（必填；非個資，照原樣保存）。 */
  name?: unknown;
  /** 上層機構 Organization id（選填；用於機構分支/科室 partOf）。須為本租戶既有 Organization。 */
  partOfId?: unknown;
  /** v2.4 基礎服務類型；兩種以上會另加 comprehensive 標記。 */
  serviceTypes?: unknown;
}
