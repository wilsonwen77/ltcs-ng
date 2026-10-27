/**
 * Structural SMOKE-TEST validator for the LTCS-NG vendor IG artifacts.
 *
 * ⚠️ POSITIONING / 誠實定位 (QF-08/QF-09 — 控制中樞 2026-10-23 裁定):
 *   This is a **structural smoke-test**, NOT a complete FHIR conformance validator.
 *   It catches OBVIOUS structural gaps (resourceType, selected required/1..1 and 1..*
 *   elements, value-set-bound enums, canonical-URL consistency, count==concept.length
 *   (only when content=complete; fragment/not-present have no count), code uniqueness,
 *   code-stability, CS<->VS pairing (incl. multi-coding VS exact/no-duplicate systems), and the CapabilityStatement cpb-*
 *   invariants it explicitly encodes). It does NOT, and does not claim to, enumerate
 *   the full R4 cardinality/constraint set — hand-coding every field is whack-a-mole
 *   (Codex: 「同根」漏洞必然還有), so we deliberately STOP at smoke-test depth.
 *
 *   COMPLETE conformance validation = the official HL7 `validator_cli.jar` (profile +
 *   terminology against R4 + twcore + tw.iii.ltc), which needs `java` — NOT installed
 *   on this host (pending Lane-I's container image; Wilson approved the java image). That full layer is a
 *   RESIDUAL, tracked in VERIFY.md and conformance-baseline.json. A green here means
 *   "no obvious structural break", NEVER "passes the official IG".
 *
 * Checks every file under output/ (CodeSystem-*, ValueSet-*) and
 * structuredefinitions/ (StructureDefinition-*). Writes output/validation-report.json.
 *
 * Usage:
 *   tsx src/validate.ts            # validate real artifacts; exit 1 on any error
 *   tsx src/validate.ts --selftest # run intentional-violation self-tests (QF 故意違規被擋)
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, basename } from "node:path";
import { IG } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const outDir = resolve(pkgRoot, "output");
const sdDir = resolve(pkgRoot, "structuredefinitions");

const CANONICAL = IG.canonicalBase;

/** Stable error codes so an intentional violation is blocked with a known code (QF-08). */
export type IssueCode =
  | "RESOURCE_TYPE_MISMATCH"
  | "MISSING_REQUIRED_FIELD"
  | "INVALID_CODED_VALUE"
  | "CANONICAL_URL_MISMATCH"
  | "ID_MISMATCH"
  | "COUNT_MISMATCH"
  | "EMPTY_CONCEPT_FIELD"
  | "DUPLICATE_CODE"
  | "ORDINAL_CODE_RESIDUAL"
  | "VS_SYSTEM_MISMATCH"
  | "VS_VERSION_MISMATCH"
  | "INVALID_DATE"
  | "PAIRING_MISSING"
  | "SD_INVALID_KIND"
  | "SD_MISSING_VENDOR_FLAG"
  | "SD_DIFFERENTIAL_MALFORMED"
  | "CPB1_NO_INTERACTION_MODE"
  | "CPB2_NO_DESC_SW_IMPL"
  | "CPB15_CAPABILITY_SOFTWARE"
  | "CPB9_RESOURCE_DUP"
  | "SP_NAME_DUP_IN_RESOURCE"
  | "DEPENDENCY_UNRESOLVED";

export interface Issue {
  code: IssueCode;
  file: string;
  detail: string;
}

// FHIR R4 value-set-bound enums we can check offline.
const CS_STATUS = new Set(["draft", "active", "retired", "unknown"]);
const CS_CONTENT = new Set(["not-present", "example", "fragment", "complete", "supplement"]);
const SD_KIND = new Set(["primitive-type", "complex-type", "resource", "logical"]);
const SD_DERIVATION = new Set(["specialization", "constraint"]);

/** Precise allowlist of external (R4) CodeSystems a ValueSet may compose from (status subsets). */
const ALLOWED_EXTERNAL_VS_SYSTEMS = new Set<string>([
  "http://hl7.org/fhir/request-status",
  "http://hl7.org/fhir/care-plan-activity-status",
  "http://hl7.org/fhir/task-status",
  "http://hl7.org/fhir/goal-status",
  "http://hl7.org/fhir/care-team-status",
  "http://hl7.org/fhir/slotstatus",
  "http://hl7.org/fhir/appointmentstatus",
  "http://hl7.org/fhir/event-status",
  // P1 藥品：MedicationCode VS 多重編碼 compose 的國際標準藥品 system(官方碼待 ETL/對應，不捏造)。
  "http://www.whocc.no/atc",
  "http://www.nlm.nih.gov/research/umls/rxnorm",
]);
/** VS that compose MULTIPLE differently-named vendor CodeSystems (not the 1:1 same-name rule). */
const MULTI_CODING_VS = new Set<string>(["MedicationCode"]);
/** Exact expected compose systems for each multi-coding VS (catch missing/extra/typo). */
const MULTI_CODING_VS_SYSTEMS: Record<string, string[]> = {
  MedicationCode: [
    `${CANONICAL}/CodeSystem/NHIDrugCode`,
    `${CANONICAL}/CodeSystem/TFDALicense`,
    "http://www.whocc.no/atc",
    "http://www.nlm.nih.gov/research/umls/rxnorm",
  ],
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ORDINAL_SUFFIX = /-\d\d$/; // array-ordinal residual like "Table-01"

function req(obj: Record<string, unknown>, field: string, file: string, issues: Issue[]): void {
  const v = obj[field];
  if (v === undefined || v === null || v === "") {
    issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: `missing required field: ${field}` });
  }
}

/** Required AND non-empty — rejects undefined/null/"" and empty arrays (for 1..* elements). */
function reqNonEmpty(obj: Record<string, unknown>, field: string, file: string, issues: Issue[]): void {
  const v = obj[field];
  if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) {
    issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: `missing/empty required field: ${field}` });
  }
}

