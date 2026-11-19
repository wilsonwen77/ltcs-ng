import { BadRequestException } from '@nestjs/common';
import {
  AD8_ITEM_RANGE,
  AD8_LINK_IDS,
  BSRS5_CORE_LINK_IDS,
  BSRS5_ITEM_RANGE,
  BSRS5_SUICIDE_LINK_ID,
  SPMSQ_ITEM_RANGE,
  SPMSQ_LINK_IDS,
} from './assessment-scales';

/**
 * CR-09 量表「逐題計分」純函式（單一真相；無副作用、可單元測）。
 *
 * 範圍（packet scoped A）：
 *  - BSRS-5：逐題＋核心總分＋官方分級帶(0-5良/6-9輕/10-14中/≥15重)＋★自殺旗標＝**完整計分**。
 *  - SPMSQ：逐題＋錯題總分(0-10)＋另存教育程度；**分級＝residual、不實作切點**。
 *  - AD8：逐題＋總分(0-8)；**分級＝residual、不實作切點**。
 *
 * 🔴 臨床安全護欄：SPMSQ/AD8 結果型別**刻意不含任何 band/severity/level 欄位**，
 *   grading.status 恆為 'pending'——系統對這兩表「不輸出任何臨床分級判讀」，證明不亂判級。
 * 🔴 輸入防呆（deny）：缺題／非整數／越界一律擲 BadRequestException(400)，杜絕髒值進計分。
 */

/** 逐題作答（linkId → 值）。由呼叫端或 QuestionnaireResponse 擷取。 */
export type ScaleAnswers = Record<string, unknown>;

/** 取一個「必填整數且落在值域」的作答，否則擲 400（缺題/非整數/越界各自明確訊息）。 */
function requireIntInRange(
  answers: ScaleAnswers,
  linkId: string,
  range: { min: number; max: number },
  label: string,
): number {
  const raw = answers[linkId];
  if (raw === undefined || raw === null) {
    throw new BadRequestException(`${label} 缺題：linkId '${linkId}' 未作答`);
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new BadRequestException(`${label} linkId '${linkId}' 非整數作答（got ${JSON.stringify(raw)}）`);
  }
  if (raw < range.min || raw > range.max) {
    throw new BadRequestException(`${label} linkId '${linkId}' 值 ${raw} 越界（允許 ${range.min}–${range.max}）`);
  }
  return raw;
}

// ───────────────────────────────────────────────────────────────────────────
// BSRS-5：完整計分（分級帶＋★旗標）
// ───────────────────────────────────────────────────────────────────────────

export type Bsrs5Band = 'good' | 'mild' | 'moderate' | 'severe';

/** BSRS-5 官方分級帶（核心 5 題總分 0–20）。單一真相，計分依此 dispatch。 */
export const BSRS5_BANDS: ReadonlyArray<{ readonly maxInclusive: number; readonly band: Bsrs5Band; readonly label: string }> = [
  { maxInclusive: 5, band: 'good', label: '身心適應狀況良好（0–5）' },
  { maxInclusive: 9, band: 'mild', label: '輕度情緒困擾（6–9）' },
  { maxInclusive: 14, band: 'moderate', label: '中度情緒困擾（10–14）' },
  { maxInclusive: Number.POSITIVE_INFINITY, band: 'severe', label: '重度情緒困擾（≥15）' },
];

/**
 * ★ 附加自殺意念題旗標門檻：衛福部「簡式健康量表（心情溫度計）」公開指引——
 * 第6題（自殺意念）單項評分 ≥2 時宜考慮轉介專業協助。此為官方公開旗標門檻（非自造切點）。
 */
export const BSRS5_SUICIDE_FLAG_MIN = 2;

export interface Bsrs5Result {
  readonly scale: 'bsrs5';
  readonly items: ReadonlyArray<{ readonly linkId: string; readonly score: number }>;
  /** 核心 5 題總分（0–20）。★附加題不計入核心總分。 */
  readonly total: number;
  readonly band: Bsrs5Band;
  readonly bandLabel: string;
  /** ★附加題分數（未作答＝null）。 */
  readonly suicideItemScore: number | null;
  /** ★旗標：附加題分數 ≥ BSRS5_SUICIDE_FLAG_MIN。 */
  readonly suicideFlag: boolean;
}

function bsrs5BandOf(total: number): { band: Bsrs5Band; label: string } {
  const hit = BSRS5_BANDS.find((b) => total <= b.maxInclusive);
  // BSRS5_BANDS 以 +Infinity 收尾，必有命中；防禦式斷言避免 strict undefined。
  if (!hit) throw new BadRequestException(`BSRS-5 分級帶查無命中（total=${total}）`);
  return { band: hit.band, label: hit.label };
}

