/**
 * Shared CLINICAL constraint profiles for the LTCS-NG canonical model (Batch1-2 masters,
 * Batch3 assessments (36 Observation profiles), Batch4 care-plan, Batch5 scheduling/dispatch/handoff/transport,
 * Batch6 組A service-record/activity/vital-sign (3) + 組B medication eMAR (2) + 組C nutrition-order/document-reference (2);
 * Batch9 組1 quality-measure/measure-report (2) + 組2 operational-measure/report (2);
 * 健康報告歸檔 diagnostic-report/diagnostic-observation (2); 備料 assessment-questionnaire/response (2) + medication-statement + audit-event (2); 70 profiles total.
 *
 * DESIGN (packet ltcs-ng-batch12-r1-g, G3 — 三子系統共用、差異以 extension):
 *   One profile per R4 resource type (NOT one per subsystem). The 居家/日照/住民
 *   difference is carried by a single `careSetting` extension, not by cloned profiles.
 *   Profiles constrain the R4 base (derivation=constraint, kind=resource) and bind to
 *   the Lane-G vendor ValueSets already built (JobCategory/Relation/CMSLevel/…), reusing
 *   terminology rather than re-creating it.
 *
 * SCOPE: Organization, Location (機構→房間→床位 via partOf+physicalType), Practitioner,
 *   PractitionerRole (角色/督導 via supervisor ext), Patient, RelatedPerson,
 *   EpisodeOfCare (開案), Coverage (給付). BedAssignment stays the Basic profile already
 *   built in structureDefinitions.ts (reused, NOT rebuilt here).
 *
 * ⚠️ PoC: baseDefinition is the R4 base type; final alignment to tw.gov.mohw.twcore /
 *   tw.iii.ltc profiles is a residual (needs loaded IG + official validator, needs java).
 *   Business rules are not enforced here. Complete conformance = official validator.
 */
import { IG, igDate, valueSetUrl } from "./conformance";
import { deriveConcept } from "./codeTablesToFhir";

const FHIR_SD = "http://hl7.org/fhir/StructureDefinition/";
const VENDOR_CUSTOM_EXT = `${IG.canonicalBase}/StructureDefinition/vendor-custom-flag`;

export function clinicalProfileUrl(name: string): string {
  return `${IG.canonicalBase}/StructureDefinition/${name}`;
}
export function clinicalExtUrl(name: string): string {
  return `${IG.canonicalBase}/StructureDefinition/ext-${name}`;
}

type Prim = "string" | "code" | "boolean" | "dateTime" | "Reference" | "url";

interface SharedExt {
  name: string;
  short: string;
  value: Prim;
  targets?: string[]; // for Reference
  bindingValueSet?: string; // required binding
  bindingExampleCodes?: string; // example-strength doc when no formal VS
  contexts: string[]; // resource types this extension applies to
}

interface ElementConstraint {
  path: string; // relative to the resource root, e.g. "name"
  min?: number;
  max?: string;
  short?: string;
  bindingValueSet?: string;
  bindingStrength?: "required" | "extensible" | "preferred" | "example";
  targetProfiles?: string[]; // for Reference-typed elements, tighten targets
  canonicalTargets?: string[]; // for canonical-typed elements (e.g. MeasureReport.measure → LtcsQualityMeasure)
  patternCoding?: { system: string; code: string }; // fixed CodeableConcept discriminator (e.g. Observation.code)
  typeCode?: string; // tighten the element type (e.g. "integer" for Observation.value[x])
  fixedQuantitySystem?: string; // require a Quantity's .system (e.g. UCUM) at profile level via patternQuantity
  patternCodeValue?: string; // require a code element (incl. a repeating code list) to contain this value via patternCode
  minValueInteger?: number; // numeric lower bound (R4 ElementDefinition.minValue[x])
  maxValueInteger?: number; // numeric upper bound (R4 ElementDefinition.maxValue[x])
}

interface ProfileSpec {
  resourceType: string;
  name: string; // profile name, e.g. "LtcsPatient"
  title: string;
  description: string;
  constraints: ElementConstraint[];
  extensionSlices: string[]; // SharedExt names sliced onto <resource>.extension
  requiredExtensionSlices?: string[]; // subset of extensionSlices forced to min=1
  subsystemShared?: boolean; // default true; false = subsystem-specific (e.g. 交通車=日照)
  fixedExtensionValues?: { slice: string; fixedCode: string }[]; // fix a code-extension slice's value[x]
}

// ---- Shared extensions (defined once, reused across profiles) -------------------------
const SHARED_EXTS: SharedExt[] = [
  {
    name: "care-setting",
    short: "照護情境（居家/日照/住民）",
    value: "code",
    bindingValueSet: `${IG.canonicalBase}/ValueSet/CareSetting`, // required；3 碼 VS 由 generateClinical 產出
    contexts: ["Patient", "EpisodeOfCare", "Observation", "Procedure", "MedicationRequest", "MedicationAdministration", "NutritionOrder", "DocumentReference", "DiagnosticReport", "Measure", "MeasureReport", "Questionnaire", "QuestionnaireResponse", "MedicationStatement", "AuditEvent", "CarePlan", "CareTeam", "Goal", "Task", "Schedule", "Appointment", "Communication"],
  },
  {
    name: "cms-level",
    short: "CMS 照顧管理等級",
    value: "code",
    bindingValueSet: valueSetUrl("CMSLevel"),
    contexts: ["Patient"],
  },
  {
    name: "disability-level",
    short: "失能等級",
    value: "code",
    bindingValueSet: valueSetUrl("DisabilityLevel"),
    contexts: ["Patient"],
  },
  {
    name: "residence-status",
    short: "居住狀況",
    value: "code",
    bindingValueSet: `${IG.canonicalBase}/ValueSet/ResidenceStatus`,
    contexts: ["Patient"],
  },
  {
    name: "service-type",
    short: "服務型態",
    value: "code",
    bindingValueSet: `${IG.canonicalBase}/ValueSet/ServiceType`,
    contexts: ["Patient", "EpisodeOfCare"],
  },
  {
    name: "welfare-status",
    short: "福利身份",
    value: "code",
    bindingValueSet: `${IG.canonicalBase}/ValueSet/WelfareStatus`,
    contexts: ["Patient"],
  },
  {
    name: "language",
    short: "常用語言",
    value: "code",
    bindingValueSet: `${IG.canonicalBase}/ValueSet/Language`,
    contexts: ["Patient"],
  },
  {
    name: "supervisor",
    short: "督導（上級 PractitionerRole）",
    value: "Reference",
    targets: ["LtcsPractitionerRole"], // 指向本 IG 的 PractitionerRole profile canonical（非裸 PractitionerRole）
    contexts: ["PractitionerRole"],
  },
  {
    name: "care-episode",
    short: "關聯開案（EpisodeOfCare）",
    value: "Reference",
    targets: ["LtcsEpisodeOfCare"],
    contexts: ["CarePlan"],
  },
  {
    name: "vehicle",
    short: "交通車（日照接送車輛，以 Location 表示）",
    value: "Reference",
    targets: ["LtcsLocation"],
    contexts: ["Appointment"],
  },
  {
    name: "tenant",
    short: "租戶隔離鍵（與伺服器 partition 對齊；顯式標記）",
    value: "string",
    contexts: ["Organization", "Location", "Practitioner", "PractitionerRole", "Patient", "RelatedPerson", "EpisodeOfCare", "Coverage", "Observation", "Procedure", "MedicationRequest", "MedicationAdministration", "NutritionOrder", "DocumentReference", "DiagnosticReport", "Measure", "MeasureReport", "Questionnaire", "QuestionnaireResponse", "MedicationStatement", "AuditEvent", "CarePlan", "CareTeam", "Goal", "Task", "Schedule", "Slot", "Appointment", "Communication"],
  },
  // P1 藥品：外觀/仿單參照 extension（context=Medication；連結/參照型，只存連結不存檔本體；
  // 藥品屬性亦掛藥品碼層 CodeSystem.property，兩者共存）。控制中樞 2026-10-27。
  { name: "med-appearance-image", short: "藥品外觀圖連結(TFDA 9120)", value: "url", contexts: ["Medication"] },
  { name: "med-leaflet-pdf", short: "藥品仿單 PDF 連結(TFDA 9117)", value: "url", contexts: ["Medication"] },
  { name: "med-outerbox-pdf", short: "藥品外盒 PDF 連結(TFDA 9117)", value: "url", contexts: ["Medication"] },
  { name: "med-appearance-color", short: "藥品外觀顏色(TFDA 9120)", value: "string", contexts: ["Medication"] },
  { name: "med-appearance-shape", short: "藥品外觀形狀(TFDA 9120)", value: "string", contexts: ["Medication"] },
  { name: "med-appearance-scoring", short: "藥品外觀刻痕(TFDA 9120)", value: "string", contexts: ["Medication"] },
];