export function validateCodeSystem(cs: Record<string, any>, file: string): Issue[] {
  const issues: Issue[] = [];
  if (cs.resourceType !== "CodeSystem") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${cs.resourceType}` });
    return issues;
  }
  for (const f of ["id", "url", "version", "name", "status", "content", "date", "publisher"]) {
    req(cs, f, file, issues);
  }
  if (cs.status && !CS_STATUS.has(cs.status)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `status=${cs.status} not in CodeSystem.status VS` });
  }
  if (cs.content && !CS_CONTENT.has(cs.content)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `content=${cs.content} not in CodeSystem.content VS` });
  }
  if (cs.date && !ISO_DATE.test(cs.date)) {
    issues.push({ code: "INVALID_DATE", file, detail: `date=${cs.date} not YYYY-MM-DD` });
  }
  if (cs.name && cs.url !== `${CANONICAL}/CodeSystem/${cs.name}`) {
    issues.push({ code: "CANONICAL_URL_MISMATCH", file, detail: `url=${cs.url} expected ${CANONICAL}/CodeSystem/${cs.name}` });
  }
  if (cs.name && cs.id !== `ltcs-${cs.name}`) {
    issues.push({ code: "ID_MISMATCH", file, detail: `id=${cs.id} expected ltcs-${cs.name}` });
  }
  const concepts: any[] = Array.isArray(cs.concept) ? cs.concept : [];
  // R4: count === enumerated concepts ONLY for content=complete. For fragment/example/not-present/supplement,
  // count is the WHOLE system's total (≠ enumerated subset), so equality is not required.
  if (cs.content === "complete" && typeof cs.count === "number" && cs.count !== concepts.length) {
    issues.push({ code: "COUNT_MISMATCH", file, detail: `count=${cs.count} but concept.length=${concepts.length} (content=complete)` });
  }
  const seen = new Set<string>();
  for (const c of concepts) {
    if (!c || !c.code || !c.display) {
      issues.push({ code: "EMPTY_CONCEPT_FIELD", file, detail: `concept missing code/display: ${JSON.stringify(c)}` });
      continue;
    }
    if (seen.has(c.code)) {
      issues.push({ code: "DUPLICATE_CODE", file, detail: `duplicate code: ${c.code}` });
    }
    seen.add(c.code);
    // Stability: embedded-code concepts (display had "X(label)") become short codes;
    // hashed ones are "<Table>-<8hex>". An ordinal "-NN" suffix would mean array-serial regression.
    if (ORDINAL_SUFFIX.test(c.code)) {
      issues.push({ code: "ORDINAL_CODE_RESIDUAL", file, detail: `ordinal-pattern code (unstable): ${c.code}` });
    }
  }
  // VS backlink
  if (cs.name && cs.valueSet !== `${CANONICAL}/ValueSet/${cs.name}`) {
    issues.push({ code: "CANONICAL_URL_MISMATCH", file, detail: `valueSet backlink=${cs.valueSet} expected ${CANONICAL}/ValueSet/${cs.name}` });
  }
  return issues;
}

export function validateValueSet(vs: Record<string, any>, file: string): Issue[] {
  const issues: Issue[] = [];
  if (vs.resourceType !== "ValueSet") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${vs.resourceType}` });
    return issues;
  }
  for (const f of ["id", "url", "version", "name", "status", "date", "publisher"]) {
    req(vs, f, file, issues);
  }
  if (vs.status && !CS_STATUS.has(vs.status)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `status=${vs.status} not in ValueSet.status VS` });
  }
  if (vs.date && !ISO_DATE.test(vs.date)) {
    issues.push({ code: "INVALID_DATE", file, detail: `date=${vs.date} not YYYY-MM-DD` });
  }
  if (vs.name && vs.url !== `${CANONICAL}/ValueSet/${vs.name}`) {
    issues.push({ code: "CANONICAL_URL_MISMATCH", file, detail: `url=${vs.url} expected ${CANONICAL}/ValueSet/${vs.name}` });
  }
  const includes: any[] = vs.compose?.include ?? [];
  if (includes.length === 0) {
    issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: `compose.include empty` });
  }
  for (const inc of includes) {
    // vsd-1/vsd-2: an include MUST name a system or a NON-EMPTY valueSet (empty [] ≡ absent).
    const hasValueSet = Array.isArray(inc.valueSet) && inc.valueSet.length > 0;
    if (!inc.system && !hasValueSet) {
      issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: `compose.include needs system or non-empty valueSet` });
      continue;
    }
    if (!inc.system) continue; // include by valueSet reference only — nothing more to check here.
    const vendorSystem = typeof inc.system === "string" && inc.system.startsWith(CANONICAL);
    if (vendorSystem) {
      // Vendor-composed: normally the same-named CodeSystem (1:1). A multi-coding VS (e.g. MedicationCode)
      // composes several differently-named vendor CodeSystems; for those require only a well-formed vendor
      // CS URL here and verify each composed CS exists in the pairing pass (runReal).
      if (MULTI_CODING_VS.has(vs.name ?? "")) {
        if (!/^.+\/CodeSystem\/[A-Za-z0-9_-]+$/.test(inc.system)) {
          issues.push({ code: "VS_SYSTEM_MISMATCH", file, detail: `malformed vendor CS url in multi-coding VS: ${inc.system}` });
        }
      } else if (vs.name && inc.system !== `${CANONICAL}/CodeSystem/${vs.name}`) {
        issues.push({ code: "VS_SYSTEM_MISMATCH", file, detail: `include.system=${inc.system} expected ${CANONICAL}/CodeSystem/${vs.name}` });
      }
      if (inc.version && vs.version && inc.version !== vs.version) {
        issues.push({ code: "VS_VERSION_MISMATCH", file, detail: `include.version=${inc.version} != VS.version=${vs.version}` });
      }
    } else if (!ALLOWED_EXTERNAL_VS_SYSTEMS.has(inc.system)) {
      // External R4 subsets are allowed ONLY from a precise whitelist (catches typos/invalid hosts).
      issues.push({ code: "VS_SYSTEM_MISMATCH", file, detail: `external include.system not in allowlist: ${inc.system}` });
    }
  }
  // A multi-coding VS must compose EXACTLY its declared system set (catch missing/extra/typo).
  if (vs.name && MULTI_CODING_VS.has(vs.name)) {
    const expected = MULTI_CODING_VS_SYSTEMS[vs.name] ?? [];
    const got = includes.map((i: any) => i.system).filter((s: any) => typeof s === "string");
    for (const w of expected) if (!got.includes(w)) issues.push({ code: "VS_SYSTEM_MISMATCH", file, detail: `multi-coding VS ${vs.name} missing system ${w}` });
    for (const g of got) if (!expected.includes(g)) issues.push({ code: "VS_SYSTEM_MISMATCH", file, detail: `multi-coding VS ${vs.name} unexpected system ${g}` });
    // "exactly" means no duplicates either: each declared system appears in exactly one include.
    const seen = new Set<string>();
    for (const g of got) { if (seen.has(g)) issues.push({ code: "VS_SYSTEM_MISMATCH", file, detail: `multi-coding VS ${vs.name} duplicate system ${g}` }); seen.add(g); }
  }
  return issues;
}

