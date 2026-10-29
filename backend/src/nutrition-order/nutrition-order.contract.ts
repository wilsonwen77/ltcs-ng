/**
 * 飲食醫囑／菜單（NutritionOrder）子系統契約（MODULE-MATRIX 行 65，M 級）。
 *
 * 用途：住宿式機構對住民的每日飲食安排——餐型（普通/糖尿病/軟質/流質/低鹽/管灌…）。
 * 以標準 FHIR NutritionOrder 承載：patient=住民、status=active、oralDiet.type=餐型（硬擋白名單外）。
 * 病人隔離＋租戶＋Idempotency 重放。倉儲/庫存（InventoryItem）屬另一模組，不在此。
 */
export const NUTRITION_ORDER_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsNutritionOrder';

export const NUTRITION_ORDER_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/nutrition-order-idempotency';

/** 餐型 CodeSystem（oralDiet.type 綁定、硬擋白名單外）。 */
export const DIET_TYPE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-diet-type';

/** 常見長照餐型白名單（未知餐型硬擋）。 */
export const DIET_TYPES = [
  'regular', // 普通飲食
  'diabetic', // 糖尿病飲食
  'soft', // 軟質飲食
  'minced', // 細碎／剁碎
  'pureed', // 糊狀
  'liquid', // 流質
  'low-salt', // 低鹽
  'low-fat', // 低油
  'renal', // 腎臟（低蛋白/低鉀）
  'tube-feeding', // 管灌飲食
] as const;
export type DietType = (typeof DIET_TYPES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR NutritionOrder）。 */
export interface SubmitNutritionOrderBody {
  patientId?: unknown;
  /** 餐型：須為 DIET_TYPES 之一（硬擋）。 */
  dietType?: unknown;
  /** 醫囑生效時間 ISO8601（選填；省略＝伺服器當下）。 */
  dateTime?: unknown;
  /** 開立人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 備註（選填；如「少量多餐、忌花生」，經 write-pipeline 去識別）。 */
  note?: unknown;
}