const extByName = (n: string) => SHARED_EXTS.find((e) => e.name === n)!;

/**
 * Batch3 其餘評估表（34；Barthel/CMS 另有專屬 profile）。來源：舊站盤點 evaluation 模組。
 * 每筆→一個 AssessmentType 碼 + 一張 Observation constraint profile。value[x] 型別因量表而異
 * (分數/勾選/編碼)，本批不硬性限制型別(誠實)，僅固定 code 判別 + subject→LtcsPatient + status。
 */
const ASSESSMENTS: { code: string; title: string }[] = [
  { code: "adl", title: "ADL 量表" },
  { code: "iadl", title: "IADL 量表" },
  { code: "bsrs", title: "BSRS 量表" },
  { code: "bsrs-emotion", title: "BSRS 情緒量表" },
  { code: "spmsq", title: "SPMSQ 量表" },
  { code: "ad8", title: "AD8 失智量表" },
  { code: "ad8-early", title: "AD8 極早期失智篩檢量表" },
  { code: "gds15", title: "GDS-15 老人憂鬱評估表" },
  { code: "fall-screen", title: "跌倒篩檢量表" },
  { code: "fall-risk", title: "跌倒危險性評估" },
  { code: "pressure-injury-risk", title: "壓力性損傷危險評估" },
  { code: "pain", title: "疼痛評估" },
  { code: "frailty", title: "衰弱評估" },
  { code: "social-function", title: "社會功能評估表" },
  { code: "incontinence", title: "尿失禁評估表" },
  { code: "eat10", title: "EAT-10 吞嚥困難評估表" },
  { code: "swallow-function", title: "吞嚥功能評估表" },
  { code: "restraint", title: "約束評估表" },
  { code: "oral-health", title: "口腔健康評估表" },
  { code: "wound", title: "傷口評估表" },
  { code: "medication-safety", title: "藥物安全性評估" },
  { code: "disease-history", title: "疾病史" },
  { code: "admission-health", title: "入住健康評估表" },
  { code: "activity-need", title: "個別化活動需求評估表" },
  { code: "urinary-catheter-removal", title: "尿管移除評估表" },
  { code: "emotion-problem", title: "情緒問題評估" },
  { code: "cmai", title: "CMAI 躁動行為評估" },
  { code: "rehab", title: "復健評估表" },
  { code: "spiritual", title: "靈性需求評估表" },
  { code: "adaptation", title: "適應狀況評估表" },
  { code: "health-habit", title: "健康習慣評估表" },
  { code: "wheelchair", title: "輪椅評估表" },
  { code: "assessment-summary", title: "評估總表" },
  { code: "physical-fitness", title: "體適能檢測表" },
];

/**
 * Batch4 狀態 ValueSets — curated SUBSETS of the R4 status CodeSystems (compose from hl7.org,
 * NOT a vendor CodeSystem — reuse標準碼, no duplication). Used as tightened required bindings.
 */
export const STATUS_VALUESETS: { name: string; title: string; system: string; codes: string[] }[] = [
  { name: "LtcsCarePlanStatus", title: "照護計畫狀態", system: "http://hl7.org/fhir/request-status",
    codes: ["draft", "active", "on-hold", "completed", "revoked"] },
  { name: "LtcsActivityStatus", title: "照護活動狀態", system: "http://hl7.org/fhir/care-plan-activity-status",
    codes: ["not-started", "scheduled", "in-progress", "on-hold", "completed", "cancelled"] },
  { name: "LtcsTaskStatus", title: "派工任務狀態", system: "http://hl7.org/fhir/task-status",
    codes: ["draft", "requested", "in-progress", "on-hold", "completed", "cancelled", "failed"] },
  { name: "LtcsSlotStatus", title: "時段狀態", system: "http://hl7.org/fhir/slotstatus",
    codes: ["busy", "free", "busy-unavailable", "busy-tentative"] },
  { name: "LtcsAppointmentStatus", title: "約診/排班狀態", system: "http://hl7.org/fhir/appointmentstatus",
    codes: ["proposed", "booked", "arrived", "fulfilled", "cancelled", "noshow"] },
  { name: "LtcsHandoffStatus", title: "交班狀態", system: "http://hl7.org/fhir/event-status",
    codes: ["preparation", "in-progress", "completed", "stopped", "not-done"] },
];
const statusVsUrl = (name: string) => `${IG.canonicalBase}/ValueSet/${name}`;

/**
 * Batch9 照護品質/統計指標（PoC）。display 清單→內容雜湊碼(QualityIndicator-<8hex>，同 display 同碼不序號)。
 * 預計可基於已建模型計算(Barthel/fall/MedAdmin/NutritionOrder/BedAssignment/pressure-injury/restraint/ServiceRecord)；
 * **公式與分子/分母/population criteria、資料充分性為殘留**(本批只定義指標碼與 Measure/MeasureReport 殼)。
 * ⚠️ vendor PoC；官方 LTC 品質指標碼=殘留(待 Wilson，不捏造)。僅統計模型，不涉申報/請款(Batch7 紅線)。
 */
const QUALITY_INDICATORS: string[] = [
  "ADL改善率", "跌倒發生率", "用藥依從率", "營養達標率", "床位使用率",
  "壓力性損傷發生率", "身體約束使用率", "服務到位率",
];

/**
 * Batch9 組2 營運/統計報表指標（PoC，從盤點 27 報表模組營運面接地）。display→內容雜湊碼。
 * ⚠️ vendor PoC；官方碼=殘留不捏造。純統計(人次/量/件數)，**不含金額/給付/申報/薪資**(Batch7/8 紅線)。
 * 床位使用率不列(已在組1 QualityIndicator)。
 */
const OPERATIONAL_INDICATORS: string[] = [
  "服務量統計", "訪視量統計", "督導業績統計", "出勤排班統計", "個案異動統計", "超額服務統計", "疫苗接種統計",
];

/**
 * 健康報告智能歸檔：診斷報告類型（PoC）。display→內容雜湊碼。
 * ⚠️ vendor PoC；官方 LOINC/診斷報告 category 碼=殘留不捏造。只模型，不碰金額/申報；OCR API=backend 階段。
 */
const DIAGNOSTIC_REPORT_TYPES: string[] = [
  "檢驗報告", "影像報告", "生理量測報告", "體檢報告", "其他診斷報告",
];

/**
 * Vendor-defined terminology (NOT from code_tables): formalises the inline custom codings
 * (居住狀況/服務型態/福利身份/常用語言) plus CareSetting and the assessment-type discriminator.
 * ⚠️ PoC codes; final mapping to official government/TW LTC codes is a residual (ConceptMap).
 */