export function validateStructureDefinition(sd: Record<string, any>, file: string, known?: Set<string>): Issue[] {
  const issues: Issue[] = [];
  if (sd.resourceType !== "StructureDefinition") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${sd.resourceType}` });
    return issues;
  }
  for (const f of ["id", "url", "version", "name", "status", "kind", "type", "baseDefinition", "derivation"]) {
    req(sd, f, file, issues);
  }
  if (sd.kind && !SD_KIND.has(sd.kind)) {
    issues.push({ code: "SD_INVALID_KIND", file, detail: `kind=${sd.kind} not in StructureDefinition.kind VS` });
  }
  if (sd.derivation && !SD_DERIVATION.has(sd.derivation)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `derivation=${sd.derivation}` });
  }
  if (sd.status && !CS_STATUS.has(sd.status)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `status=${sd.status}` });
  }
  // Vendor-custom-flag extension must be stamped (規範文件: 不可攜標記).
  const ext: any[] = sd.extension ?? [];
  const hasFlag = ext.some((e) => typeof e?.url === "string" && e.url.endsWith("/vendor-custom-flag") && e.valueBoolean === true);
  if (!hasFlag) {
    issues.push({ code: "SD_MISSING_VENDOR_FLAG", file, detail: `missing vendor-custom-flag extension=true` });
  }
  const elements: any[] = sd.differential?.element;
  if (!Array.isArray(elements) || elements.length === 0) {
    issues.push({ code: "SD_DIFFERENTIAL_MALFORMED", file, detail: `differential.element missing/empty` });
  } else {
    for (const el of elements) {
      if (!el?.path) {
        issues.push({ code: "SD_DIFFERENTIAL_MALFORMED", file, detail: `element missing path: ${JSON.stringify(el)}` });
      }
    }
    if (known) checkDependencies(sd, known, file, issues);
  }
  return issues;
}

/**
 * Clinical constraint profile (constraint on an R4 resource) — no vendor-custom-flag required.
 * When `known` is given, every vendor (ltcs) canonical referenced by binding.valueSet or
 * type.targetProfile must resolve within it (dependency check); R4 base canonicals (hl7.org)
 * are always considered resolvable.
 */
export function validateClinicalProfile(sd: Record<string, any>, file: string, known?: Set<string>): Issue[] {
  const issues: Issue[] = [];
  if (sd.resourceType !== "StructureDefinition") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${sd.resourceType}` });
    return issues;
  }
  for (const f of ["id", "url", "version", "name", "status", "kind", "type", "baseDefinition", "derivation"]) req(sd, f, file, issues);
  if (sd.kind && !SD_KIND.has(sd.kind)) {
    issues.push({ code: "SD_INVALID_KIND", file, detail: `kind=${sd.kind}` });
  }
  if (sd.derivation !== "constraint") {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `derivation=${sd.derivation} expected constraint` });
  }
  if (sd.baseDefinition && !/^https?:\/\//.test(sd.baseDefinition)) {
    issues.push({ code: "CANONICAL_URL_MISMATCH", file, detail: `baseDefinition not a URL: ${sd.baseDefinition}` });
  }
  const elements: any[] = sd.differential?.element;
  if (!Array.isArray(elements) || elements.length === 0) {
    issues.push({ code: "SD_DIFFERENTIAL_MALFORMED", file, detail: "differential.element missing/empty" });
  } else {
    for (const el of elements) if (!el?.path) issues.push({ code: "SD_DIFFERENTIAL_MALFORMED", file, detail: `element missing path: ${JSON.stringify(el)}` });
    for (const el of elements) {
      if (el.path && String(el.path).endsWith(".extension") && el.type && !el.sliceName && !el.slicing) {
        issues.push({ code: "SD_DIFFERENTIAL_MALFORMED", file, detail: `extension constraint without sliceName/slicing: ${el.id}` });
      }
    }
    if (known) checkDependencies(sd, known, file, issues);
  }
  return issues;
}

/**
 * Every vendor (ltcs) canonical the StructureDefinition references must resolve within `known`:
 *   - the SD's own modifier extension urls (e.g. vendor-custom-flag),
 *   - each differential element's binding.valueSet / type.targetProfile / type.profile,
 *   - each differential element's patternCodeableConcept.coding[].system (e.g. basic-resource-type).
 * R4 base canonicals (hl7.org) always pass. Applied to ALL SDs (profiles AND extensions) — Codex R2/R3 Major-2.
 */
function checkDependencies(sd: Record<string, any>, known: Set<string>, file: string, issues: Issue[]): void {
  const isVendor = (u: unknown): u is string => typeof u === "string" && u.startsWith(IG.canonicalBase);
  const check = (u: unknown, where: string) => {
    if (isVendor(u) && !known.has(u)) issues.push({ code: "DEPENDENCY_UNRESOLVED", file, detail: `${where} unresolved: ${u}` });
  };
  for (const e of sd.extension ?? []) check(e?.url, "SD.extension.url");
  for (const el of sd.differential?.element ?? []) {
    check(el.binding?.valueSet, `${el.id} binding.valueSet`);
    for (const c of el.patternCodeableConcept?.coding ?? []) check(c?.system, `${el.id} pattern system`);
    for (const t of el.type ?? []) {
      for (const tp of t.targetProfile ?? []) check(tp, `${el.id} targetProfile`);
      for (const pr of t.profile ?? []) check(pr, `${el.id} type.profile`);
    }
  }
}

