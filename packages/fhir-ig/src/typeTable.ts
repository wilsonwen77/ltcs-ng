/**
 * M3 前置：扁平型別表產出（解 p0b 型別驅動去識別阻塞）。
 *
 * 輸入：本套件已產之 StructureDefinition（structuredefinitions/ 下 clinical profiles、6 Basic profiles、
 *       vendor-custom-flag、及 extensions/）。輸出：output/types.json。
 *
 * ⚠️ 覆蓋範圍（誠實）：本表由 **differential（本 IG 收緊/綁定/Reference targetProfile 的元素）+ extension
 *   value[x] 型別** 展開，**非完整 R4 snapshot**。未被 profile 收緊的繼承元素型別請由 R4 base + 各 profile 的
 *   baseDefinition 推得（完整 snapshot 展開＝官方 FHIR snapshot generator/validator 職責，需 java＝殘留）。
 *   本表的用途是提供去識別型別驅動所需的關鍵資訊：element path → FHIR type，含 Reference 的 targetProfile
 *   與其 base resourceType（可判 Practitioner vs Patient vs Location…），以及 extension slice 背後的 value 型別。
 *
 * Usage: tsx src/typeTable.ts
 */
import { writeFileSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const sdDir = resolve(pkgRoot, "structuredefinitions");
const clinicalDir = resolve(sdDir, "clinical");
const extDir = resolve(clinicalDir, "extensions");        // 11 shared clinical extensions
const basicExtDir = resolve(sdDir, "extensions");          // 53 Basic field extensions (Codex Major 1)
const outDir = resolve(pkgRoot, "output");

function readJson(path: string): any { return JSON.parse(readFileSync(path, "utf8")); }
function sdFilesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.startsWith("StructureDefinition-") && f.endsWith(".json")).map((f) => resolve(dir, f));
}

interface ResolvedType { code: string; targetProfile?: string[]; targetBaseType?: string[]; targetProfileUnresolved?: string[] }
interface ElementType { elementId: string; path: string; min?: number; max?: string; types: ResolvedType[]; sliceName?: string; extensionUrl?: string; extensionValue?: ResolvedType[]; requiresBaseLookup?: boolean }

// ---- Load all profile SDs (clinical + top-level Basic/flag) and ALL extension defs (both dirs) ----
const profileFiles = [...sdFilesIn(clinicalDir), ...sdFilesIn(sdDir)];
const extFiles = [...sdFilesIn(extDir), ...sdFilesIn(basicExtDir)];

const profiles = profileFiles.map(readJson).filter((sd) => sd.resourceType === "StructureDefinition");
const exts = extFiles.map(readJson).filter((sd) => sd.resourceType === "StructureDefinition");

// url → base resourceType, for resolving targetProfile canonical → base type (Patient/Practitioner/...).
const urlToResourceType = new Map<string, string>();
for (const sd of [...profiles, ...exts]) if (sd.url && sd.type) urlToResourceType.set(sd.url, sd.type);
/** targetProfile canonical → base type ONLY via the local profile map; unknown/external/versioned → null (fail-closed, Codex Minor). */
function baseTypeOf(targetProfile: string): string | null {
  return urlToResourceType.get(targetProfile) ?? null;
}
function resolveTypeArray(typeArr: any[] | undefined): ResolvedType[] {
  if (!Array.isArray(typeArr)) return [];
  return typeArr.map((t: any) => {
    const rt: ResolvedType = { code: String(t.code) };
    const tp: string[] = t.targetProfile ?? [];
    if (tp.length) {
      rt.targetProfile = tp;
      const resolved = tp.map(baseTypeOf);
      const base = [...new Set(resolved.filter((x): x is string => !!x))];
      if (base.length) rt.targetBaseType = base;
      const unresolved = tp.filter((_, i) => !resolved[i]); // fail-closed: do NOT guess a type from the URL
      if (unresolved.length) rt.targetProfileUnresolved = unresolved;
    }
    return rt;
  });
}

