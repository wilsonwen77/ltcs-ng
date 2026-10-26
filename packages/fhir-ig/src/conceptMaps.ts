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
  for (const cm of cms) writeFileSync(resolve(cmDir, `ConceptMap-${cm.name}.json`), JSON.stringify(cm, null, 2) + "\n", "utf8");
  writeFileSync(resolve(cmDir, "index.json"), JSON.stringify({
    $comment: "ConceptMap 骨架：vendor 碼→LOINC/政府碼。目標 code 待官方確認(紅線需 Wilson)，未填造。確認後補 target.code 並升 equivalence。",
    version: IG.version,
    conceptMaps: MAPS.map((m) => ({ name: m.name, source: `${IG.canonicalBase}/ValueSet/${m.sourceTable}`, target: m.targetSystem, pendingOfficial: m.pendingOfficial })),
    residual: "全部 target.code 待官方碼；正式政府/LOINC 對接為紅線、需 Wilson。",
  }, null, 2) + "\n", "utf8");
  console.log(`[conceptmap] ${cms.length} ConceptMap 骨架 -> output/conceptmaps/ (${cms.map((c) => c.name).join(", ")})`);
  console.log(`[conceptmap] ⚠️ 目標 code 待官方確認(未填造)；正式對接=紅線需 Wilson`);
}

main();
