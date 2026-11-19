/**
 * CR-09 評估量表「逐題」定義（Questionnaire 結構單一真相）。
 *
 * 承載方式：沿用既有通用 FhirController 之 /fhir/QuestionnaireResponse CRUD（不另建端點）；
 * 本檔只定義「題目結構（linkId／題型／選項分數值域）」與分族，計分邏輯在 assessment-scoring.ts。
 *
 * 🔴 分族鐵規矩（研究 docs/research/gov-public §3.3）：官方「照顧管理評估量表 CMS A–K」與 esis
 * 標準臨床量表(BSRS-5/SPMSQ/AD8) **不是同一套工具、不可混為一表**，故切為兩族獨立 Questionnaire：
 *  - 'esis-clinical-scale'：廠商額外掛載之標準臨床量表，逐題計分。
 *  - 'official-cms-assessment'：政府長照需要等級評估量表，本輪只建 A–K 結構骨架、**不判級**
 *    （判級＝綁長照需要等級與給付額度＝金流紅線＝residual，見 packet nonGoals）。
 *
 * 🟠 不臆造：逐題「精確官方用語/選項分數正本」部分待補（GOV-SOURCES-TRACKING §2、§5）。
 *  - BSRS-5 題幹/選項＝衛福部「簡式健康量表（心情溫度計）」公開正本，逐字收錄。
 *  - SPMSQ/AD8 逐題「官方精確中文用語」未下載正本＝題幹以公開題型主題標示並標「待官方正本覆核」；
 *    其「計分結構（值域/總分）」為公開工具已發表上下界，可建。
 */

/** 量表 Questionnaire canonical url 前綴（沿用專案 fhir.ltcs-ng.tw 命名空間）。 */
export const SCALE_QUESTIONNAIRE_BASE = 'https://fhir.ltcs-ng.tw/Questionnaire';

/** 量表分族（研究 §3.3：兩族獨立、不可混表）。 */
export type ScaleFamily = 'esis-clinical-scale' | 'official-cms-assessment';

/** 題目結構（最小集：linkId＋題型＋整數選項值域；group 不帶 value）。 */
export interface ScaleItemDef {
  readonly linkId: string;
  readonly text: string;
  readonly type: 'choice' | 'integer' | 'group';
  /** choice/integer 之合法整數選項值域（含上下界）；group 無。 */
  readonly valueRange?: { readonly min: number; readonly max: number };
}

/** 量表定義（族別＋canonical＋題目結構）。 */
export interface ScaleDef {
  readonly code: string;
  readonly family: ScaleFamily;
  readonly url: string;
  readonly title: string;
  readonly items: readonly ScaleItemDef[];
}

// ───────────────────────────────────────────────────────────────────────────
// 族一：esis 標準臨床量表（逐題計分）
// ───────────────────────────────────────────────────────────────────────────

/**
 * BSRS-5 簡式健康量表（心情溫度計）。衛福部公開正本，逐字收錄。
 * 核心 5 題＋附加★自殺題；每題 0–4（0 完全沒有／1 輕微／2 中等程度／3 厲害／4 非常厲害）。
 */
export const BSRS5_CODE = 'bsrs5';
export const BSRS5_CORE_LINK_IDS = [
  'bsrs5-1',
  'bsrs5-2',
  'bsrs5-3',
  'bsrs5-4',
  'bsrs5-5',
] as const;
/** 附加★自殺意念題（可選作答；提供時納入旗標判定，不計入核心總分）。 */
export const BSRS5_SUICIDE_LINK_ID = 'bsrs5-suicide';
export const BSRS5_ITEM_RANGE = { min: 0, max: 4 } as const;

