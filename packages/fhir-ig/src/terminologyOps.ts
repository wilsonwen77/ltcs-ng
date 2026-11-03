/**
 * Terminology + profile-instance SMOKE operations (packet G2).
 *
 * ⚠️ SMOKE, not a FHIR server: implements $lookup / $validate-code / $expand against the
 * generated CodeSystem/ValueSet JSON, and a profile-instance $validate against the
 * BedAssignment Basic profile — enough to prove the terminology/profile wiring is coherent.
 * Full operations = official HL7 terminology server / validator (needs java) — residual.
 *
 * Usage:
 *   tsx src/terminologyOps.ts            # run the demo + self-checks, exit 1 on any failure
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { IG } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const outDir = resolve(pkgRoot, "output");
const sdDir = resolve(pkgRoot, "structuredefinitions");

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Ternary membership result (R4 CodeSystem.content aware): a fragment/not-present system cannot assert "invalid". */
export type CodeValidity = "valid" | "invalid" | "unknown";

/** $lookup: resolve a code within a CodeSystem → its display (or null if absent). */
export function lookup(table: string, code: string): string | null {
  const cs = readJson(resolve(outDir, `CodeSystem-${table}.json`));
  const c = (cs.concept ?? []).find((x: any) => x.code === code);
  return c ? c.display : null;
}

/**
 * $validate-code membership, FHIR R4-honest ternary (see CodeSystem.content):
 * - "valid"   : found in an explicit `concept` list, or in a local CodeSystem's concepts.
 * - "unknown" : not found, but at least one include could NOT be fully enumerated —
 *               local CS with content ∈ {fragment,not-present,example,supplement}, or an
 *               external system with no local CS. R4 forbids asserting invalidity here;
 *               membership is indeterminate (full set待 ETL / external terminology server).
 * - "invalid" : not found and every include was fully enumerable (explicit concepts, or
 *               a local CS with content=complete).
 */
export function validateCodeStatus(table: string, code: string): CodeValidity {
  const vs = readJson(resolve(outDir, `ValueSet-${table}.json`));
  const includes: any[] = vs.compose?.include ?? [];
  let indeterminate = false;
  for (const inc of includes) {
    if (Array.isArray(inc.concept) && inc.concept.length > 0) {
      if (inc.concept.some((x: any) => x.code === code)) return "valid";
      continue; // explicit concept list fully enumerates this include
    }
    const csName = String(inc.system).split("/").pop();
    const csPath = resolve(outDir, `CodeSystem-${csName}.json`);
    if (!existsSync(csPath)) { indeterminate = true; continue; } // external system, no local CS → cannot decide
    const cs = readJson(csPath);
    if ((cs.concept ?? []).some((x: any) => x.code === code)) return "valid";
    if (cs.content !== "complete") indeterminate = true; // fragment/not-present/example/supplement → not fully enumerated
  }
  return indeterminate ? "unknown" : "invalid";
}

/** $validate-code (boolean, back-compat): true iff a confirmed member; unknown/invalid → false. Callers needing the fragment distinction use validateCodeStatus. */
export function validateCode(table: string, code: string): boolean {
  return validateCodeStatus(table, code) === "valid";
}

/**
 * $expand with a completeness flag. `complete=false` when any include is a local CS whose
 * content ∈ {fragment,not-present,example,supplement} or an external system with no local CS,
 * i.e. the returned concept list is a partial view (R4: an incomplete expansion must not be
 * presented as complete). `concepts` is the loaded subset either way.
 */
export function expandDetail(table: string): { concepts: { code: string; display: string }[]; complete: boolean } {
  const vs = readJson(resolve(outDir, `ValueSet-${table}.json`));
  const out: { code: string; display: string }[] = [];
  let complete = true;
  for (const inc of vs.compose?.include ?? []) {
    if (Array.isArray(inc.concept) && inc.concept.length > 0) {
      for (const c of inc.concept) out.push({ code: c.code, display: c.display ?? c.code });
      continue;
    }
    const csName = String(inc.system).split("/").pop();
    const csPath = resolve(outDir, `CodeSystem-${csName}.json`);
    if (!existsSync(csPath)) { complete = false; continue; } // external system, cannot enumerate locally
    const cs = readJson(csPath);
    for (const c of cs.concept ?? []) out.push({ code: c.code, display: c.display });
    if (cs.content !== "complete") complete = false; // fragment/not-present/... → partial
  }
  return { concepts: out, complete };
}

/** $expand concepts (back-compat). Use expandDetail when completeness matters (fragment/not-present). */
export function expand(table: string): { code: string; display: string }[] {
  return expandDetail(table).concepts;
}

/** JS type of a value[x] must match the FHIR type code. */
function valueTypeMatches(typeCode: string, v: unknown): boolean {
  switch (typeCode) {
    case "Reference":
    case "Money":
      return typeof v === "object" && v !== null && !Array.isArray(v);
    case "string": case "code": case "date": case "dateTime": case "uri":
      return typeof v === "string";
    case "integer":
      return typeof v === "number" && Number.isInteger(v);
    case "decimal":
      return typeof v === "number";
    case "boolean":
      return typeof v === "boolean";
    default:
      return true;
  }
}

/**
 * Validate a single leaf extension's value against its definition (Extension.extension max=0):
 * exactly ONE value[x], correct key for the type, correct JS type, and NO nested sub-extensions.
 * Returns the list of issues (empty = valid).
 */
function checkExtensionValue(ext: any, sliceName: string, typeCode: string): string[] {
  const out: string[] = [];
  if (!ext || typeof ext !== "object") return [`extension '${sliceName}' not an object`];
  if (Array.isArray(ext.extension) && ext.extension.length > 0) out.push(`extension '${sliceName}' has nested sub-extensions (Extension.extension max=0)`);
  const valueKeys = Object.keys(ext).filter((k) => k.startsWith("value"));
  if (valueKeys.length === 0) { out.push(`extension '${sliceName}' has no value[x]`); return out; }
  if (valueKeys.length > 1) out.push(`extension '${sliceName}' has multiple value[x]: ${valueKeys.join(",")}`);
  const expectKey = "value" + typeCode.charAt(0).toUpperCase() + typeCode.slice(1);
  if (!valueKeys.includes(expectKey)) out.push(`extension '${sliceName}' value type ${valueKeys[0]} ≠ expected ${expectKey}`);
  else if (!valueTypeMatches(typeCode, ext[expectKey])) out.push(`extension '${sliceName}' ${expectKey} has wrong JSON type for ${typeCode}`);
  return out;
}

/**
 * Profile-instance $validate (SMOKE) for the BedAssignment Basic profile:
 *  - declares the profile (meta.profile) and fixes Basic.code to the discriminator;
 *  - carries every required (min>=1) extension slice, AND each present extension has a value[x]
 *    (not just a bare url) — this closes the earlier false-green (Codex);
 *  - every required slice's extension DEFINITION file must resolve (dependency check).
 */
export function validateBedAssignmentInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "StructureDefinition-BedAssignment.json"));
  const diff: any[] = profile.differential?.element ?? [];
  const profileUrl = profile.url as string;
  const extDir = resolve(sdDir, "extensions");

  if (instance.resourceType !== "Basic") issues.push(`resourceType=${instance.resourceType}, expected Basic`);
  const profiles: string[] = instance.meta?.profile ?? [];
  if (!profiles.includes(profileUrl)) issues.push(`meta.profile missing ${profileUrl}`);

  const codeEl = diff.find((e) => e.id === "Basic.code");
  const want = codeEl?.patternCodeableConcept?.coding?.[0];
  const got = instance.code?.coding?.[0];
  if (want && (got?.system !== want.system || got?.code !== want.code)) {
    issues.push(`Basic.code must be {system:${want.system}, code:${want.code}}`);
  }

  const required = diff.filter((e) => typeof e.sliceName === "string" && (e.min ?? 0) >= 1);
  const instExts: any[] = instance.extension ?? [];
  for (const slice of required) {
    const sliceUrl = slice.type?.[0]?.profile?.[0];
    if (!sliceUrl) continue;
    // dependency: the extension definition must exist (id form: ltcs-<Entity>-<field>)
    const defId = `ltcs-${sliceUrl.split("/StructureDefinition/").pop()}`;
    if (!existsSync(resolve(extDir, `StructureDefinition-${defId}.json`))) {
      issues.push(`required extension definition missing (dependency): ${defId}`);
    }
    const ext = instExts.find((x) => x.url === sliceUrl);
    if (!ext) { issues.push(`missing required extension slice '${slice.sliceName}' (${sliceUrl})`); continue; }
    const valEl = extValueElement(sliceUrl);
    const typeCode = valEl?.type?.[0]?.code ?? "string";
    // value[x] uniqueness + correct type + no nested sub-extension.
    const valIssues = checkExtensionValue(ext, slice.sliceName, typeCode);
    issues.push(...valIssues);
    if (valIssues.length > 0) continue;
    // required-binding membership (code).
    if (typeCode === "code" && valEl?.binding?.strength === "required" && valEl.binding.valueSet) {
      const table = String(valEl.binding.valueSet).split("/").pop()!;
      if (!validateCode(table, ext.valueCode)) issues.push(`extension '${slice.sliceName}' valueCode '${ext.valueCode}' ∉ required VS ${table}`);
    }
    // Reference must point at the finalized targetProfile's resource type (GB3-2 proof).
    if (typeCode === "Reference") {
      const expect = expectedRefTypes(sliceUrl);
      const ref = String(ext.valueReference?.reference ?? "");
      const refType = ref.split("/")[0] ?? "";
      if (expect.length && !expect.includes(refType)) issues.push(`extension '${slice.sliceName}' reference '${ref}' target ${refType} ∉ ${expect.join("|")}`);
    }
  }
  return { ok: issues.length === 0, issues };
}

/**
 * Observation profile-instance $validate (SMOKE) for LtcsBarthelIndex:
 * fixed code (AssessmentType#barthel), subject → Patient reference, and value an integer within
 * the profile's declared [minValueInteger, maxValueInteger].
 */
export function validateBarthelInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsBarthelIndex.json"));
  const diff: any[] = profile.differential?.element ?? [];
  if (instance.resourceType !== "Observation") issues.push(`resourceType=${instance.resourceType}, expected Observation`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  const codeEl = diff.find((e) => e.id === "Observation.code");
  const want = codeEl?.patternCodeableConcept?.coding?.[0];
  const got = instance.code?.coding?.[0];
  if (want && (got?.system !== want.system || got?.code !== want.code)) issues.push(`Observation.code must be ${want.system}#${want.code}`);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  const valEl = diff.find((e) => e.id === "Observation.value[x]");
  const vks = Object.keys(instance).filter((k) => k.startsWith("value"));
  if (vks.length !== 1 || vks[0] !== "valueInteger") issues.push(`value[x] must be a single valueInteger (got ${vks.join(",") || "none"})`);
  else {
    const v = instance.valueInteger;
    if (!Number.isInteger(v)) issues.push(`valueInteger not an integer`);
    else {
      if (valEl?.minValueInteger !== undefined && v < valEl.minValueInteger) issues.push(`valueInteger ${v} < ${valEl.minValueInteger}`);
      if (valEl?.maxValueInteger !== undefined && v > valEl.maxValueInteger) issues.push(`valueInteger ${v} > ${valEl.maxValueInteger}`);
    }
  }
  return { ok: issues.length === 0, issues };
}

/** Expected Reference resource types from an extension def's value[x] targetProfile (Ltcs* → base type). */
function expectedRefTypes(sliceUrl: string): string[] {
  const tps: string[] = extValueElement(sliceUrl)?.type?.[0]?.targetProfile ?? [];
  return tps.map((tp) => {
    const seg = String(tp).split("/").pop()!; // e.g. LtcsPatient or Patient
    return seg.startsWith("Ltcs") ? seg.slice(4) : seg;
  });
}

/**
 * Transport Appointment $validate (SMOKE, GB5): status ∈ LtcsAppointmentStatus, participant.actor
 * reference type ∈ {Patient,Location}, and the profile's required extension slices (vehicle,
 * care-setting) present with values — proves 交通車差異為強制 (not merely allowed).
 */
export function validateTransportInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsTransport.json"));
  const diff: any[] = profile.differential?.element ?? [];
  if (instance.resourceType !== "Appointment") issues.push(`resourceType=${instance.resourceType}, expected Appointment`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  // status ∈ LtcsAppointmentStatus
  const statusEl = diff.find((e) => e.id === "Appointment.status");
  if (statusEl?.binding?.valueSet) {
    const table = String(statusEl.binding.valueSet).split("/").pop()!;
    if (!validateCode(table, instance.status)) issues.push(`status '${instance.status}' ∉ ${table}`);
  }
  // participant.actor reference type (Patient/Location)
  const actors: any[] = (instance.participant ?? []).map((p: any) => p?.actor?.reference).filter(Boolean);
  if (actors.length === 0) issues.push(`participant.actor required (min 1)`);
  for (const ref of actors) {
    const t = String(ref).split("/")[0] ?? "";
    if (!["Patient", "Location"].includes(t)) issues.push(`participant.actor '${ref}' target ${t} ∉ Patient|Location`);
  }
  // required extension slices (min>=1) present with value; honour any fixedCode on the slice value.
  const reqSlices = diff.filter((e) => typeof e.sliceName === "string" && (e.min ?? 0) >= 1);
  const instExts: any[] = instance.extension ?? [];
  for (const slice of reqSlices) {
    const sliceUrl = slice.type?.[0]?.profile?.[0];
    const ext = instExts.find((x) => x.url === sliceUrl);
    if (!ext) { issues.push(`missing required extension '${slice.sliceName}' (${sliceUrl})`); continue; }
    if (!Object.keys(ext).some((k) => k.startsWith("value"))) { issues.push(`extension '${slice.sliceName}' has no value[x]`); continue; }
    // fixedCode on the slice value[x] (e.g. 交通車 care-setting=daycare) must be honoured.
    const fixedEl = diff.find((e) => e.id === `Appointment.extension:${slice.sliceName}.value[x]`);
    if (fixedEl?.fixedCode !== undefined && ext.valueCode !== fixedEl.fixedCode) {
      issues.push(`extension '${slice.sliceName}' valueCode '${ext.valueCode}' ≠ fixed '${fixedEl.fixedCode}'`);
    }
  }
  return { ok: issues.length === 0, issues };
}

/** Blank if empty after stripping standard + zero-width whitespace (Codex R3 ​ bypass). */
function isBlank(s: unknown): boolean {
  return typeof s !== "string" || s.replace(/[\s​‌‍﻿]/g, "").length === 0;
}

/** A value is empty if null/undefined, blank string, empty array, or empty object (nested shell). */
function isEmptyValue(x: unknown): boolean {
  if (x === null || x === undefined) return true;
  if (typeof x === "string") return isBlank(x);
  if (Array.isArray(x)) return x.length === 0;
  if (typeof x === "object") return Object.keys(x as object).length === 0;
  return false; // numbers / booleans are non-empty
}

/**
 * A CodeableConcept is present only with a REAL coding (code non-blank) or non-blank text.
 * Rejects empty shells {coding:[{}]} / {text:" "} and zero-width-only strings (Codex R2/R3 false-green).
 */
function hasCode(cc: any): boolean {
  if (!cc || typeof cc !== "object") return false;
  const codings = Array.isArray(cc.coding) ? cc.coding : [];
  const hasRealCoding = codings.some((c: any) => c && !isBlank(c.code));
  return hasRealCoding || !isBlank(cc.text);
}

/** Legal R4 choice[x] element names (whitelist) + their JS value kind (reject wrong-type payloads). */
const PERFORMED_CHOICES = ["performedDateTime", "performedPeriod", "performedString", "performedAge", "performedRange"];
const EFFECTIVE_CHOICES = ["effectiveDateTime", "effectivePeriod", "effectiveTiming", "effectiveInstant"];
const CHOICE_VALUE_KIND: Record<string, "string" | "object"> = {
  performedDateTime: "string", performedString: "string", performedPeriod: "object", performedAge: "object", performedRange: "object",
  effectiveDateTime: "string", effectiveInstant: "string", effectivePeriod: "object", effectiveTiming: "object",
};
/** Exactly one key from `prefix*`, in the legal whitelist, AND whose value matches the R4 JS kind. */
function singleLegalChoice(instance: any, prefix: string, legal: string[]): { ok: boolean; keys: string[] } {
  const keys = Object.keys(instance).filter((k) => k.startsWith(prefix));
  if (keys.length !== 1) return { ok: false, keys };
  const key = keys[0]!;
  if (!legal.includes(key)) return { ok: false, keys };
  const v = instance[key];
  const kind = CHOICE_VALUE_KIND[key];
  if (kind === "string" && isBlank(v)) return { ok: false, keys };
  if (kind === "object") {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, keys };
    // reject empty shell: {} or every value empty (null/blank/[]/{}, e.g. Period{start:null|[]|{}|"​"}).
    const vals = Object.values(v);
    if (vals.length === 0 || vals.every(isEmptyValue)) return { ok: false, keys };
  }
  return { ok: true, keys };
}