export const VENDOR_TERMINOLOGY: { name: string; title: string; concepts: { code: string; display: string; definition?: string }[] }[] = [
  { name: "CareSetting", title: "照護情境", concepts: [
    { code: "homecare", display: "居家" }, { code: "daycare", display: "日照" }, { code: "livecare", display: "住民" } ] },
  { name: "ResidenceStatus", title: "居住狀況", concepts: [
    { code: "alone", display: "獨居" }, { code: "with-family", display: "與家人同住" }, { code: "institution", display: "住在機構" },
    { code: "rental", display: "租屋" }, { code: "homeless", display: "無固定住所" }, { code: "other", display: "其他" } ] },
  { name: "ServiceType", title: "服務型態", concepts: [
    { code: "home", display: "居家式" }, { code: "community", display: "社區式" }, { code: "institutional", display: "機構式" }, { code: "mixed", display: "綜合式" } ] },
  { name: "WelfareStatus", title: "福利身份", concepts: [
    { code: "low-income", display: "低收入戶" }, { code: "mid-low-income", display: "中低收入戶" }, { code: "general", display: "一般戶" },
    { code: "veteran", display: "榮民" }, { code: "indigenous", display: "原住民" } ] },
  { name: "Language", title: "常用語言", concepts: [
    { code: "mandarin", display: "國語" }, { code: "taiwanese", display: "台語" }, { code: "hakka", display: "客語" },
    { code: "indigenous", display: "原住民語" }, { code: "english", display: "英語" }, { code: "japanese", display: "日語" }, { code: "other", display: "其他" } ] },
  { name: "AssessmentType", title: "評估表類別", concepts: [
    { code: "barthel", display: "巴氏量表(Barthel ADL)" }, { code: "cms", display: "CMS 照顧管理等級(長照需要等級)" },
    ...ASSESSMENTS.map((a) => ({ code: a.code, display: a.title })) ] },
  // Batch9：照護品質/統計指標，內容雜湊碼(deriveConcept)，非序號；vendor PoC、官方碼殘留。
  { name: "QualityIndicator", title: "照護品質/統計指標(PoC)", concepts: QUALITY_INDICATORS.map((d) => deriveConcept("QualityIndicator", d)) },
  // Batch9 組2：營運/統計報表指標，內容雜湊碼；vendor PoC、官方碼殘留；純統計無金額。
  { name: "OperationalIndicator", title: "營運/統計報表指標(PoC)", concepts: OPERATIONAL_INDICATORS.map((d) => deriveConcept("OperationalIndicator", d)) },
  // 健康報告智能歸檔：診斷報告類型，內容雜湊碼；vendor PoC、官方 LOINC/category 碼殘留。
  { name: "ReportType", title: "診斷報告類型(PoC)", concepts: DIAGNOSTIC_REPORT_TYPES.map((d) => deriveConcept("ReportType", d)) },
  // v2.4 §1.5a 機構服務類型三分（獨立資料軸；牽動評鑑分別計分/適用給付碼/人員配置/額度扣抵）。非紅線、無金額。
  // 註：另有既有 ServiceType(home/community/institutional/mixed「服務型態」)語意相近但碼不同；本軸依 §1.5a 官方四分，二者對映待控制中樞裁（不自行合併）。
  { name: "FacilityServiceType", title: "機構服務類型(§1.5a 法定軸)", concepts: [
    { code: "home", display: "居家式", definition: "居家式服務：到宅提供照顧/專業服務。牽動適用之喘息/服務給付類別、人員配置、評鑑計分(安全環境設備項得免)。(給付碼對映＝紅線、待官方正本)" },
    { code: "community", display: "社區式", definition: "社區式服務：日間照顧/家庭托顧/巷弄等社區據點。牽動適用之日照喘息/服務給付類別、人員配置、評鑑分別計分。(給付碼對映＝紅線、待官方正本)" },
    { code: "residential", display: "住宿式", definition: "住宿式服務：機構24小時住宿照顧。牽動適用之機構喘息/服務給付類別、床位/人力配置、住宿補助、中央評鑑。(給付碼/補助金額＝紅線、待官方正本)" },
    { code: "comprehensive", display: "綜合式", definition: "綜合式：同一機構提供二種以上服務類型，各服務類型須分別計分(任一未達合格門檻則整機構不合格；確切門檻＝官方基準)。" } ] },
  // Wave2 §1.5g 喘息服務「型態」＝服務在何處提供(場域分類)。非紅線、**無 GA 給付碼/金額/額度**(那是紅線待官方)；給付碼對映待官方。
  { name: "RespiteServiceSetting", title: "喘息服務型態(場域分類)", concepts: [
    { code: "home", display: "居家喘息", definition: "喘息服務於個案住家提供(到宅照顧替代主要照顧者)。長照3.0 起可延伸至安全戶外地點(見 outdoor-extension 旗標)。給付碼對映＝紅線待官方。" },
    { code: "day-care", display: "日間照顧喘息", definition: "喘息服務於日間照顧據點提供(日間時段)。給付碼對映＝紅線待官方。" },
    { code: "residential", display: "機構住宿喘息", definition: "喘息服務於住宿式機構提供(短期全日住宿替代家屬照顧)。給付碼對映＝紅線待官方。" },
    { code: "small-scale-night", display: "小規模多機能夜間喘息", definition: "喘息服務於小規模多機能據點之夜間時段提供。給付碼對映＝紅線待官方。" },
    { code: "community-station", display: "巷弄喘息", definition: "喘息服務於社區巷弄長照站提供(在地化據點)。給付碼對映＝紅線待官方。" },
    { code: "outdoor-extension", display: "居家喘息延伸安全戶外(旗標)", definition: "長照3.0 旗標：居家喘息可延伸至安全戶外地點。純場域旗標、無金額/額度；與 home 併用標示。" } ] },
  // v2.4 §1.5b 長照人員六類（L0070045 民國115/3/17 修正；更正原白名單4類）。非紅線分類碼、無金額；資格生命週期細格待官方正本。
  { name: "PersonnelCategory", title: "長照人員類別(L0070045 六類)", concepts: [
    { code: "care-service", display: "照顧服務人員", definition: "第一款。下屬：照顧服務員、家庭托顧服務員。機構內部員工(employmentRelation=internal)。" },
    { code: "home-service-supervisor", display: "居家服務督導人員", definition: "第二款。下屬：居家服務督導員。機構內部員工(internal)。" },
    { code: "professional-service", display: "專業服務人員", definition: "第三款。下屬：教保員、社工師/社工人員、醫事人員。機構內部員工(internal)。" },
    { code: "care-management", display: "照顧管理人員", definition: "第四款。下屬：照顧管理專員、照顧管理督導。長照管理中心核定/監督＝外部參照(employmentRelation=external-reference)。" },
    { code: "community-integrated-case-management", display: "社區整合型服務中心個案管理人員(A單位個管)", definition: "第五款。A 單位個管，無固定下屬職類。對本機構多為外部協作/轉介；預設 external-reference 可覆寫(視是否自營 A 單位＝產品定位)。" },
    { code: "announced-other", display: "其他經中央公告之人員", definition: "第六款。依中央主管機關公告認定，無固定附件一資格。動態類別：實際公告職類/資格＝pending-official-code，禁寫死、待官方公告正本。" } ] },
  // Wave2 機構評鑑四大項「結構分類碼」（評鑑自評頁 C2 結構碼）。非紅線、**絕不寫官方配分/題數/合格門檻數字**(滿分/合格基準＝紅線待官方正本)。
  { name: "FacilityAccreditationDomain", title: "機構評鑑四大項(結構分類)", concepts: [
    { code: "management-efficiency", display: "經營管理效能", definition: "評鑑四大項之一：機構經營管理與行政效能(組織治理、人力資源、財務制度、品質管理機制)。配分/題數/合格基準＝官方正本。" },
    { code: "care-quality", display: "專業照護品質", definition: "評鑑四大項之一：專業照護服務品質(照顧計畫、專業服務執行、照護成效與個案管理)。配分/題數/合格基準＝官方正本。" },
    { code: "safety-environment", display: "安全環境設備", definition: "評鑑四大項之一：安全、環境與設備(消防公安、無障礙、感染控制、設施設備維護)。住宿式/社區式適用、居家式服務類得免。配分/題數/合格基準＝官方正本。" },
    { code: "client-rights", display: "個案權益保障", definition: "評鑑四大項之一：個案(住民/服務對象)權益保障(知情同意、申訴管道、隱私、自主與尊嚴、權益維護機制)。配分/題數/合格基準＝官方正本。" } ] },
];

