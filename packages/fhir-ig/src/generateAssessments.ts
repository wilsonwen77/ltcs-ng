/**
 * Batch 3 評估量表 canonical 生成器（控制中樞核可方案 A，2026-10-31）。
 *
 * 三護欄（控制中樞／Wilson，嚴守）：
 *  1. 只寫「結構性值域邊界」：公開國際工具已發表的總分範圍、值型別(int/coded/bool)、題數、0–N 上下界
 *     ——供後端 assessment-validation dispatch（同 barthel 0–100 性質）。**不得**寫臨床判讀門檻/切點
 *     （幾分=失智/憂鬱＝臨床判讀 L 級，一律 residual）。
 *  2. MOHW 台灣 26·28 專屬表單：只建 Questionnaire 空結構骨架；確切題目與計分門檻全列 residual 待官方表單，不臆造。
 *  3. 每量表標注來源：`source` = "public-instrument-published"（公開工具已發表）或 "residual-pending-official"（待官方），QF-08 可溯。
 *
 * 產出（每量表）：
 *  - output/Questionnaire-ltcs-<code>.json：Questionnaire canonical（綁 LtcsAssessmentQuestionnaire profile + AssessmentType code）。
 *  - 分數/等級 CodeSystem/ValueSet：僅 coded-level 量表才產（本批 B3-1 皆 score-type/residual→N/A）。
 *  - output/assessment-value-domains.json：值域/值型別 dispatch 表（後端 assessment-validation 擴充用，同 barthel/cms 模型）。
 *
 * 單寫者：僅 packages/fhir-ig/** canonical/IG 檔；不碰 backend/src。
 */
import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { IG, igDate, structureDefinitionUrl } from "./conformance";

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "output");
const AT_SYSTEM = `${IG.canonicalBase}/CodeSystem/AssessmentType`;
const AQ_PROFILE = structureDefinitionUrl("LtcsAssessmentQuestionnaire");

type ItemType = "group" | "display" | "integer" | "boolean" | "choice" | "decimal" | "string" | "text";
type ValueDomainType = "int" | "coded" | "bool" | "mixed";
interface ScaleSpec {
  code: string;            // AssessmentType code（權威清單）
  title: string;           // AssessmentType display
  valueType: ValueDomainType | null; // 值型別；不確定→null residual
  scoreRange: { min: number; max: number } | null; // 已發表總分上下界；不確定→null residual
  itemCount: number | null;
  source: "public-instrument-published" | "residual-pending-official";
  sourceNote: string;      // 來源與不確定性（QF-08 可溯）
  items: { linkId: string; type: ItemType; text: string }[]; // profile 要求 item min1 + linkId + type
}

/**
 * B3-1 身體功能/ADL（6 量表）。
 * 護欄落實：僅 iadl 以公開 Lawton-Brody IADL 的「結構性」8 域與已發表總分上界 0–8 填（不含評分切點）；
 * 其餘因工具不唯一或屬 MOHW 專屬→結構骨架 + 值域 residual、不臆造。
 */
