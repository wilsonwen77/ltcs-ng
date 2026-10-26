/**
 * Generator for the shared clinical constraint profiles + shared extensions (Batch1-2 主檔、
 * Batch3 評估、Batch4 照護計畫、Batch5 排班派工交班交通、Batch6 服務/給藥/伙食/文件、
 * Batch9 組1 品質報表+組2 營運報表) + vendor terminology(含 QualityIndicator/OperationalIndicator 內容雜湊) + 狀態子集 VS.
 * Writes ONLY inside packages/fhir-ig/structuredefinitions/clinical/ and output/ (terminology).
 *
 * Usage: tsx src/generateClinical.ts
 */
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG, igDate } from "./conformance";
import {
  buildAllClinicalProfiles,
  buildAllClinicalExtensions,
  CLINICAL_PROFILE_NAMES,
  SHARED_EXT_NAMES,
  VENDOR_TERMINOLOGY,
  STATUS_VALUESETS,
} from "./clinicalProfiles";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const clinicalDir = resolve(pkgRoot, "structuredefinitions", "clinical");
const extDir = resolve(clinicalDir, "extensions");
const outDir = resolve(pkgRoot, "output");

function writeJson(path: string, obj: unknown): void {
  writeFileSync(path, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

/** Vendor-defined terminology (not from code_tables) — emit each as CS+VS so extensions can bind
 *  required and $lookup/$validate-code/$expand + dependency resolution work. */
function emitVendorTerminology(): void {
  const date = igDate();
  for (const t of VENDOR_TERMINOLOGY) {
    const csUrl = `${IG.canonicalBase}/CodeSystem/${t.name}`;
    const vsUrl = `${IG.canonicalBase}/ValueSet/${t.name}`;
    writeJson(resolve(outDir, `CodeSystem-${t.name}.json`), {
      resourceType: "CodeSystem", id: `ltcs-${t.name}`, url: csUrl, version: IG.version, name: t.name,
      title: `LTCS-NG ${t.title} CodeSystem`, status: "draft", experimental: true, date, publisher: IG.publisher,
      caseSensitive: true, valueSet: vsUrl, content: "complete", count: t.concepts.length, concept: t.concepts,
    });
    writeJson(resolve(outDir, `ValueSet-${t.name}.json`), {
      resourceType: "ValueSet", id: `ltcs-${t.name}`, url: vsUrl, version: IG.version, name: t.name,
      title: `LTCS-NG ${t.title} ValueSet`, status: "draft", experimental: true, date, publisher: IG.publisher,
      compose: { include: [{ system: csUrl, version: IG.version }] },
    });
  }
  // Batch4 status subsets: VS-only, composing from the R4 status CodeSystems (no vendor CS).
  for (const sv of STATUS_VALUESETS) {
    writeJson(resolve(outDir, `ValueSet-${sv.name}.json`), {
      resourceType: "ValueSet", id: `ltcs-${sv.name}`, url: `${IG.canonicalBase}/ValueSet/${sv.name}`, version: IG.version,
      name: sv.name, title: `LTCS-NG ${sv.title} ValueSet`, status: "draft", experimental: true, date, publisher: IG.publisher,
      compose: { include: [{ system: sv.system, concept: sv.codes.map((code) => ({ code })) }] },
    });
  }
}

function main(): void {
  if (existsSync(clinicalDir)) rmSync(clinicalDir, { recursive: true, force: true });
  mkdirSync(extDir, { recursive: true });
  emitVendorTerminology();

  const profiles = buildAllClinicalProfiles();
  for (const p of profiles) writeJson(resolve(clinicalDir, `StructureDefinition-${p.name as string}.json`), p);

  const exts = buildAllClinicalExtensions();
  for (const e of exts) writeJson(resolve(extDir, `StructureDefinition-${e.id as string}.json`), e);

  writeJson(resolve(clinicalDir, "index.json"), {
    $comment:
      `Shared clinical constraint profiles (${profiles.length}): Batch1-2 主檔、Batch3 評估(Barthel/CMS+34 量表 LtcsAssessment*)、` +
      "Batch4 照護計畫(CarePlan/CareTeam/Goal/Task)、Batch5 排班派工交班交通(Schedule/Slot/Appointment/Communication/Transport)、" +
      "Batch6 組A 服務紀錄/活動/生命徵象(ServiceRecord[Procedure]/ActivityRecord/VitalSign[Observation])、" +
      "Batch6 組B 給藥 eMAR(MedicationRequest/MedicationAdministration)、" +
      "Batch6 組C 伙食/文件(NutritionOrder/DocumentReference)、" +
      "Batch9 組1 品質報表(QualityMeasure[Measure]/QualityMeasureReport[MeasureReport])、" +
      "Batch9 組2 營運報表(OperationalMeasure/OperationalMeasureReport)、" +
      "健康報告歸檔(DiagnosticReport/DiagnosticObservation)、" +
      "評估表單(AssessmentQuestionnaire[Questionnaire]/AssessmentResponse[QuestionnaireResponse])、" +
      "用藥史/稽核(MedicationStatement/AuditEvent) + shared extensions。" +
      "三子系統共用、差異以 extension(交通車 LtcsTransport 為日照子系統特定)。" +
      "BedAssignment 為 Basic profile(見上層 structuredefinitions/)，不重造。對齊 twcore/tw.iii.ltc 為殘留(待官方 validator)。",
    ig: { id: IG.id, version: IG.version },
    profiles: CLINICAL_PROFILE_NAMES,
    sharedExtensions: SHARED_EXT_NAMES,
    reusedBasicProfile: "BedAssignment (structuredefinitions/StructureDefinition-BedAssignment.json)",
    disambiguation: {
      note: "兩個不同概念，各自獨立 CodeSystem，勿混淆：",
      careManagementLevel: { concept: "照顧管理等級(CMS 長照需要等級)", codeSystem: `${IG.canonicalBase}/CodeSystem/CMSLevel`, codes: "第1a/1b/1-8級", carriedBy: "Patient.ext cms-level / LtcsCmsAssessment Observation" },
      disabilityLevel: { concept: "失能等級", codeSystem: `${IG.canonicalBase}/CodeSystem/DisabilityLevel`, codes: "輕/中/重/極重度", carriedBy: "Patient.ext disability-level" },
    },
    conceptMapTodo: [
      "AssessmentType#barthel → LOINC (Barthel ADL)；正式 LOINC 碼待官方確認後出 ConceptMap(不預填數字碼)。",
      "AssessmentType#cms / CMSLevel → 衛福部長照需要等級官方碼；DisabilityLevel → 身心障礙/失能官方碼；待政府碼出 ConceptMap。",
    ],
    residuals: [
      "baseDefinition=R4 base；對齊 tw.gov.mohw.twcore/tw.iii.ltc profile 待載 IG+官方 validator(需 java)。",
      "code 型 extension 無正式 ValueSet 者為 example binding，待出 ValueSet 升 required。",
      "vendor 碼對映 LOINC/政府碼之 ConceptMap 骨架已建(output/conceptmaps/)；正式 target.code 待官方確認(紅線需 Wilson)。",
    ],
  });

  console.log(`[clinical] profiles: ${profiles.length} -> ${profiles.map((p) => p.name).join(", ")}`);
  console.log(`[clinical] shared extensions: ${exts.length} -> ${exts.map((e) => e.id).join(", ")}`);
  console.log(`[clinical] reused Basic profile: BedAssignment (not rebuilt)`);
  console.log(`[clinical] output: ${clinicalDir}`);
}

main();
