// Batch3 開案後評估表單：巴氏量表(Barthel 10 項標準計分) + CMS 失能等級 + 身障程度。
// 沿用 intake 的「純驗證 + reducer」模式；分數為受控 enum、即時驗證、自動總分。
// 評估不存草稿（單次填寫、避免殘留），且不含自由文字姓名。
import { useCallback, useMemo, useReducer } from 'react';
import { CMS_LEVELS, DISABILITY_DEGREES } from './useIntakeForm';

export { CMS_LEVELS, DISABILITY_DEGREES };

export interface BarthelItem {
  key: string;
  label: string;
  options: { value: string; label: string }[];
}

// 巴氏量表 10 項標準計分（總分 0–100）。
export const BARTHEL_ITEMS: BarthelItem[] = [
  { key: 'feeding', label: '進食', options: [o(0, '無法'), o(5, '需協助'), o(10, '自理')] },
  { key: 'bathing', label: '洗澡', options: [o(0, '需協助'), o(5, '自理')] },
  { key: 'grooming', label: '個人衛生', options: [o(0, '需協助'), o(5, '自理')] },
  { key: 'dressing', label: '穿脫衣物', options: [o(0, '無法'), o(5, '需協助'), o(10, '自理')] },
  { key: 'bowels', label: '大便控制', options: [o(0, '失禁'), o(5, '偶爾失禁'), o(10, '控制')] },
  { key: 'bladder', label: '小便控制', options: [o(0, '失禁'), o(5, '偶爾失禁'), o(10, '控制')] },
  { key: 'toilet', label: '如廁', options: [o(0, '無法'), o(5, '需協助'), o(10, '自理')] },
  { key: 'transfers', label: '移位', options: [o(0, '無法'), o(5, '大量協助'), o(10, '少量協助'), o(15, '自理')] },
  { key: 'mobility', label: '平地行走', options: [o(0, '無法'), o(5, '輪椅自理'), o(10, '需協助'), o(15, '自行')] },
  { key: 'stairs', label: '上下樓梯', options: [o(0, '無法'), o(5, '需協助'), o(10, '自理')] },
];
function o(score: number, desc: string) {
  return { value: String(score), label: `${score} ${desc}` };
}
const ALLOWED: Record<string, Set<string>> = Object.fromEntries(
  BARTHEL_ITEMS.map((it) => [it.key, new Set(it.options.map((x) => x.value))]),
);
const BARTHEL_KEYS = BARTHEL_ITEMS.map((it) => it.key);
const BARTHEL_KEY_SET = new Set(BARTHEL_KEYS); // 用 Set.has 判定，避免原型鏈(constructor/toString)誤判為合法 key

/** 只投影 10 個正式巴氏 key（擋竄改多餘欄位進送出 body）。 */
export function knownBarthel(f: AssessmentForm): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of BARTHEL_KEYS) out[k] = f.barthel[k] ?? '';
  return out;
}

export interface AssessmentForm {
  barthel: Record<string, string>; // item.key -> score(字串)
  cmsLevel: string;
  disabilityDegree: string;
}
export type AssessmentErrors = { barthel?: Record<string, string>; cmsLevel?: string; disabilityDegree?: string };

const EMPTY: AssessmentForm = {
  barthel: Object.fromEntries(BARTHEL_ITEMS.map((it) => [it.key, ''])),
  cmsLevel: '',
  disabilityDegree: '',
};

const inSet = (arr: readonly string[], v: string) => v !== '' && arr.includes(v);

/** 嚴格驗證：每項巴氏須為該項合法分數；CMS/身障須合法 enum。 */
export function validateAssessment(f: AssessmentForm): AssessmentErrors {
  const e: AssessmentErrors = {};
  // 原型安全：Object.create(null)，使 own '__proto__' 等 key 能被記錄為錯誤（對齊 careplan/schedule）。
  const b: Record<string, string> = Object.create(null);
  for (const it of BARTHEL_ITEMS) {
    const v = f.barthel[it.key] ?? '';
    if (!v || !ALLOWED[it.key].has(v)) b[it.key] = 'errors.assessment.barthelRequired';
  }
  // 拒絕未知欄位（竄改注入）：任何非 10 正式 key 一律報錯。
  // 用 Set.has（非 ALLOWED[k]）避免 constructor/toString 等原型屬性被誤認為合法。
  for (const k of Object.keys(f.barthel)) {
    if (!BARTHEL_KEY_SET.has(k)) b[k] = 'errors.assessment.barthelUnknown';
  }
  if (Object.keys(b).length) e.barthel = b;
  if (!inSet(CMS_LEVELS, f.cmsLevel)) e.cmsLevel = 'errors.assessment.cms';
  if (!inSet(DISABILITY_DEGREES, f.disabilityDegree)) e.disabilityDegree = 'errors.assessment.disability';
  return e;
}
export function isAssessmentValid(f: AssessmentForm): boolean {
  const e = validateAssessment(f);
  return !e.barthel && !e.cmsLevel && !e.disabilityDegree;
}
/** 巴氏總分（僅計合法分數）。 */
export function barthelTotal(f: AssessmentForm): number {
  return BARTHEL_ITEMS.reduce((sum, it) => {
    const v = f.barthel[it.key];
    return sum + (v && ALLOWED[it.key].has(v) ? Number(v) : 0);
  }, 0);
}

type Action = { type: 'setBarthel'; key: string; value: string } | { type: 'set'; field: 'cmsLevel' | 'disabilityDegree'; value: string } | { type: 'reset' };
function reducer(state: AssessmentForm, action: Action): AssessmentForm {
  switch (action.type) {
    case 'setBarthel':
      return { ...state, barthel: { ...state.barthel, [action.key]: action.value } };
    case 'set':
      return { ...state, [action.field]: action.value };
    case 'reset':
      return { barthel: { ...EMPTY.barthel }, cmsLevel: '', disabilityDegree: '' };
    default:
      return state;
  }
}

export function useAssessmentForm() {
  const [form, dispatch] = useReducer(reducer, EMPTY, () => ({ barthel: { ...EMPTY.barthel }, cmsLevel: '', disabilityDegree: '' }));
  const setBarthel = useCallback((key: string, value: string) => dispatch({ type: 'setBarthel', key, value }), []);
  const setField = useCallback((field: 'cmsLevel' | 'disabilityDegree', value: string) => dispatch({ type: 'set', field, value }), []);
  const reset = useCallback(() => dispatch({ type: 'reset' }), []);
  const errors = validateAssessment(form);
  const total = useMemo(() => barthelTotal(form), [form]);
  return { form, errors, isValid: isAssessmentValid(form), total, setBarthel, setField, reset };
}