const B3_1: ScaleSpec[] = [
  {
    code: "adl", title: "ADL 量表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "ADL 工具不唯一（巴氏 Barthel 已另列 code=barthel 0–100）；本 code 確切量表、題項、值型別與計分待官方 26·28 表單；不預設計分契約（valueType=null）。",
    items: [{ linkId: "adl-skeleton", type: "display", text: "ADL 評估（題項/值型別/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "iadl", title: "IADL 量表", valueType: "int", scoreRange: { min: 0, max: 8 }, itemCount: 8,
    source: "public-instrument-published",
    sourceNote: "Lawton-Brody IADL Scale（1969，公開）：8 功能域、已發表總分 0–8（高分=獨立）。女性常用 8 項、男性常用 5 項(0–5)＝變體，確切計分/變體依官方＝residual。此處僅列 8 域結構與總分上下界(值域 metadata)，item 用 display 骨架不預設答題型別契約，不含臨床判讀切點。",
    items: [
      { linkId: "iadl-telephone", type: "display", text: "使用電話能力（答題型別/計分依官方表單）" },
      { linkId: "iadl-shopping", type: "display", text: "購物（答題型別/計分依官方表單）" },
      { linkId: "iadl-food-prep", type: "display", text: "備餐（答題型別/計分依官方表單）" },
      { linkId: "iadl-housekeeping", type: "display", text: "家務維持（答題型別/計分依官方表單）" },
      { linkId: "iadl-laundry", type: "display", text: "洗衣（答題型別/計分依官方表單）" },
      { linkId: "iadl-transport", type: "display", text: "交通方式（答題型別/計分依官方表單）" },
      { linkId: "iadl-medication", type: "display", text: "自行服藥（答題型別/計分依官方表單）" },
      { linkId: "iadl-finances", type: "display", text: "處理財務（答題型別/計分依官方表單）" },
    ],
  },
  {
    code: "frailty", title: "衰弱評估", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "衰弱評估工具不唯一（Fried 表型／臨床衰弱量表 CFS／SOF／SPPB 等）；本專案採用之工具、題項、值型別與計分待官方 26·28 表單，不預設計分契約（valueType=null）。",
    items: [{ linkId: "frailty-skeleton", type: "display", text: "衰弱評估（工具/題項/值型別/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "physical-fitness", title: "體適能檢測表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "體適能為多項測量組（握力、柔軟度、平衡、步態速度等）非單一總分；各測項、單位與值域屬 MOHW 專屬表單＝residual，不臆造（valueType=null）。",
    items: [{ linkId: "fitness-skeleton", type: "display", text: "體適能檢測（各測項/單位/值域依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "rehab", title: "復健評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "復健評估（MOHW/機構專屬）之題項、值型別與計分待官方表單＝residual，不臆造。",
    items: [{ linkId: "rehab-skeleton", type: "display", text: "復健評估（題項/值型別依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "wheelchair", title: "輪椅評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "輪椅評估（MOHW/機構專屬）之題項與值型別待官方表單＝residual，不臆造。",
    items: [{ linkId: "wheelchair-skeleton", type: "display", text: "輪椅評估（題項/值型別依官方表單；結構骨架、不收答）" }],
  },
];

/** 公開工具：以已發表「題數」產生結構性 item（通用占位 label，不逐字重製量表題目；確切題項依官方表單）。 */
function numItems(code: string, n: number, type: ItemType, label: string): { linkId: string; type: ItemType; text: string }[] {
  return Array.from({ length: n }, (_, i) => ({ linkId: `${code}-q${i + 1}`, type, text: `${label} 第${i + 1}題（題項依官方表單）` }));
}

/**
 * B3-2 認知/情緒/精神（8 量表）。
 * 公開（已發表結構性總分範圍/題數，無臨床切點）：spmsq(0–10,10)、ad8(0–8,8)、gds15(0–15,15)。
 * residual（工具/變體/計分未定或台灣專屬）：ad8-early、bsrs、bsrs-emotion、cmai、emotion-problem。
 */
const B3_2: ScaleSpec[] = [
  {
    code: "spmsq", title: "SPMSQ 量表", valueType: "int", scoreRange: { min: 0, max: 10 }, itemCount: 10,
    source: "public-instrument-published",
    sourceNote: "SPMSQ（Pfeiffer 1975，公開）：10 題、已發表總分（錯誤題數）0–10。僅結構性題數與上下界，**無臨床判讀切點**（分級＝residual-L-level）。題目確切文字依官方表單。",
    items: numItems("spmsq", 10, "display", "SPMSQ"),
  },
  {
    code: "ad8", title: "AD8 失智量表", valueType: "int", scoreRange: { min: 0, max: 8 }, itemCount: 8,
    source: "public-instrument-published",
    sourceNote: "AD8（Galvin 等，公開）：8 題、已發表總分 0–8。僅結構性題數與上下界，**無臨床切點**。題目文字依官方表單。",
    items: numItems("ad8", 8, "display", "AD8"),
  },
  {
    code: "gds15", title: "GDS-15 老人憂鬱評估表", valueType: "int", scoreRange: { min: 0, max: 15 }, itemCount: 15,
    source: "public-instrument-published",
    sourceNote: "GDS-15（Sheikh & Yesavage，公開）：15 題、已發表總分 0–15。僅結構性題數與上下界，**無臨床切點**（憂鬱分級＝residual-L-level）。題目文字依官方表單。",
    items: numItems("gds15", 15, "display", "GDS-15"),
  },
  {
    code: "ad8-early", title: "AD8 極早期失智篩檢量表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "台灣「極早期」AD8 篩檢變體；確切題項、題數與計分是否同標準 AD8 待官方表單，不臆造（valueType=null）。",
    items: [{ linkId: "ad8-early-skeleton", type: "display", text: "AD8 極早期篩檢（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "bsrs", title: "BSRS 量表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "BSRS 版本未定（BSRS-5 心情溫度計 5 題 0–20／完整 BSRS 等變體）；本專案採用版本、題數與計分待官方表單，不臆造。",
    items: [{ linkId: "bsrs-skeleton", type: "display", text: "BSRS 評估（版本/題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "bsrs-emotion", title: "BSRS 情緒量表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "BSRS 情緒子量表（台灣專屬/變體）；題項與計分待官方表單，不臆造。",
    items: [{ linkId: "bsrs-emotion-skeleton", type: "display", text: "BSRS 情緒評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "cmai", title: "CMAI 躁動行為評估", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "CMAI（Cohen-Mansfield，公開 29 項 1–7）為已知工具，但總分計分慣例多元（加總/頻率/子量表）且本專案採用版本待官方；為免預設計分契約，valueType/scoreRange=null、待官方確認後再定。",
    items: [{ linkId: "cmai-skeleton", type: "display", text: "CMAI 躁動行為評估（版本/計分慣例依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "emotion-problem", title: "情緒問題評估", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "情緒問題評估（台灣專屬/機構表單）；題項、值型別與計分待官方，不臆造。",
    items: [{ linkId: "emotion-problem-skeleton", type: "display", text: "情緒問題評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
];

/**
 * B3-3 風險/安全（6 量表）。
 * 全列 residual：fall-risk/pressure-injury-risk 雖有公開工具(Morse 0–125／Braden 6–23 等)，但台灣 LTC 採用之工具/版本/計分待官方
 * 26·28 表單、不唯一→不臆造值域；restraint/medication-safety/urinary-catheter-removal 屬 MOHW/機構專屬。臨床門檻一律 residual-L-level。
 */
const B3_3: ScaleSpec[] = [
  {
    code: "fall-screen", title: "跌倒篩檢量表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "跌倒篩檢工具不唯一（Morse／STRATIFY／Hendrich II 等）；台灣採用之工具、題項與計分待官方 26·28 表單，不臆造。",
    items: [{ linkId: "fall-screen-skeleton", type: "display", text: "跌倒篩檢（工具/題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "fall-risk", title: "跌倒危險性評估", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "跌倒危險評估：公開工具如 Morse Fall Scale(0–125)、Hendrich II 等；台灣採用之工具/版本/計分待官方，不預設值域（valueType=null）。",
    items: [{ linkId: "fall-risk-skeleton", type: "display", text: "跌倒危險性評估（工具/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "pressure-injury-risk", title: "壓力性損傷危險評估", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "壓力性損傷危險評估：公開工具如 Braden(6 子項，總分 6–23)、Norton(5–20)等；台灣採用之工具/版本/計分待官方，不預設值域。",
    items: [{ linkId: "pressure-injury-risk-skeleton", type: "display", text: "壓力性損傷危險評估（工具/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "restraint", title: "約束評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "約束評估（MOHW/機構專屬）之題項、值型別與計分待官方表單，不臆造。約束為人身自由限制、屬 L 級臨床/倫理判斷回 Wilson/合格真人。",
    items: [{ linkId: "restraint-skeleton", type: "display", text: "約束評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "medication-safety", title: "藥物安全性評估", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "藥物安全性評估（MOHW/機構專屬）之題項、值型別與計分待官方表單，不臆造。",
    items: [{ linkId: "medication-safety-skeleton", type: "display", text: "藥物安全性評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "urinary-catheter-removal", title: "尿管移除評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "尿管移除評估（MOHW/機構專屬）之題項、值型別與判準待官方表單，不臆造。",
    items: [{ linkId: "urinary-catheter-removal-skeleton", type: "display", text: "尿管移除評估（題項/判準依官方表單；結構骨架、不收答）" }],
  },
];

/**
 * B3-4 生理/照護（6 量表）。
 * 公開：pain(NRS 0–10，後端 MODULE-PAIN 已用；單項 int)、eat10(EAT-10 Belafsky 2008 公開，10 題/總分 0–40)。
 * residual：incontinence、swallow-function、oral-health、wound(後端 MODULE-WOUND 已用 NPUAP 分期；canonical 層保守 residual 不重複臆造)。
 */
const B3_4: ScaleSpec[] = [
  {
    code: "pain", title: "疼痛評估", valueType: "int", scoreRange: { min: 0, max: 10 }, itemCount: 1,
    source: "public-instrument-published",
    sourceNote: "疼痛數字評定量表 NRS（公開）：單項 0–10。後端 MODULE-PAIN 已以 0–10 valueInteger 承載(值域已確立)。僅結構性總分上下界 0–10，嚴重度判讀分級＝residual-L-level(不寫門檻、回 Wilson)。部位/性質等其他維度依官方表單。",
    items: [{ linkId: "pain-nrs", type: "display", text: "疼痛強度 NRS 0–10（值域 metadata；部位/性質依官方表單）" }],
  },
  {
    code: "eat10", title: "EAT-10 吞嚥困難評估表", valueType: "int", scoreRange: { min: 0, max: 40 }, itemCount: 10,
    source: "public-instrument-published",
    sourceNote: "EAT-10（Belafsky 2008，公開）：10 題、每題 0–4、已發表總分 0–40。僅結構性題數與上下界，**無臨床切點**(異常判讀分級＝residual-L-level、不寫門檻、回 Wilson)。題目文字依官方表單。",
    items: numItems("eat10", 10, "display", "EAT-10"),
  },
  {
    code: "incontinence", title: "尿失禁評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "尿失禁評估（MOHW/機構專屬、工具不唯一）之題項、值型別與計分待官方表單，不臆造。",
    items: [{ linkId: "incontinence-skeleton", type: "display", text: "尿失禁評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "swallow-function", title: "吞嚥功能評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "吞嚥功能評估（工具不唯一：GUSS/VFSS/臨床等）；台灣採用之工具、題項與計分待官方表單，不臆造。",
    items: [{ linkId: "swallow-function-skeleton", type: "display", text: "吞嚥功能評估（工具/題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "oral-health", title: "口腔健康評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "口腔健康評估（公開工具如 OHAT 等，台灣採用版本不唯一）；題項與計分待官方表單，不臆造。",
    items: [{ linkId: "oral-health-skeleton", type: "display", text: "口腔健康評估（工具/題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "wound", title: "傷口評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "傷口評估（工具不唯一：NPUAP 分期/PUSH 計分等）；後端 MODULE-WOUND 已以 NPUAP 分期(coded)承載，canonical 層保守 residual、不重複臆造分期/計分，待官方表單確認本量表定義。",
    items: [{ linkId: "wound-skeleton", type: "display", text: "傷口評估（工具/分期/計分依官方表單；結構骨架、不收答）" }],
  },
];

/**
 * B3-5 社會/靈性/綜合（8 量表，最後一批）。
 * 全列 residual：皆台灣專屬/綜整/病史型表單，無唯一公開計分工具；題項/值型別/計分待官方 26·28。
 * disease-history＝病史記錄(非計分)；assessment-summary＝評估總表(綜整);admission-health＝入住綜合評估。
 */
const B3_5: ScaleSpec[] = [
  {
    code: "social-function", title: "社會功能評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "社會功能評估（MOHW/機構專屬、工具不唯一）；題項、值型別與計分待官方表單，不臆造。",
    items: [{ linkId: "social-function-skeleton", type: "display", text: "社會功能評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "spiritual", title: "靈性需求評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "靈性需求評估（MOHW/機構專屬）；題項與計分待官方表單，不臆造。",
    items: [{ linkId: "spiritual-skeleton", type: "display", text: "靈性需求評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "adaptation", title: "適應狀況評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "適應狀況評估（MOHW/機構專屬）；題項與計分待官方表單，不臆造。",
    items: [{ linkId: "adaptation-skeleton", type: "display", text: "適應狀況評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "health-habit", title: "健康習慣評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "健康習慣評估（MOHW/機構專屬）；題項與計分待官方表單，不臆造。",
    items: [{ linkId: "health-habit-skeleton", type: "display", text: "健康習慣評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "activity-need", title: "個別化活動需求評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "個別化活動需求評估（MOHW/機構專屬）；題項與計分待官方表單，不臆造。",
    items: [{ linkId: "activity-need-skeleton", type: "display", text: "個別化活動需求評估（題項/計分依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "disease-history", title: "疾病史", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "疾病史＝病史記錄（非計分量表）；確切欄位/結構依官方表單，不臆造。臨床診斷另見後端 MODULE-CONDITION。",
    items: [{ linkId: "disease-history-skeleton", type: "display", text: "疾病史（欄位依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "admission-health", title: "入住健康評估表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "入住健康評估（綜合評估表、MOHW/機構專屬）；題項、值型別與計分待官方表單，不臆造。",
    items: [{ linkId: "admission-health-skeleton", type: "display", text: "入住健康評估（題項依官方表單；結構骨架、不收答）" }],
  },
  {
    code: "assessment-summary", title: "評估總表", valueType: null, scoreRange: null, itemCount: null,
    source: "residual-pending-official",
    sourceNote: "評估總表＝各量表綜整（非單一計分）；綜整欄位/結構依官方表單，不臆造。",
    items: [{ linkId: "assessment-summary-skeleton", type: "display", text: "評估總表（綜整欄位依官方表單；結構骨架、不收答）" }],
  },
];

/** 全部批次的量表 spec（逐批追加；B3-1 + B3-2 + B3-3 + B3-4 + B3-5＝34 全量表）。 */
const ALL_SPECS: ScaleSpec[] = [...B3_1, ...B3_2, ...B3_3, ...B3_4, ...B3_5];

function emitQuestionnaire(s: ScaleSpec): void {
  const q = {
    resourceType: "Questionnaire",
    id: `ltcs-${s.code}`,
    meta: { profile: [AQ_PROFILE] },
    url: `${IG.canonicalBase}/Questionnaire/ltcs-${s.code}`,
    version: IG.version,
    name: s.code.replace(/-/g, "_"),
    title: s.title,
    status: IG.status, // draft
    experimental: true,
    date: igDate(),
    publisher: IG.publisher,
    description:
      `${s.title} 評估表單 canonical（結構骨架）。` +
      `值域來源＝${s.source === "public-instrument-published" ? "公開工具已發表" : "residual 待官方 26·28 表單"}；${s.sourceNote} ` +
      `護欄：僅結構性值域邊界，不含臨床判讀門檻/切點（臨床判讀＝L 級、回 Wilson／合格真人）。`,
    subjectType: ["Patient"],
    code: [{ system: AT_SYSTEM, code: s.code, display: s.title }],
    item: s.items.map((it) => ({ linkId: it.linkId, type: it.type, text: it.text })),
  };
  writeFileSync(resolve(outDir, `Questionnaire-ltcs-${s.code}.json`), JSON.stringify(q, null, 2) + "\n", "utf8");
}

function emitValueDomains(): void {
  const rows = ALL_SPECS.map((s) => ({
    code: s.code,
    assessmentSystem: AT_SYSTEM,
    questionnaire: `${IG.canonicalBase}/Questionnaire/ltcs-${s.code}`,
    valueType: s.valueType,                 // int|coded|bool|mixed|null(residual)
    scoreRange: s.scoreRange,               // {min,max} 已發表結構上下界 | null(residual)
    itemCount: s.itemCount,
    levelValueSet: null as string | null,   // coded-level 量表才有（本批 B3-1 皆 N/A）
    source: s.source,
    sourceNote: s.sourceNote,
    clinicalThresholds: "residual-L-level",  // 臨床判讀門檻一律不寫、回 Wilson
  }));
  const doc = {
    _comment:
      "評估量表值域/值型別 dispatch 表（後端 assessment-validation 擴充用，同 barthel 0–100 / cms coded 模型）。" +
      "護欄：scoreRange 僅為公開工具已發表之結構性總分上下界；臨床判讀門檻/切點一律 residual(L 級、不在此檔)。逐量表 source 標注可溯(QF-08)。",
    generatedBy: "worker-g Lane-G / Batch3 評估量表 canonical",
    generatedAt: igDate(),
    assessmentSystem: AT_SYSTEM,
    backendAlready: [
      { code: "barthel", valueType: "int", scoreRange: { min: 0, max: 100 }, source: "backend 已碼(2026-10-23)" },
      { code: "cms", valueType: "coded", levelValueSet: `${IG.canonicalBase}/ValueSet/CMSLevel`, source: "backend 已碼(2026-10-23)" },
    ],
    scales: rows,
  };
  writeFileSync(resolve(outDir, "assessment-value-domains.json"), JSON.stringify(doc, null, 2) + "\n", "utf8");
}

for (const s of ALL_SPECS) emitQuestionnaire(s);
emitValueDomains();
console.log(`[generateAssessments] emitted ${ALL_SPECS.length} Questionnaire canonical + assessment-value-domains.json (B3-1：${B3_1.map((s) => s.code).join(",")}｜B3-2：${B3_2.map((s) => s.code).join(",")}｜B3-3：${B3_3.map((s) => s.code).join(",")}｜B3-4：${B3_4.map((s) => s.code).join(",")}｜B3-5：${B3_5.map((s) => s.code).join(",")})`);
console.log(`[generateAssessments] source 標注：public=${ALL_SPECS.filter((s) => s.source === "public-instrument-published").map((s) => s.code).join(",") || "無"}；residual=${ALL_SPECS.filter((s) => s.source === "residual-pending-official").map((s) => s.code).join(",")}`);
