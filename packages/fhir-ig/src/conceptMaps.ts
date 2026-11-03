/**
 * ConceptMap SKELETONS mapping LTCS-NG vendor codes → target systems (LOINC / 政府碼).
 *
 * ⚠️ RED LINE (packet): 正式政府/LOINC 碼值對映屬「政府正式對接」紅線，需 Wilson。本檔只出
 * 可驗的 ConceptMap 結構：來源列我方實際碼(內容雜湊/語意碼)，目標系統具名，但每個對映標
 * equivalence="relatedto" + comment「待官方碼確認」且 **不填造目標 code**（target.code 省略）。
 * 官方碼確認後再補 target.code 並升 equivalence。
 *
 * Usage: tsx src/conceptMaps.ts  (writes ONLY inside output/conceptmaps/)
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG, igDate } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const outDir = resolve(pkgRoot, "output");
const cmDir = resolve(outDir, "conceptmaps");

interface MapSpec {
  name: string;
  title: string;
  sourceTable: string; // our CodeSystem/ValueSet table name
  targetSystem: string; // target code system URL (LOINC or pending gov placeholder)
  targetName: string; // human label of target
  pendingOfficial: boolean; // true = target codes await Wilson/official (red line)
}

const MAPS: MapSpec[] = [
  { name: "AssessmentTypeToLoinc", title: "評估表類別 → LOINC", sourceTable: "AssessmentType",
    targetSystem: "http://loinc.org", targetName: "LOINC", pendingOfficial: true },
  { name: "CMSLevelToMohw", title: "CMS 照顧管理等級 → 衛福部長照需要等級碼", sourceTable: "CMSLevel",
    targetSystem: "https://fhir.ltcs-ng.tw/pending/mohw-care-management-level", targetName: "衛福部長照需要等級(待官方)", pendingOfficial: true },
  { name: "DisabilityLevelToMohw", title: "失能等級 → 身心障礙/失能官方碼", sourceTable: "DisabilityLevel",
    targetSystem: "https://fhir.ltcs-ng.tw/pending/mohw-disability-level", targetName: "身障/失能官方碼(待官方)", pendingOfficial: true },
  { name: "JobCategoryToMohw", title: "職類 → 政府職類碼", sourceTable: "JobCategory",
    targetSystem: "https://fhir.ltcs-ng.tw/pending/mohw-job-category", targetName: "政府職類碼(待官方)", pendingOfficial: true },
];

function readConcepts(table: string): { code: string; display: string }[] {
  const cs = JSON.parse(readFileSync(resolve(outDir, `CodeSystem-${table}.json`), "utf8"));
  return (cs.concept ?? []).map((c: any) => ({ code: c.code, display: c.display }));
}

/**
 * 完整對映（vendor→vendor，兩端皆我方已知碼，填真 target.code）。非紅線（無政府/LOINC 碼、無金額）。
 * 控制中樞 2026-11-03 裁定 A：ServiceType→FacilityServiceType(§1.5a) 保留並出對映。
 */
interface ExplicitMapSpec {
  name: string; title: string; sourceTable: string; targetTable: string;
  pairs: { source: string; target: string; equivalence: "equal" | "equivalent" }[];
}
const EXPLICIT_MAPS: ExplicitMapSpec[] = [
  {
    name: "ServiceTypeToFacilityServiceType", title: "服務型態 → 機構服務類型(§1.5a)",
    sourceTable: "ServiceType", targetTable: "FacilityServiceType",
    pairs: [
      { source: "home", target: "home", equivalence: "equal" },
      { source: "community", target: "community", equivalence: "equal" },
      { source: "institutional", target: "residential", equivalence: "equivalent" }, // 同概念、法定軸改稱住宿式
      { source: "mixed", target: "comprehensive", equivalence: "equivalent" },        // 同概念、法定軸改稱綜合式
    ],
  },
];