// extension url → its Extension.value[x] resolved types (for slice back-resolution).
const extValueTypes = new Map<string, ResolvedType[]>();
for (const e of exts) {
  const valEl = (e.differential?.element ?? []).find((x: any) => x.id === "Extension.value[x]");
  if (e.url && valEl) extValueTypes.set(e.url, resolveTypeArray(valEl.type));
}

// ---- Build flat type table ----
interface ProfileEntry { name: string; resourceType: string; url: string; baseDefinition?: string; kind?: string; derivation?: string; elements: ElementType[] }
const profileEntries: ProfileEntry[] = [];
const flat: Array<{ profile: string; profileUrl: string; resourceType: string; elementId: string; path: string; min?: number; max?: string; sliceName?: string; extensionUrl?: string; types: ResolvedType[]; extensionValue?: ResolvedType[]; requiresBaseLookup?: boolean }> = [];

for (const sd of profiles.sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
  const elements: ElementType[] = [];
  for (const el of (sd.differential?.element ?? [])) {
    if (el.id === sd.type || el.path === sd.type) continue; // skip root
    const et: ElementType = { elementId: el.id, path: el.path, types: resolveTypeArray(el.type) };
    if (el.min !== undefined) et.min = el.min;
    if (el.max !== undefined) et.max = el.max;
    if (el.sliceName) et.sliceName = el.sliceName;
    // Extension slice → keep the extension canonical (extensionUrl=matches instance extension.url) AND resolve its value[x] type.
    const extProfile = Array.isArray(el.type) && el.type[0]?.code === "Extension" ? el.type[0]?.profile?.[0] : undefined;
    if (extProfile) { et.extensionUrl = extProfile; if (extValueTypes.has(extProfile)) et.extensionValue = extValueTypes.get(extProfile); }
    // Element constrained for cardinality/binding but NOT typed here → type is R4-base-inherited; M3 must base-lookup, not treat as "no type".
    if (et.types.length === 0 && !el.path.endsWith(".extension")) et.requiresBaseLookup = true;
    elements.push(et);
    flat.push({ profile: sd.name, profileUrl: sd.url, resourceType: sd.type, elementId: el.id, path: el.path, min: et.min, max: et.max, sliceName: et.sliceName, extensionUrl: et.extensionUrl, types: et.types, extensionValue: et.extensionValue, requiresBaseLookup: et.requiresBaseLookup });
  }
  profileEntries.push({ name: sd.name, resourceType: sd.type, url: sd.url, baseDefinition: sd.baseDefinition, kind: sd.kind, derivation: sd.derivation, elements });
}

const out = {
  $comment:
    "M3 型別驅動去識別前置扁平型別表。由 differential + extension value[x] 展開，非完整 R4 snapshot；" +
    "未收緊的繼承元素型別請由 R4 base + baseDefinition 推得（完整 snapshot=官方 validator 職責，殘留）。" +
    "flat[] 唯一鍵=profileUrl + elementId（extension slice 另有 extensionUrl=實例 extension.url）；" +
    "每筆附 types(含 Reference targetProfile/targetBaseType，可判 Practitioner vs Patient；未知 canonical→targetProfileUnresolved 不猜)；" +
    "extension slice 另附 extensionValue(背後資料型別)。",
  ig: { id: IG.id, version: IG.version },
  coverage: {
    basis: "differential (profile-constrained elements) + extension value[x] types (全部 clinical + Basic extension 定義已載)",
    isFullSnapshot: false,
    failClosedContract:
      "M3 必須 fail-closed：flat[] 未列的 element、或列出但 requiresBaseLookup:true（types 空，型別為 R4 base 繼承）、或 targetProfileUnresolved 非空者，一律視為『需查 R4 base/未解析』，不得當『無型別』而略過去識別。",
    note: "base-inherited（未收緊）元素型別不在 differential；完整 snapshot 展開需官方 FHIR snapshot generator（java，殘留）。本表含去識別關鍵：直接 Reference 與 extension 背後 Reference（含 Basic 欄位 extension）。",
    profileCount: profileEntries.length,
    elementCount: flat.length,
    extensionDefsLoaded: extValueTypes.size,
    requiresBaseLookupRows: flat.filter((f) => f.requiresBaseLookup).length,
    unresolvedTargetRows: flat.filter((f) => f.types.some((t) => t.targetProfileUnresolved && t.targetProfileUnresolved.length)).length,
  },
  profiles: profileEntries,
  flat,
};

