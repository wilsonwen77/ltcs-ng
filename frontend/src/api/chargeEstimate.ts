// 四包錢計價試算 API：接後端 POST /billing/estimate（輸入 CMS 失能等級／戶別／服務碼×次數 →
//   回額度/各碼金額/部分負擔自付/剩餘額度/超額自費）。命名沿用專案金流顯示頁慣例（chargeReference/chargeItem）。
// 🔴 純試算、非正式申報：本頁不送件、不扣額度、不寫入任何 FHIR 資源；僅唯讀 POST 取「試算結果」。
//    官方值待逐格核對；本地試算採『照顧及專業服務（第1包）』CMS 月額度模型，非官方認定金額。
// 🔴 fail-closed：PROD(NO_FALLBACK) 後端失敗一律拋錯、不退本地；DEV 後端未起時退本地試算（lastSource=mock）。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import {
  getOfficialRates,
  listChargeCodes,
  type OfficialRates,
} from './chargeReference';

/** 戶別三類（對應附表五身分三類）。 */
export type HouseholdType = 'general' | 'middle-low' | 'low';
export const HOUSEHOLD_TYPES: HouseholdType[] = ['general', 'middle-low', 'low'];

/** 單筆服務：給付碼＋次數。 */
export interface EstimateItem {
  code: string;
  quantity: number;
}

export interface EstimateInput {
  /** CMS 失能等級 2–8（第1包每月額度依此決定）。 */
  cmsLevel: number;
  householdType: HouseholdType;
  items: EstimateItem[];
  /** 原住民族地區及離島價（勾選改用離島單價）。 */
  remoteIsland?: boolean;
}

/** 試算明細一列。unitPrice/subtotal 為 null＝該碼單價待官方逐格核對（不臆造、不計入）。 */
export interface EstimateLine {
  code: string;
  quantity: number;
  unitPrice: number | null;
  subtotal: number | null;
  pending: boolean;
}

export interface BillingEstimate {
  source: string;
  effectiveFrom: string;
  cmsLevel: number;
  householdType: HouseholdType;
  /** 第1包 CMS 每月額度；查無等級→null。 */
  monthlyQuota: number | null;
  /** 部分負擔比率（依戶別取附表五照顧及專業服務三類）。 */
  copayRatio: number | null;
  lines: EstimateLine[];
  /** 本月用量＝各非待核對碼小計合計。 */
  usedAmount: number;
  withinQuotaAmount: number;
  overQuotaAmount: number;
  /** 額度內部分負擔自付＝withinQuota × copayRatio（四捨五入）。 */
  copayAmount: number;
  /** 額度內政府補助＝withinQuota − copayAmount。 */
  govSubsidy: number;
  /** 超額自費＝超過額度部分 100% 自付。 */
  overQuotaSelfPay: number;
  /** 民眾自付合計＝copayAmount ＋ overQuotaSelfPay。 */
  totalSelfPay: number;
  /** 剩餘額度＝max(0, quota − usedAmount)；quota 未知→null。 */
  remainingQuota: number | null;
  /** 有任一碼單價待官方逐格核對（結果僅供參考、未完整計入）。 */
  hasPending: boolean;
}

/** 來源旗標：頁層據此顯示「本地試算（後端未連線）」標記。 */
export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

/** 戶別→附表五照顧及專業服務部分負擔三類（低收type1 / 中低收type2 / 一般type3）。 */
function copayForHousehold(rates: OfficialRates, household: HouseholdType): number | null {
  const triple = rates.copayRatio.careAndProfessional;
  if (household === 'low') return triple.type1;
  if (household === 'middle-low') return triple.type2;
  return triple.type3;
}

/**
 * 純函式試算（供頁層與測試重用，無副作用）。
 * 🔴 模型：第1包『照顧及專業服務』CMS 月額度——額度內民眾自付 copayRatio、政府補助其餘；超額 100% 自費。
 *    待核對碼（priceByCode 無值）不計入、標 pending；金額一律整數（四捨五入）。
 */