// ---- Profile specs --------------------------------------------------------------------
const PROFILES: ProfileSpec[] = [
  {
    resourceType: "Organization",
    name: "LtcsOrganization",
    title: "機構",
    description: "長照機構（集團→機構以 partOf 階層）。",
    constraints: [
      { path: "identifier", min: 1, short: "機構代碼" },
      { path: "name", min: 1, max: "1", short: "機構名稱" },
      { path: "partOf", max: "1", short: "上層集團/機構", targetProfiles: [clinicalProfileUrl("LtcsOrganization")] },
    ],
    extensionSlices: ["tenant"],
  },
  {
    resourceType: "Location",
    name: "LtcsLocation",
    title: "位置（機構/房間/床位）",
    description: "機構→房間→床位實體階層（partOf）；physicalType 綁 R4 正式碼 bu|ro|bd；床位狀態綁 BedStatus。",
    // 次序須跟 R4 base Location：operationalStatus → name → physicalType → managingOrganization → partOf。
    constraints: [
      { path: "operationalStatus", max: "1", short: "床位營運狀態", bindingValueSet: valueSetUrl("BedStatus"), bindingStrength: "extensible" },
      { path: "name", min: 1, max: "1", short: "名稱" },
      { path: "physicalType", min: 1, max: "1", short: "實體型別（R4 碼 bu=building|ro=room|bd=bed）", bindingValueSet: "http://hl7.org/fhir/ValueSet/location-physical-type", bindingStrength: "extensible" },
      { path: "managingOrganization", max: "1", short: "管理機構", targetProfiles: [clinicalProfileUrl("LtcsOrganization")] },
      { path: "partOf", max: "1", short: "上層位置", targetProfiles: [clinicalProfileUrl("LtcsLocation")] },
    ],
    extensionSlices: ["tenant"],
  },
  {
    resourceType: "Practitioner",
    name: "LtcsPractitioner",
    title: "人員（居服員/照服員/督導/主任…）",
    description: "機構人員主檔；qualification 承載證照（法定硬擋/可補正/緊急三類於流程處理）。",
    constraints: [
      { path: "identifier", min: 1, short: "人員代碼" },
      { path: "name", min: 1, short: "姓名" },
    ],
    extensionSlices: ["tenant"],
  },
  {
    resourceType: "PractitionerRole",
    name: "LtcsPractitionerRole",
    title: "角色/督導關係",
    description: "人員在機構的角色（職類綁 JobCategory）；督導關係以 supervisor extension 指向上級角色。",
    constraints: [
      { path: "practitioner", min: 1, max: "1", short: "人員", targetProfiles: [clinicalProfileUrl("LtcsPractitioner")] },
      { path: "organization", min: 1, max: "1", short: "機構", targetProfiles: [clinicalProfileUrl("LtcsOrganization")] },
      { path: "code", min: 1, short: "職類", bindingValueSet: valueSetUrl("JobCategory"), bindingStrength: "required" },
    ],
    extensionSlices: ["supervisor", "tenant"],
  },
  {
    resourceType: "Patient",
    name: "LtcsPatient",
    title: "個案/住民",
    description: "三子系統共用個案主檔；careSetting 區分居家/日照/住民；照顧管理等級(cms-level→CMSLevel) 與 失能等級(disability-level→DisabilityLevel) 為兩個不同概念各自以 extension 承載。gender 維持 R4 administrative-gender。",
    constraints: [
      { path: "identifier", min: 1, short: "個案代碼" },
      { path: "name", min: 1, short: "姓名" },
    ],
    extensionSlices: ["care-setting", "cms-level", "disability-level", "residence-status", "service-type", "welfare-status", "language", "tenant"],
  },
  {
    resourceType: "RelatedPerson",
    name: "LtcsRelatedPerson",
    title: "家屬/關係人",
    description: "個案家屬；relationship 綁 Relation ValueSet。",
    constraints: [
      { path: "patient", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "relationship", min: 1, short: "關係", bindingValueSet: valueSetUrl("Relation"), bindingStrength: "required" },
    ],
    extensionSlices: ["tenant"],
  },
  {
    resourceType: "EpisodeOfCare",
    name: "LtcsEpisodeOfCare",
    title: "開案",
    description: "個案開案（照護期間）；careSetting 區分子系統；managingOrganization 必填。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態" },
      { path: "patient", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "managingOrganization", min: 1, max: "1", short: "管理機構", targetProfiles: [clinicalProfileUrl("LtcsOrganization")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    resourceType: "Coverage",
    name: "LtcsCoverage",
    title: "給付身分",
    description: "個案給付/補助身分；beneficiary 指向個案，payor 指向付款機構。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態" },
      { path: "beneficiary", min: 1, max: "1", short: "受益個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "payor", min: 1, short: "付款方", targetProfiles: [clinicalProfileUrl("LtcsOrganization")] },
    ],
    extensionSlices: ["tenant"],
  },
  {
    // Batch3 核心評估 1/2：巴氏量表(Barthel ADL) — 總分 0-100 以 Observation.valueInteger 表示。
    resourceType: "Observation",
    name: "LtcsBarthelIndex",
    title: "巴氏量表 (Barthel ADL)",
    description: "日常生活活動功能(Barthel)總分評估。三子系統共用；care-setting 區分子系統。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態" },
      { path: "code", min: 1, max: "1", short: "評估表類別=巴氏量表", patternCoding: { system: `${IG.canonicalBase}/CodeSystem/AssessmentType`, code: "barthel" } },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "value[x]", min: 1, max: "1", short: "Barthel 總分 0-100", typeCode: "integer", minValueInteger: 0, maxValueInteger: 100 },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch3 核心評估 2/2：CMS 照顧管理等級(長照需要等級) — valueCodeableConcept 綁 CMSLevel。
    // ⚠️ 與「失能等級(DisabilityLevel 輕/中/重/極重度)」為兩個不同概念，各自獨立 CodeSystem，勿混淆。
    resourceType: "Observation",
    name: "LtcsCmsAssessment",
    title: "CMS 照顧管理等級評估(長照需要等級)",
    description: "照顧管理評估 CMS 長照需要等級(第1a-8級)；valueCodeableConcept 綁 CMSLevel ValueSet。非失能等級(DisabilityLevel)。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態" },
      { path: "code", min: 1, max: "1", short: "評估表類別=CMS", patternCoding: { system: `${IG.canonicalBase}/CodeSystem/AssessmentType`, code: "cms" } },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "value[x]", min: 1, max: "1", short: "CMS 等級", typeCode: "CodeableConcept", bindingValueSet: valueSetUrl("CMSLevel"), bindingStrength: "required" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch4 照護計畫 1/4：CarePlan（綁個案/評估/團隊/目標）。差異以 care-setting；care-episode ext 關聯開案。
    resourceType: "CarePlan",
    name: "LtcsCarePlan",
    title: "照護計畫",
    description: "住民/個案照護計畫；關聯開案(care-episode ext→LtcsEpisodeOfCare)與評估(supportingInfo)。三子系統共用。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "計畫狀態", bindingValueSet: statusVsUrl("LtcsCarePlanStatus"), bindingStrength: "required" },
      { path: "intent", min: 1, max: "1", short: "intent (plan/order)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "careTeam", max: "*", short: "照護團隊", targetProfiles: [clinicalProfileUrl("LtcsCareTeam")] },
      { path: "supportingInfo", max: "*", short: "支持資訊(評估)", targetProfiles: [clinicalProfileUrl("LtcsBarthelIndex"), clinicalProfileUrl("LtcsCmsAssessment")] },
      { path: "goal", max: "*", short: "照護目標", targetProfiles: [clinicalProfileUrl("LtcsGoal")] },
      { path: "activity.detail.status", max: "1", short: "活動狀態", bindingValueSet: statusVsUrl("LtcsActivityStatus"), bindingStrength: "required" },
    ],
    extensionSlices: ["care-setting", "care-episode", "tenant"],
  },
  {
    // Batch4 2/4：CareTeam（照護團隊，綁人員）。
    resourceType: "CareTeam",
    name: "LtcsCareTeam",
    title: "照護團隊",
    description: "照護團隊成員(Practitioner/PractitionerRole)。CareTeam.status 維持 R4 care-team-status。",
    constraints: [
      { path: "subject", max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "participant.member", max: "1", short: "成員(每筆 participant 一位；多成員用多筆 participant)", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch4 3/4：Goal（照護目標）。Goal.lifecycleStatus 維持 R4 goal-status。
    resourceType: "Goal",
    name: "LtcsGoal",
    title: "照護目標",
    description: "照護計畫目標。lifecycleStatus 維持 R4 goal-status(required)。",
    constraints: [
      { path: "lifecycleStatus", min: 1, max: "1", short: "生命週期狀態(R4 goal-status)" },
      { path: "description", min: 1, max: "1", short: "目標描述" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch4 4/4：Task（派工項，綁 CarePlan/CareTeam）。
    resourceType: "Task",
    name: "LtcsTask",
    title: "派工任務",
    description: "照護派工任務；basedOn→CarePlan、owner→CareTeam/角色、for→個案。",
    constraints: [
      { path: "basedOn", max: "*", short: "來源計畫", targetProfiles: [clinicalProfileUrl("LtcsCarePlan")] },
      { path: "status", min: 1, max: "1", short: "任務狀態", bindingValueSet: statusVsUrl("LtcsTaskStatus"), bindingStrength: "required" },
      { path: "intent", min: 1, max: "1", short: "intent" },
      { path: "for", max: "1", short: "服務對象(個案)", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "owner", max: "1", short: "負責(團隊/角色)", targetProfiles: [clinicalProfileUrl("LtcsCareTeam"), clinicalProfileUrl("LtcsPractitionerRole")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch5 1/5：Schedule（排班資源：人員/角色/地點的可排時程）。
    resourceType: "Schedule",
    name: "LtcsSchedule",
    title: "排班時程",
    description: "人員/角色/地點的排班時程(actor)。Slot 掛在其下。",
    constraints: [
      { path: "actor", min: 1, short: "時程對象(人員/角色/地點)", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole"), clinicalProfileUrl("LtcsLocation")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch5 2/5：Slot（時段，掛 Schedule 下；狀態綁 slotstatus 子集）。
    resourceType: "Slot",
    name: "LtcsSlot",
    title: "時段",
    description: "排班時段；status 綁 slotstatus 子集。",
    constraints: [
      { path: "schedule", min: 1, max: "1", short: "所屬時程", targetProfiles: [clinicalProfileUrl("LtcsSchedule")] },
      { path: "status", min: 1, max: "1", short: "時段狀態", bindingValueSet: statusVsUrl("LtcsSlotStatus"), bindingStrength: "required" },
      { path: "start", min: 1, max: "1", short: "起" },
      { path: "end", min: 1, max: "1", short: "迄" },
    ],
    extensionSlices: ["tenant"],
  },
  {
    // Batch5 3/5：Appointment（約診/排班指派，綁個案/人員/地點）。
    resourceType: "Appointment",
    name: "LtcsAppointment",
    title: "約診/排班指派",
    description: "個案↔人員↔地點的約診/排班；status 綁 appointmentstatus 子集。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態", bindingValueSet: statusVsUrl("LtcsAppointmentStatus"), bindingStrength: "required" },
      { path: "participant.actor", max: "1", short: "參與者(個案/人員/角色/地點)", targetProfiles: [clinicalProfileUrl("LtcsPatient"), clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole"), clinicalProfileUrl("LtcsLocation")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch5 4/5：Communication（交班 handoff）。
    resourceType: "Communication",
    name: "LtcsHandoff",
    title: "交班",
    description: "班別交接/事務交班紀錄；status 綁 event-status 子集。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態", bindingValueSet: statusVsUrl("LtcsHandoffStatus"), bindingStrength: "required" },
      { path: "subject", max: "1", short: "住民/個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "recipient", max: "*", short: "接班者", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole")] },
      { path: "sender", max: "1", short: "交班者", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch5 5/5：交通車（日照接送，Appointment+vehicle ext；日照子系統特定、非共用）。
    resourceType: "Appointment",
    name: "LtcsTransport",
    title: "交通車接送（日照）",
    description: "日照交通車接送行程；以 Appointment 承載。vehicle(車輛 Location)與 care-setting 必填(應為 daycare)，以 extension 表示交通車差異、非另造資源。",
    subsystemShared: false,
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態", bindingValueSet: statusVsUrl("LtcsAppointmentStatus"), bindingStrength: "required" },
      { path: "participant.actor", min: 1, max: "1", short: "參與者(個案/地點)", targetProfiles: [clinicalProfileUrl("LtcsPatient"), clinicalProfileUrl("LtcsLocation")] },
    ],
    extensionSlices: ["care-setting", "vehicle", "tenant"],
    requiredExtensionSlices: ["vehicle", "care-setting"],
    fixedExtensionValues: [{ slice: "care-setting", fixedCode: "daycare" }],
  },
  {
    // Batch6 組A 1/3：服務紀錄（居服員/照服員服務紀錄單、服務紀錄總表）以 Procedure 承載。
    // 細項「照顧服務給付碼」為政府正式碼(紅線/殘留)，不捏造本地目錄；code 僅限基數、留殘留註記。
    // status 沿用 R4 event-status(base required)，不另建子集 VS(比照 Goal/CareTeam 先例，避免 VS 增殖)。
    resourceType: "Procedure",
    name: "LtcsServiceRecord",
    title: "服務紀錄",
    description:
      "居家/日照/住民照顧服務執行紀錄；subject→個案、performer→居服員/照服員(人員/角色)、performed[x]=服務時間。" +
      "code(服務項目)之細項照顧服務給付碼為政府正式碼，待官方碼出 ConceptMap(紅線/殘留)，本批不捏造本地目錄。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 event-status)" },
      { path: "code", min: 1, max: "1", short: "服務項目(照顧服務；細項給付碼=官方殘留，未綁本地 VS)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "performed[x]", min: 1, max: "1", short: "服務時間" },
      { path: "performer", min: 1, short: "至少一名服務提供者(R4 performer 0..*→收緊 min 1；與 validator 一致)" },
      { path: "performer.actor", min: 1, short: "服務提供者(居服員/照服員)", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch6 組A 2/3：活動紀錄（個別化活動紀錄、活動紀錄表、個案活動紀錄表）以 Observation 承載。
    // 不硬性 pattern R4 observation-category#activity：該碼語意偏「身體活動/健身」，LTC 個別化活動
    // 可能含社交/認知/手作，固定單一碼會過度約束(Codex R1)。category 不限、留 Wilson 決定是否收斂範圍。
    resourceType: "Observation",
    name: "LtcsActivityRecord",
    title: "活動紀錄",
    description:
      "個別化活動參與紀錄；subject→個案。活動類型碼無本地正式目錄，code 僅限基數(誠實、未綁 VS)。" +
      "category 不硬性固定 observation-category#activity(該碼偏身體活動/健身，LTC 活動範圍更廣，避免過度約束；" +
      "是否收斂為單一範圍待 Wilson)；value[x] 因活動而異，本批不硬限。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 observation-status)" },
      { path: "code", min: 1, max: "1", short: "活動項目(無本地正式目錄，未綁 VS)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch6 組A 3/3：每日生命徵象量測（個案每日服務紀錄單之量測）以 Observation 承載。
    // value[x] 精化(item3)：單一量測生命徵象值固定為 Quantity，並收緊 effective[x] 必填(對齊 R4 vital-signs 精神)；
    // validator 另要求 Quantity 帶 UCUM(system=unitsofmeasure.org)。不固定「單一單位」(各徵象單位不同，誠實)。
    // ⚠️ 非官方 R4 VitalSigns profile(baseDefinition=R4 base Observation，非 .../vitalsigns)：
    //    code 的 LOINC 綁定為殘留(待官方碼)、未強制 dataAbsentReason；多成分量測(血壓)走 R4 base component 模式、非本 profile。
    resourceType: "Observation",
    name: "LtcsVitalSign",
    title: "生命徵象量測(每日)",
    description:
      "每日單一量測生命徵象(體溫/脈搏/血氧/體重/血糖等)；category 固定 R4 observation-category#vital-signs、subject→個案、effective[x] 必填、value[x]=Quantity(需 UCUM 單位)。" +
      "⚠️ 非官方 R4 VitalSigns profile：LOINC code 綁定為殘留(待官方碼)、不固定單一單位(各徵象不同，誠實)；多成分量測(血壓)走 R4 base component 模式、非本 profile。是否正式承接官方 VitalSigns profile 待 Wilson。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 observation-status)" },
      { path: "category", min: 1, short: "類別=生命徵象", patternCoding: { system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "vital-signs" } },
      { path: "code", min: 1, max: "1", short: "量測項目(LOINC 等正式碼待精化，未綁本地 VS)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "effective[x]", min: 1, max: "1", short: "量測時間(對齊 R4 vital-signs 精神)" },
      { path: "value[x]", min: 1, max: "1", short: "量測值(Quantity，需 UCUM 單位)", typeCode: "Quantity", fixedQuantitySystem: "http://unitsofmeasure.org" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch6 組B 1/2：給藥醫囑/處方 以 MedicationRequest 承載。
    // medication[x] 本地無藥品碼目錄(國家藥品碼=殘留，不捏造)；route 綁 Dosage(extensible，Dosage 碼不全=已知殘留)。
    // status/intent 沿用 R4 base required binding(不另建子集 VS，比照 Goal/CareTeam/ServiceRecord 先例)。
    resourceType: "MedicationRequest",
    name: "LtcsMedicationRequest",
    title: "給藥醫囑",
    description:
      "給藥處方/醫囑；subject→個案、medication[x]=藥品(CodeableConcept 文字或 Reference)、dosageInstruction.route 綁給藥途徑 Dosage(extensible)。" +
      "本地無藥品碼目錄(國家藥品碼=殘留，不捏造)；status/intent 用 R4 base required。⚠️ 不內建給藥閉環/5R 安全邏輯(業務規則非 profile 強制)。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 medicationrequest-status)" },
      { path: "intent", min: 1, max: "1", short: "intent(R4 medicationrequest-intent)" },
      { path: "medication[x]", min: 1, max: "1", short: "藥品(CodeableConcept 文字/Reference；本地無藥品碼目錄，國家藥品碼殘留)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "dosageInstruction.route", short: "給藥途徑", bindingValueSet: valueSetUrl("Dosage"), bindingStrength: "extensible" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch6 組B 2/2：給藥執行紀錄(eMAR，個案給藥紀錄表) 以 MedicationAdministration 承載。
    // effective[x]=給藥時間必填；performer=給藥者(min1)；request→醫囑；route 綁 Dosage(extensible)。
    resourceType: "MedicationAdministration",
    name: "LtcsMedicationAdministration",
    title: "給藥執行紀錄(eMAR)",
    description:
      "給藥執行紀錄(eMAR)；subject→個案、medication[x]=藥品、effective[x]=給藥時間、performer=給藥者(居服員/照服員)、request→LtcsMedicationRequest、dosage.route 綁 Dosage(extensible)。" +
      "本地無藥品碼目錄(殘留)。⚠️ 僅記錄 CRUD，不內建給藥閉環/請款/申報(業務規則非 profile 強制；與 p0b 紅線一致)。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 medication-admin-status)" },
      { path: "medication[x]", min: 1, max: "1", short: "藥品(CodeableConcept 文字/Reference；本地無藥品碼目錄殘留)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "effective[x]", min: 1, max: "1", short: "給藥時間" },
      { path: "performer", min: 1, short: "至少一名給藥者(R4 performer 0..*→收緊 min 1)" },
      { path: "performer.actor", min: 1, short: "給藥者(居服員/照服員)", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole")] },
      { path: "request", max: "1", short: "來源醫囑", targetProfiles: [clinicalProfileUrl("LtcsMedicationRequest")] },
      { path: "dosage.route", short: "給藥途徑", bindingValueSet: valueSetUrl("Dosage"), bindingStrength: "extensible" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch6 組C 1/2：伙食醫囑 以 NutritionOrder 承載。
    // 飲食質地/型態(軟質/流質/普通/管灌)盤點無碼表 → 留殘留、不捏造(oralDiet.type 未綁 VS)。
    // Dishes(伙食組成 主食/主菜…)、MeatVegetarian(葷/素)碼已存在可供餐點明細重用(非本 profile 強綁)。
    resourceType: "NutritionOrder",
    name: "LtcsNutritionOrder",
    title: "伙食醫囑",
    description:
      "住民/個案伙食醫囑；patient→個案、status/intent(R4 base required)、dateTime=開立時間。" +
      "oralDiet.type 不新增本地 binding(仍繼承 R4 example binding)=殘留不捏造；R4 另有固體質地 oralDiet.texture.modifier、" +
      "液體稠度 oralDiet.fluidConsistencyType(本批不硬限)；伙食組成可重用既有 Dishes/MeatVegetarian 碼。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 request-status)" },
      { path: "intent", min: 1, max: "1", short: "intent(R4 request-intent)" },
      { path: "patient", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "dateTime", min: 1, max: "1", short: "開立時間" },
      { path: "oralDiet.type", short: "飲食型態(不新增本地 binding，繼承 R4 example；質地/稠度見 texture.modifier/fluidConsistencyType)=殘留，不捏造" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch6 組C 2/2：文件/上傳(支審上傳、同意書、掃描) 以 DocumentReference 承載。
    // type(文件類別)無本地碼表/LOINC 文件碼=殘留(不捏造)；content.attachment 必填(文件須有內容)。
    resourceType: "DocumentReference",
    name: "LtcsDocumentReference",
    title: "文件參照",
    description:
      "個案相關文件/上傳(支審上傳、同意書、掃描件)；subject→個案、status(R4 document-reference-status)、content.attachment 必填(1..1，R4 允許無 data/url)。" +
      "type 不新增本地 binding(仍繼承 R4 preferred binding，LOINC 文件碼)=殘留，不捏造。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 document-reference-status)" },
      { path: "type", short: "文件類別(不新增本地 binding，繼承 R4 preferred/LOINC)=殘留，不捏造" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "content.attachment", min: 1, max: "1", short: "文件內容(附件)" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch9 組1 1/2：照護品質/統計指標定義 以 Measure 承載（定義型，非個案）。
    // topic 綁 QualityIndicator(extensible，vendor PoC 內容雜湊)；status 用 R4 base required(publication-status)。
    // ⚠️ 純統計指標定義，不涉申報/請款/government submission(Batch7 紅線)。
    resourceType: "Measure",
    name: "LtcsQualityMeasure",
    title: "照護品質指標定義",
    description:
      "照護品質/統計指標定義(如 ADL改善率/跌倒率/用藥依從率…)；name=指標機器名、status(R4 publication-status)、topic 綁 QualityIndicator(extensible)。" +
      "指標碼為 vendor PoC(內容雜湊)，官方 LTC 品質指標碼=殘留不捏造。**公式/分子分母/population criteria 為殘留**(本批僅指標碼與殼)。純統計定義，不內建申報/請款。",
    constraints: [
      { path: "name", min: 1, max: "1", short: "指標機器名" },
      { path: "status", min: 1, max: "1", short: "狀態(R4 publication-status)" },
      { path: "topic", short: "指標類別(QualityIndicator)", bindingValueSet: valueSetUrl("QualityIndicator"), bindingStrength: "extensible" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch9 組1 2/2：指標計算結果 以 MeasureReport 承載。
    // measure→LtcsQualityMeasure(canonical)、subject→個案(個別報告可選)、period 必填；group.measureScore=分數。
    // ⚠️ 不含金額/給付欄位；純統計結果，不涉申報/請款(Batch7 紅線)。
    resourceType: "MeasureReport",
    name: "LtcsQualityMeasureReport",
    title: "照護品質指標結果",
    description:
      "品質指標計算結果；status(R4 measurereport-status)、type(R4 measurereport-type)、measure→LtcsQualityMeasure、period 必填、group.measureScore=分數。" +
      "subject→個案(個別報告)或省略(彙總)。純統計結果，不含金額/給付、不涉申報/請款。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 measurereport-status)" },
      { path: "type", min: 1, max: "1", short: "類型(R4 measurereport-type)" },
      { path: "measure", min: 1, max: "1", short: "指標定義(canonical→LtcsQualityMeasure)", canonicalTargets: [clinicalProfileUrl("LtcsQualityMeasure")] },
      { path: "subject", max: "1", short: "個案(個別報告可選)", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "period", min: 1, max: "1", short: "統計期間" },
      { path: "group.measureScore", short: "指標分數" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch9 組2 1/2：營運/統計報表指標定義 以 Measure 承載（同組1 模式，營運面）。
    // topic 綁 OperationalIndicator(extensible)。⚠️ 純統計定義，不含金額/給付、不涉申報/請款/薪資(Batch7/8 紅線)。
    resourceType: "Measure",
    name: "LtcsOperationalMeasure",
    title: "營運統計指標定義",
    description:
      "營運/統計報表指標定義(服務量/訪視量/督導業績/出勤排班/個案異動/超額/疫苗統計)；name=指標機器名、status(R4 publication-status)、topic 綁 OperationalIndicator(extensible)。" +
      "指標碼 vendor PoC(內容雜湊)，官方碼=殘留不捏造；公式/分子分母=殘留。純統計(人次/量/件數)，**不含金額/給付、不涉申報/請款/薪資**。",
    constraints: [
      { path: "name", min: 1, max: "1", short: "指標機器名" },
      { path: "status", min: 1, max: "1", short: "狀態(R4 publication-status)" },
      { path: "topic", short: "指標類別(OperationalIndicator)", bindingValueSet: valueSetUrl("OperationalIndicator"), bindingStrength: "extensible" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // Batch9 組2 2/2：營運統計結果 以 MeasureReport 承載。多為彙總(subject 可省)。
    // ⚠️ measureScore=人次/量/件數 Quantity、無 currency；不含金額/給付、不涉申報/請款/薪資。
    resourceType: "MeasureReport",
    name: "LtcsOperationalMeasureReport",
    title: "營運統計結果",
    description:
      "營運統計結果；status(R4 measurereport-status)、type(R4 measurereport-type)、measure→LtcsOperationalMeasure(canonical)、period 必填、group.measureScore=人次/量/件數。" +
      "subject→個案(個別)或省略(彙總)。**純統計，無金額/給付欄位，不涉申報/請款/薪資**(Batch7/8 紅線待 Wilson)。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 measurereport-status)" },
      { path: "type", min: 1, max: "1", short: "類型(R4 measurereport-type)" },
      { path: "measure", min: 1, max: "1", short: "指標定義(canonical→LtcsOperationalMeasure)", canonicalTargets: [clinicalProfileUrl("LtcsOperationalMeasure")] },
      { path: "subject", max: "1", short: "個案(個別報告可選)", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "period", min: 1, max: "1", short: "統計期間" },
      { path: "group.measureScore", short: "統計量(人次/量/件數)" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // 健康報告智能歸檔 1/2：各種醫療/體檢報告歸檔 以 DiagnosticReport 承載。
    // category 綁 ReportType(extensible)；code(報告 LOINC)=殘留不綁本地；result→檢驗 Observation。
    // presentedForm 為 R4 Attachment(渲染報告)；歸檔文件以 LtcsDocumentReference 承載同內容(R4 無 DiagnosticReport→DocumentReference 直連，走 attachment.url)。
    // ⚠️ 只模型；OCR 智能歸檔的實際 API 接線=backend 階段(需 Wilson 金鑰/成本)，非本 profile。
    resourceType: "DiagnosticReport",
    name: "LtcsDiagnosticReport",
    title: "診斷/健康報告歸檔",
    description:
      "各種醫療/體檢/檢驗報告歸檔；status(R4 diagnostic-report-status)、category 綁 ReportType(extensible)、subject→個案、effective[x]、result→LtcsDiagnosticObservation、presentedForm(Attachment)。" +
      "code(報告 LOINC)=殘留不綁本地、不捏造。只模型，不碰金額/申報；OCR API=backend 階段。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 diagnostic-report-status)" },
      { path: "category", short: "報告類別(ReportType)", bindingValueSet: valueSetUrl("ReportType"), bindingStrength: "extensible" },
      { path: "code", min: 1, max: "1", short: "報告代碼(LOINC=殘留，未綁本地 VS)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "effective[x]", min: 1, max: "1", short: "報告時間" },
      { path: "result", max: "*", short: "檢驗結果項", targetProfiles: [clinicalProfileUrl("LtcsDiagnosticObservation")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // 健康報告智能歸檔 2/2：檢驗/量測結果項 以 Observation 承載（趨勢用）。
    // value[x]=Quantity(需 UCUM 單位)＋referenceRange(參考區間)；code(LOINC)=殘留不綁本地。
    resourceType: "Observation",
    name: "LtcsDiagnosticObservation",
    title: "檢驗/量測結果(趨勢)",
    description:
      "檢驗/生理量測結果項(趨勢用)；status、subject→個案、effective[x]、value[x]=Quantity(需 UCUM)、referenceRange(參考區間)。" +
      "code(LOINC)=殘留不綁本地、不捏造；多成分或非數量結果走 R4 base component/其他 value 型別、非本 profile。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 observation-status)" },
      { path: "code", min: 1, max: "1", short: "檢驗項目(LOINC=殘留，未綁本地 VS)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "effective[x]", min: 1, max: "1", short: "量測時間" },
      { path: "value[x]", min: 1, max: "1", short: "量測值(Quantity，需 UCUM 單位)", typeCode: "Quantity", fixedQuantitySystem: "http://unitsofmeasure.org" },
      { path: "referenceRange", short: "參考區間" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // 備料下批 1/3：評估量表「表單定義」以 Questionnaire 承載（36 量表的 SDC 填答層，補 Observation 分數側之外）。
    // code 重用既有 AssessmentType(36 碼，extensible)；題項/選項官方碼(LOINC/政府)=殘留不捏造。
    // baseDefinition=R4 base Questionnaire；SDC 3.0.0 進階特性(itemControl/計算式等)對齊為 roadmap/殘留(待官方 validator 載 SDC 驗)。
    resourceType: "Questionnaire",
    name: "LtcsAssessmentQuestionnaire",
    title: "評估量表(表單定義)",
    description:
      "評估量表表單定義(ADL/IADL/SPMSQ…36 量表)；name=機器名、status(R4 publication-status)、subjectType 僅限 Patient(patternCode=Patient，每值須=Patient)、code 綁 AssessmentType(extensible)、item 須有 linkId+type。" +
      "題項/選項官方碼(LOINC/政府)=殘留不捏造；SDC 3.0.0 進階對齊為殘留(baseDefinition=R4 base，待官方 validator 載 SDC)。",
    constraints: [
      { path: "name", min: 1, max: "1", short: "量表機器名" },
      { path: "status", min: 1, max: "1", short: "狀態(R4 publication-status)" },
      { path: "subjectType", min: 1, short: "適用對象(僅限 Patient；patternCode=Patient 每值須=Patient)", patternCodeValue: "Patient" },
      { path: "code", short: "量表類別(AssessmentType)", bindingValueSet: valueSetUrl("AssessmentType"), bindingStrength: "extensible" },
      { path: "item", min: 1, short: "至少一題項" },
      { path: "item.linkId", min: 1, max: "1", short: "題項唯一鍵" },
      { path: "item.type", min: 1, max: "1", short: "題項型別(R4 question item-type)" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // 備料下批 1/3：評估量表「填答」以 QuestionnaireResponse 承載。
    // questionnaire canonical→LtcsAssessmentQuestionnaire；subject→個案；authored=填答時間；item 須有 linkId。
    resourceType: "QuestionnaireResponse",
    name: "LtcsAssessmentResponse",
    title: "評估量表(填答)",
    description:
      "評估量表填答結果；questionnaire(canonical→LtcsAssessmentQuestionnaire)、status(R4 questionnaire-response-status)、subject→個案、authored=填答時間、item 須有 linkId。" +
      "分數彙總另以 Observation(既有 Barthel/CMS/34 量表 profile)表示；二者以 linkId/derivedFrom 關聯(應用層)。",
    constraints: [
      { path: "questionnaire", min: 1, max: "1", short: "對應表單定義(canonical→LtcsAssessmentQuestionnaire)", canonicalTargets: [clinicalProfileUrl("LtcsAssessmentQuestionnaire")] },
      { path: "status", min: 1, max: "1", short: "狀態(R4 questionnaire-response-status)" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
      { path: "authored", min: 1, max: "1", short: "填答時間" },
      { path: "item", min: 1, short: "至少一填答項" },
      { path: "item.linkId", min: 1, max: "1", short: "對應題項鍵" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // 備料下批 2/3：用藥史 以 MedicationStatement 承載（補 eMAR Request/Admin 之外的歷史用藥）。
    // medication[x] 綁 MedicationCode(健保/ATC/RxNorm extensible)；官方碼待 ETL 不捏造；status 用 R4 medication-statement-status。
    resourceType: "MedicationStatement",
    name: "LtcsMedicationStatement",
    title: "用藥史",
    description:
      "個案用藥史/用藥清單(非 eMAR 執行)；status(R4 medication-statement-status)、medication[x]=藥品(CodeableConcept 多重編碼)、subject→個案。" +
      "medication 綁 MedicationCode(健保/ATC/RxNorm，extensible)；官方碼待 ETL、不捏造；effective[x]/dateAsserted 可選，不內建給藥閉環。",
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態(R4 medication-statement-status)" },
      { path: "medication[x]", min: 1, max: "1", short: "藥品(CodeableConcept 多重編碼：健保/ATC/RxNorm；綁 MedicationCode extensible；官方碼待 ETL)", bindingValueSet: valueSetUrl("MedicationCode"), bindingStrength: "extensible" },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
  {
    // 備料下批 3/3：打卡/操作記錄/稽核軌跡 以 AuditEvent 承載。
    // type/subtype 用 R4 audit-event-type(標準碼，無本地綁定)；recorded=時間；agent.who→人員；source=來源系統。
    resourceType: "AuditEvent",
    name: "LtcsAuditEvent",
    title: "稽核/打卡軌跡",
    description:
      "打卡/操作記錄/稽核軌跡；type(R4 audit-event-type 標準碼)、recorded=發生時間、agent.who→人員(居服員/照服員)、source=來源系統。" +
      "type/subtype 用 R4/DICOM 標準碼不另綁本地；稽核留痕用途，不含金額/申報。",
    constraints: [
      { path: "type", min: 1, max: "1", short: "事件類型(R4 audit-event-type 標準碼)" },
      { path: "recorded", min: 1, max: "1", short: "發生時間(instant)" },
      { path: "agent", min: 1, short: "至少一名參與者" },
      { path: "agent.who", max: "1", short: "參與者(人員/角色)", targetProfiles: [clinicalProfileUrl("LtcsPractitioner"), clinicalProfileUrl("LtcsPractitionerRole")] },
      { path: "source.observer", min: 1, max: "1", short: "來源系統/觀察者" },
    ],
    extensionSlices: ["care-setting", "tenant"],
  },
];

// ---- Builders -------------------------------------------------------------------------
function valueElementType(e: SharedExt): Record<string, unknown>[] {
  if (e.value === "Reference") {
    return [{ code: "Reference", targetProfile: (e.targets ?? []).map(clinicalProfileUrl) }];
  }
  return [{ code: e.value }];
}

export function buildSharedExtension(e: SharedExt): Record<string, unknown> {
  const url = clinicalExtUrl(e.name);
  const valueEl: Record<string, unknown> = {
    id: "Extension.value[x]",
    path: "Extension.value[x]",
    min: 1,
    max: "1",
    type: valueElementType(e),
  };
  if (e.bindingValueSet) valueEl.binding = { strength: "required", valueSet: e.bindingValueSet };
  else if (e.value === "code") valueEl.binding = { strength: "example", description: `${e.short}（${e.bindingExampleCodes ?? "PoC 未綁定正式碼集，殘留"}）` };
  return {
    resourceType: "StructureDefinition",
    id: `ltcs-ext-${e.name}`,
    url,
    version: IG.version,
    name: `LtcsExt${e.name.replace(/(^|-)([a-z0-9])/g, (_, __, c) => c.toUpperCase())}`,
    title: `LTCS-NG ${e.short}`,
    status: "draft",
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    fhirVersion: "4.0.1",
    kind: "complex-type",
    abstract: false,
    type: "Extension",
    baseDefinition: `${FHIR_SD}Extension`,
    derivation: "constraint",
    extension: [{ url: VENDOR_CUSTOM_EXT, valueBoolean: true }],
    context: e.contexts.map((c) => ({ type: "element", expression: c })),
    description: `共用 extension：${e.short}。`,
    differential: {
      element: [
        { id: "Extension", path: "Extension", short: e.short },
        { id: "Extension.extension", path: "Extension.extension", max: "0" },
        { id: "Extension.url", path: "Extension.url", fixedUri: url },
        valueEl,
      ],
    },
  };
}

export function buildClinicalProfile(spec: ProfileSpec): Record<string, unknown> {
  const url = clinicalProfileUrl(spec.name);
  const rt = spec.resourceType;
  const elements: Record<string, unknown>[] = [{ id: rt, path: rt, short: spec.title, definition: spec.description }];

  // extension slices
  if (spec.extensionSlices.length) {
    elements.push({ id: `${rt}.extension`, path: `${rt}.extension`, slicing: { discriminator: [{ type: "value", path: "url" }], rules: "open" } });
    const requiredSlices = new Set(spec.requiredExtensionSlices ?? []);
    const fixedByslice = new Map((spec.fixedExtensionValues ?? []).map((f) => [f.slice, f.fixedCode]));
    for (const exName of spec.extensionSlices) {
      const ex = extByName(exName);
      elements.push({
        id: `${rt}.extension:${exName}`,
        path: `${rt}.extension`,
        sliceName: exName,
        short: ex.short,
        min: requiredSlices.has(exName) ? 1 : 0,
        max: "1",
        type: [{ code: "Extension", profile: [clinicalExtUrl(exName)] }],
      });
      // Fix the sliced extension's value[x] to a specific code (e.g. 交通車 care-setting=daycare).
      const fixed = fixedByslice.get(exName);
      if (fixed) {
        elements.push({ id: `${rt}.extension:${exName}.value[x]`, path: `${rt}.extension.value[x]`, fixedCode: fixed });
      }
    }
  }

  for (const c of spec.constraints) {
    const el: Record<string, unknown> = { id: `${rt}.${c.path}`, path: `${rt}.${c.path}` };
    if (c.short) el.short = c.short;
    if (c.min !== undefined) el.min = c.min;
    if (c.max !== undefined) el.max = c.max;
    if (c.targetProfiles) el.type = [{ code: "Reference", targetProfile: c.targetProfiles }];
    else if (c.canonicalTargets) el.type = [{ code: "canonical", targetProfile: c.canonicalTargets }];
    else if (c.typeCode) el.type = [{ code: c.typeCode }];
    if (c.bindingValueSet) el.binding = { strength: c.bindingStrength ?? "required", valueSet: c.bindingValueSet };
    if (c.patternCoding) el.patternCodeableConcept = { coding: [c.patternCoding] };
    if (c.fixedQuantitySystem) el.patternQuantity = { system: c.fixedQuantitySystem }; // profile 層 UCUM 鎖
    if (c.patternCodeValue) el.patternCode = c.patternCodeValue; // profile 層：code 清單須含此值
    if (c.minValueInteger !== undefined) el.minValueInteger = c.minValueInteger;
    if (c.maxValueInteger !== undefined) el.maxValueInteger = c.maxValueInteger;
    elements.push(el);
  }

  return {
    resourceType: "StructureDefinition",
    id: `ltcs-${spec.name}`,
    url,
    version: IG.version,
    name: spec.name,
    title: `LTCS-NG ${spec.title}`,
    status: "draft",
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    fhirVersion: "4.0.1",
    kind: "resource",
    abstract: false,
    type: rt,
    baseDefinition: `${FHIR_SD}${rt}`,
    derivation: "constraint",
    description:
      `${spec.description} ` +
      (spec.subsystemShared === false
        ? `子系統特定 profile（非三子系統共用）。`
        : spec.extensionSlices.includes("care-setting")
          ? `三子系統(居家/日照/住民)共用同一 profile，差異以 care-setting extension 表示。`
          : spec.extensionSlices.some((s) => s !== "tenant")
            ? `三子系統(居家/日照/住民)共用同一 profile，差異以 extension 表示。`
            : `三子系統(居家/日照/住民)共用同一 profile（僅租戶隔離 extension，無子系統差異欄位）。`) +
      `baseDefinition=R4 ${rt}；對齊 tw.gov.mohw.twcore/tw.iii.ltc 為殘留(待載 IG+官方 validator)。`,
    differential: { element: elements },
  };
}

function pascalName(code: string): string {
  return "LtcsAssessment" + code.replace(/(^|-)([a-z0-9])/g, (_, __, c) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, "");
}

/** Observation constraint profile for one Batch3 assessment (同構批次). */
function assessmentSpec(a: { code: string; title: string }): ProfileSpec {
  return {
    resourceType: "Observation",
    name: pascalName(a.code),
    title: a.title,
    description: `${a.title}評估結果；code 固定 AssessmentType#${a.code}、subject→個案。value[x] 型別因量表而異(本批不硬限)。`,
    constraints: [
      { path: "status", min: 1, max: "1", short: "狀態" },
      { path: "code", min: 1, max: "1", short: `評估表類別=${a.code}`, patternCoding: { system: `${IG.canonicalBase}/CodeSystem/AssessmentType`, code: a.code } },
      { path: "subject", min: 1, max: "1", short: "個案", targetProfiles: [clinicalProfileUrl("LtcsPatient")] },
    ],
    extensionSlices: ["care-setting", "tenant"],
  };
}

const ASSESSMENT_PROFILES: ProfileSpec[] = ASSESSMENTS.map(assessmentSpec);

export function buildAllClinicalProfiles(): Record<string, unknown>[] {
  return [...PROFILES, ...ASSESSMENT_PROFILES].map(buildClinicalProfile);
}
export function buildAllClinicalExtensions(): Record<string, unknown>[] {
  return SHARED_EXTS.map(buildSharedExtension);
}
export const CLINICAL_PROFILE_NAMES = [...PROFILES, ...ASSESSMENT_PROFILES].map((p) => ({ name: p.name, resourceType: p.resourceType, title: p.title }));
export const SHARED_EXT_NAMES = SHARED_EXTS.map((e) => ({ name: e.name, value: e.value, contexts: e.contexts }));
