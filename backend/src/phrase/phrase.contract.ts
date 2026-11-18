/**
 * 片語庫（Phrase / 照管家片語管理）子系統契約。
 *
 * 來源：照管家真系統 `GroupPhrase.html`（設定→片語管理，實爬見
 * `docs/research/REAL-SYSTEM-PARITY-dayCare-20261118.md §7.4`）。片語＝標題＋內容＋建立日期，
 * 集團共用、可大量套用到服務紀錄／照顧計畫（掛點＝服務紀錄／B 表／照顧目標／評值）。
 *
 * 以標準 FHIR `Basic` 承載（LtcsPhrase profile；Basic 為 FHIR 對「無專屬資源的概念」的通用載體）：
 *   code.coding   = 片語分類（11 類白名單，見 PHRASE_CATEGORIES；以 code 搜尋參數可過濾）
 *   extension[title]   = 標題（必填；經 write-pipeline 去識別）
 *   extension[content] = 內容（必填；經 write-pipeline 去識別）
 *   created       = 建立日期
 * 多租戶逐筆隔離（以呼叫者租戶蓋章、enforce(ctx.tenant)；leaky→403）＋內容指紋冪等＋readback。
 * 鏡像既有 complaint／announcement 骨架，不覆寫既有契約。
 *
 * 🔴 本輪只建模組結構＋分類＋CRUD：不臆造任何片語「文字內容」。真系統片語文字若要匯入＝另標「待爬」
 *    （需 Wilson 先登出 esis App 讓後台 session 不被搶、再派子代理續爬 GroupPhrase 內頁）。
 * 🔴 紅線：純院內片語範本，無金額／金流；真人資料全程以測試假資料驗證。
 */
export const PHRASE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsPhrase';

export const PHRASE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/phrase-idempotency';

/** 片語分類碼系統（標在 Basic.code.coding；供 readback 與列表辨識此 Basic 為片語）。 */
export const PHRASE_CATEGORY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltcs-phrase-category';

/**
 * 片語 11 分類白名單（實爬 esis GroupPhrase，§7.4）。強制 enum：建立時分類不在此清單→400。
 * 碼＝穩定 ASCII 鍵；中文標籤見 PHRASE_CATEGORY_LABELS（僅文件用途，不臆造片語內容）。
 */
export const PHRASE_CATEGORIES = [
  'work-log',             // 工作日誌
  'physiological',        // 個案生理狀況
  'psychological',        // 個案心理狀況
  'internal-support',     // 內部(家庭)支持系統
  'external-support',     // 外部(社區資源)支持系統
  'problem-definition',   // 個案照顧服務問題界定
  'case-change',          // 個案異動
  'case-closure',         // 結案處置說明
  'care-goal',            // 照顧目標
  'care-plan-execution',  // 照護服務執行計劃
  'evaluation',           // 評值
] as const;
export type PhraseCategory = (typeof PHRASE_CATEGORIES)[number];

/** 分類碼→中文標籤（實爬對照，文件／前端顯示用；不含任何真系統片語文字）。 */
export const PHRASE_CATEGORY_LABELS: Readonly<Record<PhraseCategory, string>> = {
  'work-log': '工作日誌',
  physiological: '個案生理狀況',
  psychological: '個案心理狀況',
  'internal-support': '內部(家庭)支持系統',
  'external-support': '外部(社區資源)支持系統',
  'problem-definition': '個案照顧服務問題界定',
  'case-change': '個案異動',
  'case-closure': '結案處置說明',
  'care-goal': '照顧目標',
  'care-plan-execution': '照護服務執行計劃',
  evaluation: '評值',
};

/** 標題擴充欄位 url（Basic 無原生 title；以 extension.valueString 承載）。 */
export const PHRASE_TITLE_EXT =
  'https://fhir.ltcs-ng.tw/StructureDefinition/phrase-title';

/** 內容擴充欄位 url（Basic 無原生 content；以 extension.valueString 承載）。 */
export const PHRASE_CONTENT_EXT =
  'https://fhir.ltcs-ng.tw/StructureDefinition/phrase-content';

/** POST body（建立片語；伺服器映射為 FHIR Basic）。 */
export interface SubmitPhraseBody {
  /** 片語分類：11 類之一（白名單外→400）。 */
  category?: unknown;
  /** 標題（必填；經 write-pipeline 去識別）。 */
  title?: unknown;
  /** 內容（必填；經 write-pipeline 去識別）。 */
  content?: unknown;
}

/** POST :id body（更新片語標題／內容；分類不可改）。 */
export interface UpdatePhraseBody {
  /** 新標題（選填；至少 title/content 其一）。 */
  title?: unknown;
  /** 新內容（選填；至少 title/content 其一）。 */
  content?: unknown;
}