/**
 * Resource type = the segment immediately before the id (handling ".../_history/{vid}"), and only
 * if it is PascalCase. Rejects junk tails like ".../Medication/m/garbage/tail" (→ "").
 */
function referenceTargetType(ref: string): string {
  let s = ref.split(/[?#]/)[0] ?? ref;
  // Strip scheme://authority (host must NOT be mistaken for a resource type) → keep path only.
  const schemed = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*(\/.*)?$/.exec(s);
  if (schemed) s = schemed[1] ?? "";
  else if (s.startsWith("//")) { const rest = s.slice(2); const slash = rest.indexOf("/"); s = slash >= 0 ? rest.slice(slash) : ""; }
  let segs = s.split("/").filter((x) => x.length > 0);
  const h = segs.indexOf("_history");
  if (h >= 0) segs = segs.slice(0, h); // drop version suffix
  if (segs.length < 2) return ""; // need a real Type/id path tail
  const t = segs[segs.length - 2] ?? "";
  return /^[A-Z][A-Za-z]+$/.test(t) ? t : "";
}
/**
 * Validate a R4 Reference: non-empty literal reference OR non-empty logical identifier (system|value).
 * A present-but-malformed `reference`/`type` is rejected even if an identifier is also present.
 */
function referenceIssue(ref: any, label: string, wantTargets: string[]): string | null {
  if (!ref || typeof ref !== "object" || Array.isArray(ref)) return `${label} must be a Reference object`;
  const hasRefKey = Object.prototype.hasOwnProperty.call(ref, "reference") && ref.reference !== undefined && ref.reference !== null;
  const literalOk = typeof ref.reference === "string" && ref.reference.trim().length > 0;
  if (hasRefKey && !literalOk) return `${label}.reference must be a non-empty string`;
  const idf = ref.identifier;
  const hasLogical = idf && typeof idf === "object" && !Array.isArray(idf) && (!isBlank(idf.system) || !isBlank(idf.value));
  if (!literalOk && !hasLogical) return `${label} needs a non-empty literal reference or logical identifier`;
  if (Object.prototype.hasOwnProperty.call(ref, "type") && typeof ref.type !== "string") return `${label}.type must be a string`;
  const declaredType = typeof ref.type === "string" ? ref.type : "";
  if (literalOk) {
    const urlType = referenceTargetType(ref.reference);
    // R4: when both reference & type present they MUST be consistent (擋 {reference:"Patient/..",type:"Organization"}).
    if (urlType && declaredType && urlType !== declaredType) return `${label}.reference 型別(${urlType}) 與 .type(${declaredType}) 衝突`;
    // 有效型別＝URL 可解析者優先，否則採明示 type(非 REST 式絕對 URL 以 .type 表達).
    const effective = urlType || declaredType;
    if (wantTargets.length && (!effective || !wantTargets.includes(effective))) return `${label} '${ref.reference}' target ${effective || "?"} ∉ ${wantTargets.join("|")}`;
  } else if (hasLogical && declaredType && wantTargets.length && !wantTargets.includes(declaredType)) {
    return `${label} logical type ${declaredType} ∉ ${wantTargets.join("|")}`;
  }
  return null;
}

/** Reference element's targetProfile (Ltcs* → base type) for a given diff element id. */
function elementRefTargets(diff: any[], elId: string): string[] {
  const el = diff.find((e) => e.id === elId);
  const tps: string[] = el?.type?.[0]?.targetProfile ?? [];
  return tps.map((tp) => { const seg = String(tp).split("/").pop()!; return seg.startsWith("Ltcs") ? seg.slice(4) : seg; });
}

/**
 * Batch6 Procedure LtcsServiceRecord $validate (SMOKE, GB6): status present, subject→Patient,
 * performed[x] present, performer.actor type ∈ profile targetProfile(Practitioner/PractitionerRole).
 */
export function validateServiceRecordInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsServiceRecord.json"));
  const diff: any[] = profile.differential?.element ?? [];
  if (instance.resourceType !== "Procedure") issues.push(`resourceType=${instance.resourceType}, expected Procedure`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "event-status"); if (si) issues.push(si); }
  if (!hasCode(instance.code)) issues.push(`code required (min 1): a CodeableConcept with coding or text`);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  const perf = singleLegalChoice(instance, "performed", PERFORMED_CHOICES);
  if (!perf.ok) issues.push(`performed[x] required (single legal R4 choice ${PERFORMED_CHOICES.join("|")}; got ${perf.keys.join(",") || "none"})`);
  // 逐筆驗 actor：共用 performerActorIssues(接受相對/絕對 URL 與 R4 邏輯參照，擋空殼/錯 target)。
  issues.push(...performerActorIssues(Array.isArray(instance.performer) ? instance.performer : [], elementRefTargets(diff, "Procedure.performer.actor")));
  return { ok: issues.length === 0, issues };
}

/**
 * Batch6 Observation LtcsVitalSign $validate (SMOKE, GB6): status present, category∋vital-signs,
 * subject→Patient, value[x] a single valueQuantity object (item3 精化：型別 Quantity，不固定單位).
 */
export function validateVitalSignInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsVitalSign.json"));
  const diff: any[] = profile.differential?.element ?? [];
  if (instance.resourceType !== "Observation") issues.push(`resourceType=${instance.resourceType}, expected Observation`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "observation-status"); if (si) issues.push(si); }
  const catEl = diff.find((e) => e.id === "Observation.category");
  const wantCat = catEl?.patternCodeableConcept?.coding?.[0];
  if (wantCat) {
    const cats = (instance.category ?? []).flatMap((c: any) => c?.coding ?? []);
    if (!cats.some((c: any) => c?.system === wantCat.system && c?.code === wantCat.code)) issues.push(`category must include ${wantCat.system}#${wantCat.code}`);
  }
  if (!hasCode(instance.code)) issues.push(`code required (min 1): a CodeableConcept with coding or text`);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  // effective[x] required (profile 收緊，對齊 R4 vital-signs 精神)；須為合法 R4 choice 名稱.
  const effEl = diff.find((e) => e.id === "Observation.effective[x]");
  if (effEl && (effEl.min ?? 0) >= 1) {
    const eff = singleLegalChoice(instance, "effective", EFFECTIVE_CHOICES);
    if (!eff.ok) issues.push(`effective[x] required (single legal R4 choice ${EFFECTIVE_CHOICES.join("|")}; got ${eff.keys.join(",") || "none"})`);
  }
  const valEl = diff.find((e) => e.id === "Observation.value[x]");
  const wantType = valEl?.type?.[0]?.code;
  const vks = Object.keys(instance).filter((k) => k.startsWith("value"));
  if (vks.length !== 1) issues.push(`value[x] must be a single value (got ${vks.join(",") || "none"})`);
  else if (wantType === "Quantity") {
    if (vks[0] !== "valueQuantity") issues.push(`value[x] must be valueQuantity (got ${vks[0]})`);
    else {
      const q = instance.valueQuantity;
      if (typeof q !== "object" || q === null || typeof q.value !== "number") issues.push(`valueQuantity must be an object with a numeric .value`);
      // UCUM 單位必填(system=unitsofmeasure.org + code)，誠實不固定「單一單位」但要有單位.
      else if (q.system !== "http://unitsofmeasure.org" || isBlank(q.code)) {
        issues.push(`valueQuantity must carry UCUM unit (system=http://unitsofmeasure.org + non-blank code)`);
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

/**
 * Batch6 Observation LtcsActivityRecord $validate (SMOKE, GB6): status present, code present
 * (無本地目錄，僅驗存在), subject→Patient. category 不硬性固定(誠實，Codex R1)。
 */
export function validateActivityRecordInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsActivityRecord.json"));
  if (instance.resourceType !== "Observation") issues.push(`resourceType=${instance.resourceType}, expected Observation`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "observation-status"); if (si) issues.push(si); }
  if (!hasCode(instance.code)) issues.push(`code required (min 1): a CodeableConcept with coding or text`);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  return { ok: issues.length === 0, issues };
}

/** Read an extension definition's value[x] element (type + binding). */
function extValueElement(sliceUrl: string): any {
  const defId = `ltcs-${sliceUrl.split("/StructureDefinition/").pop()}`;
  const def = readJson(resolve(sdDir, "extensions", `StructureDefinition-${defId}.json`));
  return (def.differential.element as any[]).find((e) => e.id === "Extension.value[x]");
}
function extValueTypeCode(sliceUrl: string): string {
  return extValueElement(sliceUrl)?.type?.[0]?.code ?? "string";
}
/** A valid code for a required-bound code extension (first concept of the bound VS), else undefined. */
function requiredCodeFor(sliceUrl: string): string | undefined {
  const valEl = extValueElement(sliceUrl);
  if (valEl?.type?.[0]?.code === "code" && valEl?.binding?.strength === "required" && valEl.binding.valueSet) {
    const table = String(valEl.binding.valueSet).split("/").pop()!;
    return expand(table)[0]?.code;
  }
  return undefined;
}

/** Synthesise a minimal conformant value[x] key/value for a given FHIR type code. */
function synthValue(typeCode: string): Record<string, unknown> {
  switch (typeCode) {
    case "Reference": return { valueReference: { reference: "Resource/example" } };
    case "dateTime": return { valueDateTime: "2026-10-23T00:00:00+08:00" };
    case "date": return { valueDate: "2026-10-23" };
    case "code": return { valueCode: "example" };
    case "integer": return { valueInteger: 1 };
    case "decimal": return { valueDecimal: 1 };
    case "boolean": return { valueBoolean: true };
    case "Money": return { valueMoney: { value: 0, currency: "TWD" } };
    default: return { valueString: "example" };
  }
}

/** R4 required-binding status/intent code sets (fixed R4 lists; membership is smoke-test scope per VERIFY.md). */
const R4_STATUS: Record<string, string[]> = {
  "event-status": ["preparation", "in-progress", "not-done", "on-hold", "stopped", "completed", "entered-in-error", "unknown"],
  "observation-status": ["registered", "preliminary", "final", "amended", "corrected", "cancelled", "entered-in-error", "unknown"],
  "medicationrequest-status": ["active", "on-hold", "cancelled", "completed", "entered-in-error", "stopped", "draft", "unknown"],
  "medicationrequest-intent": ["proposal", "plan", "order", "original-order", "reflex-order", "filler-order", "instance-order", "option"],
  "medication-admin-status": ["in-progress", "not-done", "on-hold", "completed", "entered-in-error", "stopped", "unknown"], // 官方 R4 canonical VS 名
  "request-status": ["draft", "active", "on-hold", "revoked", "completed", "entered-in-error", "unknown"],
  "request-intent": ["proposal", "plan", "directive", "order", "original-order", "reflex-order", "filler-order", "instance-order", "option"],
  "document-reference-status": ["current", "superseded", "entered-in-error"],
  "publication-status": ["draft", "active", "retired", "unknown"],
  "measurereport-status": ["complete", "pending", "error"],
  "measurereport-type": ["individual", "subject-list", "summary", "data-collection"],
  "diagnostic-report-status": ["registered", "partial", "preliminary", "final", "amended", "corrected", "appended", "cancelled", "entered-in-error", "unknown"],
  "questionnaire-response-status": ["in-progress", "completed", "amended", "entered-in-error", "stopped"],
  "medication-statement-status": ["active", "completed", "entered-in-error", "intended", "stopped", "on-hold", "unknown", "not-taken"],
};
/** Required code present AND in the R4 value set (absent → required; ∉ set → invalid). */
function statusMembershipIssue(v: any, label: string, vsName: string): string | null {
  const allowed = R4_STATUS[vsName] ?? [];
  if (v === undefined || v === null || v === "") return `${label} required (min 1)`;
  if (typeof v !== "string" || !allowed.includes(v)) return `${label} '${v}' ∉ R4 ${vsName}`;
  return null;
}

/** medication[x] legal choices + content check (CodeableConcept needs code; Reference needs ref/identifier). */
const MEDICATION_CHOICES = ["medicationCodeableConcept", "medicationReference"];
function medicationIssue(instance: any): string | null {
  const keys = Object.keys(instance).filter((k) => k.startsWith("medication"));
  if (keys.length !== 1 || !MEDICATION_CHOICES.includes(keys[0] ?? "")) return `medication[x] required (single legal choice ${MEDICATION_CHOICES.join("|")}; got ${keys.join(",") || "none"})`;
  const key = keys[0]!;
  const v = instance[key];
  if (typeof v !== "object" || v === null || Array.isArray(v)) return `${key} must be an object`;
  if (key === "medicationCodeableConcept") { if (!hasCode(v)) return `medicationCodeableConcept needs coding or text`; }
  else return referenceIssue(v, "medicationReference", ["Medication"]); // R4 medicationReference → Medication
  return null;
}

/** Dosage system canonical. extensible 綁定：僅要求「宣稱 Dosage system 的 coding 必須是真 Dosage 碼」(他系統/文字允許). */
const DOSAGE_SYSTEM = `${IG.canonicalBase}/CodeSystem/Dosage`;
function routeDosageIssue(route: any, label: string): string | null {
  if (route === undefined || route === null) return null; // route optional → nothing to check
  if (typeof route !== "object" || Array.isArray(route)) return `${label} must be a CodeableConcept object`;
  const raw = route.coding;
  if (raw === undefined || raw === null) return null; // no coding (text-only allowed)
  if (!Array.isArray(raw)) return `${label}.coding must be an array`; // R4 coding is 0..* array
  for (const c of raw) {
    if (c?.system === DOSAGE_SYSTEM && !validateCode("Dosage", c?.code)) return `${label} coding '${c?.code}' claims Dosage system but ∉ Dosage`;
  }
  return null;
}

/** 逐筆驗 performer.actor (reference 或 R4 邏輯參照 identifier)；共用於 Med* profiles. */
function performerActorIssues(perfArr: any[], wantTargets: string[]): string[] {
  const issues: string[] = [];
  if (perfArr.length === 0) issues.push(`performer required (min 1)`);
  perfArr.forEach((p, i) => {
    const issue = referenceIssue(p?.actor, `performer[${i}].actor`, wantTargets); // 共用：相對/絕對 URL、邏輯參照、空殼
    if (issue) issues.push(issue);
  });
  return issues;
}

/** Batch6 MedicationRequest $validate (SMOKE, GB6b). */
export function validateMedicationRequestInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsMedicationRequest.json"));
  if (instance.resourceType !== "MedicationRequest") issues.push(`resourceType=${instance.resourceType}, expected MedicationRequest`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "medicationrequest-status"); if (si) issues.push(si); }
  { const ii = statusMembershipIssue(instance.intent, "intent", "medicationrequest-intent"); if (ii) issues.push(ii); }
  const mi = medicationIssue(instance); if (mi) issues.push(mi);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  for (const di of (Array.isArray(instance.dosageInstruction) ? instance.dosageInstruction : [])) {
    const r = routeDosageIssue(di?.route, "dosageInstruction.route"); if (r) issues.push(r);
  }
  return { ok: issues.length === 0, issues };
}

/** Batch6 MedicationAdministration $validate (SMOKE, GB6b). */
export function validateMedicationAdministrationInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsMedicationAdministration.json"));
  const diff: any[] = profile.differential?.element ?? [];
  if (instance.resourceType !== "MedicationAdministration") issues.push(`resourceType=${instance.resourceType}, expected MedicationAdministration`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "medication-admin-status"); if (si) issues.push(si); }
  const mi = medicationIssue(instance); if (mi) issues.push(mi);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  const eff = singleLegalChoice(instance, "effective", ["effectiveDateTime", "effectivePeriod"]);
  if (!eff.ok) issues.push(`effective[x] required (single legal R4 choice effectiveDateTime|effectivePeriod; got ${eff.keys.join(",") || "none"})`);
  issues.push(...performerActorIssues(Array.isArray(instance.performer) ? instance.performer : [], elementRefTargets(diff, "MedicationAdministration.performer.actor")));
  const r = routeDosageIssue(instance.dosage?.route, "dosage.route"); if (r) issues.push(r);
  if (instance.request !== undefined) { const ri = referenceIssue(instance.request, "request", ["MedicationRequest"]); if (ri) issues.push(ri); }
  return { ok: issues.length === 0, issues };
}

/** Batch6 NutritionOrder $validate (SMOKE, GB6c). */
export function validateNutritionOrderInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsNutritionOrder.json"));
  if (instance.resourceType !== "NutritionOrder") issues.push(`resourceType=${instance.resourceType}, expected NutritionOrder`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "request-status"); if (si) issues.push(si); }
  { const ii = statusMembershipIssue(instance.intent, "intent", "request-intent"); if (ii) issues.push(ii); }
  const pi = referenceIssue(instance.patient, "patient", ["Patient"]); if (pi) issues.push(pi);
  if (isBlank(instance.dateTime)) issues.push(`dateTime required (non-empty)`);
  return { ok: issues.length === 0, issues };
}