const BSRS5_ITEMS: readonly ScaleItemDef[] = [
  { linkId: 'bsrs5-1', text: '睡眠困難，譬如難以入睡、易醒或早醒', type: 'choice', valueRange: BSRS5_ITEM_RANGE },
  { linkId: 'bsrs5-2', text: '感覺緊張不安', type: 'choice', valueRange: BSRS5_ITEM_RANGE },
  { linkId: 'bsrs5-3', text: '覺得容易苦惱或動怒', type: 'choice', valueRange: BSRS5_ITEM_RANGE },
  { linkId: 'bsrs5-4', text: '感覺憂鬱、心情低落', type: 'choice', valueRange: BSRS5_ITEM_RANGE },
  { linkId: 'bsrs5-5', text: '覺得比不上別人', type: 'choice', valueRange: BSRS5_ITEM_RANGE },
  { linkId: BSRS5_SUICIDE_LINK_ID, text: '有自殺的想法（附加題）', type: 'choice', valueRange: BSRS5_ITEM_RANGE },
];

/**
 * SPMSQ 簡易心智狀態問卷。10 題，逐題「答錯＝1／答對＝0」，錯題總分 0–10。
 * 🟠 逐題官方中文用語待正本覆核；題型主題為公開知識（時間/地點/人物/連續運算），
 * 以主題標示＋待補註，**不臆造官方逐字題幹**。教育程度另存、**不據以判級**（切點＝residual）。
 */
export const SPMSQ_CODE = 'spmsq';
export const SPMSQ_LINK_IDS = [
  'spmsq-1',
  'spmsq-2',
  'spmsq-3',
  'spmsq-4',
  'spmsq-5',
  'spmsq-6',
  'spmsq-7',
  'spmsq-8',
  'spmsq-9',
  'spmsq-10',
] as const;
/** 逐題錯誤旗標值域（0 答對 / 1 答錯）。 */
export const SPMSQ_ITEM_RANGE = { min: 0, max: 1 } as const;
const SPMSQ_TOPICS = [
  '今天日期', '星期幾', '這裡是什麼地方', '您的電話號碼', '您幾歲',
  '您的出生年月日', '現任總統是誰', '前任總統是誰', '您母親的姓', '從20連續減3',
];
const SPMSQ_ITEMS: readonly ScaleItemDef[] = SPMSQ_LINK_IDS.map((linkId, i) => ({
  linkId,
  text: `（題${i + 1}：${SPMSQ_TOPICS[i]}；官方逐字題幹待正本覆核）`,
  type: 'choice',
  valueRange: SPMSQ_ITEM_RANGE,
}));

/**
 * AD8 極早期失智症篩檢。8 題，逐題「有改變＝1／沒有＝0」，總分 0–8。
 * 🟠 逐題官方中文用語待正本覆核（非 CMS 正本、須援量表原著）；臨床切點＝residual、不實作。
 */
export const AD8_CODE = 'ad8';
export const AD8_LINK_IDS = [
  'ad8-1',
  'ad8-2',
  'ad8-3',
  'ad8-4',
  'ad8-5',
  'ad8-6',
  'ad8-7',
  'ad8-8',
] as const;
/** 逐題變化旗標值域（0 沒有改變 / 1 有改變）。 */
export const AD8_ITEM_RANGE = { min: 0, max: 1 } as const;
const AD8_ITEMS: readonly ScaleItemDef[] = AD8_LINK_IDS.map((linkId, i) => ({
  linkId,
  text: `（題${i + 1}：與過去相比是否出現認知/功能改變；官方逐字題幹待正本覆核）`,
  type: 'choice',
  valueRange: AD8_ITEM_RANGE,
}));

/** esis 族三支量表定義。 */
export const BSRS5_SCALE: ScaleDef = {
  code: BSRS5_CODE,
  family: 'esis-clinical-scale',
  url: `${SCALE_QUESTIONNAIRE_BASE}/esis-bsrs5`,
  title: 'BSRS-5 簡式健康量表（心情溫度計）',
  items: BSRS5_ITEMS,
};
export const SPMSQ_SCALE: ScaleDef = {
  code: SPMSQ_CODE,
  family: 'esis-clinical-scale',
  url: `${SCALE_QUESTIONNAIRE_BASE}/esis-spmsq`,
  title: 'SPMSQ 簡易心智狀態問卷',
  items: SPMSQ_ITEMS,
};
export const AD8_SCALE: ScaleDef = {
  code: AD8_CODE,
  family: 'esis-clinical-scale',
  url: `${SCALE_QUESTIONNAIRE_BASE}/esis-ad8`,
  title: 'AD8 極早期失智症篩檢',
  items: AD8_ITEMS,
};

