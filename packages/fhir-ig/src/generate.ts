/**
 * Generator: reads code_tables.json -> writes FHIR CodeSystem + ValueSet JSON,
 * and writes the vendor custom StructureDefinition drafts.
 *
 * Usage:
 *   tsx src/generate.ts [path-to-code_tables.json]
 * Default input: D:/life/LTCS-inventory/parsed/code_tables.json (read-only).
 * Output (only ever written INSIDE packages/fhir-ig/):
 *   output/CodeSystem-<Table>.json
 *   output/ValueSet-<Table>.json
 *   output/terminology-index.json
 *   structuredefinitions/StructureDefinition-<Name>.json
 *   structuredefinitions/index.json
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG, igDate, VENDOR_CUSTOM_EXT } from "./conformance";
import { convertAll } from "./codeTablesToFhir";
import { buildAllStructureDefinitions, buildAllFieldExtensions, VENDOR_CUSTOM_ENTITIES, BASIC_TYPE_SYSTEM } from "./structureDefinitions";

/** The vendor-custom-flag Extension definition (it is stamped on our SDs; must itself resolve). */
function vendorCustomFlagSD(): Record<string, unknown> {
  return {
    resourceType: "StructureDefinition", id: "ltcs-vendor-custom-flag", url: VENDOR_CUSTOM_EXT,
    version: IG.version, name: "VendorCustomFlag", title: "LTCS-NG vendor-custom-flag", status: "draft",
    experimental: true, date: igDate(), publisher: IG.publisher, fhirVersion: "4.0.1", kind: "complex-type",
    abstract: false, type: "Extension", baseDefinition: "http://hl7.org/fhir/StructureDefinition/Extension",
    derivation: "constraint", extension: [{ url: VENDOR_CUSTOM_EXT, valueBoolean: true }],
    context: [{ type: "element", expression: "StructureDefinition" }],
    description: "標記自家 vendor 定義的 StructureDefinition（非標準）。",
    differential: { element: [
      { id: "Extension", path: "Extension", short: "vendor 自訂標記" },
      { id: "Extension.extension", path: "Extension.extension", max: "0" },
      { id: "Extension.url", path: "Extension.url", fixedUri: VENDOR_CUSTOM_EXT },
      { id: "Extension.value[x]", path: "Extension.value[x]", min: 1, max: "1", type: [{ code: "boolean" }] },
    ] },
  };
}