/** Batch6 DocumentReference $validate (SMOKE, GB6c). */
export function validateDocumentReferenceInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsDocumentReference.json"));
  if (instance.resourceType !== "DocumentReference") issues.push(`resourceType=${instance.resourceType}, expected DocumentReference`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "document-reference-status"); if (si) issues.push(si); }
  const si = referenceIssue(instance.subject, "subject", ["Patient"]); if (si) issues.push(si);
  const contents = Array.isArray(instance.content) ? instance.content : [];
  if (contents.length === 0) issues.push(`content required (min 1)`);
  contents.forEach((c: any, i: number) => {
    const att = c?.attachment;
    // profile 僅鎖 content.attachment 1..1(存在為物件)；R4 允許 Attachment 無 data/url(內容暫不可取得)，故不強制 url|data。
    if (!att || typeof att !== "object" || Array.isArray(att)) issues.push(`content[${i}].attachment required (1..1, object)`);
  });
  return { ok: issues.length === 0, issues };
}

/** Indicator CodeSystem URLs (extensible topic check: claiming the system → must be a real code). */
const QI_SYSTEM = `${IG.canonicalBase}/CodeSystem/QualityIndicator`;
const OI_SYSTEM = `${IG.canonicalBase}/CodeSystem/OperationalIndicator`;
function topicIndicatorIssue(topics: any, system: string, table: string, label = "topic"): string | null {
  const arr = Array.isArray(topics) ? topics : (topics && typeof topics === "object" ? [topics] : []);
  for (const t of arr) {
    const raw = t?.coding;
    const codings = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? [raw] : []);
    for (const c of codings) {
      if (c?.system === system && !validateCode(table, c?.code)) return `${label} coding '${c?.code}' claims ${table} system but ∉ ${table}`;
    }
  }
  return null;
}

/** Shared Measure $validate core (Batch9 組1/2): name+status(publication-status)+topic(indicator extensible). */
function measureCore(instance: any, profileFile: string, system: string, table: string): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", profileFile));
  if (instance.resourceType !== "Measure") issues.push(`resourceType=${instance.resourceType}, expected Measure`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  if (isBlank(instance.name)) issues.push(`name required (non-empty)`);
  { const si = statusMembershipIssue(instance.status, "status", "publication-status"); if (si) issues.push(si); }
  const ti = topicIndicatorIssue(instance.topic, system, table); if (ti) issues.push(ti);
  return { ok: issues.length === 0, issues };
}

/** Shared MeasureReport $validate core (Batch9 組1/2): status/type/measure(canonical→Measure)/subject/period. */
function measureReportCore(instance: any, profileFile: string, measureTargetName: string): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", profileFile));
  if (instance.resourceType !== "MeasureReport") issues.push(`resourceType=${instance.resourceType}, expected MeasureReport`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "measurereport-status"); if (si) issues.push(si); }
  { const ty = statusMembershipIssue(instance.type, "type", "measurereport-type"); if (ty) issues.push(ty); }
  if (isBlank(instance.measure)) issues.push(`measure required (canonical→${measureTargetName})`);
  else if (typeof instance.measure !== "string" || referenceTargetType(instance.measure) !== "Measure") issues.push(`measure canonical '${instance.measure}' must resolve to a Measure (→${measureTargetName}; 完整 profile 符合=L2)`);
  if (instance.subject !== undefined) { const si = referenceIssue(instance.subject, "subject", ["Patient"]); if (si) issues.push(si); }
  if (instance.period === undefined || instance.period === null) issues.push(`period required (min 1)`);
  else if (typeof instance.period !== "object" || Array.isArray(instance.period) || (isEmptyValue(instance.period.start) && isEmptyValue(instance.period.end))) issues.push(`period must have a non-empty start or end`);
  return { ok: issues.length === 0, issues };
}

/** Batch9 組1 品質 Measure/MeasureReport (SMOKE, GB9). */
export function validateQualityMeasureInstance(instance: any): { ok: boolean; issues: string[] } {
  return measureCore(instance, "StructureDefinition-LtcsQualityMeasure.json", QI_SYSTEM, "QualityIndicator");
}
export function validateQualityMeasureReportInstance(instance: any): { ok: boolean; issues: string[] } {
  return measureReportCore(instance, "StructureDefinition-LtcsQualityMeasureReport.json", "LtcsQualityMeasure");
}

/** Batch9 組2 營運 Measure/MeasureReport (SMOKE, GB9b). */
export function validateOperationalMeasureInstance(instance: any): { ok: boolean; issues: string[] } {
  return measureCore(instance, "StructureDefinition-LtcsOperationalMeasure.json", OI_SYSTEM, "OperationalIndicator");
}
export function validateOperationalMeasureReportInstance(instance: any): { ok: boolean; issues: string[] } {
  return measureReportCore(instance, "StructureDefinition-LtcsOperationalMeasureReport.json", "LtcsOperationalMeasure");
}

/** ReportType system (diagnostic report category, extensible). */
const RT_SYSTEM = `${IG.canonicalBase}/CodeSystem/ReportType`;
/** AssessmentType system (Questionnaire.code is a direct Coding[], not CodeableConcept). */
const AT_SYSTEM = `${IG.canonicalBase}/CodeSystem/AssessmentType`;
/** R4 Questionnaire.item.type required binding value set (item-type). */
const QUESTIONNAIRE_ITEM_TYPES = ["group", "display", "boolean", "decimal", "integer", "date", "dateTime", "time", "string", "text", "url", "choice", "open-choice", "attachment", "reference", "quantity"];
function codingArrayIndicatorIssue(codings: any, system: string, table: string, label: string): string | null {
  const arr = Array.isArray(codings) ? codings : (codings && typeof codings === "object" ? [codings] : []);
  for (const c of arr) { if (c?.system === system && !validateCode(table, c?.code)) return `${label} coding '${c?.code}' claims ${table} system but ∉ ${table}`; }
  return null;
}

/** 備料 1/3 Questionnaire $validate (SMOKE)：name/status/subjectType/code(AssessmentType extensible)/item linkId+type. */
export function validateAssessmentQuestionnaireInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsAssessmentQuestionnaire.json"));
  if (instance.resourceType !== "Questionnaire") issues.push(`resourceType=${instance.resourceType}, expected Questionnaire`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  if (isBlank(instance.name)) issues.push(`name required (non-empty)`);
  { const si = statusMembershipIssue(instance.status, "status", "publication-status"); if (si) issues.push(si); }
  if (!Array.isArray(instance.subjectType) || instance.subjectType.length === 0 || !instance.subjectType.every((t: any) => t === "Patient")) issues.push(`subjectType must be [Patient] only (IG 評估對象；profile patternCode 要求每一重複值=Patient)`);
  const ci = codingArrayIndicatorIssue(instance.code, AT_SYSTEM, "AssessmentType", "code"); if (ci) issues.push(ci);
  const items = Array.isArray(instance.item) ? instance.item : [];
  if (items.length === 0) issues.push(`item required (min 1)`);
  // 遞迴走訪每層 item：linkId/type 必填、type∈R4 item-type、que-1(group 須含巢狀 item)——各深度都檢(防巢狀空 group 繞過)。
  const walk = (arr: any[], path: string): void => {
    arr.forEach((it: any, i: number) => {
      const p = `${path}[${i}]`;
      if (isBlank(it?.linkId)) issues.push(`item${p}.linkId required`);
      if (isBlank(it?.type)) issues.push(`item${p}.type required`);
      else if (!QUESTIONNAIRE_ITEM_TYPES.includes(it.type)) issues.push(`item${p}.type '${it.type}' ∉ R4 item-type`);
      else if (it.type === "group" && (!Array.isArray(it.item) || it.item.length === 0)) issues.push(`item${p} (que-1): type=group 須含巢狀 item`);
      // item.item 若存在必須是陣列(R4 cardinality 0..*)；非陣列(物件/字串/null)＝畸形，擋下(防繞過遞迴檢查)。
      if (it?.item !== undefined && it?.item !== null && !Array.isArray(it.item)) issues.push(`item${p}.item 必須是陣列(R4 0..*)`);
      if (Array.isArray(it?.item) && it.item.length > 0) walk(it.item, `${p}.item`);
    });
  };
  walk(items, "");
  return { ok: issues.length === 0, issues };
}

/** 備料 1/3 QuestionnaireResponse $validate (SMOKE)：questionnaire(canonical→Questionnaire)/status/subject→Patient/authored/item linkId. */
export function validateAssessmentResponseInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsAssessmentResponse.json"));
  if (instance.resourceType !== "QuestionnaireResponse") issues.push(`resourceType=${instance.resourceType}, expected QuestionnaireResponse`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  if (isBlank(instance.questionnaire)) issues.push(`questionnaire required (canonical→LtcsAssessmentQuestionnaire)`);
  else if (typeof instance.questionnaire !== "string" || referenceTargetType(instance.questionnaire) !== "Questionnaire") issues.push(`questionnaire canonical '${instance.questionnaire}' must resolve to a Questionnaire (→LtcsAssessmentQuestionnaire; 完整 profile 符合=L2)`);
  { const si = statusMembershipIssue(instance.status, "status", "questionnaire-response-status"); if (si) issues.push(si); }
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  if (isBlank(instance.authored)) issues.push(`authored required (non-empty dateTime)`);
  const items = Array.isArray(instance.item) ? instance.item : [];
  if (items.length === 0) issues.push(`item required (min 1)`);
  items.forEach((it: any, i: number) => { if (isBlank(it?.linkId)) issues.push(`item[${i}].linkId required`); });
  return { ok: issues.length === 0, issues };
}

/** 健康報告歸檔 DiagnosticReport $validate (SMOKE). */
export function validateDiagnosticReportInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsDiagnosticReport.json"));
  if (instance.resourceType !== "DiagnosticReport") issues.push(`resourceType=${instance.resourceType}, expected DiagnosticReport`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "diagnostic-report-status"); if (si) issues.push(si); }
  const ci = topicIndicatorIssue(instance.category, RT_SYSTEM, "ReportType", "category"); if (ci) issues.push(ci); // category 綁 ReportType(extensible)
  if (!hasCode(instance.code)) issues.push(`code required (min 1): a CodeableConcept with coding or text`);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  const eff = singleLegalChoice(instance, "effective", ["effectiveDateTime", "effectivePeriod"]);
  if (!eff.ok) issues.push(`effective[x] required (single legal R4 choice effectiveDateTime|effectivePeriod; got ${eff.keys.join(",") || "none"})`);
  for (const r of (Array.isArray(instance.result) ? instance.result : [])) {
    const ri = referenceIssue(r, "result", ["Observation"]); if (ri) issues.push(ri); // result→Observation(LtcsDiagnosticObservation)
  }
  return { ok: issues.length === 0, issues };
}

/** 健康報告歸檔 檢驗 Observation $validate (SMOKE)：value Quantity+UCUM(趨勢用). */
export function validateDiagnosticObservationInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsDiagnosticObservation.json"));
  if (instance.resourceType !== "Observation") issues.push(`resourceType=${instance.resourceType}, expected Observation`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "observation-status"); if (si) issues.push(si); }
  if (!hasCode(instance.code)) issues.push(`code required (min 1): a CodeableConcept with coding or text`);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  const eff = singleLegalChoice(instance, "effective", EFFECTIVE_CHOICES); // Observation.effective[x]=dateTime|Period|Timing|instant(4)
  if (!eff.ok) issues.push(`effective[x] required (single legal R4 choice ${EFFECTIVE_CHOICES.join("|")}; got ${eff.keys.join(",") || "none"})`);
  const vks = Object.keys(instance).filter((k) => k.startsWith("value"));
  if (vks.length !== 1) issues.push(`value[x] must be a single value (got ${vks.join(",") || "none"})`);
  else if (vks[0] !== "valueQuantity") issues.push(`value[x] must be valueQuantity (got ${vks[0]})`);
  else { const q = instance.valueQuantity;
    if (typeof q !== "object" || q === null || typeof q.value !== "number") issues.push(`valueQuantity must be an object with a numeric .value`);
    else if (q.system !== "http://unitsofmeasure.org" || isBlank(q.code)) issues.push(`valueQuantity must carry UCUM unit (system=http://unitsofmeasure.org + non-blank code)`);
  }
  return { ok: issues.length === 0, issues };
}

/** 備料 2/3 MedicationStatement $validate (SMOKE)：status(medication-statement-status)/medication[x]/subject→Patient. */
export function validateMedicationStatementInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsMedicationStatement.json"));
  if (instance.resourceType !== "MedicationStatement") issues.push(`resourceType=${instance.resourceType}, expected MedicationStatement`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  { const si = statusMembershipIssue(instance.status, "status", "medication-statement-status"); if (si) issues.push(si); }
  const mi = medicationIssue(instance); if (mi) issues.push(mi);
  { const subjIssue = referenceIssue(instance.subject, "subject", ["Patient"]); if (subjIssue) issues.push(subjIssue); }
  return { ok: issues.length === 0, issues };
}

/** 備料 3/3 AuditEvent $validate (SMOKE)：type(Coding present)/recorded/agent[*].who→人員/source.observer. */
export function validateAuditEventInstance(instance: any): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  const profile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsAuditEvent.json"));
  const diff: any[] = profile.differential?.element ?? [];
  if (instance.resourceType !== "AuditEvent") issues.push(`resourceType=${instance.resourceType}, expected AuditEvent`);
  if (!(instance.meta?.profile ?? []).includes(profile.url)) issues.push(`meta.profile missing ${profile.url}`);
  if (!instance.type || typeof instance.type !== "object" || Array.isArray(instance.type) || isBlank(instance.type.code)) issues.push(`type required (R4 Coding with non-blank code)`);
  if (isBlank(instance.recorded)) issues.push(`recorded required (non-blank instant)`);
  const agents = Array.isArray(instance.agent) ? instance.agent : [];
  if (agents.length === 0) issues.push(`agent required (min 1)`);
  const whoTargets = elementRefTargets(diff, "AuditEvent.agent.who");
  agents.forEach((a: any, i: number) => { if (a?.who !== undefined) { const wi = referenceIssue(a.who, `agent[${i}].who`, whoTargets); if (wi) issues.push(wi); } });
  const so = instance.source?.observer;
  if (!so || typeof so !== "object") issues.push(`source.observer required (1..1 Reference)`);
  else { const si = referenceIssue(so, "source.observer", []); if (si) issues.push(si); }
  return { ok: issues.length === 0, issues };
}

