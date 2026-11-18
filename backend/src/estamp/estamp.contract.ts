/**
 * 電子章上傳 e-stamp（日照/機構報表用印，§1/§5 實爬）契約——機構層、純營運、無金額。
 * 🔴 只存「圖檔參照」：DocumentReference.content.attachment.url 指向既有 Binary/DocumentReference 參照；
 *    本模組不建立/不上傳/不外送實體檔二進位，僅登記印章的參照與標題。
 * 機構層租戶隔離＋Idempotency 重放＋完整內容指紋＋readback（鏡像 menu/activity，不涉病人範圍）。
 * 註：目錄採單 token `estamp`（避 duplicate-guard 誤觸）；對外路由為 /e-stamps。
 */
export const E_STAMP_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsEStamp';
export const E_STAMP_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-e-stamp';
export const E_STAMP_CODE = 'e-stamp';
export const E_STAMP_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/e-stamp-idempotency';

export const E_STAMP_TITLE_MAX = 100;
/** 🔴 圖檔參照只接受既有 Binary/DocumentReference 參照（非外部 URL、非 data:、非實體檔上傳）。 */
export const E_STAMP_IMAGE_REF_RE = /^(DocumentReference|Binary)\/[A-Za-z0-9\-.]{1,64}$/;

/** POST /e-stamps：電子章（標題必填、圖檔參照必填且須為 Binary/|DocumentReference/ 參照）。 */
export interface SubmitEStampBody {
  title?: unknown;
  imageRef?: unknown;
}