/** esis 臨床量表族（逐題計分）。 */
export const ESIS_CLINICAL_SCALES: readonly ScaleDef[] = [BSRS5_SCALE, SPMSQ_SCALE, AD8_SCALE];

// ───────────────────────────────────────────────────────────────────────────
// 族二：官方 CMS 照顧管理評估量表 A–K（結構骨架，不判級）
// ───────────────────────────────────────────────────────────────────────────

/**
 * 官方「新型照顧管理評估量表 v2」(衛福部，108/5/7 公告) A–K 大題結構骨架。
 * 🔴 本輪只建「大題結構骨架」，**不含逐題選項分數、不含任何判級/等級演算法**
 *   （CMS 判級＝綁長照需要等級與給付額度＝金流紅線＝residual，見 packet nonGoals/residuals）。
 * 🟠 逐題錨點（E/F 序位選項、I 的 a/b 欄…）之官方逐字＝待 CR-PRE 正本覆核；
 *   D 大題官方正本存在，惟本批抽取未涵蓋其內容結構，標待補、不臆造。
 * 來源結構：docs/research/gov-public/GOV-SOURCES-EXTRACT-20261118.md §3.1。
 */
export const CMS_ASSESSMENT_CODE = 'cms-assessment';
const CMS_SECTION_SKELETON: ReadonlyArray<{ id: string; title: string }> = [
  { id: 'A', title: 'A 個案基本資料' },
  { id: 'B', title: 'B 主要照顧者資料' },
  { id: 'C', title: 'C 溝通能力／次要照顧者' },
  { id: 'D', title: 'D 大題（官方正本存在，內容結構本批未抽取＝待補）' },
  { id: 'E', title: 'E 日常活動功能量表（ADLs）' },
  { id: 'F', title: 'F 工具性日常活動功能量表（IADLs）' },
  { id: 'G', title: 'G 特殊及複雜照護需要' },
  { id: 'H', title: 'H 居家環境與社會參與' },
  { id: 'I', title: 'I 情緒及行為型態（BPSD，限主要照顧者回答）' },
  { id: 'J', title: 'J 主要照顧者負荷' },
  { id: 'K', title: 'K 主要照顧者工作與支持' },
];
const CMS_ITEMS: readonly ScaleItemDef[] = CMS_SECTION_SKELETON.map((s) => ({
  linkId: `cms-${s.id}`,
  text: `${s.title}（結構骨架；逐題錨點待 CR-PRE 正本覆核，本輪不判級）`,
  type: 'group',
}));

/** 官方 CMS 量表（結構骨架；無計分、無判級）。 */
export const CMS_ASSESSMENT_SCALE: ScaleDef = {
  code: CMS_ASSESSMENT_CODE,
  family: 'official-cms-assessment',
  url: `${SCALE_QUESTIONNAIRE_BASE}/official-cms-assessment`,
  title: '官方照顧管理評估量表（A–K 結構骨架）',
  items: CMS_ITEMS,
};

// ───────────────────────────────────────────────────────────────────────────
// Questionnaire 資源建構（最小 FHIR 外形）
// ───────────────────────────────────────────────────────────────────────────

/** 由 ScaleDef 建最小 FHIR Questionnaire 資源（title/url/status/item）。 */
export function buildQuestionnaire(def: ScaleDef): Record<string, unknown> {
  return {
    resourceType: 'Questionnaire',
    url: def.url,
    name: def.code,
    title: def.title,
    status: 'active',
    item: def.items.map((it) => ({
      linkId: it.linkId,
      text: it.text,
      type: it.type,
    })),
  };
}

/** 全部量表定義（兩族合集，供索引/測試）。 */
export const ALL_SCALE_DEFS: readonly ScaleDef[] = [...ESIS_CLINICAL_SCALES, CMS_ASSESSMENT_SCALE];
