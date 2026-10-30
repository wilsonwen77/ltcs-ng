/**
 * 菜單排程（FHIR Basic）子系統契約（機構伙食，M 級）。
 *
 * 用途：登記機構每日菜單——日期、餐別、菜色、適用飲食型態。住宿/日照機構伙食規劃與
 * 飲食醫囑（nutrition-order）配餐依據。機構層資源（非病人層）：租戶隔離、非病人隔離。
 * FHIR R4 無專屬菜單資源，採 Basic 承載（code 辨識，欄位走 canonical extension），
 * 比照 inventory 模組。租戶隔離（write-pipeline 蓋租戶標籤）＋Idempotency 重放＋readback。
 */
export const MENU_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMenu';

export const MENU_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/menu-idempotency';

/** 請求指紋 identifier system：綁定客戶端原始請求（prepare 去識別前）的雜湊，供同 key 重放比對。 */
export const MENU_REQUEST_FP_SYSTEM =
  'https://ltcs-ng.tw/fhir/menu-request-fingerprint';

export const MENU_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-menu';
export const MENU_CODE = 'menu-item';

/** Basic 無原生值欄位 → 菜單欄位以 extension 承載（本專案 canonical extension URL）。 */
export const MENU_EXT = {
  date: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-date',
  meal: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-meal',
  dish: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-dish',
  dietType: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-diet-type',
} as const;

/** 餐別白名單（硬擋白名單外）。 */
export const MENU_MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MenuMeal = (typeof MENU_MEALS)[number];

/** 飲食型態白名單（對齊 nutrition-order 餐型）。 */
export const MENU_DIET_TYPES = [
  'regular', // 普通
  'diabetic', // 糖尿病
  'soft', // 軟質
  'minced', // 細碎
  'pureed', // 糊狀
  'liquid', // 流質
  'low-salt', // 低鹽
  'low-fat', // 低油
  'renal', // 腎臟
] as const;
export type MenuDietType = (typeof MENU_DIET_TYPES)[number];

/** 菜色名稱長度上限。 */
export const MENU_DISH_MAX = 120;

/** POST body（便利欄位；伺服器映射為 FHIR Basic）。 */
export interface SubmitMenuBody {
  /** 日期 YYYY-MM-DD（必填，round-trip 驗證拒不存在日期）。 */
  date?: unknown;
  /** 餐別：須為 MENU_MEALS 之一（硬擋）。 */
  meal?: unknown;
  /** 菜色名稱（必填；經去識別）。 */
  dish?: unknown;
  /** 飲食型態：須為 MENU_DIET_TYPES 之一（硬擋）。 */
  dietType?: unknown;
}