/** Collect every vendor canonical URL the generated artifacts expose (for dependency resolution). */
function collectKnownCanonicals(): Set<string> {
  const known = new Set<string>();
  const add = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      try {
        const r = JSON.parse(readFileSync(resolve(dir, f), "utf8"));
        if (r?.url) known.add(r.url);
      } catch { /* skip non-resource json */ }
    }
  };
  add(outDir);
  add(sdDir);
  add(resolve(sdDir, "extensions"));
  add(resolve(sdDir, "clinical"));
  add(resolve(sdDir, "clinical", "extensions"));
  return known;
}

export function validateCapabilityStatement(cs: Record<string, any>, file: string): Issue[] {
  const issues: Issue[] = [];
  if (cs.resourceType !== "CapabilityStatement") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${cs.resourceType}` });
    return issues;
  }
  for (const f of ["status", "date", "kind", "fhirVersion"]) req(cs, f, file, issues);
  reqNonEmpty(cs, "format", file, issues); // format is 1..* — [] is invalid.
  // implementation.description is 1..1 when implementation present.
  if (cs.implementation && !cs.implementation.description) {
    issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "implementation present but implementation.description missing (1..1)" });
  }
  // cpb-1: at least one of rest / messaging / document — a NON-EMPTY one (R4 uses .exists()).
  const nonEmpty = (v: unknown) => Array.isArray(v) ? v.length > 0 : v != null;
  if (!nonEmpty(cs.rest) && !nonEmpty(cs.messaging) && !nonEmpty(cs.document)) {
    issues.push({ code: "CPB1_NO_INTERACTION_MODE", file, detail: "cpb-1: need a non-empty rest/messaging/document" });
  }
  // cpb-2: at least one of description / software / implementation.
  if (!cs.description && !cs.software && !cs.implementation) {
    issues.push({ code: "CPB2_NO_DESC_SW_IMPL", file, detail: "cpb-2: need one of description/software/implementation" });
  }
  // software.name is 1..1 when software present.
  if (cs.software && !cs.software.name) {
    issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "software present but software.name missing (1..1)" });
  }
  // cpb-15: kind=capability -> software PRESENT and implementation ABSENT.
  if (cs.kind === "capability") {
    if (!cs.software) issues.push({ code: "CPB15_CAPABILITY_SOFTWARE", file, detail: "cpb-15: kind=capability requires software present" });
    if (cs.implementation) issues.push({ code: "CPB15_CAPABILITY_SOFTWARE", file, detail: "cpb-15: kind=capability requires implementation absent" });
  }
  for (const rest of cs.rest ?? []) {
    // rest.mode is 1..1.
    if (!rest.mode) issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "rest.mode missing (1..1)" });
    // cpb-9: a resource described only once per RESTful mode.
    const typesSeen = new Set<string>();
    for (const r of rest.resource ?? []) {
      if (!r.type) issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "rest.resource.type missing (1..1)" });
      if (typesSeen.has(r.type)) issues.push({ code: "CPB9_RESOURCE_DUP", file, detail: `cpb-9: ${r.type} described twice in mode=${rest.mode}` });
      typesSeen.add(r.type);
      // search param names unique within a resource.
      const spSeen = new Set<string>();
      for (const sp of r.searchParam ?? []) {
        if (spSeen.has(sp.name)) issues.push({ code: "SP_NAME_DUP_IN_RESOURCE", file, detail: `duplicate searchParam '${sp.name}' on ${r.type}` });
        spSeen.add(sp.name);
      }
    }
  }
  return issues;
}

export function validateSearchParameter(sp: Record<string, any>, file: string): Issue[] {
  const issues: Issue[] = [];
  if (sp.resourceType !== "SearchParameter") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${sp.resourceType}` });
    return issues;
  }
  for (const f of ["url", "name", "status", "code", "type", "expression"]) req(sp, f, file, issues);
  reqNonEmpty(sp, "base", file, issues); // base is 1..* on SearchParameter.
  if (sp.name && !/^[A-Z][A-Za-z0-9_]*$/.test(sp.name)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `name '${sp.name}' not a valid FHIR name token` });
  }
  if (sp.status && !CS_STATUS.has(sp.status)) {
    issues.push({ code: "INVALID_CODED_VALUE", file, detail: `status=${sp.status}` });
  }
  return issues;
}

export function validateConceptMap(cm: Record<string, any>, file: string, known?: Set<string>): Issue[] {
  const issues: Issue[] = [];
  if (cm.resourceType !== "ConceptMap") {
    issues.push({ code: "RESOURCE_TYPE_MISMATCH", file, detail: `resourceType=${cm.resourceType}` });
    return issues;
  }
  for (const f of ["url", "name", "status"]) req(cm, f, file, issues);
  if (cm.status && !CS_STATUS.has(cm.status)) issues.push({ code: "INVALID_CODED_VALUE", file, detail: `status=${cm.status}` });
  const src = cm.sourceCanonical;
  if (!src) issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "sourceCanonical missing" });
  if (known && typeof src === "string" && src.startsWith(IG.canonicalBase) && !known.has(src)) {
    issues.push({ code: "DEPENDENCY_UNRESOLVED", file, detail: `sourceCanonical unresolved: ${src}` });
  }
  const groups: any[] = cm.group ?? [];
  if (groups.length === 0) issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "group empty" });
  for (const g of groups) {
    if (!g.source) issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "group.source missing" });
    if (!Array.isArray(g.element) || g.element.length === 0) {
      issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "group.element empty (R4 1..*)" });
    }
    for (const el of g.element ?? []) {
      if (!el.code) issues.push({ code: "MISSING_REQUIRED_FIELD", file, detail: "group.element.code missing" });
    }
    // cmd-3: unmapped.mode=other-map needs url; mode=fixed needs code.
    if (g.unmapped) {
      if (g.unmapped.mode === "other-map" && !g.unmapped.url) issues.push({ code: "INVALID_CODED_VALUE", file, detail: "cmd-3: unmapped mode=other-map requires url" });
      if (g.unmapped.mode === "fixed" && !g.unmapped.code) issues.push({ code: "INVALID_CODED_VALUE", file, detail: "unmapped mode=fixed requires code" });
    }
  }
  return issues;
}