writeFileSync(resolve(outDir, "types.json"), JSON.stringify(out, null, 2) + "\n", "utf8");

// ---- Self-checks (exit 1 on failure): de-id-critical Reference resolutions must be correct ----
const problems: string[] = [];
function findFlat(profile: string, pathSuffix: string) {
  return flat.find((f) => f.profile === profile && f.path.endsWith(pathSuffix));
}
function expectRefBaseType(profile: string, pathSuffix: string, expected: string[]) {
  const f = findFlat(profile, pathSuffix);
  if (!f) { problems.push(`missing ${profile} ${pathSuffix}`); return; }
  const ref = f.types.find((t) => t.code === "Reference");
  if (!ref) { problems.push(`${profile} ${pathSuffix} not a Reference`); return; }
  const got = ref.targetBaseType ?? [];
  for (const e of expected) if (!got.includes(e)) problems.push(`${profile} ${pathSuffix} targetBaseType missing ${e} (got ${got.join(",")})`);
}
// Patient references (de-id anchor). NutritionOrder uses `.patient`; others use `.subject`.
for (const p of ["LtcsServiceRecord", "LtcsVitalSign", "LtcsDiagnosticReport", "LtcsMedicationAdministration"]) expectRefBaseType(p, ".subject", ["Patient"]);
expectRefBaseType("LtcsNutritionOrder", ".patient", ["Patient"]);
// Practitioner vs Patient discrimination (the exact p0b need).
expectRefBaseType("LtcsServiceRecord", "performer.actor", ["Practitioner", "PractitionerRole"]);
expectRefBaseType("LtcsDiagnosticReport", ".result", ["Observation"]);
// Extension-backed Reference back-resolution (Codex Major 1): Basic 欄位 extension 的 de-id 關鍵 Reference 須回解。
function expectSomeExtRef(profile: string, expected: string) {
  const hit = flat.some((x) => x.profile === profile && (x.extensionValue ?? []).some((t) => t.code === "Reference" && (t.targetBaseType ?? []).includes(expected)));
  if (!hit) problems.push(`${profile}: no extension resolves a Reference→${expected} (Basic ext 定義可能未載)`);
}
expectSomeExtRef("BedAssignment", "Patient");      // BedAssignment.patient → Patient
expectSomeExtRef("Incident", "Patient");           // Incident.subject → Patient
expectSomeExtRef("PayrollRun", "Practitioner");    // PayrollRun.approvedBy → Practitioner
expectSomeExtRef("LtcsPractitionerRole", "PractitionerRole"); // supervisor → PractitionerRole
// 確認 Basic extension 定義確實已載（避免只載 clinical 11 個的回歸）。
if (extValueTypes.size < 60) problems.push(`extension defs loaded=${extValueTypes.size}, expected ~64 (both clinical + Basic dirs)`);

console.log(`[typeTable] wrote output/types.json: ${profileEntries.length} profiles, ${flat.length} element rows, ${extValueTypes.size} ext defs resolved`);
if (problems.length) { console.error(`[typeTable] SELF-CHECK FAIL:\n - ${problems.join("\n - ")}`); process.exit(1); }
console.log(`[typeTable] self-check PASS (de-id-critical Reference targetBaseType resolutions correct: Patient subjects, Practitioner/Role performer, Observation result)`);