/** The basic-resource-type CodeSystem fixed on Basic.code (discriminator) + its ValueSet. */
function basicResourceTypeTerminology(): { cs: Record<string, unknown>; vs: Record<string, unknown> } {
  const name = BASIC_TYPE_SYSTEM.split("/").pop()!; // "basic-resource-type"
  const vsUrl = `${IG.canonicalBase}/ValueSet/${name}`;
  const concepts = VENDOR_CUSTOM_ENTITIES.map((e) => ({ code: e.name, display: e.title }));
  return {
    cs: {
      resourceType: "CodeSystem", id: `ltcs-${name}`, url: BASIC_TYPE_SYSTEM, version: IG.version, name,
      title: "LTCS-NG Basic resource-type discriminator", status: "draft", experimental: true, date: igDate(),
      publisher: IG.publisher, caseSensitive: true, valueSet: vsUrl, content: "complete", count: concepts.length, concept: concepts,
    },
    vs: {
      resourceType: "ValueSet", id: `ltcs-${name}`, url: vsUrl, version: IG.version, name,
      title: "LTCS-NG Basic resource-type ValueSet", status: "draft", experimental: true, date: igDate(),
      publisher: IG.publisher, compose: { include: [{ system: BASIC_TYPE_SYSTEM, version: IG.version }] },
    },
  };
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");

const DEFAULT_INPUT = resolve(pkgRoot, "..", "..", "..", "LTCS-inventory", "parsed", "code_tables.json");
const inputPath = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_INPUT;

function writeJson(path: string, obj: unknown): void {
  writeFileSync(path, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

function freshDir(path: string): void {
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  mkdirSync(path, { recursive: true });
}

/**
 * Remove only the terminology files generate.ts owns, WITHOUT nuking sibling artifacts
 * (CapabilityStatement/conformance-baseline/searchparameters/… produced by other scripts).
 * Codex finding: freshDir(outDir) wiped those, breaking the full-build reproduction order.
 */
function cleanTerminology(outDir: string): void {
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(outDir)) {
    if (f.startsWith("CodeSystem-") || f.startsWith("ValueSet-") || f === "terminology-index.json") {
      rmSync(resolve(outDir, f), { force: true });
    }
  }
}

function main(): void {
  if (!existsSync(inputPath)) {
    console.error(`[fhir-ig] input not found: ${inputPath}`);
    process.exitCode = 1;
    return;
  }

  const source = JSON.parse(readFileSync(inputPath, "utf8")) as Record<string, unknown>;

  // --- Terminology --- (clean only our own files, keep sibling artifacts)
  const outDir = resolve(pkgRoot, "output");
  cleanTerminology(outDir);

  const conversions = convertAll(source);
  const index: Record<string, unknown>[] = [];
  let totalConcepts = 0;
  let totalSkipped = 0;

  for (const c of conversions) {
    writeJson(resolve(outDir, `CodeSystem-${c.table}.json`), c.codeSystem);
    writeJson(resolve(outDir, `ValueSet-${c.table}.json`), c.valueSet);
    totalConcepts += c.conceptCount;
    totalSkipped += c.skippedPlaceholders;
    index.push({
      table: c.table,
      codeSystem: c.codeSystem.url,
      valueSet: c.valueSet.url,
      version: IG.version,
      status: IG.status,
      conceptCount: c.conceptCount,
      skippedPlaceholders: c.skippedPlaceholders,
    });
  }

  // basic-resource-type discriminator terminology (fixed on Basic.code; must resolve as a canonical).
  const brt = basicResourceTypeTerminology();
  writeJson(resolve(outDir, "CodeSystem-basic-resource-type.json"), brt.cs);
  writeJson(resolve(outDir, "ValueSet-basic-resource-type.json"), brt.vs);

  writeJson(resolve(outDir, "terminology-index.json"), {
    ig: { id: IG.id, version: IG.version, fhirVersion: IG.fhirVersion, status: IG.status },
    baseline: IG.baseline,
    source: inputPath,
    generatedAt: new Date().toISOString(),
    tableCount: conversions.length,
    totalConcepts,
    totalSkippedPlaceholders: totalSkipped,
    tables: index,
  });

  // --- Vendor Basic profiles + per-field Extension definitions (Wilson 2026-10-23 定案 Basic+extension) ---
  const sdDir = resolve(pkgRoot, "structuredefinitions");
  freshDir(sdDir);
  const sds = buildAllStructureDefinitions(); // 6 Basic profiles
  for (const sd of sds) {
    writeJson(resolve(sdDir, `StructureDefinition-${sd.name}.json`), sd);
  }
  // vendor-custom-flag Extension definition (referenced by every vendor SD; must resolve).
  writeJson(resolve(sdDir, "StructureDefinition-vendor-custom-flag.json"), vendorCustomFlagSD());
  const extDir = resolve(sdDir, "extensions");
  mkdirSync(extDir, { recursive: true });
  const exts = buildAllFieldExtensions(); // per-field Extension definitions
  for (const ext of exts) {
    writeJson(resolve(extDir, `StructureDefinition-${ext.id}.json`), ext);
  }
  writeJson(resolve(sdDir, "index.json"), {
    ig: { id: IG.id, version: IG.version },
    note: "VENDOR Basic+extension profiles (Wilson 2026-10-23 定案)。type=Basic/derivation=constraint；欄位以 extensions/ 的 Extension 定義承載。可攜(標準 R4 Basic)。商業規則不由本定義驗證。",
    basicProfiles: sds.length,
    fieldExtensions: exts.length,
    entities: VENDOR_CUSTOM_ENTITIES,
  });

  // --- Report ---
  console.log(`[fhir-ig] input: ${inputPath}`);
  console.log(`[fhir-ig] code tables -> ${conversions.length} CodeSystem + ${conversions.length} ValueSet`);
  console.log(`[fhir-ig] total concepts: ${totalConcepts} (skipped placeholders: ${totalSkipped})`);
  console.log(`[fhir-ig] Basic profiles: ${sds.length} -> ${sds.map((s) => s.name).join(", ")}`);
  console.log(`[fhir-ig] field Extension definitions: ${exts.length}`);
  console.log(`[fhir-ig] output: ${outDir}`);
  console.log(`[fhir-ig] structuredefinitions: ${sdDir} (+ extensions/)`);
}

main();
