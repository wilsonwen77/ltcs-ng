/** 藥品主檔 concept（以健保藥碼為主鍵；官方值只灌不捏造）。 */
export interface DrugConcept {
  /** 健保藥碼（23715 藥品代號）＝主鍵。 */
  nhiCode: string;
  nameZh: string;
  nameEn: string;
  ingredient: string;
  strengthValue: string;
  strengthUnit: string;
  /** 單方/複方。 */
  compound: string;
  /** 現行支付價（dedupe 到現行列後的值；字串保留官方原值）。 */
  nhiPrice: string;
  validFrom: string;
  validTo: string;
  vendor: string;
  manufacturer: string;
  doseForm: string;
  drugClass: string;
  classGroup: string;
  /** ATC 代碼（23715 自帶，官方值）。 */
  atc: string;
  payRuleChapter: string;
  payRulePdfUrl: string;
  /** 23715 藥品代碼超連結（FDA licId 連結）。 */
  fdaLink: string;
  /** 從 fdaLink 解析出的 FDA 數字 licId（非 9122 許可證字號；僅供對照線索）。 */
  fdaLicId: string;
  /** 本藥品代號在原始檔的歷史列數（支付價分段數），供稽核。 */
  priceHistoryRows: number;
  /** 9122 TFDA 補充（經 best-effort join 命中才有；對不到為 undefined，記殘留、不捏造）。 */
  tfda?: TfdaEnrichment;
}

/** 9122/9117/9120 的 TFDA 補充（以許可證字號為鍵，TFDA 各集間乾淨 join）。 */
export interface TfdaEnrichment {
  license: string;
  /** join 依據：'name-zh' | 'name-en'（best-effort，非官方鍵；licId≠許可證字號）。 */
  joinBasis: string;
  indication: string;
  dosage: string;
  controlLevel: string;
  barcode: string;
  /** 註銷狀態（保留；快選預設過濾未註銷）。 */
  revokeStatus: string;
  /** 9117/9120 連結（只存連結字串、不存檔本體）。對不到為空。 */
  leafletPdfUrl: string;
  outerboxPdfUrl: string;
  appearanceImageUrl: string;
  appearanceColor: string;
  appearanceShape: string;
  appearanceScoring: string;
}

/** ETL 輸出 manifest（版本化、可稽核、週更可重建）。 */
export interface DrugMasterManifest {
  etlVersion: string;
  /** CodeSystem 內容版號；與 IG 軟體版號分離。 */
  terminologyVersion: string;
  terminologySha256: string;
  /** CodeSystem-NHIDrugCode.populated.json 實際 bytes 的 SHA-256。 */
  codeSystemSha256: string;
  builtAt: string;
  sources: Array<{ dataset: string; url: string; rawRows: number; note?: string }>;
  nhiRawRows: number;
  nhiConcepts: number;
  /** master.ndjson 含目前有效列與已公告的未來生效列，避免週更間的日界空窗。 */
  masterRows?: number;
  nhiDedupedFrom: number;
  tfdaRows: number;
  tfdaActive: number;
  tfdaRevoked: number;
  joinHitByNameZh: number;
  joinHitByNameEn: number;
  joinHitTotal: number;
  joinHitRatePct: number;
  appearanceAttached: number;
  leafletAttached: number;
  residuals: string[];
}