export function buildExplicitConceptMap(spec: ExplicitMapSpec): Record<string, unknown> {
  const srcCs = `${IG.canonicalBase}/CodeSystem/${spec.sourceTable}`;
  const srcVs = `${IG.canonicalBase}/ValueSet/${spec.sourceTable}`;
  const tgtCs = `${IG.canonicalBase}/CodeSystem/${spec.targetTable}`;
  const tgtVs = `${IG.canonicalBase}/ValueSet/${spec.targetTable}`;
  const srcCodes = new Map(readConcepts(spec.sourceTable).map((c) => [c.code, c.display]));
  const tgtCodes = new Map(readConcepts(spec.targetTable).map((c) => [c.code, c.display]));
  // fail-closed：每個 pair 的 source/target 碼必須真存在於各自 CS（防手誤/漂移）。
  for (const p of spec.pairs) {
    if (!srcCodes.has(p.source)) throw new Error(`[conceptmap] explicit ${spec.name}: source code '${p.source}' ∉ ${spec.sourceTable}`);
    if (!tgtCodes.has(p.target)) throw new Error(`[conceptmap] explicit ${spec.name}: target code '${p.target}' ∉ ${spec.targetTable}`);
  }
  // 來源需全覆蓋（每個 ServiceType 碼都有對映），否則標明未覆蓋（本軸四碼全映）。
  for (const code of srcCodes.keys()) if (!spec.pairs.some((p) => p.source === code)) throw new Error(`[conceptmap] explicit ${spec.name}: source '${code}' 未對映`);
  return {
    resourceType: "ConceptMap",
    id: `ltcs-cm-${spec.name}`,
    url: `${IG.canonicalBase}/ConceptMap/${spec.name}`,
    version: IG.version,
    name: spec.name,
    title: `LTCS-NG ${spec.title}`,
    status: "draft",
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    description:
      `${spec.title}。完整對映（vendor→vendor，兩端皆我方 CodeSystem）：` +
      `institutional→residential、mixed→comprehensive（同概念、§1.5a 法定軸改稱）、home/community 一對一。` +
      `非紅線（無政府/LOINC 碼、無金額）。full converge（棄用 ServiceType）留 Wave2 議（控制中樞 2026-11-03 裁定 A）。`,
    sourceCanonical: srcVs,
    targetCanonical: tgtVs,
    group: [
      {
        source: srcCs,
        target: tgtCs,
        element: spec.pairs.map((p) => ({
          code: p.source,
          display: srcCodes.get(p.source),
          target: [{ code: p.target, display: tgtCodes.get(p.target), equivalence: p.equivalence }],
        })),
      },
    ],
  };
}

export function buildConceptMap(spec: MapSpec): Record<string, unknown> {
  const sourceCsUrl = `${IG.canonicalBase}/CodeSystem/${spec.sourceTable}`;
  const sourceVsUrl = `${IG.canonicalBase}/ValueSet/${spec.sourceTable}`;
  const concepts = readConcepts(spec.sourceTable);
  const pendingComment = "待官方碼確認（紅線：政府正式對接/LOINC 正式碼需 Wilson）";
  return {
    resourceType: "ConceptMap",
    id: `ltcs-cm-${spec.name}`,
    url: `${IG.canonicalBase}/ConceptMap/${spec.name}`,
    version: IG.version,
    name: spec.name,
    title: `LTCS-NG ${spec.title}`,
    status: "draft",
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    description:
      `${spec.title}。⚠️ 骨架：來源為我方實際碼，目標系統=${spec.targetName}；` +
      `目標 code 待官方確認(未填造)，equivalence=relatedto。正式對接為紅線需 Wilson。`,
    sourceCanonical: sourceVsUrl,
    targetUri: spec.targetSystem,
    group: [
      {
        source: sourceCsUrl,
        target: spec.targetSystem,
        element: concepts.map((c) => ({
          code: c.code,
          display: c.display,
          // target.code 省略(不捏造官方碼)；以 equivalence+comment 標示待對映。
          target: [{ equivalence: "relatedto", comment: pendingComment }],
        })),
        // 無後備 ConceptMap，故不設 unmapped（R4 cmd-3：unmapped other-map 需 url）。
      },
    ],
  };
}

function main(): void {
  if (existsSync(cmDir)) rmSync(cmDir, { recursive: true, force: true });
  mkdirSync(cmDir, { recursive: true });
  const cms = MAPS.map(buildConceptMap);
  const explicitCms = EXPLICIT_MAPS.map(buildExplicitConceptMap);
  for (const cm of [...cms, ...explicitCms]) writeFileSync(resolve(cmDir, `ConceptMap-${cm.name}.json`), JSON.stringify(cm, null, 2) + "\n", "utf8");
  writeFileSync(resolve(cmDir, "index.json"), JSON.stringify({
    $comment: "ConceptMap：①骨架(vendor→LOINC/政府碼，target.code 待官方、紅線需 Wilson、未填造)；②完整 vendor→vendor 對映(兩端我方碼、填真 target.code、非紅線)。",
    version: IG.version,
    conceptMaps: MAPS.map((m) => ({ name: m.name, source: `${IG.canonicalBase}/ValueSet/${m.sourceTable}`, target: m.targetSystem, pendingOfficial: m.pendingOfficial })),
    explicitConceptMaps: EXPLICIT_MAPS.map((m) => ({ name: m.name, source: `${IG.canonicalBase}/ValueSet/${m.sourceTable}`, target: `${IG.canonicalBase}/ValueSet/${m.targetTable}`, pairs: m.pairs.length, pendingOfficial: false })),
    residual: "骨架類全部 target.code 待官方碼；正式政府/LOINC 對接為紅線、需 Wilson。完整 vendor→vendor 類無紅線。",
  }, null, 2) + "\n", "utf8");
  console.log(`[conceptmap] ${cms.length} 骨架 + ${explicitCms.length} 完整對映 -> output/conceptmaps/ (${[...cms, ...explicitCms].map((c) => c.name).join(", ")})`);
  console.log(`[conceptmap] ⚠️ 骨架目標 code 待官方(紅線需 Wilson)；完整 vendor→vendor(ServiceType→FacilityServiceType)填真碼、非紅線`);
}

main();
