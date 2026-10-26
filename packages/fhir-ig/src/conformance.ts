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

/** ISO date (UTC day) used as the conformance resource `date`. */
export function igDate(): string {
  return new Date().toISOString().slice(0, 10);
}