interface Report {
  validator: string;
  mode: "structural-smoke-test";
  disclaimer: string;
  ran: { codeSystems: number; valueSets: number; structureDefinitions: number; fieldExtensions: number; clinicalProfiles: number; searchParameters: number; conceptMaps: number };
  pairing: { codeSystems: number; valueSets: number; unpaired: string[] };
  issues: Issue[];
  pass: boolean;
  generatedAt: string;
}

function runReal(): Report {
  const files = readdirSync(outDir).filter((f) => f.endsWith(".json"));
  const csFiles = files.filter((f) => f.startsWith("CodeSystem-"));
  const vsFiles = files.filter((f) => f.startsWith("ValueSet-"));
  const sdFiles = readdirSync(sdDir).filter((f) => f.startsWith("StructureDefinition-"));

  const issues: Issue[] = [];
  const csNames = new Set<string>();
  const csUrls = new Set<string>(); // CS canonical URLs, for multi-coding VS compose-existence check
  const vsNames = new Set<string>();
  const vendorComposedVsNames = new Set<string>(); // VS that compose from a vendor CodeSystem (need a local CS)
  const multiCodingVendorSystems = new Map<string, string[]>(); // multi-coding VS name → its vendor include systems
  // Dependency resolution set — every vendor canonical any SD references must exist here.
  const known = collectKnownCanonicals();

  for (const f of csFiles) {
    const cs = JSON.parse(readFileSync(resolve(outDir, f), "utf8"));
    if (cs.name) csNames.add(cs.name);
    if (cs.url) csUrls.add(cs.url);
    issues.push(...validateCodeSystem(cs, f));
  }
  for (const f of vsFiles) {
    const vs = JSON.parse(readFileSync(resolve(outDir, f), "utf8"));
    if (vs.name) vsNames.add(vs.name);
    if (vs.name && (vs.compose?.include ?? []).some((inc: any) => typeof inc.system === "string" && inc.system.startsWith(CANONICAL))) {
      vendorComposedVsNames.add(vs.name);
    }
    if (vs.name && MULTI_CODING_VS.has(vs.name)) {
      multiCodingVendorSystems.set(vs.name, (vs.compose?.include ?? [])
        .map((inc: any) => inc.system).filter((s: any) => typeof s === "string" && s.startsWith(CANONICAL)));
    }
    issues.push(...validateValueSet(vs, f));
  }
  let basicCount = 0;
  let rootExtCount = 0; // root-level Extension SDs (e.g. vendor-custom-flag) — not Basic profiles.
  for (const f of sdFiles) {
    const sd = JSON.parse(readFileSync(resolve(sdDir, f), "utf8"));
    issues.push(...validateStructureDefinition(sd, f, known));
    if (sd.type === "Basic") basicCount += 1; else rootExtCount += 1;
  }
  // Per-field Extension definitions (Basic+extension profiling).
  const extDir = resolve(sdDir, "extensions");
  let extCount = rootExtCount;
  if (existsSync(extDir)) {
    for (const f of readdirSync(extDir).filter((x) => x.startsWith("StructureDefinition-") && x.endsWith(".json"))) {
      issues.push(...validateStructureDefinition(JSON.parse(readFileSync(resolve(extDir, f), "utf8")), `extensions/${f}`, known));
      extCount += 1;
    }
  }

  // Clinical constraint profiles (Batch1-2 masters + Batch3 assessments + Batch4 care-plan) + shared extensions (dependency-resolved too).
  const clinicalDir = resolve(sdDir, "clinical");
  let clinicalCount = 0;
  if (existsSync(clinicalDir)) {
    for (const f of readdirSync(clinicalDir).filter((x) => x.startsWith("StructureDefinition-") && x.endsWith(".json"))) {
      issues.push(...validateClinicalProfile(JSON.parse(readFileSync(resolve(clinicalDir, f), "utf8")), `clinical/${f}`, known));
      clinicalCount += 1;
    }
    const cExtDir = resolve(clinicalDir, "extensions");
    if (existsSync(cExtDir)) {
      for (const f of readdirSync(cExtDir).filter((x) => x.startsWith("StructureDefinition-") && x.endsWith(".json"))) {
        issues.push(...validateStructureDefinition(JSON.parse(readFileSync(resolve(cExtDir, f), "utf8")), `clinical/extensions/${f}`, known));
        clinicalCount += 1;
      }
    }
  }

  // CapabilityStatement (if emitted) — R4 cpb-* structural constraints.
  const capFile = resolve(outDir, "CapabilityStatement.json");
  if (existsSync(capFile)) {
    issues.push(...validateCapabilityStatement(JSON.parse(readFileSync(capFile, "utf8")), "CapabilityStatement.json"));
  }

  // Final SearchParameter resources (if emitted) — structural smoke-test.
  const spDir = resolve(outDir, "searchparameters");
  let spCount = 0;
  if (existsSync(spDir)) {
    for (const f of readdirSync(spDir).filter((x) => x.startsWith("SearchParameter-") && x.endsWith(".json"))) {
      issues.push(...validateSearchParameter(JSON.parse(readFileSync(resolve(spDir, f), "utf8")), `searchparameters/${f}`));
      spCount += 1;
    }
  }

  // ConceptMap skeletons (if emitted) — structural smoke-test + source dependency.
  const cmDir = resolve(outDir, "conceptmaps");
  let cmCount = 0;
  if (existsSync(cmDir)) {
    for (const f of readdirSync(cmDir).filter((x) => x.startsWith("ConceptMap-") && x.endsWith(".json"))) {
      issues.push(...validateConceptMap(JSON.parse(readFileSync(resolve(cmDir, f), "utf8")), `conceptmaps/${f}`, known));
      cmCount += 1;
    }
  }

  // Pairing: every CS must have a matching VS and vice versa.
  const unpaired: string[] = [];
  for (const n of csNames) if (!vsNames.has(n)) unpaired.push(`CodeSystem ${n} has no ValueSet`);
  // Only vendor-composed ValueSets require a local CodeSystem; R4-subset status VS are exempt.
  // A multi-coding VS (MedicationCode) composes several differently-named vendor CS → verify each exists by URL.
  for (const n of vendorComposedVsNames) {
    if (MULTI_CODING_VS.has(n)) {
      for (const sys of (multiCodingVendorSystems.get(n) ?? [])) if (!csUrls.has(sys)) unpaired.push(`ValueSet ${n} composes missing CodeSystem ${sys}`);
    } else if (!csNames.has(n)) {
      unpaired.push(`ValueSet ${n} has no CodeSystem`);
    }
  }
  for (const u of unpaired) issues.push({ code: "PAIRING_MISSING", file: "(pairing)", detail: u });

  return {
    validator: "ltcs-ng-fhir-ig structural smoke-test",
    mode: "structural-smoke-test",
    disclaimer:
      "STRUCTURAL SMOKE-TEST — catches obvious structural gaps only, NOT a complete R4 " +
      "conformance/profile validator (full cardinality enumeration is out of scope by design). " +
      "COMPLETE validation = official HL7 validator_cli.jar (needs java, unavailable on host; " +
      "pending Lane-I container image; Wilson approved the java image) against R4/twcore/tw.iii.ltc — tracked as residual in VERIFY.md.",
    ran: { codeSystems: csFiles.length, valueSets: vsFiles.length, structureDefinitions: basicCount, fieldExtensions: extCount, clinicalProfiles: clinicalCount, searchParameters: spCount, conceptMaps: cmCount },
    pairing: { codeSystems: csNames.size, valueSets: vsNames.size, unpaired },
    issues,
    pass: issues.length === 0,
    generatedAt: new Date().toISOString(),
  };
}