export function computeEstimate(
  input: EstimateInput,
  rates: OfficialRates,
  priceByCode: Map<string, number>,
): BillingEstimate {
  const monthlyQuota = rates.cmsMonthlyQuota[String(input.cmsLevel)] ?? null;
  const copayRatio = copayForHousehold(rates, input.householdType);

  const lines: EstimateLine[] = input.items.map((it) => {
    const price = priceByCode.get(it.code);
    const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? Math.floor(it.quantity) : 0;
    if (typeof price !== 'number') {
      return { code: it.code, quantity: qty, unitPrice: null, subtotal: null, pending: true };
    }
    return { code: it.code, quantity: qty, unitPrice: price, subtotal: price * qty, pending: false };
  });

  const usedAmount = lines.reduce((sum, l) => sum + (l.subtotal ?? 0), 0);
  const quota = monthlyQuota ?? 0;
  const withinQuotaAmount = Math.min(usedAmount, quota);
  const overQuotaAmount = Math.max(0, usedAmount - quota);
  const ratio = copayRatio ?? 0;
  const copayAmount = Math.round(withinQuotaAmount * ratio);
  const govSubsidy = withinQuotaAmount - copayAmount;
  const overQuotaSelfPay = overQuotaAmount;
  const totalSelfPay = copayAmount + overQuotaSelfPay;
  const remainingQuota = monthlyQuota === null ? null : Math.max(0, monthlyQuota - usedAmount);

  return {
    source: rates.source,
    effectiveFrom: rates.effectiveFrom,
    cmsLevel: input.cmsLevel,
    householdType: input.householdType,
    monthlyQuota,
    copayRatio,
    lines,
    usedAmount,
    withinQuotaAmount,
    overQuotaAmount,
    copayAmount,
    govSubsidy,
    overQuotaSelfPay,
    totalSelfPay,
    remainingQuota,
    hasPending: lines.some((l) => l.pending),
  };
}

/** 本地試算（DEV 後端未起或 FORCE_MOCK）：取費率＋碼表（各自 mock-first）後純函式計算。 */
async function localEstimate(input: EstimateInput): Promise<BillingEstimate> {
  const [rates, codes] = await Promise.all([getOfficialRates(), listChargeCodes()]);
  lastSource = 'mock';
  const priceByCode = new Map<string, number>();
  for (const r of codes.entries) {
    priceByCode.set(r.code, input.remoteIsland ? r.remoteIslandPrice : r.unitPrice);
  }
  return computeEstimate(input, rates, priceByCode);
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 防禦式解析後端回應；缺核心金額欄位（usedAmount/totalSelfPay 皆非數字）→ 視為無效、拋錯。 */
function parseEstimate(body: unknown, input: EstimateInput): BillingEstimate {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.usedAmount !== 'number' && typeof b.totalSelfPay !== 'number') {
    throw new Error('billing/estimate 回應無效（缺金額欄位）');
  }
  const rawLines = Array.isArray(b.lines) ? b.lines : [];
  const lines: EstimateLine[] = rawLines.map((l) => {
    const o = (l ?? {}) as Record<string, unknown>;
    const unitPrice = numOrNull(o.unitPrice);
    const subtotal = numOrNull(o.subtotal);
    return {
      code: typeof o.code === 'string' ? o.code : '',
      quantity: num(o.quantity),
      unitPrice,
      subtotal,
      pending: o.pending === true || unitPrice === null,
    };
  });
  return {
    source: typeof b.source === 'string' ? b.source : '',
    effectiveFrom: typeof b.effectiveFrom === 'string' ? b.effectiveFrom : '',
    cmsLevel: num(b.cmsLevel) || input.cmsLevel,
    householdType: (b.householdType as HouseholdType) || input.householdType,
    monthlyQuota: numOrNull(b.monthlyQuota),
    copayRatio: numOrNull(b.copayRatio),
    lines,
    usedAmount: num(b.usedAmount),
    withinQuotaAmount: num(b.withinQuotaAmount),
    overQuotaAmount: num(b.overQuotaAmount),
    copayAmount: num(b.copayAmount),
    govSubsidy: num(b.govSubsidy),
    overQuotaSelfPay: num(b.overQuotaSelfPay),
    totalSelfPay: num(b.totalSelfPay),
    remainingQuota: numOrNull(b.remainingQuota),
    hasPending: lines.some((l) => l.pending),
  };
}

/** 試算四包錢（唯讀 POST）：live 走後端，失敗依環境 fail-closed 或退本地試算。 */
export async function estimateBilling(input: EstimateInput): Promise<BillingEstimate> {
  if (FORCE_MOCK) return localEstimate(input);
  try {
    const res = await fetch(`${API_BASE}/billing/estimate`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error(`billing/estimate ${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error('billing/estimate 回應無效');
    }
    lastSource = 'live';
    return parseEstimate(body, input);
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed：不靜默退本地
    console.warn('[chargeEstimate] 後端不可用，退本地試算：', (err as Error).message);
    return localEstimate(input);
  }
}