/** BSRS-5 完整計分：核心 5 題總分＋官方分級帶＋★自殺旗標（附加題可選）。 */
export function scoreBsrs5(answers: ScaleAnswers): Bsrs5Result {
  const label = 'BSRS-5';
  const items = BSRS5_CORE_LINK_IDS.map((linkId) => ({
    linkId,
    score: requireIntInRange(answers, linkId, BSRS5_ITEM_RANGE, label),
  }));
  const total = items.reduce((sum, it) => sum + it.score, 0);
  const { band, label: bandLabel } = bsrs5BandOf(total);

  // ★附加自殺題：可選；提供時驗值域並據以判旗標。
  let suicideItemScore: number | null = null;
  const rawSuicide = answers[BSRS5_SUICIDE_LINK_ID];
  if (rawSuicide !== undefined && rawSuicide !== null) {
    suicideItemScore = requireIntInRange(answers, BSRS5_SUICIDE_LINK_ID, BSRS5_ITEM_RANGE, `${label} 附加自殺題`);
  }
  const suicideFlag = suicideItemScore !== null && suicideItemScore >= BSRS5_SUICIDE_FLAG_MIN;

  return { scale: 'bsrs5', items, total, band, bandLabel, suicideItemScore, suicideFlag };
}

// ───────────────────────────────────────────────────────────────────────────
// SPMSQ：逐題＋錯題總分（分級＝residual、不實作切點）
// ───────────────────────────────────────────────────────────────────────────

/** 🔴 分級待補標記（SPMSQ/AD8 共用型別）：系統對此表不輸出臨床分級。 */
export interface PendingGrading {
  readonly status: 'pending';
  readonly reason: string;
}

export interface SpmsqResult {
  readonly scale: 'spmsq';
  readonly items: ReadonlyArray<{ readonly linkId: string; readonly error: number }>;
  /** 錯題總分（0–10）。 */
  readonly errorTotal: number;
  /** 另存教育程度（原樣保存，**不據以判級**）；未提供＝null。 */
  readonly education: string | null;
  /** 🔴 分級待補：官方教育程度調整切點未下載＝residual、不實作。 */
  readonly grading: PendingGrading;
}

/**
 * SPMSQ 計分：10 題逐題錯誤旗標（0/1）＋錯題總分（0–10）＋另存教育程度。
 * **不實作教育程度調整切點／不輸出任何分級**（residual）。
 */
export function scoreSpmsq(answers: ScaleAnswers, education?: unknown): SpmsqResult {
  const label = 'SPMSQ';
  const items = SPMSQ_LINK_IDS.map((linkId) => ({
    linkId,
    error: requireIntInRange(answers, linkId, SPMSQ_ITEM_RANGE, label),
  }));
  const errorTotal = items.reduce((sum, it) => sum + it.error, 0);
  const educationValue =
    education === undefined || education === null ? null : String(education);
  return {
    scale: 'spmsq',
    items,
    errorTotal,
    education: educationValue,
    grading: {
      status: 'pending',
      reason: 'SPMSQ 教育程度調整切點：官方量表 PDF 未下載＝residual，本輪不實作、不判級',
    },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// AD8：逐題＋總分（分級＝residual、不實作切點）
// ───────────────────────────────────────────────────────────────────────────

export interface Ad8Result {
  readonly scale: 'ad8';
  readonly items: ReadonlyArray<{ readonly linkId: string; readonly score: number }>;
  /** 總分（0–8）。 */
  readonly total: number;
  /** 🔴 分級待補：AD8 臨床切點非 CMS 正本、須援量表原著、未下載＝residual、不實作。 */
  readonly grading: PendingGrading;
}

/** AD8 計分：8 題逐題變化旗標（0/1）＋總分（0–8）。**不輸出任何臨床分級**（residual）。 */
export function scoreAd8(answers: ScaleAnswers): Ad8Result {
  const label = 'AD8';
  const items = AD8_LINK_IDS.map((linkId) => ({
    linkId,
    score: requireIntInRange(answers, linkId, AD8_ITEM_RANGE, label),
  }));
  const total = items.reduce((sum, it) => sum + it.score, 0);
  return {
    scale: 'ad8',
    items,
    total,
    grading: {
      status: 'pending',
      reason: 'AD8 臨床切點：非 CMS 正本、須援量表原著、未下載＝residual，本輪不實作、不判級',
    },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// QuestionnaireResponse 擷取（最小 adapter：承載→計分）
// ───────────────────────────────────────────────────────────────────────────

/**
 * 從 FHIR QuestionnaireResponse 擷取「linkId → valueInteger」作答表（供計分純函式使用）。
 * 僅取每題第一個 answer 的 valueInteger；缺值者不放入（交由計分函式之缺題防呆判定）。
 */
export function answersFromQuestionnaireResponse(qr: unknown): ScaleAnswers {
  const out: ScaleAnswers = {};
  const items = (qr as { item?: unknown })?.item;
  if (!Array.isArray(items)) return out;
  for (const it of items as Array<Record<string, unknown>>) {
    const linkId = it?.linkId;
    if (typeof linkId !== 'string') continue;
    const answerArr = it?.answer;
    const first = Array.isArray(answerArr) ? (answerArr[0] as Record<string, unknown> | undefined) : undefined;
    if (first && typeof first.valueInteger === 'number') {
      out[linkId] = first.valueInteger;
    }
  }
  return out;
}