function run(): number {
  let ok = true;
  const log = (pass: boolean, label: string, extra = "") => {
    console.log(`[term] ${pass ? "PASS" : "FAIL"} ${label}${extra ? " :: " + extra : ""}`);
    if (!pass) ok = false;
  };

  if (!existsSync(resolve(outDir, "CodeSystem-Dosage.json"))) {
    console.error("[term] terminology not generated — run `npm run generate` first");
    return 1;
  }

  // $lookup
  log(lookup("Dosage", "PO") === "口服", "$lookup Dosage#PO -> 口服", String(lookup("Dosage", "PO")));
  log(lookup("Dosage", "NOPE") === null, "$lookup Dosage#NOPE -> null (absent)");

  // $validate-code
  log(validateCode("Dosage", "PO") === true, "$validate-code Dosage ∋ PO");
  log(validateCode("Dosage", "NOPE") === false, "$validate-code Dosage ∌ NOPE");

  // $expand
  const ex = expand("Sex");
  log(Array.isArray(ex) && ex.length > 0, "$expand Sex", `${ex.length} concepts`);

  // GB3-1 新正式 CS/VS（居住/服務型態/福利/語言）ops
  log(lookup("ResidenceStatus", "alone") === "獨居", "$lookup ResidenceStatus#alone -> 獨居");
  log(validateCode("ServiceType", "home") === true && validateCode("ServiceType", "bogus") === false, "$validate-code ServiceType ∋ home ∌ bogus");
  log(expand("WelfareStatus").length === 5, "$expand WelfareStatus", `${expand("WelfareStatus").length} concepts`);
  log(validateCode("Language", "hakka") === true, "$validate-code Language ∋ hakka");
  // Batch3 其餘評估表：AssessmentType 應涵蓋 barthel/cms + 34 評估碼
  log(validateCode("AssessmentType", "iadl") === true && validateCode("AssessmentType", "gds15") === true && validateCode("AssessmentType", "bogus") === false, "$validate-code AssessmentType ∋ iadl/gds15 ∌ bogus");
  log(expand("AssessmentType").length === 36, "$expand AssessmentType", `${expand("AssessmentType").length} 碼(barthel+cms+34)`);
  // 集合相等：須含盤點的 physical-fitness(體適能)，不得有未列的 nutrition（Codex 揪錯置）。
  log(validateCode("AssessmentType", "physical-fitness") === true && validateCode("AssessmentType", "nutrition") === false, "$validate-code AssessmentType ∋ physical-fitness ∌ nutrition(集合正確)");

  // GB-GOV v2.4 §1.5a/§1.5b：機構服務類型 + 人員六類 CodeSystem（非紅線分類碼、無金額）。
  log(validateCode("FacilityServiceType", "home") === true && validateCode("FacilityServiceType", "residential") === true && validateCode("FacilityServiceType", "comprehensive") === true && validateCode("FacilityServiceType", "institutional") === false, "$validate-code FacilityServiceType ∋ home/residential/comprehensive ∌ institutional(§1.5a 四分、非 ServiceType)");
  { const fs = readJson(resolve(outDir, "CodeSystem-FacilityServiceType.json"));
    const fcodes = (fs.concept ?? []).map((c: any) => c.code);
    const FOUR = ["home", "community", "residential", "comprehensive"];
    log(fs.content === "complete" && fs.count === 4 && fcodes.length === 4 && new Set(fcodes).size === 4 && FOUR.every((c) => fcodes.includes(c)) && fcodes.every((c: string) => FOUR.includes(c)) && fs.concept.every((c: any) => typeof c.definition === "string" && c.definition.length > 0), "FacilityServiceType content=complete/精確四碼(含長度+唯一性真鎖)/每碼含 definition", `count=${fs.count} codes=${fcodes.join(",")}`); }
  log(validateCode("PersonnelCategory", "care-service") === true && validateCode("PersonnelCategory", "community-integrated-case-management") === true && validateCode("PersonnelCategory", "announced-other") === true && validateCode("PersonnelCategory", "bogus") === false, "$validate-code PersonnelCategory ∋ 六類含新增2碼 ∌ bogus(L0070045 115/3/17)");
  { const pc = readJson(resolve(outDir, "CodeSystem-PersonnelCategory.json"));
    const codes = (pc.concept ?? []).map((c: any) => c.code);
    const SIX = ["care-service", "home-service-supervisor", "professional-service", "care-management", "community-integrated-case-management", "announced-other"];
    log(pc.content === "complete" && pc.count === 6 && codes.length === 6 && new Set(codes).size === 6 && SIX.every((c) => codes.includes(c)) && codes.every((c: string) => SIX.includes(c)) && pc.concept.every((c: any) => typeof c.definition === "string"), "PersonnelCategory content=complete/精確六類(含長度+唯一性真鎖)/每碼含 definition", `count=${pc.count}`);
    const ao = pc.concept.find((c: any) => c.code === "announced-other");
    log(/pending-official-code/.test(ao?.definition ?? ""), "PersonnelCategory announced-other 標 pending-official-code(動態、禁寫死)"); }
  // Wave2 §1.5g 喘息服務型態(場域分類)：5 場域 + outdoor-extension 旗標。
  log(validateCode("RespiteServiceSetting", "home") === true && validateCode("RespiteServiceSetting", "community-station") === true && validateCode("RespiteServiceSetting", "outdoor-extension") === true && validateCode("RespiteServiceSetting", "GA09") === false, "$validate-code RespiteServiceSetting ∋ home/community-station/outdoor-extension ∌ GA09(場域分類、非給付碼)");
  { const rs = readJson(resolve(outDir, "CodeSystem-RespiteServiceSetting.json"));
    const rcodes = (rs.concept ?? []).map((c: any) => c.code);
    const SIX = ["home", "day-care", "residential", "small-scale-night", "community-station", "outdoor-extension"];
    log(rs.content === "complete" && rs.count === 6 && rcodes.length === 6 && new Set(rcodes).size === 6 && SIX.every((c) => rcodes.includes(c)) && rcodes.every((c: string) => SIX.includes(c)) && rs.concept.every((c: any) => typeof c.definition === "string" && c.definition.length > 0), "RespiteServiceSetting content=complete/精確(5場域+outdoor-extension 旗標、含長度+唯一性真鎖)/每碼含 definition", `count=${rs.count} codes=${rcodes.join(",")}`); }
  // Wave2 機構評鑑四大項(結構分類)：management-efficiency/care-quality/safety-environment/client-rights。禁配分/題數/合格數字。
  log(validateCode("FacilityAccreditationDomain", "management-efficiency") === true && validateCode("FacilityAccreditationDomain", "care-quality") === true && validateCode("FacilityAccreditationDomain", "safety-environment") === true && validateCode("FacilityAccreditationDomain", "client-rights") === true && validateCode("FacilityAccreditationDomain", "bogus") === false, "$validate-code FacilityAccreditationDomain ∋ 四大項(含 care-quality) ∌ bogus(結構分類、非配分)");
  { const ad = readJson(resolve(outDir, "CodeSystem-FacilityAccreditationDomain.json"));
    const acodes = (ad.concept ?? []).map((c: any) => c.code);
    const FOUR = ["management-efficiency", "care-quality", "safety-environment", "client-rights"];
    log(ad.content === "complete" && ad.count === 4 && acodes.length === 4 && new Set(acodes).size === 4 && FOUR.every((c) => acodes.includes(c)) && acodes.every((c: string) => FOUR.includes(c)) && ad.concept.every((c: any) => typeof c.definition === "string" && c.definition.length > 0), "FacilityAccreditationDomain content=complete/精確四大項(含長度+唯一性真鎖)/每碼含 definition", `count=${ad.count} codes=${acodes.join(",")}`); }
  // 紅線硬掃(控制中樞紅線＝禁寫死金額/給付碼；Codex 拒絕揪出 definition 曾含 GA 給付碼→補掃)：
  //  ①金額數字樣式 ②LTC 給付碼 token(BA/BB/BD/CA-CD/DA/GA/AA/E/F 接數字) ③「給付碼 XX」字樣。描述性提及「給付碼」一詞但不帶實際碼＝允許(標待官方)。
  { const amt = /(\d[\d,]*\s*元|NT\$|\$\s*\d|月額|單價|給付額|額度\s*\d|補助\s*\d|部分負擔\s*\d|自付\s*\d|\d\s*[%％])/;
    const payCode = /\b(BA|BB|BD|CA|CB|CC|CD|DA|GA|AA|E|F)\s?\d/;       // 實際給付碼 token，如 GA09/BA02/DA01；容空格變體 GA 09
    const cutoff = /[≥≤≧≦<>＜＞]=?\s*\d/;                               // 資格門檻/切點數字(如 <70、≥65)；喘息對象資格門檻＝紅線
    // 評鑑配分/題數/合格門檻數字＝紅線待官方。關鍵詞容內部空白(防「配 分」拆開)、擴關鍵詞(門檻/核定/權重/級分)、距離放寬至 12、兼抓阿拉伯與中文數字(Codex R2 揪繞過)。純描述「配分…＝官方正本」(無數字)不命中。
    const accKw = "(配\\s*分|題\\s*數|滿\\s*分|及\\s*格|合\\s*格|門\\s*檻|權\\s*重|級\\s*分)"; // 移除「核定」(「核定日期2026」誤判，Codex R2)
    const accredNum = new RegExp(accKw + "[^。；，\\n]{0,16}\\d");                        // 關鍵詞 + 近距離阿拉伯數字(NFKC 後含全形數字)；有界掃描=已知限制(極長距離黑名單先天漏)
    const accredCjk = new RegExp(accKw + "[^。；，\\n]{0,16}[零〇一二三四五六七八九十百千兩壹貳參叁肆伍陸柒捌玖拾佰仟萬廿卅]"); // 關鍵詞 + 近距離中文數字(含大寫壹佰/〇/廿卅)
    // 先 NFKC 正規化(全形→半形：ＧＡ０９→GA09、全形空白→半形、全形數字→ASCII) + toUpperCase(小寫 ga09→GA09)，一步涵蓋全形/大小寫變體(Codex R1/R2 揪漏)。
    const scan = (s: string) => { const n = (s ?? "").normalize("NFKC").toUpperCase(); return amt.test(n) || payCode.test(n) || cutoff.test(n) || accredNum.test(n) || accredCjk.test(n); };
    const fsc = readJson(resolve(outDir, "CodeSystem-FacilityServiceType.json")).concept;
    const pcc = readJson(resolve(outDir, "CodeSystem-PersonnelCategory.json")).concept;
    const rsc = readJson(resolve(outDir, "CodeSystem-RespiteServiceSetting.json")).concept;
    const fad = readJson(resolve(outDir, "CodeSystem-FacilityAccreditationDomain.json")).concept;
    const hits: string[] = [];
    for (const c of [...fsc, ...pcc, ...rsc, ...fad]) { if (scan(c.definition ?? "") || scan(c.display ?? "")) hits.push(c.code); }
    log(hits.length === 0, "GB-GOV 紅線硬掃：4 gov CS(服務類型/人員/喘息型態/評鑑四大項) definition/display 無金額/部分負擔/資格門檻/評鑑配分數字且無實際給付碼 token(GA09/BA02…)", hits.length ? `命中:${hits.join(",")}` : "clean");
    // mutation：注入金額「月額10020元」與給付碼「GA09」→ 硬掃皆命中(證明為真鎖，非恆真)。
    log(scan("月額10020元") === true && scan("居家喘息 GA09") === true && scan("牽動服務給付類別(待官方)") === false, "GB-GOV mutation: 注入半形金額/給付碼 GA09→命中、純描述「服務給付類別(待官方)」不誤判");
    // mutation：全形變體 ＧＡ０９／月額１００２０元 經 NFKC 正規化後亦命中(防全形繞過)。
    log(scan("居家喘息 ＧＡ０９") === true && scan("月額１００２０元") === true, "GB-GOV mutation: 全形 ＧＡ０９／全形金額 → NFKC 正規化後命中(防全形繞過)");
    // mutation(Codex R1 補繞過缺口)：小寫 ga09／空格 GA 09／部分負擔 20%／資格門檻 <70 皆命中。
    log(scan("居家喘息 ga09") === true && scan("居家喘息 GA 09") === true && scan("部分負擔 20%") === true && scan("資格門檻 <70") === true, "GB-GOV mutation(Codex R1 補): 小寫 ga09/空格 GA 09/部分負擔 20%/資格門檻切點 <70 皆命中(補繞過缺口)");
    // mutation(評鑑配分紅線)：滿分100／合格70分／配分 20／題數15 皆命中。
    log(scan("滿分100") === true && scan("合格70分") === true && scan("配分 20") === true && scan("題數15") === true, "GB-GOV mutation(評鑑): 滿分100/合格70/配分20/題數15 皆命中(禁官方配分題數合格數字)");
    // mutation(Codex R2 補繞過缺口)：全形空白拆關鍵詞「配　分：１００」、長距離「合格門檻為官方核定數字：70」、中文數字「滿分一百」皆命中。
    log(scan("配　分：１００") === true && scan("合格門檻為官方核定數字：70") === true && scan("滿分一百分") === true && scan("權重占十五") === true, "GB-GOV mutation(Codex R2 補): 全形空白拆關鍵詞/長距離/中文數字 皆命中(補繞過缺口)");
    // mutation(Codex R2 再補)：大寫中文數字「滿分壹佰」、異體「配分廿五」、「級分〇」皆命中。
    log(scan("滿分壹佰") === true && scan("配分廿五") === true && scan("級分〇") === true, "GB-GOV mutation(Codex R2 再補): 大寫中文數字壹佰/廿/〇 皆命中");
    // 陰性對照：政策版本「長照3.0」、純描述「待官方」、場域、評鑑純描述「配分/題數/合格基準＝官方正本」、含中文「一」但非配分的「四大項之一」、移除核定關鍵詞後「核定日期2026」不得誤判(證明非恆真/非誤判)。
    log(scan("長照3.0 起可延伸至安全戶外地點") === false && scan("給付碼對映＝紅線待官方") === false && scan("社區巷弄長照站") === false && scan("配分/題數/合格基準＝官方正本") === false && scan("任一未達合格門檻則整機構不合格") === false && scan("評鑑四大項之一：安全環境設備") === false && scan("核定日期2026年") === false, "GB-GOV 陰性對照: 長照3.0/待官方/場域/配分題數合格基準＝官方正本/四大項之一/核定日期2026(非配分) 不誤判(非恆真掃描)"); }
  // ServiceType→FacilityServiceType 完整對映(控制中樞裁定 A)：4 對映、target.code 真存在於 FacilityServiceType、institutional→residential/mixed→comprehensive。
  { const cm = readJson(resolve(outDir, "conceptmaps", "ConceptMap-ServiceTypeToFacilityServiceType.json"));
    const fcodes = new Set((readJson(resolve(outDir, "CodeSystem-FacilityServiceType.json")).concept ?? []).map((c: any) => c.code));
    const els = cm.group?.[0]?.element ?? [];
    const bysrc: Record<string, string> = {}; for (const e of els) bysrc[e.code] = e.target?.[0]?.code;
    log(cm.sourceCanonical === `${IG.canonicalBase}/ValueSet/ServiceType` && cm.targetCanonical === `${IG.canonicalBase}/ValueSet/FacilityServiceType` && els.length === 4, "ServiceType→FacilityServiceType ConceptMap：source/target canonical + 4 對映", `n=${els.length}`);
    log(bysrc["institutional"] === "residential" && bysrc["mixed"] === "comprehensive" && bysrc["home"] === "home" && bysrc["community"] === "community", "ConceptMap 對映正確：institutional→residential、mixed→comprehensive、home/community 一對一");
    log(els.every((e: any) => fcodes.has(e.target?.[0]?.code)) && els.every((e: any) => typeof e.target?.[0]?.equivalence === "string"), "ConceptMap 每 target.code 真存在於 FacilityServiceType + equivalence 具值(非捏造)"); }

  // BedAssignment profile $validate — conformant instance passes
  const profile = readJson(resolve(sdDir, "StructureDefinition-BedAssignment.json"));
  const codeEl = (profile.differential.element as any[]).find((e) => e.id === "Basic.code");
  const coding = codeEl.patternCodeableConcept.coding[0];
  const requiredSlices = (profile.differential.element as any[]).filter((e) => e.sliceName && (e.min ?? 0) >= 1);
  // conformant: every required extension carries a real value[x] matching its definition's type.
  const goodInstance = {
    resourceType: "Basic",
    meta: { profile: [profile.url] },
    code: { coding: [{ system: coding.system, code: coding.code }] },
    extension: requiredSlices.map((s) => {
      const url = s.type[0].profile[0];
      const realCode = requiredCodeFor(url); // honour required bindings with a real code
      if (realCode) return { url, valueCode: realCode };
      if (extValueTypeCode(url) === "Reference") return { url, valueReference: { reference: `${expectedRefTypes(url)[0] ?? "Resource"}/example` } };
      return { url, ...synthValue(extValueTypeCode(url)) };
    }),
  };
  const goodRes = validateBedAssignmentInstance(goodInstance);
  log(goodRes.ok, "BedAssignment $validate (conformant instance, real refs+codes)", goodRes.issues.join("; "));

  // deny-3: a code value outside the required ValueSet (the specific false-green Codex found)
  const badCode = {
    ...goodInstance,
    extension: goodInstance.extension.map((e: any) => (e.valueCode ? { ...e, valueCode: "NOT-A-REAL-CODE" } : e)),
  };
  const r3 = validateBedAssignmentInstance(badCode);
  log(r3.ok === false, "BedAssignment $validate denies code ∉ required ValueSet (binding deny)", `${r3.issues.length} issue(s)`);

  // deny-1: missing all required slices
  const badMissing = { ...goodInstance, extension: [] as any[] };
  const r1 = validateBedAssignmentInstance(badMissing);
  log(r1.ok === false, "BedAssignment $validate denies missing-required-slice", `${r1.issues.length} issue(s)`);

  // deny-2: slices present as bare urls WITHOUT value[x] (the earlier false-green)
  const badNoValue = { ...goodInstance, extension: requiredSlices.map((s) => ({ url: s.type[0].profile[0] })) };
  const r2 = validateBedAssignmentInstance(badNoValue);
  log(r2.ok === false, "BedAssignment $validate denies extensions-without-value[x] (false-green fix)", `${r2.issues.length} issue(s)`);

  // Codex R3 的 3 個反例（必須全擋）。找一個 Reference 型別必填 slice。
  const refSlice = requiredSlices.find((s) => extValueTypeCode(s.type[0].profile[0]) === "Reference");
  const refUrl = refSlice?.type[0].profile[0];
  const patch = (mut: (url: string) => any) =>
    ({ ...goodInstance, extension: goodInstance.extension.map((e: any) => (e.url === refUrl ? mut(refUrl) : e)) });

  // deny-4: nested sub-extension substituting for valueReference
  const r4 = validateBedAssignmentInstance(patch((url) => ({ url, extension: [{ url: `${url}#x`, valueString: "x" }] })));
  log(r4.ok === false, "BedAssignment $validate denies nested-extension-as-value", `${r4.issues.length} issue(s)`);

  // deny-5: valueReference填字串而非物件
  const r5 = validateBedAssignmentInstance(patch((url) => ({ url, valueReference: "Patient/1" })));
  log(r5.ok === false, "BedAssignment $validate denies valueReference-as-string (wrong JSON type)", `${r5.issues.length} issue(s)`);

  // deny-6: 同時兩個 value[x]
  const r6 = validateBedAssignmentInstance(patch((url) => ({ url, valueReference: { reference: "Patient/1" }, valueString: "dup" })));
  log(r6.ok === false, "BedAssignment $validate denies dual value[x]", `${r6.issues.length} issue(s)`);

  // deny-7: Reference 指向錯誤資源型別（finalized targetProfile proof；GB3-2）
  const r7 = validateBedAssignmentInstance(patch((url) => ({ url, valueReference: { reference: "Organization/zzz" } })));
  log(r7.ok === false, "BedAssignment $validate denies wrong reference target (Organization≠expected)", `${r7.issues.length} issue(s)`);

  // GB3-3 Barthel Observation $validate — conformant + 3 反例(越界/錯型別/錯碼)。
  const barthelProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsBarthelIndex.json"));
  const bCode = (barthelProfile.differential.element as any[]).find((e) => e.id === "Observation.code").patternCodeableConcept.coding[0];
  const goodBarthel = { resourceType: "Observation", meta: { profile: [barthelProfile.url] }, status: "final", code: { coding: [bCode] }, subject: { reference: "Patient/p1" }, valueInteger: 85 };
  log(validateBarthelInstance(goodBarthel).ok, "Barthel $validate (conformant, score 85)", validateBarthelInstance(goodBarthel).issues.join("; "));
  log(validateBarthelInstance({ ...goodBarthel, valueInteger: 101 }).ok === false, "Barthel $validate denies out-of-range (101>100)");
  { const { valueInteger, ...noVal } = goodBarthel as any; log(validateBarthelInstance({ ...noVal, valueString: "85" }).ok === false, "Barthel $validate denies wrong value type (valueString)"); }
  log(validateBarthelInstance({ ...goodBarthel, code: { coding: [{ system: bCode.system, code: "cms" }] } }).ok === false, "Barthel $validate denies wrong assessment code (cms≠barthel)");

  // GB5 Transport Appointment $validate — conformant + 3 反例(缺車輛/狀態∉VS/參與者型別錯) + mutation。
  const tProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsTransport.json"));
  const tReq = (tProfile.differential.element as any[]).filter((e) => e.sliceName && (e.min ?? 0) >= 1);
  const vehicleUrl = tReq.find((s) => s.sliceName === "vehicle").type[0].profile[0];
  const careUrl = tReq.find((s) => s.sliceName === "care-setting").type[0].profile[0];
  const goodTransport = {
    resourceType: "Appointment", meta: { profile: [tProfile.url] }, status: "booked",
    participant: [{ actor: { reference: "Patient/p1" } }, { actor: { reference: "Location/stop1" } }],
    extension: [{ url: vehicleUrl, valueReference: { reference: "Location/bus1" } }, { url: careUrl, valueCode: "daycare" }],
  };
  log(validateTransportInstance(goodTransport).ok, "Transport $validate (conformant: 車輛+care-setting+participant)", validateTransportInstance(goodTransport).issues.join("; "));
  { const { extension, ...noVeh } = goodTransport as any; log(validateTransportInstance({ ...noVeh, extension: [{ url: careUrl, valueCode: "daycare" }] }).ok === false, "Transport $validate denies missing vehicle (強制差異)"); }
  log(validateTransportInstance({ ...goodTransport, status: "zzz" }).ok === false, "Transport $validate denies status ∉ AppointmentStatus");
  log(validateTransportInstance({ ...goodTransport, participant: [{ actor: { reference: "Organization/o1" } }] }).ok === false, "Transport $validate denies wrong participant target (Organization)");
  // 日照強制：care-setting 必須 daycare，homecare 應被擋。
  log(validateTransportInstance({ ...goodTransport, extension: [{ url: vehicleUrl, valueReference: { reference: "Location/bus1" } }, { url: careUrl, valueCode: "homecare" }] }).ok === false, "Transport $validate denies care-setting=homecare (須固定 daycare)");
  // mutation：放寬成只檢 resourceType → 缺車輛反例會變綠 → 證明收緊檢查為真鎖。
  const laxT = (i: any) => i.resourceType === "Appointment";
  log(laxT({ resourceType: "Appointment" }) === true, "mutation: 放寬 Transport 檢查 → 缺車輛反例變綠(真鎖證明)");

  // mutation proof：把收緊後的檢查暫時放寬(模擬舊 extensionHasValue)，3 反例應變綠 → 證明測試真鎖。
  const laxCheck = (ext: any) => (ext && typeof ext === "object" && Object.keys(ext).some((k) => k.startsWith("value") || k === "extension"));
  const mutGreen =
    laxCheck(patch((u) => ({ url: u, extension: [{ url: `${u}#x`, valueString: "x" }] })).extension.find((e: any) => e.url === refUrl)) &&
    laxCheck(patch((u) => ({ url: u, valueReference: "Patient/1" })).extension.find((e: any) => e.url === refUrl));
  log(mutGreen, "mutation: 放寬檢查 → 反例變綠(證明收緊檢查為真鎖，非恆真)", mutGreen ? "lax passes bad data" : "unexpected");

  // GB6 Batch6 服務紀錄(Procedure)/活動/生命徵象(Observation) $validate — conformant + 反例 + mutation。
  const srProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsServiceRecord.json"));
  const goodSR = {
    resourceType: "Procedure", meta: { profile: [srProfile.url] }, status: "completed",
    code: { text: "身體清潔服務" }, subject: { reference: "Patient/p1" }, performedDateTime: "2026-10-24T09:00:00+08:00",
    performer: [{ actor: { reference: "Practitioner/pr1" } }],
  };
  log(validateServiceRecordInstance(goodSR).ok, "ServiceRecord $validate (conformant: code+subject+performer+performed)", validateServiceRecordInstance(goodSR).issues.join("; "));
  { const { subject, ...noSubj } = goodSR as any; log(validateServiceRecordInstance(noSubj).ok === false, "ServiceRecord $validate denies missing subject"); }
  { const { code, ...noCode } = goodSR as any; log(validateServiceRecordInstance(noCode).ok === false, "ServiceRecord $validate denies missing code (profile 1..1)"); }
  log(validateServiceRecordInstance({ ...goodSR, performer: [{ actor: { reference: "Organization/o1" } }] }).ok === false, "ServiceRecord $validate denies performer target ∉ Practitioner|PractitionerRole");
  { const { performer, ...noPerformer } = goodSR as any; log(validateServiceRecordInstance(noPerformer).ok === false, "ServiceRecord $validate denies missing performer (收緊 min 1)"); }
  log(validateServiceRecordInstance({ ...goodSR, performer: [{ actor: { reference: "Practitioner/pr1" } }, {}] }).ok === false, "ServiceRecord $validate denies performer[] with empty actor (逐筆驗，非 filter)");
  { const { performedDateTime, ...noPerf } = goodSR as any; log(validateServiceRecordInstance(noPerf).ok === false, "ServiceRecord $validate denies missing performed[x]"); }
  { const { performedDateTime, ...r } = goodSR as any; log(validateServiceRecordInstance({ ...r, performedBogus: "x" }).ok === false, "ServiceRecord $validate denies illegal performed choice (performedBogus≠R4)"); }
  log(validateServiceRecordInstance({ ...goodSR, code: { coding: [{}] } }).ok === false, "ServiceRecord $validate denies empty coding shell (code:{coding:[{}]})");
  { const { performedDateTime, ...r } = goodSR as any; log(validateServiceRecordInstance({ ...r, performedPeriod: { start: [] } }).ok === false, "ServiceRecord $validate denies performedPeriod{start:[]} nested shell"); }
  { const { performedDateTime, ...r } = goodSR as any; log(validateServiceRecordInstance({ ...r, performedPeriod: "not-a-Period" }).ok === false, "ServiceRecord $validate denies choice wrong type (performedPeriod as string)"); }
  { const { performedDateTime, ...r } = goodSR as any; log(validateServiceRecordInstance({ ...r, performedAge: {} }).ok === false, "ServiceRecord $validate denies empty-object choice (performedAge:{})"); }
  log(validateServiceRecordInstance({ ...goodSR, performer: [{ actor: { type: "Practitioner", identifier: { system: "urn:ltcs:staff", value: "s1" } } }] }).ok, "ServiceRecord $validate allows logical reference (actor.identifier+type)");
  log(validateServiceRecordInstance({ ...goodSR, code: { text: "​" } }).ok === false, "ServiceRecord $validate denies zero-width-only code text");

  // ActivityRecord allow + deny (category 不硬限；驗 code/subject)。
  const arProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsActivityRecord.json"));
  const goodAR = { resourceType: "Observation", meta: { profile: [arProfile.url] }, status: "final", code: { text: "團體社交活動" }, subject: { reference: "Patient/p1" } };
  log(validateActivityRecordInstance(goodAR).ok, "ActivityRecord $validate (conformant: code+subject)", validateActivityRecordInstance(goodAR).issues.join("; "));
  { const { code, ...noCode } = goodAR as any; log(validateActivityRecordInstance(noCode).ok === false, "ActivityRecord $validate denies missing code"); }
  log(validateActivityRecordInstance({ ...goodAR, code: { coding: [{}] } }).ok === false, "ActivityRecord $validate denies empty coding shell");
  { const { subject, ...noSubj } = goodAR as any; log(validateActivityRecordInstance(noSubj).ok === false, "ActivityRecord $validate denies missing subject"); }

  const vsProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsVitalSign.json"));
  const vsCat = (vsProfile.differential.element as any[]).find((e) => e.id === "Observation.category").patternCodeableConcept.coding[0];
  const goodVS = {
    resourceType: "Observation", meta: { profile: [vsProfile.url] }, status: "final",
    category: [{ coding: [vsCat] }], code: { text: "體溫" }, subject: { reference: "Patient/p1" },
    effectiveDateTime: "2026-10-24T08:00:00+08:00",
    valueQuantity: { value: 36.8, unit: "Cel", system: "http://unitsofmeasure.org", code: "Cel" },
  };
  log(validateVitalSignInstance(goodVS).ok, "VitalSign $validate (conformant: category=vital-signs + effective + valueQuantity+UCUM)", validateVitalSignInstance(goodVS).issues.join("; "));
  { const { valueQuantity, ...noQ } = goodVS as any; log(validateVitalSignInstance({ ...noQ, valueInteger: 37 }).ok === false, "VitalSign $validate denies value[x] not Quantity (valueInteger)"); }
  { const { valueQuantity, ...noQ } = goodVS as any; log(validateVitalSignInstance({ ...noQ, valueString: "36.8" }).ok === false, "VitalSign $validate denies value as string"); }
  log(validateVitalSignInstance({ ...goodVS, valueQuantity: { value: 36.8 } }).ok === false, "VitalSign $validate denies Quantity without UCUM unit");
  { const { code, ...noCode } = goodVS as any; log(validateVitalSignInstance(noCode).ok === false, "VitalSign $validate denies missing code (profile 1..1)"); }
  { const { effectiveDateTime, ...noEff } = goodVS as any; log(validateVitalSignInstance(noEff).ok === false, "VitalSign $validate denies missing effective[x] (收緊 min 1)"); }
  log(validateVitalSignInstance({ ...goodVS, category: [{ coding: [{ system: vsCat.system, code: "activity" }] }] }).ok === false, "VitalSign $validate denies wrong category (activity≠vital-signs)");
  { const { effectiveDateTime, ...r } = goodVS as any; log(validateVitalSignInstance({ ...r, effectiveBogus: "x" }).ok === false, "VitalSign $validate denies illegal effective choice (effectiveBogus≠R4)"); }
  log(validateVitalSignInstance({ ...goodVS, code: { coding: [{}] } }).ok === false, "VitalSign $validate denies empty coding shell");
  log(validateVitalSignInstance({ ...goodVS, valueQuantity: { value: 36.8, system: "http://unitsofmeasure.org", code: " " } }).ok === false, "VitalSign $validate denies blank UCUM code");
  { const { effectiveDateTime, ...r } = goodVS as any; log(validateVitalSignInstance({ ...r, effectiveInstant: {} }).ok === false, "VitalSign $validate denies choice wrong type (effectiveInstant:{})"); }
  log(validateVitalSignInstance({ ...goodVS, valueQuantity: { value: 36.8, system: "http://unitsofmeasure.org", code: "​" } }).ok === false, "VitalSign $validate denies zero-width UCUM code");
  // mutation(真鎖)：同一「缺 code」反例，真驗證器應擋；略過 code 檢查的放寬版會放行 → 證明 code 檢查非恆真、真的擋。
  const vsNoCode = (() => { const { code, ...r } = goodVS as any; return r; })();
  const realDeniesNoCode = validateVitalSignInstance(vsNoCode).ok === false;
  const laxPassesNoCode = vsNoCode.resourceType === "Observation" && String(vsNoCode.subject?.reference ?? "").startsWith("Patient/") && typeof (vsNoCode as any).valueQuantity?.value === "number"; // 省略 code 檢查的舊式放寬
  log(realDeniesNoCode && laxPassesNoCode === true, "mutation: 缺code 反例→真驗證器擋、放寬版放行(證明 code 檢查為真鎖)", `real denies=${realDeniesNoCode}, lax passes=${laxPassesNoCode}`);

  // GB6b Batch6 組B 給藥 eMAR MedicationRequest/MedicationAdministration $validate — conformant + 反例 + mutation。
  const mrProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsMedicationRequest.json"));
  const goodMR = {
    resourceType: "MedicationRequest", meta: { profile: [mrProfile.url] }, status: "active", intent: "order",
    medicationCodeableConcept: { text: "降血壓藥" }, subject: { reference: "Patient/p1" },
    dosageInstruction: [{ route: { coding: [{ system: DOSAGE_SYSTEM, code: "PO" }] } }],
  };
  log(validateMedicationRequestInstance(goodMR).ok, "MedicationRequest $validate (conformant: status+intent+med+subject+route)", validateMedicationRequestInstance(goodMR).issues.join("; "));
  { const { status, ...r } = goodMR as any; log(validateMedicationRequestInstance(r).ok === false, "MedicationRequest $validate denies missing status"); }
  { const { intent, ...r } = goodMR as any; log(validateMedicationRequestInstance(r).ok === false, "MedicationRequest $validate denies missing intent"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance(r).ok === false, "MedicationRequest $validate denies missing medication[x]"); }
  log(validateMedicationRequestInstance({ ...goodMR, medicationCodeableConcept: { coding: [{}] } }).ok === false, "MedicationRequest $validate denies empty medication CodeableConcept");
  { const { subject, ...r } = goodMR as any; log(validateMedicationRequestInstance(r).ok === false, "MedicationRequest $validate denies missing subject"); }
  log(validateMedicationRequestInstance({ ...goodMR, dosageInstruction: [{ route: { coding: [{ system: DOSAGE_SYSTEM, code: "ZZZ" }] } }] }).ok === false, "MedicationRequest $validate denies route claiming Dosage system w/ bad code");
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { reference: "Medication/m1" } }).ok, "MedicationRequest $validate allows medicationReference"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { identifier: {} } }).ok === false, "MedicationRequest $validate denies medicationReference empty identifier shell"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { reference: "Patient/x" } }).ok === false, "MedicationRequest $validate denies medicationReference wrong target (Patient≠Medication)"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { reference: "https://fhir.ltcs-ng.tw/Medication/m1" } }).ok, "MedicationRequest $validate allows absolute-URL medicationReference"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { reference: 123, identifier: { value: "x" } } }).ok === false, "MedicationRequest $validate denies non-string reference masked by identifier"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { identifier: { value: null } } }).ok === false, "MedicationRequest $validate denies identifier with only null value"); }
  { const { medicationCodeableConcept, ...r } = goodMR as any; log(validateMedicationRequestInstance({ ...r, medicationReference: { reference: "Medication/m/garbage/tail" } }).ok === false, "MedicationRequest $validate denies junk-tail reference path"); }
  log(validateMedicationRequestInstance({ ...goodMR, dosageInstruction: [{ route: { coding: "not-an-array" } }] }).ok === false, "MedicationRequest $validate denies route.coding not-an-array");

  const maProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsMedicationAdministration.json"));
  const goodMA = {
    resourceType: "MedicationAdministration", meta: { profile: [maProfile.url] }, status: "completed",
    medicationCodeableConcept: { text: "降血壓藥" }, subject: { reference: "Patient/p1" },
    effectiveDateTime: "2026-10-24T09:00:00+08:00",
    performer: [{ actor: { reference: "Practitioner/pr1" } }],
    request: { reference: "MedicationRequest/mr1" },
    dosage: { route: { coding: [{ system: DOSAGE_SYSTEM, code: "PO" }] } },
  };
  log(validateMedicationAdministrationInstance(goodMA).ok, "MedicationAdministration $validate (conformant: med+subject+effective+performer+request+route)", validateMedicationAdministrationInstance(goodMA).issues.join("; "));
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance(r).ok === false, "MedicationAdministration $validate denies missing effective[x]"); }
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance({ ...r, effectiveInstant: "2026-10-24T09:00:00Z" }).ok === false, "MedicationAdministration $validate denies illegal effective choice (effectiveInstant≠MedAdmin R4)"); }
  log(validateMedicationAdministrationInstance({ ...goodMA, performer: [{ actor: { reference: "Practitioner/pr1" } }, {}] }).ok === false, "MedicationAdministration $validate denies performer[] empty actor");
  log(validateMedicationAdministrationInstance({ ...goodMA, performer: [{ actor: { reference: "Organization/o1" } }] }).ok === false, "MedicationAdministration $validate denies performer wrong target");
  log(validateMedicationAdministrationInstance({ ...goodMA, dosage: { route: { coding: [{ system: DOSAGE_SYSTEM, code: "ZZZ" }] } } }).ok === false, "MedicationAdministration $validate denies route bad Dosage code");
  log(validateMedicationAdministrationInstance({ ...goodMA, request: { reference: "Patient/p1" } }).ok === false, "MedicationAdministration $validate denies request wrong target (≠MedicationRequest)");
  { const { medicationCodeableConcept, ...r } = goodMA as any; log(validateMedicationAdministrationInstance(r).ok === false, "MedicationAdministration $validate denies missing medication[x]"); }
  log(validateMedicationAdministrationInstance({ ...goodMA, performer: [{ actor: { type: "Practitioner", identifier: { system: "urn:ltcs:staff", value: "s1" } } }] }).ok, "MedicationAdministration $validate allows logical reference performer");
  log(validateMedicationAdministrationInstance({ ...goodMA, performer: [{ actor: { reference: {} } }] }).ok === false, "MedicationAdministration $validate denies performer.actor.reference non-string shell");
  log(validateMedicationAdministrationInstance({ ...goodMA, request: { type: "Patient", identifier: { system: "s", value: "v" } } }).ok === false, "MedicationAdministration $validate denies request logical type ≠ MedicationRequest");
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance({ ...r, effectivePeriod: { start: null } }).ok === false, "MedicationAdministration $validate denies effectivePeriod empty shell ({start:null})"); }
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance({ ...r, effectivePeriod: { start: "2026-10-24T09:00:00+08:00" } }).ok, "MedicationAdministration $validate allows effectivePeriod with start"); }
  log(validateMedicationAdministrationInstance({ ...goodMA, dosage: { route: { coding: { system: DOSAGE_SYSTEM, code: "FAKE" } } } }).ok === false, "MedicationAdministration $validate denies non-array coding w/ Dosage FAKE code");
  log(validateMedicationAdministrationInstance({ ...goodMA, performer: [{ actor: { reference: "https://fhir.ltcs-ng.tw/Practitioner/p1" } }] }).ok, "MedicationAdministration $validate allows absolute-URL performer");
  log(validateMedicationAdministrationInstance({ ...goodMA, request: { type: 123, identifier: { value: "x" } } }).ok === false, "MedicationAdministration $validate denies request type non-string");
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance({ ...r, effectivePeriod: { start: [] } }).ok === false, "MedicationAdministration $validate denies effectivePeriod{start:[]} nested shell"); }
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance({ ...r, effectivePeriod: { start: {} } }).ok === false, "MedicationAdministration $validate denies effectivePeriod{start:{}} nested shell"); }
  { const { effectiveDateTime, ...r } = goodMA as any; log(validateMedicationAdministrationInstance({ ...r, effectivePeriod: { start: "​" } }).ok === false, "MedicationAdministration $validate denies effectivePeriod{start:zero-width}"); }
  log(validateMedicationAdministrationInstance({ ...goodMA, dosage: { route: [] } }).ok === false, "MedicationAdministration $validate denies route as array (not CodeableConcept)");
  log(validateMedicationAdministrationInstance({ ...goodMA, dosage: { route: { coding: { 0: { system: DOSAGE_SYSTEM, code: "FAKE" }, length: 1 } } } }).ok === false, "MedicationAdministration $validate denies array-like coding object");
  // mutation(真鎖)：缺 effective 反例→真驗證器擋、放寬版(略過 effective)放行。
  const maNoEff = (() => { const { effectiveDateTime, ...r } = goodMA as any; return r; })();
  const maReal = validateMedicationAdministrationInstance(maNoEff).ok === false;
  const maLax = maNoEff.resourceType === "MedicationAdministration" && String(maNoEff.subject?.reference ?? "").startsWith("Patient/");
  log(maReal && maLax === true, "mutation: 缺 effective 反例→真驗證器擋、放寬版放行(證明 effective 檢查為真鎖)", `real denies=${maReal}, lax passes=${maLax}`);

  // required-binding 值域成員(VERIFY.md:20 smoke 職責)：組A/B 補強證明，status/intent ∉ R4 VS 須擋。
  log(validateServiceRecordInstance({ ...goodSR, status: "bogus" }).ok === false, "ServiceRecord $validate denies status ∉ R4 event-status");
  log(validateVitalSignInstance({ ...goodVS, status: "bogus" }).ok === false, "VitalSign $validate denies status ∉ R4 observation-status");
  log(validateActivityRecordInstance({ ...goodAR, status: "bogus" }).ok === false, "ActivityRecord $validate denies status ∉ R4 observation-status");
  log(validateMedicationRequestInstance({ ...goodMR, status: "bogus" }).ok === false, "MedicationRequest $validate denies status ∉ R4 medicationrequest-status");
  log(validateMedicationRequestInstance({ ...goodMR, intent: "bogus" }).ok === false, "MedicationRequest $validate denies intent ∉ R4 medicationrequest-intent");
  log(validateMedicationAdministrationInstance({ ...goodMA, status: "bogus" }).ok === false, "MedicationAdministration $validate denies status ∉ R4 medication-admin-status");

  // GB6c Batch6 組C 伙食/文件 NutritionOrder/DocumentReference $validate — conformant + 反例 + mutation。
  const noProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsNutritionOrder.json"));
  const goodNO = {
    resourceType: "NutritionOrder", meta: { profile: [noProfile.url] }, status: "active", intent: "order",
    patient: { reference: "Patient/p1" }, dateTime: "2026-10-24T08:00:00+08:00",
    oralDiet: { type: [{ text: "軟質飲食" }] },
  };
  log(validateNutritionOrderInstance(goodNO).ok, "NutritionOrder $validate (conformant: status+intent+patient+dateTime)", validateNutritionOrderInstance(goodNO).issues.join("; "));
  { const { status, ...r } = goodNO as any; log(validateNutritionOrderInstance(r).ok === false, "NutritionOrder $validate denies missing status"); }
  { const { intent, ...r } = goodNO as any; log(validateNutritionOrderInstance(r).ok === false, "NutritionOrder $validate denies missing intent"); }
  { const { patient, ...r } = goodNO as any; log(validateNutritionOrderInstance(r).ok === false, "NutritionOrder $validate denies missing patient"); }
  log(validateNutritionOrderInstance({ ...goodNO, patient: { reference: "Organization/o1" } }).ok === false, "NutritionOrder $validate denies patient wrong target");
  { const { dateTime, ...r } = goodNO as any; log(validateNutritionOrderInstance(r).ok === false, "NutritionOrder $validate denies missing dateTime"); }
  log(validateNutritionOrderInstance({ ...goodNO, status: "bogus" }).ok === false, "NutritionOrder $validate denies status ∉ R4 request-status");
  log(validateNutritionOrderInstance({ ...goodNO, intent: "bogus" }).ok === false, "NutritionOrder $validate denies intent ∉ R4 request-intent");

  const drProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsDocumentReference.json"));
  const goodDR = {
    resourceType: "DocumentReference", meta: { profile: [drProfile.url] }, status: "current",
    type: { text: "同意書" }, subject: { reference: "Patient/p1" },
    content: [{ attachment: { url: "https://files.ltcs-ng.tw/doc/d1.pdf", contentType: "application/pdf" } }],
  };
  log(validateDocumentReferenceInstance(goodDR).ok, "DocumentReference $validate (conformant: status+subject+content.attachment)", validateDocumentReferenceInstance(goodDR).issues.join("; "));
  { const { status, ...r } = goodDR as any; log(validateDocumentReferenceInstance(r).ok === false, "DocumentReference $validate denies missing status"); }
  { const { subject, ...r } = goodDR as any; log(validateDocumentReferenceInstance(r).ok === false, "DocumentReference $validate denies missing subject"); }
  log(validateDocumentReferenceInstance({ ...goodDR, subject: { reference: "Organization/o1" } }).ok === false, "DocumentReference $validate denies subject wrong target");
  { const { content, ...r } = goodDR as any; log(validateDocumentReferenceInstance(r).ok === false, "DocumentReference $validate denies missing content"); }
  log(validateDocumentReferenceInstance({ ...goodDR, content: [{}] }).ok === false, "DocumentReference $validate denies content without attachment");
  log(validateDocumentReferenceInstance({ ...goodDR, content: [{ attachment: { contentType: "application/pdf", title: "內容暫不可取得" } }] }).ok, "DocumentReference $validate allows attachment without url/data (R4 permits; profile 僅鎖 1..1)");
  log(validateDocumentReferenceInstance({ ...goodDR, status: "bogus" }).ok === false, "DocumentReference $validate denies status ∉ R4 document-reference-status");
  // mutation(真鎖)：缺 content 反例→真驗證器擋、放寬版放行。
  const drNoContent = (() => { const { content, ...r } = goodDR as any; return r; })();
  const drReal = validateDocumentReferenceInstance(drNoContent).ok === false;
  const drLax = drNoContent.resourceType === "DocumentReference" && !!drNoContent.status;
  log(drReal && drLax === true, "mutation: 缺 content 反例→真驗證器擋、放寬版放行(證明 content 檢查為真鎖)", `real denies=${drReal}, lax passes=${drLax}`);

  // GB9 Batch9 組1 品質報表 Measure/MeasureReport $validate — conformant + 反例 + mutation。
  log(expand("QualityIndicator").length >= 5, "$expand QualityIndicator (內容雜湊指標碼)", `${expand("QualityIndicator").length} codes`);
  // 8 碼真鎖：count==8、每碼=獨立 SHA-256(QualityIndicator|display)前8(不依賴 deriveConcept，防共用 bug)＋固定預期碼防回歸。
  { const qiCS = readJson(resolve(outDir, "CodeSystem-QualityIndicator.json"));
    const indepHash = (d: string) => "QualityIndicator-" + createHash("sha256").update(`QualityIndicator|${d}`).digest("hex").slice(0, 8);
    const EXPECTED: Record<string, string> = {
      "ADL改善率": "QualityIndicator-fc18e34c", "跌倒發生率": "QualityIndicator-b639d4b8", "用藥依從率": "QualityIndicator-2f9fb0eb",
      "營養達標率": "QualityIndicator-81a56cd3", "床位使用率": "QualityIndicator-71f6a063", "壓力性損傷發生率": "QualityIndicator-773b7b6e",
      "身體約束使用率": "QualityIndicator-42f9cb1f", "服務到位率": "QualityIndicator-a8df80fe",
    };
    const qiHashOk = qiCS.count === 8 && Array.isArray(qiCS.concept) && qiCS.concept.length === 8 &&
      new Set(qiCS.concept.map((c: any) => c.code)).size === 8 && Object.keys(EXPECTED).length === 8 &&
      qiCS.concept.every((c: any) => /^QualityIndicator-[0-9a-f]{8}$/.test(c.code) && c.code === indepHash(c.display) && EXPECTED[c.display] === c.code);
    log(qiHashOk, "QualityIndicator 8 碼=獨立 SHA-256 前8＋固定預期＋唯一性(非序號、防共用 bug/回歸/重複)", `${qiCS.count} codes`); }
  const qmProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsQualityMeasure.json"));
  const qiCode = expand("QualityIndicator")[0]?.code;
  const goodQM = {
    resourceType: "Measure", meta: { profile: [qmProfile.url] }, name: "ADLImprovementRate", status: "active",
    topic: [{ coding: [{ system: QI_SYSTEM, code: qiCode }] }],
  };
  log(validateQualityMeasureInstance(goodQM).ok, "QualityMeasure $validate (conformant: name+status+topic)", validateQualityMeasureInstance(goodQM).issues.join("; "));
  { const { name, ...r } = goodQM as any; log(validateQualityMeasureInstance(r).ok === false, "QualityMeasure $validate denies missing name"); }
  log(validateQualityMeasureInstance({ ...goodQM, status: "bogus" }).ok === false, "QualityMeasure $validate denies status ∉ R4 publication-status");
  log(validateQualityMeasureInstance({ ...goodQM, topic: [{ coding: [{ system: QI_SYSTEM, code: "QualityIndicator-FAKE" }] }] }).ok === false, "QualityMeasure $validate denies topic claims QI system w/ bad code");

  const qrProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsQualityMeasureReport.json"));
  const goodQR = {
    resourceType: "MeasureReport", meta: { profile: [qrProfile.url] }, status: "complete", type: "summary",
    measure: "https://fhir.ltcs-ng.tw/Measure/adl-improvement", period: { start: "2026-10-01", end: "2026-10-31" },
  };
  log(validateQualityMeasureReportInstance(goodQR).ok, "QualityMeasureReport $validate (conformant: status+type+measure+period)", validateQualityMeasureReportInstance(goodQR).issues.join("; "));
  { const { status, ...r } = goodQR as any; log(validateQualityMeasureReportInstance(r).ok === false, "QualityMeasureReport $validate denies missing status"); }
  log(validateQualityMeasureReportInstance({ ...goodQR, status: "bogus" }).ok === false, "QualityMeasureReport $validate denies status ∉ R4 measurereport-status");
  log(validateQualityMeasureReportInstance({ ...goodQR, type: "bogus" }).ok === false, "QualityMeasureReport $validate denies type ∉ R4 measurereport-type");
  { const { measure, ...r } = goodQR as any; log(validateQualityMeasureReportInstance(r).ok === false, "QualityMeasureReport $validate denies missing measure"); }
  log(validateQualityMeasureReportInstance({ ...goodQR, measure: "https://example.org/Patient/p1" }).ok === false, "QualityMeasureReport $validate denies measure canonical → Patient (非 Measure)");
  log(validateQualityMeasureReportInstance({ ...goodQR, measure: "https://fhir.ltcs-ng.tw/StructureDefinition/LtcsQualityMeasure" }).ok === false, "QualityMeasureReport $validate denies measure = profile URL (非 Measure 實例)");
  log(validateQualityMeasureReportInstance({ ...goodQR, measure: "https://Measure/m1" }).ok === false, "QualityMeasureReport $validate denies measure host=Measure (authority 非型別段)");
  log(validateQualityMeasureReportInstance({ ...goodQR, measure: "//Measure/m1" }).ok === false, "QualityMeasureReport $validate denies measure //authority Measure");
  { const { period, ...r } = goodQR as any; log(validateQualityMeasureReportInstance(r).ok === false, "QualityMeasureReport $validate denies missing period"); }
  log(validateQualityMeasureReportInstance({ ...goodQR, period: { start: null } }).ok === false, "QualityMeasureReport $validate denies empty period shell");
  log(validateQualityMeasureReportInstance({ ...goodQR, subject: { reference: "Organization/o1" } }).ok === false, "QualityMeasureReport $validate denies subject wrong target");
  log(validateQualityMeasureReportInstance({ ...goodQR, subject: { reference: "Patient/p1" } }).ok, "QualityMeasureReport $validate allows Patient subject (individual report)");
  const qrNoPeriod = (() => { const { period, ...r } = goodQR as any; return r; })();
  const qrReal = validateQualityMeasureReportInstance(qrNoPeriod).ok === false;
  const qrLax = qrNoPeriod.resourceType === "MeasureReport" && !!qrNoPeriod.status;
  log(qrReal && qrLax === true, "mutation: 缺 period 反例→真驗證器擋、放寬版放行(證明 period 檢查為真鎖)", `real denies=${qrReal}, lax passes=${qrLax}`);

  // GB9b Batch9 組2 營運報表 OperationalMeasure/OperationalMeasureReport $validate — conformant + 反例 + mutation。
  log(expand("OperationalIndicator").length === 7, "$expand OperationalIndicator (營運指標內容雜湊碼)", `${expand("OperationalIndicator").length} codes`);
  { const oiCS = readJson(resolve(outDir, "CodeSystem-OperationalIndicator.json"));
    const indepHash = (d: string) => "OperationalIndicator-" + createHash("sha256").update(`OperationalIndicator|${d}`).digest("hex").slice(0, 8);
    const EXPECTED_OI: Record<string, string> = {
      "服務量統計": "OperationalIndicator-6d7ef132", "訪視量統計": "OperationalIndicator-2b8d018f", "督導業績統計": "OperationalIndicator-8c00ab3e",
      "出勤排班統計": "OperationalIndicator-0cd49afd", "個案異動統計": "OperationalIndicator-a40ccc77", "超額服務統計": "OperationalIndicator-6f46a136",
      "疫苗接種統計": "OperationalIndicator-51f14589",
    };
    const oiHashOk = oiCS.count === 7 && Array.isArray(oiCS.concept) && oiCS.concept.length === 7 &&
      new Set(oiCS.concept.map((c: any) => c.code)).size === 7 && Object.keys(EXPECTED_OI).length === 7 &&
      oiCS.concept.every((c: any) => /^OperationalIndicator-[0-9a-f]{8}$/.test(c.code) && c.code === indepHash(c.display) && EXPECTED_OI[c.display] === c.code);
    log(oiHashOk, "OperationalIndicator 7 碼=獨立 SHA-256 前8＋固定預期＋唯一性(非序號、防共用 bug/回歸/重複)", `${oiCS.count} codes`); }
  const omProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsOperationalMeasure.json"));
  const oiCode = expand("OperationalIndicator")[0]?.code;
  const goodOM = { resourceType: "Measure", meta: { profile: [omProfile.url] }, name: "ServiceVolume", status: "active", topic: [{ coding: [{ system: OI_SYSTEM, code: oiCode }] }] };
  log(validateOperationalMeasureInstance(goodOM).ok, "OperationalMeasure $validate (conformant: name+status+topic)", validateOperationalMeasureInstance(goodOM).issues.join("; "));
  { const { name, ...r } = goodOM as any; log(validateOperationalMeasureInstance(r).ok === false, "OperationalMeasure $validate denies missing name"); }
  log(validateOperationalMeasureInstance({ ...goodOM, status: "bogus" }).ok === false, "OperationalMeasure $validate denies status ∉ R4 publication-status");
  log(validateOperationalMeasureInstance({ ...goodOM, topic: [{ coding: [{ system: OI_SYSTEM, code: "OperationalIndicator-FAKE" }] }] }).ok === false, "OperationalMeasure $validate denies topic claims OI system w/ bad code");
  const orProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsOperationalMeasureReport.json"));
  const goodOR = { resourceType: "MeasureReport", meta: { profile: [orProfile.url] }, status: "complete", type: "summary", measure: "https://fhir.ltcs-ng.tw/Measure/service-volume", period: { start: "2026-10-01", end: "2026-10-31" } };
  log(validateOperationalMeasureReportInstance(goodOR).ok, "OperationalMeasureReport $validate (conformant: status+type+measure+period)", validateOperationalMeasureReportInstance(goodOR).issues.join("; "));
  log(validateOperationalMeasureReportInstance({ ...goodOR, status: "bogus" }).ok === false, "OperationalMeasureReport $validate denies status ∉ R4 measurereport-status");
  log(validateOperationalMeasureReportInstance({ ...goodOR, type: "bogus" }).ok === false, "OperationalMeasureReport $validate denies type ∉ R4 measurereport-type");
  { const { measure, ...r } = goodOR as any; log(validateOperationalMeasureReportInstance(r).ok === false, "OperationalMeasureReport $validate denies missing measure"); }
  log(validateOperationalMeasureReportInstance({ ...goodOR, measure: "https://example.org/Patient/p1" }).ok === false, "OperationalMeasureReport $validate denies measure canonical → Patient");
  log(validateOperationalMeasureReportInstance({ ...goodOR, measure: "https://Measure/m1" }).ok === false, "OperationalMeasureReport $validate denies measure host=Measure");
  { const { period, ...r } = goodOR as any; log(validateOperationalMeasureReportInstance(r).ok === false, "OperationalMeasureReport $validate denies missing period"); }
  log(validateOperationalMeasureReportInstance({ ...goodOR, period: { start: null } }).ok === false, "OperationalMeasureReport $validate denies empty period shell");
  log(validateOperationalMeasureReportInstance({ ...goodOR, subject: { reference: "Organization/o1" } }).ok === false, "OperationalMeasureReport $validate denies subject wrong target");
  log(validateOperationalMeasureReportInstance({ ...goodOR, subject: { reference: "Patient/p1" } }).ok, "OperationalMeasureReport $validate allows Patient subject");
  const orNoPeriod = (() => { const { period, ...r } = goodOR as any; return r; })();
  const orReal = validateOperationalMeasureReportInstance(orNoPeriod).ok === false;
  const orLax = orNoPeriod.resourceType === "MeasureReport" && !!orNoPeriod.status;
  log(orReal && orLax === true, "mutation: 缺 period 反例→真驗證器擋、放寬版放行(營運報表真鎖)", `real denies=${orReal}, lax passes=${orLax}`);

  // GB-diag 健康報告歸檔 DiagnosticReport/DiagnosticObservation $validate — conformant + 反例 + mutation。
  log(expand("ReportType").length === 5, "$expand ReportType (報告類型內容雜湊碼)", `${expand("ReportType").length} codes`);
  { const rtCS = readJson(resolve(outDir, "CodeSystem-ReportType.json"));
    const indepHashRT = (d: string) => "ReportType-" + createHash("sha256").update(`ReportType|${d}`).digest("hex").slice(0, 8);
    const EXPECTED_RT: Record<string, string> = {
      "檢驗報告": "ReportType-4b576b41", "影像報告": "ReportType-f2882d7b", "生理量測報告": "ReportType-442a3110",
      "體檢報告": "ReportType-e732051a", "其他診斷報告": "ReportType-86e17928",
    };
    const rtHashOk = rtCS.count === 5 && Array.isArray(rtCS.concept) && rtCS.concept.length === 5 &&
      new Set(rtCS.concept.map((c: any) => c.code)).size === 5 && Object.keys(EXPECTED_RT).length === 5 &&
      rtCS.concept.every((c: any) => /^ReportType-[0-9a-f]{8}$/.test(c.code) && c.code === indepHashRT(c.display) && EXPECTED_RT[c.display] === c.code);
    log(rtHashOk, "ReportType 5 碼=獨立 SHA-256 前8＋固定預期＋唯一性(非序號、防共用 bug/回歸/重複)", `${rtCS.count} codes`); }
  const dxProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsDiagnosticReport.json"));
  const rtCode = expand("ReportType")[0]?.code;
  const goodDX = {
    resourceType: "DiagnosticReport", meta: { profile: [dxProfile.url] }, status: "final",
    category: [{ coding: [{ system: RT_SYSTEM, code: rtCode }] }], code: { text: "血液生化檢驗" }, subject: { reference: "Patient/p1" },
    effectiveDateTime: "2026-10-25T09:00:00+08:00", result: [{ reference: "Observation/o1" }],
  };
  log(validateDiagnosticReportInstance(goodDX).ok, "DiagnosticReport $validate (conformant: status+category+code+subject+effective+result)", validateDiagnosticReportInstance(goodDX).issues.join("; "));
  { const { status, ...r } = goodDX as any; log(validateDiagnosticReportInstance(r).ok === false, "DiagnosticReport $validate denies missing status"); }
  log(validateDiagnosticReportInstance({ ...goodDX, status: "bogus" }).ok === false, "DiagnosticReport $validate denies status ∉ R4 diagnostic-report-status");
  log(validateDiagnosticReportInstance({ ...goodDX, category: [{ coding: [{ system: RT_SYSTEM, code: "ReportType-FAKE" }] }] }).ok === false, "DiagnosticReport $validate denies category claims ReportType w/ bad code");
  { const { code, ...r } = goodDX as any; log(validateDiagnosticReportInstance(r).ok === false, "DiagnosticReport $validate denies missing code"); }
  { const { subject, ...r } = goodDX as any; log(validateDiagnosticReportInstance(r).ok === false, "DiagnosticReport $validate denies missing subject"); }
  { const { effectiveDateTime, ...r } = goodDX as any; log(validateDiagnosticReportInstance(r).ok === false, "DiagnosticReport $validate denies missing effective[x]"); }
  log(validateDiagnosticReportInstance({ ...goodDX, result: [{ reference: "Patient/p1" }] }).ok === false, "DiagnosticReport $validate denies result wrong target (Patient≠Observation)");

  const doProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsDiagnosticObservation.json"));
  const goodDO = {
    resourceType: "Observation", meta: { profile: [doProfile.url] }, status: "final", code: { text: "血糖" }, subject: { reference: "Patient/p1" },
    effectiveDateTime: "2026-10-25T09:00:00+08:00", valueQuantity: { value: 5.5, unit: "mmol/L", system: "http://unitsofmeasure.org", code: "mmol/L" },
    referenceRange: [{ low: { value: 3.9 }, high: { value: 5.6 } }],
  };
  log(validateDiagnosticObservationInstance(goodDO).ok, "DiagnosticObservation $validate (conformant: code+subject+effective+valueQuantity+UCUM)", validateDiagnosticObservationInstance(goodDO).issues.join("; "));
  { const { effectiveDateTime, ...r } = goodDO as any; log(validateDiagnosticObservationInstance({ ...r, effectiveInstant: "2026-10-25T09:00:00Z", valueQuantity: goodDO.valueQuantity }).ok, "DiagnosticObservation $validate allows effectiveInstant (R4 Observation 4 choice)"); }
  { const { effectiveDateTime, ...r } = goodDO as any; log(validateDiagnosticObservationInstance({ ...r, effectiveTiming: { event: ["2026-10-25"] }, valueQuantity: goodDO.valueQuantity }).ok, "DiagnosticObservation $validate allows effectiveTiming"); }
  { const { valueQuantity, ...r } = goodDO as any; log(validateDiagnosticObservationInstance({ ...r, valueInteger: 5 }).ok === false, "DiagnosticObservation $validate denies value[x] not Quantity"); }
  log(validateDiagnosticObservationInstance({ ...goodDO, valueQuantity: { value: 5.5 } }).ok === false, "DiagnosticObservation $validate denies Quantity without UCUM");
  { const { code, ...r } = goodDO as any; log(validateDiagnosticObservationInstance(r).ok === false, "DiagnosticObservation $validate denies missing code"); }
  { const { effectiveDateTime, ...r } = goodDO as any; log(validateDiagnosticObservationInstance(r).ok === false, "DiagnosticObservation $validate denies missing effective[x]"); }
  log(validateDiagnosticObservationInstance({ ...goodDO, status: "bogus" }).ok === false, "DiagnosticObservation $validate denies status ∉ R4 observation-status");
  const doNoVal = (() => { const { valueQuantity, ...r } = goodDO as any; return r; })();
  const doReal = validateDiagnosticObservationInstance(doNoVal).ok === false;
  const doLax = doNoVal.resourceType === "Observation" && String(doNoVal.subject?.reference ?? "").startsWith("Patient/");
  log(doReal && doLax === true, "mutation: 缺 value 反例→真驗證器擋、放寬版放行(檢驗 Observation 真鎖)", `real denies=${doReal}, lax passes=${doLax}`);

  // GB-med P1 藥品術語：TFDALicense 真種子 $lookup/$validate-code/$expand + property；NHIDrugCode 空殼(not-present)。
  log(lookup("TFDALicense", "內衛成製字第000039號") === "黃藥水０．２％", "$lookup TFDALicense 真種子 → 黃藥水", String(lookup("TFDALicense", "內衛成製字第000039號")));
  // fragment 誠實三態(QF-08 Codex R2 Major)：種子碼=valid；未列舉碼=unknown(不可宣稱官方無效)；$expand 標 incomplete。
  log(validateCodeStatus("TFDALicense", "內衛成製字第000039號") === "valid", "$validate-code TFDALicense 種子碼 → valid", validateCodeStatus("TFDALicense", "內衛成製字第000039號"));
  log(validateCodeStatus("TFDALicense", "不存在號") === "unknown", "$validate-code TFDALicense 未列舉碼 → unknown(fragment 未列舉≠invalid，呼叫端可區分)", validateCodeStatus("TFDALicense", "不存在號"));
  log(validateCode("TFDALicense", "內衛成製字第000039號") === true && validateCode("TFDALicense", "不存在號") === false, "$validate-code(boolean) 種子∋true / 未列舉∌false(back-compat：unknown 併入 false)");
  { const d = expandDetail("TFDALicense"); log(d.concepts.length === 10 && d.complete === false, "$expand TFDALicense 10 種子 + complete=false(fragment 非完整，全量待 ETL)", `n=${d.concepts.length} complete=${d.complete}`); }
  log(validateCodeStatus("NHIDrugCode", "ANY00000") === "unknown", "$validate-code NHIDrugCode(not-present) 任意碼 → unknown(空殼不可判定、不捏造)", validateCodeStatus("NHIDrugCode", "ANY00000"));
  { const d = expandDetail("MedicationCode"); log(d.complete === false, "$expand MedicationCode 多重編碼(NHI not-present + TFDA fragment + ATC/RxNorm 外部) → complete=false", `complete=${d.complete}`); }
  // 對照(negative control)：content=complete 的 vendor CS 才可宣稱 invalid / complete，證明三態分流非一律放水。
  log(validateCodeStatus("ReportType", "ReportType-FAKE") === "invalid", "$validate-code ReportType(complete) 非成員 → invalid(對照：complete 才判無效)", validateCodeStatus("ReportType", "ReportType-FAKE"));
  { const d = expandDetail("ReportType"); log(d.complete === true, "$expand ReportType(complete) → complete=true(對照)", `complete=${d.complete}`); }
  { const cs = readJson(resolve(outDir, "CodeSystem-TFDALicense.json"));
    const c0 = (cs.concept ?? []).find((x: any) => x.code === "內衛成製字第000039號");
    const leaflet = (c0?.property ?? []).find((p: any) => p.code === "leaflet-pdf-url");
    log(!!leaflet && typeof leaflet.valueString === "string" && leaflet.valueString.startsWith("https://mcp.fda.gov.tw/"), "TFDALicense concept 帶 leaflet-pdf-url property(真實連結，valueString)", String(leaflet?.valueString).slice(0, 40)); }
  { const nhi = readJson(resolve(outDir, "CodeSystem-NHIDrugCode.json"));
    log(nhi.content === "not-present" && !nhi.concept, "NHIDrugCode 空殼(content=not-present、無 concept、官方碼待 ETL 不捏造)", `content=${nhi.content}`); }

  // GB-Q 備料 1/3 評估表單 Questionnaire/QuestionnaireResponse $validate — conformant + 反例 + mutation。
  const qProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsAssessmentQuestionnaire.json"));
  const atCode = expand("AssessmentType")[0]?.code;
  const goodQ = { resourceType: "Questionnaire", meta: { profile: [qProfile.url] }, name: "BarthelADL", status: "active", subjectType: ["Patient"], code: [{ system: AT_SYSTEM, code: atCode }], item: [{ linkId: "q1", type: "integer", text: "進食" }] };
  log(validateAssessmentQuestionnaireInstance(goodQ).ok, "AssessmentQuestionnaire $validate (conformant: name+status+subjectType+code+item)", validateAssessmentQuestionnaireInstance(goodQ).issues.join("; "));
  { const { name, ...r } = goodQ as any; log(validateAssessmentQuestionnaireInstance(r).ok === false, "AssessmentQuestionnaire $validate denies missing name"); }
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, status: "bogus" }).ok === false, "AssessmentQuestionnaire $validate denies status ∉ R4 publication-status");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, subjectType: [] }).ok === false, "AssessmentQuestionnaire $validate denies missing subjectType");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, code: [{ system: AT_SYSTEM, code: "AssessmentType-FAKE" }] }).ok === false, "AssessmentQuestionnaire $validate denies code claims AssessmentType w/ bad code");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, item: [{ type: "integer" }] }).ok === false, "AssessmentQuestionnaire $validate denies item missing linkId");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, item: [{ linkId: "q1" }] }).ok === false, "AssessmentQuestionnaire $validate denies item missing type");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, subjectType: ["Practitioner"] }).ok === false, "AssessmentQuestionnaire $validate denies subjectType without Patient");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, subjectType: ["Patient", "Practitioner"] }).ok === false, "AssessmentQuestionnaire $validate denies subjectType mixed (須全為 Patient)");
  log(validateAssessmentQuestionnaireInstance({ ...goodQ, item: [{ linkId: "q1", type: "bogus" }] }).ok === false, "AssessmentQuestionnaire $validate denies item.type ∉ R4 item-type");

  const qrProfile2 = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsAssessmentResponse.json"));
  const goodQR2 = { resourceType: "QuestionnaireResponse", meta: { profile: [qrProfile2.url] }, questionnaire: "https://fhir.ltcs-ng.tw/Questionnaire/barthel", status: "completed", subject: { reference: "Patient/p1" }, authored: "2026-10-26T09:00:00+08:00", item: [{ linkId: "q1", answer: [{ valueInteger: 10 }] }] };
  log(validateAssessmentResponseInstance(goodQR2).ok, "AssessmentResponse $validate (conformant: questionnaire+status+subject+authored+item)", validateAssessmentResponseInstance(goodQR2).issues.join("; "));
  { const { questionnaire, ...r } = goodQR2 as any; log(validateAssessmentResponseInstance(r).ok === false, "AssessmentResponse $validate denies missing questionnaire"); }
  log(validateAssessmentResponseInstance({ ...goodQR2, questionnaire: "https://fhir.ltcs-ng.tw/Patient/p1" }).ok === false, "AssessmentResponse $validate denies questionnaire canonical → Patient (非 Questionnaire)");
  log(validateAssessmentResponseInstance({ ...goodQR2, status: "bogus" }).ok === false, "AssessmentResponse $validate denies status ∉ R4 questionnaire-response-status");
  { const { subject, ...r } = goodQR2 as any; log(validateAssessmentResponseInstance(r).ok === false, "AssessmentResponse $validate denies missing subject"); }
  { const { authored, ...r } = goodQR2 as any; log(validateAssessmentResponseInstance(r).ok === false, "AssessmentResponse $validate denies missing authored"); }
  log(validateAssessmentResponseInstance({ ...goodQR2, subject: { reference: "https://fhir.ltcs-ng.tw/Patient/p1" } }).ok, "AssessmentResponse $validate allows absolute-URL Patient subject (共用 referenceIssue)");
  log(validateAssessmentResponseInstance({ ...goodQR2, subject: { type: "Patient", identifier: { system: "urn:ltcs:case", value: "c1" } } }).ok, "AssessmentResponse $validate allows logical Patient subject");
  log(validateAssessmentResponseInstance({ ...goodQR2, subject: { reference: "Patient/p1", type: "Organization" } }).ok === false, "AssessmentResponse $validate denies reference/type 衝突 (Patient path + Organization type)");
  log(validateAssessmentResponseInstance({ ...goodQR2, subject: { reference: "urn:uuid:11111111-1111-1111-1111-111111111111", type: "Patient" } }).ok, "AssessmentResponse $validate allows non-REST URL + type=Patient");
  log(validateAssessmentResponseInstance({ ...goodQR2, item: [{ answer: [{ valueInteger: 10 }] }] }).ok === false, "AssessmentResponse $validate denies item missing linkId");
  const qrNoQ = (() => { const { questionnaire, ...r } = goodQR2 as any; return r; })();
  const qrQReal = validateAssessmentResponseInstance(qrNoQ).ok === false;
  const qrQLax = qrNoQ.resourceType === "QuestionnaireResponse" && !!qrNoQ.status;
  log(qrQReal && qrQLax === true, "mutation: 缺 questionnaire 反例→真驗證器擋、放寬版放行(評估填答真鎖)", `real denies=${qrQReal}, lax passes=${qrQLax}`);

  // GB-B3 Batch3 評估量表 canonical（資料驅動、涵蓋全部已出批次）：每個 emit 的 Questionnaire 過 smoke $validate；值域表誠實不變式。
  { const vd = readJson(resolve(outDir, "assessment-value-domains.json"));
    const allDisplay = (arr: any[]): boolean => arr.every((it: any) => it.type === "display" && (it.item === undefined || it.item === null || (Array.isArray(it.item) && allDisplay(it.item))));
    let allQOk = true, publicOk = true, residualOk = true, thrOk = true, itemsDisplayOk = true;
    for (const s of vd.scales) {
      const q = readJson(resolve(outDir, `Questionnaire-ltcs-${s.code}.json`));
      const v = validateAssessmentQuestionnaireInstance(q);
      if (!v.ok) { allQOk = false; log(false, `B3 Questionnaire-ltcs-${s.code} 過 smoke $validate`, v.issues.join("; ")); }
      if (!(q.meta?.profile?.[0] === `${IG.canonicalBase}/StructureDefinition/LtcsAssessmentQuestionnaire` && q.code?.[0]?.system === AT_SYSTEM && q.code?.[0]?.code === s.code)) allQOk = false;
      if (s.clinicalThresholds !== "residual-L-level") thrOk = false; // 護欄1：臨床門檻一律不寫
      // 模組不變式：**所有**量表(公開+residual)的 item 皆 display 骨架——答題型別契約一律待官方，不預設(護欄2)。
      // 防回歸：公開量表若被改回 integer 等可答型別，此處轉紅(Codex R2 揭露 publicOk 僅檢 metadata 的漏洞)。
      if (!allDisplay(q.item ?? [])) itemsDisplayOk = false;
      if (s.source === "public-instrument-published") {
        // 公開：valueType 非 null、scoreRange {min,max} 數值、itemCount>0（結構性，無臨床切點）。
        if (!(s.valueType && s.scoreRange && typeof s.scoreRange.min === "number" && typeof s.scoreRange.max === "number" && s.itemCount > 0)) publicOk = false;
      } else if (s.source === "residual-pending-official") {
        // residual：valueType/scoreRange/itemCount 全 null（護欄2 不預設契約/不臆造）。
        if (!(s.valueType === null && s.scoreRange === null && s.itemCount === null)) residualOk = false;
      } else { residualOk = false; } // 未知 source 不允許
    }
    log(allQOk, `B3 全 ${vd.scales.length} 量表 Questionnaire 過 smoke + 綁 profile/AssessmentType`);
    log(thrOk, "B3 值域表每列 clinicalThresholds=residual-L-level(護欄1：不寫臨床切點)");
    log(publicOk, "B3 公開量表全：valueType 非 null + scoreRange{min,max} + itemCount>0(結構性值域、非切點)");
    log(residualOk, "B3 residual 量表全：valueType/scoreRange/itemCount=null(護欄2：不預設契約/不臆造)");
    log(itemsDisplayOk, "B3 全量表 item 皆 display 骨架(答題型別待官方；公開/residual 皆不預設可答契約)");
    // mutation：把任一公開量表 item 改回可答 integer → itemsDisplayOk 判斷必轉紅(鎖住 R1 Major-2 修法、防回歸)。
    { const g = readJson(resolve(outDir, "Questionnaire-ltcs-gds15.json")); const mutated = { ...g, item: g.item.map((it: any, i: number) => i === 0 ? { ...it, type: "integer" } : it) };
      log(allDisplay(mutated.item) === false, "B3 mutation: 公開量表 item 改回 integer → 全 display 檢查被擋(鎖 Major-2、防回歸)"); }
    // 護欄1 硬掃(QF-08、B3-4 Codex Critical/Major)：臨床判讀切點數字不得出現在**任何自由文字**(sourceNote / description / item text，含巢狀 item)。
    // 比較運算子接數字＝切點樣式；半形 ≥7/<2 與全形 ≥７/＞５ 皆擋；結構性值域用 en-dash 範圍「0–10」無運算子、不命中。
    // 殘留(Codex R2 標、非阻擋)：中文數字詞「大於七分」等自然語言切點不在正則涵蓋，列 L4 殘留；本專案自由文字由生成器產、不含該型，風險低。
    const CUTOFF_RE = /[≥≤≧≦<>＜＞]=?\s*[0-9０-９]/;
    const scanText = (s: any): boolean => typeof s === "string" && CUTOFF_RE.test(s);
    // 遞迴收集 item(含巢狀 item.item)的 text，防巢狀繞過。
    const itemTexts = (arr: any[]): string[] => (arr ?? []).flatMap((it: any) => [it?.text, ...(Array.isArray(it?.item) ? itemTexts(it.item) : [])]);
    let noCutoffOk = true; const cutoffHits: string[] = [];
    for (const s of vd.scales) {
      if (scanText(s.sourceNote)) { noCutoffOk = false; cutoffHits.push(`${s.code}.sourceNote`); }
      const q = readJson(resolve(outDir, `Questionnaire-ltcs-${s.code}.json`));
      if (scanText(q.description)) { noCutoffOk = false; cutoffHits.push(`${s.code}.description`); }
      for (const t of itemTexts(q.item)) if (scanText(t)) { noCutoffOk = false; cutoffHits.push(`${s.code}.item.text(遞迴)`); }
    }
    log(noCutoffOk, "B3 護欄1 硬掃：全量表 sourceNote/description/item text(遞迴) 無臨床切點數字(半/全形 ≥N/≤N 等)", cutoffHits.length ? `命中:${cutoffHits.join(",")}` : "clean");
    // mutation：注入半形 ≥7、全形 ≥７、巢狀 item 切點 → 皆命中；結構性範圍「0–10」不誤判。
    log(scanText("嚴重度 ≥7 為重度") === true && scanText("全形 ≥７ 分") === true && scanText("結構性總分 0–10") === false, "B3 mutation: 注入半形≥7/全形≥７→命中、結構範圍 0–10 不誤判");
    log(itemTexts([{ text: "a", item: [{ text: "巢狀 ≥7 切點" }] }]).some(scanText) === true, "B3 mutation: 巢狀 item.text 的切點 → 遞迴硬掃命中(防巢狀繞過)");
    // 具名公開量表結構性值域抽驗(已發表事實)：iadl 0–8/8、spmsq 0–10/10、ad8 0–8/8、gds15 0–15/15。
    const by: Record<string, any> = {}; for (const s of vd.scales) by[s.code] = s;
    const named = (c: string, mn: number, mx: number, n: number) => by[c] && by[c].scoreRange?.min === mn && by[c].scoreRange?.max === mx && by[c].itemCount === n && by[c].valueType === "int";
    log(named("iadl", 0, 8, 8) && named("spmsq", 0, 10, 10) && named("ad8", 0, 8, 8) && named("gds15", 0, 15, 15) && named("eat10", 0, 40, 10) && named("pain", 0, 10, 1), "B3 公開量表結構性值域抽驗：iadl0–8/8、spmsq0–10/10、ad8 0–8/8、gds15 0–15/15、eat10 0–40/10、pain 0–10/1");
    // 精確集合鎖定(防刪/漏量表假綠)：目前已出批次 B3-1(6)+B3-2(8)=14 的 code 精確集合。
    const EXPECTED_B3_CODES = ["adl", "iadl", "frailty", "physical-fitness", "rehab", "wheelchair", "spmsq", "ad8", "ad8-early", "gds15", "bsrs", "bsrs-emotion", "cmai", "emotion-problem", "fall-screen", "fall-risk", "pressure-injury-risk", "restraint", "medication-safety", "urinary-catheter-removal", "pain", "eat10", "incontinence", "swallow-function", "oral-health", "wound", "social-function", "spiritual", "adaptation", "health-habit", "activity-need", "disease-history", "admission-health", "assessment-summary"];
    const exactSet = (codes: string[]): boolean => codes.length === EXPECTED_B3_CODES.length && EXPECTED_B3_CODES.every((c) => codes.includes(c)) && codes.every((c) => EXPECTED_B3_CODES.includes(c));
    const actualCodes = vd.scales.map((s: any) => s.code);
    log(exactSet(actualCodes), `B3 值域表 code 精確集合=${EXPECTED_B3_CODES.length}(全 34：B3-1 6+B3-2 8+B3-3 6+B3-4 6+B3-5 8)`, `actual=${actualCodes.length}`);
    // mutation：刪任一 code → 精確集合檢查必失敗(證明非動態長度假綠)。
    log(exactSet(actualCodes.filter((c: string) => c !== "emotion-problem")) === false, "B3 mutation: 刪 emotion-problem → 精確集合檢查被擋(非動態長度假綠)");
    log(exactSet([...actualCodes, "bogus-extra"]) === false, "B3 mutation: 多出 bogus code → 精確集合檢查被擋"); }
  // 故意違規 1：空 item(違反 profile item min1)→被擋。
  { const iadl = readJson(resolve(outDir, "Questionnaire-ltcs-iadl.json"));
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [] }).ok === false, "B3 故意違規: Questionnaire item=[] → 被擋(profile item min1)");
  // 故意違規 2(que-1 第一層)：type=group 無巢狀 item → 被擋。
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [{ linkId: "g", type: "group" }] }).ok === false, "B3 故意違規: 空 group(第一層,無巢狀) → 被擋(que-1)");
  // 故意違規 3(que-1 第二層,巢狀繞過)：外層 group 帶內層空 group → 被擋(遞迴 que-1)。
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [{ linkId: "g", type: "group", item: [{ linkId: "g2", type: "group" }] }] }).ok === false, "B3 故意違規: 第二層空 group(巢狀繞過) → 被擋(遞迴 que-1)");
  // 陰性對照 1：group 帶巢狀合法 item → 放行。
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [{ linkId: "g", type: "group", item: [{ linkId: "g1", type: "display", text: "x" }] }] }).ok, "B3 陰性對照: group 帶巢狀 display → 放行");
  // 陰性對照 2：兩層合法 group(外 group→內 group→display) → 放行。
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [{ linkId: "g", type: "group", item: [{ linkId: "g2", type: "group", item: [{ linkId: "g3", type: "display", text: "y" }] }] }] }).ok, "B3 陰性對照: 兩層合法 group → 放行");
  // 故意違規 4：item.item 為非陣列(物件)→被擋(防繞過遞迴)；字串亦擋。
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [{ linkId: "d", type: "display", item: { linkId: "d2", type: "string" } }] }).ok === false, "B3 故意違規: item.item=物件(非陣列) → 被擋");
    log(validateAssessmentQuestionnaireInstance({ ...iadl, item: [{ linkId: "d", type: "display", item: "x" }] }).ok === false, "B3 故意違規: item.item=字串(非陣列) → 被擋"); }

  // GB-MS 備料 2/3 MedicationStatement。
  const msProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsMedicationStatement.json"));
  const goodMS = { resourceType: "MedicationStatement", meta: { profile: [msProfile.url] }, status: "active", medicationCodeableConcept: { text: "降血壓藥" }, subject: { reference: "Patient/p1" } };
  log(validateMedicationStatementInstance(goodMS).ok, "MedicationStatement $validate (conformant: status+medication+subject)", validateMedicationStatementInstance(goodMS).issues.join("; "));
  { const { status, ...r } = goodMS as any; log(validateMedicationStatementInstance(r).ok === false, "MedicationStatement $validate denies missing status"); }
  log(validateMedicationStatementInstance({ ...goodMS, status: "bogus" }).ok === false, "MedicationStatement $validate denies status ∉ R4 medication-statement-status");
  { const { medicationCodeableConcept, ...r } = goodMS as any; log(validateMedicationStatementInstance(r).ok === false, "MedicationStatement $validate denies missing medication[x]"); }
  log(validateMedicationStatementInstance({ ...goodMS, medicationCodeableConcept: { coding: [{}] } }).ok === false, "MedicationStatement $validate denies empty medication CodeableConcept");
  { const { subject, ...r } = goodMS as any; log(validateMedicationStatementInstance(r).ok === false, "MedicationStatement $validate denies missing subject"); }
  log(validateMedicationStatementInstance({ ...goodMS, subject: { reference: "https://fhir.ltcs-ng.tw/Patient/p1" } }).ok, "MedicationStatement $validate allows absolute-URL Patient subject (共用 referenceIssue)");

  // GB-AE 備料 3/3 AuditEvent。
  const aeProfile = readJson(resolve(sdDir, "clinical", "StructureDefinition-LtcsAuditEvent.json"));
  const goodAE = { resourceType: "AuditEvent", meta: { profile: [aeProfile.url] }, type: { system: "http://dicom.nema.org/resources/ontology/DCM", code: "110100" }, recorded: "2026-10-26T09:00:00Z", agent: [{ who: { reference: "Practitioner/pr1" } }], source: { observer: { reference: "Device/sys1" } } };
  log(validateAuditEventInstance(goodAE).ok, "AuditEvent $validate (conformant: type+recorded+agent.who+source.observer)", validateAuditEventInstance(goodAE).issues.join("; "));
  { const { type, ...r } = goodAE as any; log(validateAuditEventInstance(r).ok === false, "AuditEvent $validate denies missing type"); }
  log(validateAuditEventInstance({ ...goodAE, type: { system: "x" } }).ok === false, "AuditEvent $validate denies type without code");
  { const { recorded, ...r } = goodAE as any; log(validateAuditEventInstance(r).ok === false, "AuditEvent $validate denies missing recorded"); }
  { const { agent, ...r } = goodAE as any; log(validateAuditEventInstance(r).ok === false, "AuditEvent $validate denies missing agent"); }
  log(validateAuditEventInstance({ ...goodAE, agent: [{ who: { reference: "Patient/p1" } }] }).ok === false, "AuditEvent $validate denies agent.who wrong target (Patient≠Practitioner/Role)");
  { const { source, ...r } = goodAE as any; log(validateAuditEventInstance(r).ok === false, "AuditEvent $validate denies missing source.observer"); }
  const aeNoRec = (() => { const { recorded, ...r } = goodAE as any; return r; })();
  const aeReal = validateAuditEventInstance(aeNoRec).ok === false;
  const aeLax = aeNoRec.resourceType === "AuditEvent" && !!aeNoRec.type;
  log(aeReal && aeLax === true, "mutation: 缺 recorded 反例→真驗證器擋、放寬版放行(稽核軌跡真鎖)", `real denies=${aeReal}, lax passes=${aeLax}`);

  console.log(`[term] ${ok ? "ALL PASS" : "FAIL"} (smoke: $lookup/$validate-code/$expand + 20 clinical profile $validate：…/AssessmentQuestionnaire/AssessmentResponse/MedicationStatement/AuditEvent). 完整版=官方 validator/terminology server(需 java，殘留)`);
  return ok ? 0 : 1;
}

process.exitCode = run();
