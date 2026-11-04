/**
 * Conformance constants for the LTCS-NG vendor IG (P0 PoC).
 *
 * Baseline references (from SPEC-BASELINE.md §P0-1) — the versions the clinical
 * side binds to; this vendor IG itself is PoC-draft (status=draft, 0.1.0).
 */
export const IG = {
  canonicalBase: "https://fhir.ltcs-ng.tw",
  id: "tw.ltcs.ng",
  version: "0.1.0",
  fhirVersion: "4.0.1",
  status: "draft" as const,
  publisher: "LTCS-NG (vendor custom PoC)",
  /**
   * 發佈日（決定性）：綁 IG 版本的發佈日，正式改版時才手動 bump。
   * 不用 `new Date()`，避免每次重生成都蓋當天牆鐘日期，造成 147 檔只有 `date` 變動的假性 churn
   * （Wilson 2026-11-04 授權疏通根因）。需覆寫時用環境變數 `LTCS_IG_DATE=YYYY-MM-DD`。
   */
  releaseDate: "2026-10-31",
  /** Pinned upstream conformance baseline the clinical profiles align to. */
  baseline: {
    fhir: "4.0.1",
    twcore: "tw.gov.mohw.twcore#1.0.0",
    twltc: "tw.iii.ltc#1.1.0",
  },
} as const;

export function codeSystemUrl(table: string): string {
  return `${IG.canonicalBase}/CodeSystem/${table}`;
}

export function valueSetUrl(table: string): string {
  return `${IG.canonicalBase}/ValueSet/${table}`;
}

export function structureDefinitionUrl(name: string): string {
  return `${IG.canonicalBase}/StructureDefinition/${name}`;
}

/** Vendor-custom marker extension URL — stamped on every non-standard StructureDefinition. */
export const VENDOR_CUSTOM_EXT = `${IG.canonicalBase}/StructureDefinition/vendor-custom-flag`;

/**
 * 產生所有 conformance 資源 `date` 欄位用的日期（決定性）。
 * 預設回傳 `IG.releaseDate`；可用 `LTCS_IG_DATE=YYYY-MM-DD` 覆寫（正式改版時）。
 * 刻意不用 `new Date()`：重生成需具決定性，否則每天重跑都產生無意義的 date-only diff
 * （Wilson 2026-11-04 授權疏通：147 檔假性 dirty 的根因）。
 */
export function igDate(): string {
  return process.env.LTCS_IG_DATE ?? IG.releaseDate;
}
