/**
 * CapabilityStatement generator for the LTCS-NG vendor IG (Codex P0 必補 #1).
 *
 * SCOPE:
 *   Declares the TERMINOLOGY + CONFORMANCE surface (CodeSystem, ValueSet,
 *   StructureDefinition) PLUS the Basic REST surface for the 6 vendor entities.
 *
 *   Wilson 2026-10-23 定案: custom-entity physical representation = Basic+extension.
 *   The 6 entities (Incident / NotificationObligation / StaffingRuleVersion /
 *   BedAssignment / PayrollRun / InventoryItem) are now real Basic profiles
 *   (type=Basic, constraint) with per-field Extension definitions, asserted here as
 *   ONE Basic resource with supportedProfile[6] + the entity-prefixed searchParams.
 *   Clinical/operational standard resources (Patient/Encounter/…) belong to the main
 *   server's statement, not this vendor-IG statement — intentionally out of scope.
 *   Complete profile validation (official validator, needs java) is a residual.
 *
 * Usage: tsx src/capabilityStatement.ts  (writes ONLY inside output/)
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG, igDate } from "./conformance";
import { VENDOR_CUSTOM_ENTITIES } from "./structureDefinitions";
import { getBasicSearchParams, getVendorEntityProfiles } from "./searchParameters";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const outDir = resolve(pkgRoot, "output");

function listCanonical(prefix: "CodeSystem" | "ValueSet"): string[] {
  return readdirSync(outDir)
    .filter((f) => f.startsWith(`${prefix}-`) && f.endsWith(".json"))
    .map((f) => {
      const r = JSON.parse(readFileSync(resolve(outDir, f), "utf8"));
      return r.url as string;
    })
    .sort();
}

function main(): void {
  const csUrls = listCanonical("CodeSystem");
  const vsUrls = listCanonical("ValueSet");

  const capabilityStatement = {
    resourceType: "CapabilityStatement",
    id: "ltcs-ng-terminology",
    url: `${IG.canonicalBase}/CapabilityStatement/ltcs-ng-terminology`,
    version: IG.version,
    name: "LTCSNGTerminologyCapabilityStatement",
    title: "LTCS-NG Vendor IG — Terminology & Conformance Capability (decision-independent)",
    status: IG.status,
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    description:
      "本 CapabilityStatement 宣告 packages/fhir-ig 擁有的 terminology/conformance 面（CodeSystem、ValueSet、" +
      "StructureDefinition 讀取/查詢與術語操作）＋6 個自訂非臨床實體的 Basic REST 面。" +
      "Wilson 2026-10-23 定案自訂資源物理表示=Basic+extension，6 實體以真 Basic profile（type=Basic constraint）＋" +
      "欄位 Extension 承載，於下方以單一 Basic resource（supportedProfile 列 6 profile）宣告。詳見 capabilitystatement-decided.json。" +
      "完整 profile 驗證待官方 validator（需 java，殘留）。臨床/營運標準資源屬主伺服器 CapabilityStatement、不在本 vendor-IG 範圍。",
    kind: "capability",
    // R4 cpb-15: kind=capability 時 implementation 須不存在、software 須存在（Codex finding，已修）。
    software: {
      name: "LTCS-NG vendor FHIR IG (terminology & conformance)",
      version: IG.version,
    },
    fhirVersion: "4.0.1",
    format: ["json"],
    implementationGuide: [
      "https://twcore.mohw.gov.tw/ImplementationGuide/tw.gov.mohw.twcore",
      "https://ltc-ig.fhir.tw/ImplementationGuide/tw.iii.ltc",
    ],
    rest: [
      {
        mode: "server",
        documentation: "Terminology + conformance surface for the LTCS-NG vendor IG. Tenant isolation is enforced server-side (HAPI partitioning), out of band of these interactions.",
        resource: [
          {
            type: "CodeSystem",
            profile: "http://hl7.org/fhir/StructureDefinition/CodeSystem",
            documentation: `${csUrls.length} vendor CodeSystems (code-table terminology).`,
            interaction: [{ code: "read" }, { code: "vread" }, { code: "search-type" }, { code: "history-instance" }],
            versioning: "versioned",
            searchParam: [
              { name: "url", type: "uri", documentation: "Canonical URL" },
              { name: "version", type: "token" },
              { name: "name", type: "string" },
              { name: "status", type: "token" },
              { name: "system", type: "uri" },
              { name: "code", type: "token", documentation: "Lookup a code's presence" },
            ],
            operation: [
              { name: "lookup", definition: "http://hl7.org/fhir/OperationDefinition/CodeSystem-lookup" },
              { name: "validate-code", definition: "http://hl7.org/fhir/OperationDefinition/CodeSystem-validate-code" },
              { name: "subsumes", definition: "http://hl7.org/fhir/OperationDefinition/CodeSystem-subsumes" },
            ],
          },
          {
            type: "ValueSet",
            profile: "http://hl7.org/fhir/StructureDefinition/ValueSet",
            documentation: `${vsUrls.length} vendor ValueSets (1:1 with the CodeSystems).`,
            interaction: [{ code: "read" }, { code: "vread" }, { code: "search-type" }, { code: "history-instance" }],
            versioning: "versioned",
            searchParam: [
              { name: "url", type: "uri" },
              { name: "version", type: "token" },
              { name: "name", type: "string" },
              { name: "status", type: "token" },
            ],
            operation: [
              { name: "expand", definition: "http://hl7.org/fhir/OperationDefinition/ValueSet-expand" },
              { name: "validate-code", definition: "http://hl7.org/fhir/OperationDefinition/ValueSet-validate-code" },
            ],
          },
          {
            type: "StructureDefinition",
            profile: "http://hl7.org/fhir/StructureDefinition/StructureDefinition",
            documentation: "Vendor StructureDefinitions: 6 Basic profiles (type=Basic constraint) + per-field Extension definitions. Conformance read/search surface.",
            interaction: [{ code: "read" }, { code: "vread" }, { code: "search-type" }],
            versioning: "versioned",
            searchParam: [
              { name: "url", type: "uri" },
              { name: "version", type: "token" },
              { name: "name", type: "string" },
              { name: "kind", type: "token" },
              { name: "type", type: "uri" },
            ],
          },
          {
            // Wilson 2026-10-23 定案：6 自訂非臨床實體物理表示=Basic+extension。
            // 共用 base=Basic（cpb-9：一個 mode 只描述一次）；6 真 Basic profile 以 supportedProfile 列、
            // 28 個 SearchParameter 以實體前綴保唯一。完整 profile 驗證待官方 validator(殘留)。
            type: "Basic",
            profile: "http://hl7.org/fhir/StructureDefinition/Basic",
            supportedProfile: getVendorEntityProfiles(),
            documentation:
              "6 自訂非臨床實體 (Incident/NotificationObligation/StaffingRuleVersion/BedAssignment/PayrollRun/InventoryItem) " +
              "以 Basic+extension 承載 (Wilson 2026-10-23 定案)；已建真 Basic profile (type=Basic constraint)＋欄位 Extension。" +
              "完整 profile 合規以官方 validator 驗證為準 (需 java，殘留)。",
            interaction: [{ code: "read" }, { code: "vread" }, { code: "search-type" }, { code: "create" }, { code: "update" }],
            versioning: "versioned",
            searchParam: getBasicSearchParams().map((sp) => ({
              name: sp.code,
              type: sp.type,
              definition: `${IG.canonicalBase}/SearchParameter/Basic-${sp.code}`,
              documentation: sp.documentation,
            })),
          },
        ],
      },
    ],
  };

  writeFileSync(resolve(outDir, "CapabilityStatement.json"), JSON.stringify(capabilityStatement, null, 2) + "\n", "utf8");

  // Companion: custom-entity physical representation — DECIDED (Wilson 2026-10-23 = Basic+extension).
  const decided = {
    $comment:
      "DECIDED — Wilson 2026-10-23 (via 控制中樞)：自訂非臨床資源物理表示 = Basic+extension (可攜勝出)。" +
      "6 實體已建真 Basic profile (type=Basic constraint) + 欄位 Extension 定義，並納入 active CapabilityStatement 的 Basic resource。" +
      "完整 profile 合規以官方 validator 驗證為準 (需 java，殘留)。",
    decision: {
      question: "自訂非臨床資源物理表示：Basic+extension vs custom resource",
      resolvedBy: "Wilson (red-line, QF-03) via 控制中樞",
      resolvedAt: igDate(),
      chosen: "Basic+extension",
      rationale: "可攜(基於標準 R4 Basic)、對外交換風險低；合 SPEC-BASELINE 關鍵決策2。實際接受度依伺服器能力與官方 validator 驗證。查詢碰撞以實體前綴+meta.profile 判別子解決。",
    },
    doneItems: [
      "6 真 Basic profile 已建 (type=Basic, derivation=constraint, baseDefinition=.../Basic；Basic.code 固定判別碼＋欄位 extension slice)。",
      "53 個欄位 Extension 定義已建於 structuredefinitions/extensions/。",
      "28 個 final Basic SearchParameter 已出於 output/searchparameters/，extension URL 與 Extension canonical 對齊。",
    ],
    closureItems: [
      "官方 validator(需 java) 跑完整 Basic profile/terminology 驗證 — 待 Lane-I 容器 image (殘留)。",
      "code 型欄位的 example-strength binding 待出正式 ValueSet 升為 required (殘留)。",
    ],
    entities: VENDOR_CUSTOM_ENTITIES.map((e) => ({
      name: e.name,
      title: e.title,
      restType: "Basic",
      profile: `${IG.canonicalBase}/StructureDefinition/${e.name}`,
      profileKind: "resource (Basic constraint profile, 已建)",
      externalExchange: e.externalExchange,
    })),
  };
  writeFileSync(resolve(outDir, "capabilitystatement-decided.json"), JSON.stringify(decided, null, 2) + "\n", "utf8");

  console.log(`[capstmt] CapabilityStatement.json: ${csUrls.length} CodeSystem + ${vsUrls.length} ValueSet + StructureDefinition + Basic(6 profiles, ${getBasicSearchParams().length} searchParam)`);
  console.log(`[capstmt] capabilitystatement-decided.json: 6 entities = Basic+extension (Wilson 定案); 真 Basic profile 已建`);
}

main();