/** QF-08 故意違規被擋：feed broken resources, assert each is flagged with the expected code. */
function runSelfTest(): number {
  const cases: { name: string; issues: Issue[]; expect: IssueCode }[] = [
    {
      name: "bad resourceType",
      issues: validateCodeSystem({ resourceType: "Patient" }, "selftest"),
      expect: "RESOURCE_TYPE_MISMATCH",
    },
    {
      name: "count != concept.length",
      issues: validateCodeSystem(
        { resourceType: "CodeSystem", id: "ltcs-X", url: `${CANONICAL}/CodeSystem/X`, name: "X", version: "0.1.0", status: "draft", content: "complete", date: "2026-10-22", publisher: "p", valueSet: `${CANONICAL}/ValueSet/X`, count: 5, concept: [{ code: "a", display: "A" }] },
        "selftest",
      ),
      expect: "COUNT_MISMATCH",
    },
    {
      name: "ordinal-serial code regression",
      issues: validateCodeSystem(
        { resourceType: "CodeSystem", id: "ltcs-X", url: `${CANONICAL}/CodeSystem/X`, name: "X", version: "0.1.0", status: "draft", content: "complete", date: "2026-10-22", publisher: "p", valueSet: `${CANONICAL}/ValueSet/X`, count: 1, concept: [{ code: "X-01", display: "A" }] },
        "selftest",
      ),
      expect: "ORDINAL_CODE_RESIDUAL",
    },
    {
      name: "duplicate code",
      issues: validateCodeSystem(
        { resourceType: "CodeSystem", id: "ltcs-X", url: `${CANONICAL}/CodeSystem/X`, name: "X", version: "0.1.0", status: "draft", content: "complete", date: "2026-10-22", publisher: "p", valueSet: `${CANONICAL}/ValueSet/X`, count: 2, concept: [{ code: "a", display: "A" }, { code: "a", display: "B" }] },
        "selftest",
      ),
      expect: "DUPLICATE_CODE",
    },
    {
      name: "VS system points elsewhere",
      issues: validateValueSet(
        { resourceType: "ValueSet", id: "ltcs-X", url: `${CANONICAL}/ValueSet/X`, name: "X", version: "0.1.0", status: "draft", date: "2026-10-22", publisher: "p", compose: { include: [{ system: `${CANONICAL}/CodeSystem/WrongName`, version: "0.1.0" }] } },
        "selftest",
      ),
      expect: "VS_SYSTEM_MISMATCH",
    },
    {
      name: "multi-coding VS missing a required system (MedicationCode without NHIDrugCode)",
      issues: validateValueSet(
        { resourceType: "ValueSet", id: "ltcs-MedicationCode", url: `${CANONICAL}/ValueSet/MedicationCode`, name: "MedicationCode", version: "0.1.0", status: "draft", date: "2026-10-27", publisher: "p", compose: { include: [{ system: `${CANONICAL}/CodeSystem/TFDALicense`, version: "0.1.0" }, { system: "http://www.whocc.no/atc" }, { system: "http://www.nlm.nih.gov/research/umls/rxnorm" }] } },
        "selftest",
      ),
      expect: "VS_SYSTEM_MISMATCH",
    },
    {
      name: "multi-coding VS duplicate system (MedicationCode with two NHIDrugCode includes)",
      issues: validateValueSet(
        { resourceType: "ValueSet", id: "ltcs-MedicationCode", url: `${CANONICAL}/ValueSet/MedicationCode`, name: "MedicationCode", version: "0.1.0", status: "draft", date: "2026-10-27", publisher: "p", compose: { include: [{ system: `${CANONICAL}/CodeSystem/NHIDrugCode`, version: "0.1.0" }, { system: `${CANONICAL}/CodeSystem/NHIDrugCode`, version: "0.1.0" }, { system: `${CANONICAL}/CodeSystem/TFDALicense`, version: "0.1.0" }, { system: "http://www.whocc.no/atc" }, { system: "http://www.nlm.nih.gov/research/umls/rxnorm" }] } },
        "selftest",
      ),
      expect: "VS_SYSTEM_MISMATCH",
    },
    {
      name: "VS external system not in allowlist (typo/invalid host)",
      issues: validateValueSet(
        { resourceType: "ValueSet", id: "ltcs-X", url: `${CANONICAL}/ValueSet/X`, name: "X", version: "0.1.0", status: "draft", date: "2026-10-22", publisher: "p", compose: { include: [{ system: "https://example.invalid/task-status", concept: [{ code: "x" }] }] } },
        "selftest",
      ),
      expect: "VS_SYSTEM_MISMATCH",
    },
    {
      name: "VS include with concept but no system (vsd-1)",
      issues: validateValueSet(
        { resourceType: "ValueSet", id: "ltcs-X", url: `${CANONICAL}/ValueSet/X`, name: "X", version: "0.1.0", status: "draft", date: "2026-10-22", publisher: "p", compose: { include: [{ concept: [{ code: "x" }] }] } },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "VS include with empty valueSet [] (vsd-1 empty-array bypass)",
      issues: validateValueSet(
        { resourceType: "ValueSet", id: "ltcs-X", url: `${CANONICAL}/ValueSet/X`, name: "X", version: "0.1.0", status: "draft", date: "2026-10-22", publisher: "p", compose: { include: [{ valueSet: [] }] } },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "CapabilityStatement kind=capability missing software (cpb-15)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], description: "d", rest: [{ mode: "server", resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "CPB15_CAPABILITY_SOFTWARE",
    },
    {
      name: "CapabilityStatement duplicate searchParam name",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, rest: [{ mode: "server", resource: [{ type: "CodeSystem", searchParam: [{ name: "url", type: "uri" }, { name: "url", type: "uri" }] }] }] },
        "selftest",
      ),
      expect: "SP_NAME_DUP_IN_RESOURCE",
    },
    {
      name: "CapabilityStatement empty rest[] (cpb-1 false-green guard)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, rest: [] },
        "selftest",
      ),
      expect: "CPB1_NO_INTERACTION_MODE",
    },
    {
      name: "CapabilityStatement no description/software/implementation (cpb-2)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "requirements", fhirVersion: "4.0.1", format: ["json"], rest: [{ mode: "server", resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "CPB2_NO_DESC_SW_IMPL",
    },
    {
      name: "CapabilityStatement kind=capability WITH implementation (cpb-15 other branch)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, implementation: { description: "d" }, rest: [{ mode: "server", resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "CPB15_CAPABILITY_SOFTWARE",
    },
    {
      name: "CapabilityStatement duplicate resource type per mode (cpb-9)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, rest: [{ mode: "server", resource: [{ type: "CodeSystem" }, { type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "CPB9_RESOURCE_DUP",
    },
    {
      name: "CapabilityStatement software present without name",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: {}, rest: [{ mode: "server", resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "CapabilityStatement empty format[] (1..* false-green guard)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: [], software: { name: "x" }, rest: [{ mode: "server", resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "CapabilityStatement implementation missing description (1..1)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "instance", fhirVersion: "4.0.1", format: ["json"], implementation: {}, rest: [{ mode: "server", resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "CapabilityStatement rest element missing mode (1..1)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, rest: [{ resource: [{ type: "CodeSystem" }] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "CapabilityStatement rest.resource[{}] missing type (1..1)",
      issues: validateCapabilityStatement(
        { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, rest: [{ mode: "server", resource: [{}] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "clinical profile wrong derivation (must be constraint)",
      issues: validateClinicalProfile(
        { resourceType: "StructureDefinition", id: "ltcs-X", url: `${CANONICAL}/StructureDefinition/X`, version: "0.1.0", name: "X", status: "draft", kind: "resource", type: "Patient", baseDefinition: `${"http://hl7.org/fhir/StructureDefinition/Patient"}`, derivation: "specialization", differential: { element: [{ path: "Patient" }] } },
        "selftest",
      ),
      expect: "INVALID_CODED_VALUE",
    },
    {
      name: "clinical profile dependency deny (unresolved vendor ValueSet/targetProfile)",
      issues: validateClinicalProfile(
        { resourceType: "StructureDefinition", id: "ltcs-X", url: `${CANONICAL}/StructureDefinition/X`, version: "0.1.0", name: "X", status: "draft", kind: "resource", type: "RelatedPerson", baseDefinition: "http://hl7.org/fhir/StructureDefinition/RelatedPerson", derivation: "constraint", differential: { element: [{ id: "RelatedPerson", path: "RelatedPerson" }, { id: "RelatedPerson.relationship", path: "RelatedPerson.relationship", binding: { strength: "required", valueSet: `${CANONICAL}/ValueSet/DoesNotExist` } }, { id: "RelatedPerson.patient", path: "RelatedPerson.patient", type: [{ code: "Reference", targetProfile: [`${CANONICAL}/StructureDefinition/GhostProfile`] }] }] } },
        "selftest",
        new Set<string>([`${CANONICAL}/StructureDefinition/X`]), // known set deliberately excludes the referenced canonicals
      ),
      expect: "DEPENDENCY_UNRESOLVED",
    },
    {
      name: "extension (via validateStructureDefinition) dependency deny — broken targetProfile",
      issues: validateStructureDefinition(
        { resourceType: "StructureDefinition", id: "ltcs-ext-x", url: `${CANONICAL}/StructureDefinition/ext-x`, version: "0.1.0", name: "ExtX", status: "draft", kind: "complex-type", type: "Extension", baseDefinition: "http://hl7.org/fhir/StructureDefinition/Extension", derivation: "constraint", extension: [{ url: `${CANONICAL}/StructureDefinition/vendor-custom-flag`, valueBoolean: true }], differential: { element: [{ id: "Extension", path: "Extension" }, { id: "Extension.value[x]", path: "Extension.value[x]", type: [{ code: "Reference", targetProfile: [`${CANONICAL}/StructureDefinition/GhostRole`] }] }] } },
        "selftest",
        new Set<string>([`${CANONICAL}/StructureDefinition/ext-x`]),
      ),
      expect: "DEPENDENCY_UNRESOLVED",
    },
    {
      name: "ConceptMap missing sourceCanonical",
      issues: validateConceptMap(
        { resourceType: "ConceptMap", url: `${CANONICAL}/ConceptMap/X`, name: "X", status: "draft", group: [{ source: `${CANONICAL}/CodeSystem/X`, element: [{ code: "a" }] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "ConceptMap source dependency deny",
      issues: validateConceptMap(
        { resourceType: "ConceptMap", url: `${CANONICAL}/ConceptMap/X`, name: "X", status: "draft", sourceCanonical: `${CANONICAL}/ValueSet/GhostVS`, group: [{ source: `${CANONICAL}/CodeSystem/X`, element: [{ code: "a" }] }] },
        "selftest",
        new Set<string>([`${CANONICAL}/ConceptMap/X`]),
      ),
      expect: "DEPENDENCY_UNRESOLVED",
    },
    {
      name: "ConceptMap empty group.element (R4 1..*)",
      issues: validateConceptMap(
        { resourceType: "ConceptMap", url: `${CANONICAL}/ConceptMap/X`, name: "X", status: "draft", sourceCanonical: `${CANONICAL}/ValueSet/X`, group: [{ source: `${CANONICAL}/CodeSystem/X`, element: [] }] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "ConceptMap unmapped other-map without url (cmd-3)",
      issues: validateConceptMap(
        { resourceType: "ConceptMap", url: `${CANONICAL}/ConceptMap/X`, name: "X", status: "draft", sourceCanonical: `${CANONICAL}/ValueSet/X`, group: [{ source: `${CANONICAL}/CodeSystem/X`, element: [{ code: "a" }], unmapped: { mode: "other-map" } }] },
        "selftest",
      ),
      expect: "INVALID_CODED_VALUE",
    },
    {
      name: "SearchParameter missing base (1..*)",
      issues: validateSearchParameter(
        { resourceType: "SearchParameter", url: `${CANONICAL}/SearchParameter/X`, name: "BasicX", status: "draft", code: "x-y", type: "token", expression: "Basic.x", base: [] },
        "selftest",
      ),
      expect: "MISSING_REQUIRED_FIELD",
    },
    {
      name: "SD missing vendor-custom-flag",
      issues: validateStructureDefinition(
        { resourceType: "StructureDefinition", id: "ltcs-X", url: `${CANONICAL}/StructureDefinition/X`, name: "X", version: "0.1.0", status: "draft", kind: "logical", type: "X", baseDefinition: "b", derivation: "specialization", extension: [], differential: { element: [{ path: "X" }] } },
        "selftest",
      ),
      expect: "SD_MISSING_VENDOR_FLAG",
    },
  ];
  let ok = true;
  for (const c of cases) {
    const blocked = c.issues.some((i) => i.code === c.expect);
    console.log(`[selftest] ${blocked ? "BLOCKED" : "LEAKED "} ${c.name} -> expect ${c.expect}`);
    if (!blocked) ok = false;
  }
  // Negative control: a clean resource must produce ZERO issues.
  const clean = validateCodeSystem(
    { resourceType: "CodeSystem", id: "ltcs-X", url: `${CANONICAL}/CodeSystem/X`, name: "X", version: "0.1.0", status: "draft", content: "complete", date: "2026-10-22", publisher: "p", valueSet: `${CANONICAL}/ValueSet/X`, count: 1, concept: [{ code: "a", display: "A" }] },
    "selftest-clean",
  );
  console.log(`[selftest] ${clean.length === 0 ? "CLEAN-PASS" : "CLEAN-FAIL"} CodeSystem negative control -> ${clean.length} issues`);
  if (clean.length !== 0) ok = false;
  // Negative control for the CapabilityStatement validator too (a valid kind=capability stmt → 0 issues).
  const cleanCap = validateCapabilityStatement(
    { resourceType: "CapabilityStatement", status: "draft", date: "2026-10-22", kind: "capability", fhirVersion: "4.0.1", format: ["json"], software: { name: "x" }, description: "d", rest: [{ mode: "server", resource: [{ type: "CodeSystem", searchParam: [{ name: "url", type: "uri" }, { name: "version", type: "token" }] }] }] },
    "selftest-clean-cap",
  );
  console.log(`[selftest] ${cleanCap.length === 0 ? "CLEAN-PASS" : "CLEAN-FAIL"} CapabilityStatement negative control -> ${cleanCap.length} issues`);
  if (cleanCap.length !== 0) ok = false;
  // Negative control for the ConceptMap validator (a valid skeleton → 0 issues).
  const cleanCm = validateConceptMap(
    { resourceType: "ConceptMap", url: `${CANONICAL}/ConceptMap/X`, name: "X", status: "draft", sourceCanonical: `${CANONICAL}/ValueSet/X`, group: [{ source: `${CANONICAL}/CodeSystem/X`, element: [{ code: "a", target: [{ equivalence: "relatedto" }] }] }] },
    "selftest-clean-cm",
  );
  console.log(`[selftest] ${cleanCm.length === 0 ? "CLEAN-PASS" : "CLEAN-FAIL"} ConceptMap negative control -> ${cleanCm.length} issues`);
  if (cleanCm.length !== 0) ok = false;
  console.log(`[selftest] ${ok ? "PASS" : "FAIL"} (intentional violations blocked + negative controls clean)`);
  return ok ? 0 : 1;
}

function main(): void {
  if (process.argv.includes("--selftest")) {
    process.exitCode = runSelfTest();
    return;
  }
  const report = runReal();
  writeFileSync(resolve(outDir, "validation-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`[validate] mode=${report.mode} (${report.disclaimer})`);
  console.log(`[validate] ran: ${report.ran.codeSystems} CodeSystem + ${report.ran.valueSets} ValueSet + ${report.ran.structureDefinitions} Basic-profile + ${report.ran.fieldExtensions} Extension + ${report.ran.clinicalProfiles} clinical(profile+ext) + ${report.ran.searchParameters} SearchParameter + ${report.ran.conceptMaps} ConceptMap`);
  console.log(`[validate] pairing: ${report.pairing.codeSystems} CS <-> ${report.pairing.valueSets} VS, unpaired=${report.pairing.unpaired.length}`);
  if (report.issues.length) {
    for (const i of report.issues) console.log(`[validate]   ISSUE ${i.code} ${i.file}: ${i.detail}`);
    console.log(`[validate] FAIL: ${report.issues.length} issue(s)`);
    process.exitCode = 1;
  } else {
    console.log(`[validate] PASS: 0 structural issue(s)`);
  }
}

main();
