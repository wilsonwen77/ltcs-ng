/**
 * 倉儲庫存品項（FHIR Basic）子系統契約（機構後勤，M 級）。
 *
 * 用途：登記機構庫存品項——品名、類別、數量、單位、到期日。住宿/日照機構被服、
 * 食材、耗材、清潔用品等庫存管理與效期控管。機構層資源（非病人層）：租戶隔離、非病人隔離。
 * FHIR R4 無 InventoryItem（R5 才有），採 **Basic** 承載（code 辨識品項類型，欄位走 extension）。
 * 租戶隔離（write-pipeline 蓋租戶標籤）＋Idempotency-Key 重放＋readback。
 */
export const INVENTORY_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsInventoryItem';

export const INVENTORY_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/inventory-idempotency';

/** 請求指紋 identifier system：綁定客戶端原始請求（prepare 去識別前）的雜湊，供同 key 重放比對。 */
export const INVENTORY_REQUEST_FP_SYSTEM =
  'https://ltcs-ng.tw/fhir/inventory-request-fingerprint';

export const INVENTORY_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-inventory';
export const INVENTORY_CODE = 'inventory-item';

/** Basic 無原生值欄位 → 品項欄位以 extension 承載（本專案 canonical extension URL）。 */
export const INVENTORY_EXT = {
  name: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-name',
  category: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-category',
  quantity: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-quantity',
  unit: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-unit',
  expiry: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-expiry',
} as const;

/** 品項類別白名單（硬擋白名單外）。 */
export const INVENTORY_CATEGORIES = [
  'medical-supply', // 藥品耗材（非管制；管制藥另模組）
  'linen', // 被服
  'food', // 食材
  'cleaning', // 清潔用品
  'other', // 其他
] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

/** 數量上限（整數，防誤填）。 */
export const INVENTORY_QTY_MAX = 1_000_000;
/** 品名/單位長度上限。 */
export const INVENTORY_NAME_MAX = 120;
export const INVENTORY_UNIT_MAX = 32;

// ---- 庫存進出異動（append-only 流水帳；落版門檻「庫存異動」）----
// 設計：每筆進/出各記一筆 Basic（不直接改品項數量），現有庫存＝品項底數 quantity + Σ(異動 delta)。
// 可稽核、不覆蓋、避免遺失歷史；機構層、無金流紅線。
export const INVENTORY_MOVEMENT_CODE = 'inventory-movement';
export const INVENTORY_MOVEMENT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/inventory-movement-idempotency';
export const INVENTORY_MOVEMENT_REQUEST_FP_SYSTEM =
  'https://ltcs-ng.tw/fhir/inventory-movement-request-fingerprint';

/** 異動類型白名單。in=進貨/補充、out=領用/消耗、adjust=盤點調整（delta 可正可負）。 */
export const INVENTORY_MOVEMENT_TYPES = ['in', 'out', 'adjust'] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number];

/** 異動欄位 extension（Basic 無原生值欄位）。 */
export const INVENTORY_MOVEMENT_EXT = {
  item: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-movement-item',
  type: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-movement-type',
  delta: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-movement-delta',
  reason: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-movement-reason',
} as const;

/** 單筆異動量上限（絕對值；整數、防誤填）。 */
export const INVENTORY_MOVEMENT_QTY_MAX = 1_000_000;
export const INVENTORY_MOVEMENT_REASON_MAX = 200;

/** POST /inventory-items/:id/movements body。 */
export interface SubmitInventoryMovementBody {
  /** 異動類型：in/out/adjust（硬擋）。 */
  type?: unknown;
  /**
   * 異動量：正整數 1–上限（in/out 用），代表「進多少/出多少」；伺服器依 type 換算 delta
   * （in→+quantity、out→−quantity）。adjust 則改用 delta 欄位（可正可負）。
   */
  quantity?: unknown;
  /** 盤點調整用的有號增減（adjust 時必填，可正可負、非 0）。in/out 時忽略。 */
  delta?: unknown;
  /** 原因備註（選填；經去識別）。 */
  reason?: unknown;
}

/** POST body（便利欄位；伺服器映射為 FHIR Basic）。 */
export interface SubmitInventoryBody {
  /** 品名（必填；經去識別）。 */
  name?: unknown;
  /** 類別：須為 INVENTORY_CATEGORIES 之一（硬擋）。 */
  category?: unknown;
  /** 數量：整數 0–INVENTORY_QTY_MAX（硬擋）。 */
  quantity?: unknown;
  /** 單位（必填；如 "件"/"包"/"公斤"）。 */
  unit?: unknown;
  /** 到期日 YYYY-MM-DD（選填）。 */
  expiry?: unknown;
}
