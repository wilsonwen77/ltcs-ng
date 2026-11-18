/**
 * 班級空間 ClassSpace（日照專屬，§1/§5 實爬）契約——機構層、純營運、無金額。
 * 日照排班的空間/座位管理。FHIR Location（type=class-space，座位容量以 extension 承載）。
 * 機構層租戶隔離＋Idempotency 重放＋完整內容指紋＋readback（鏡像 menu/activity，不涉病人範圍）。
 * 註：目錄採單 token `classspace`（避 duplicate-guard 對雙 token 目錄名誤觸）；對外路由為 /class-spaces。
 */
export const CLASS_SPACE_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsClassSpace';
export const CLASS_SPACE_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-class-space';
export const CLASS_SPACE_CODE = 'class-space';
export const CLASS_SPACE_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/class-space-idempotency';
export const CLASS_SPACE_EXT = {
  capacity: 'https://ltcs-ng.tw/fhir/StructureDefinition/class-space-capacity',
} as const;

export const CLASS_SPACE_NAME_MAX = 100;
export const CLASS_SPACE_CAPACITY_MAX = 1000;

/** POST /class-spaces：班級空間（名稱必填、座位容量選填）。 */
export interface SubmitClassSpaceBody {
  name?: unknown;
  capacity?: unknown;
}
