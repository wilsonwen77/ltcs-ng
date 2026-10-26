// 入案表單狀態 + 嚴格純驗證 + 白名單草稿（依 docs/FRONTEND-INTAKE-PLAN.md）。
// 🔴 去敏/storage:A：草稿「只」存 enum 類欄位白名單；姓名與自由文字一律不落 sessionStorage。
import { useCallback, useReducer } from 'react';
import { SUBSYSTEMS } from '../types';
import type { Subsystem } from '../types';

// D2（控制中樞准）：7→10，補第1a/1b/1，對齊 backend assessment-codes.ts 的 10 個 CMSLevel 顯示（順序一致）。
export const CMS_LEVELS = ['第1a級', '第1b級', '第1級', '第2級', '第3級', '第4級', '第5級', '第6級', '第7級', '第8級'] as const;
export const DISABILITY_DEGREES = ['輕度', '中度', '重度', '極重度'] as const;
export const LIVING_STATUS = ['獨居', '與配偶同住', '與子女同住', '固定與他人同住', '機構'] as const;
export const WELFARE_TYPES = ['一般戶', '中低收入戶', '低收入戶'] as const;
export const CONTACT_RELATIONS = ['配偶', '子女', '女兒', '兒子', '媳婿', '手足', '其他親屬', '無'] as const;
export const GENDERS = ['male', 'female', 'unknown'] as const;
const SUBSYSTEM_KEYS = SUBSYSTEMS.map((s) => s.key) as Subsystem[];

export interface IntakeForm {
  subsystem: Subsystem | '';
  name: string;
  gender: 'male' | 'female' | 'unknown' | '';
  birthDate: string; // yyyy-mm-dd
  agencyType: string;
  bed: string;
  cmsLevel: string;
  barthel: string; // 0–100（開案後評估 Batch3，本期不送出）
  disabilityDegree: string; // 開案後評估 Batch3，本期不送出
  livingStatus: string;
  language: string;
  welfare: string;
  primaryContactRelation: string;
  contactName: string; // 聯絡人姓名（RelatedPerson，敏感：不落草稿）
  contactPhone: string; // 聯絡人電話（RelatedPerson，敏感：不落草稿）
}

export type IntakeErrors = Partial<Record<keyof IntakeForm, string>>;

const EMPTY: IntakeForm = {
  subsystem: '', name: '', gender: '', birthDate: '', agencyType: '', bed: '',
  cmsLevel: '', barthel: '', disabilityDegree: '', livingStatus: '', language: '',
  welfare: '', primaryContactRelation: '', contactName: '', contactPhone: '',
};

const DRAFT_KEY = 'ltcs-ng.intake.draft';
// 🔴 草稿白名單：只存「受控 enum」欄位，且值必須是「合法成員」；姓名/自由文字一律不存。
//    杜絕真名經自由文字或「姓名塞進 enum 欄位」進 sessionStorage（Codex intake R3 Major）。
const DRAFT_ALLOWED: Partial<Record<keyof IntakeForm, readonly string[]>> = {
  subsystem: SUBSYSTEM_KEYS,
  gender: GENDERS,
  cmsLevel: CMS_LEVELS,
  disabilityDegree: DISABILITY_DEGREES,
  livingStatus: LIVING_STATUS,
  welfare: WELFARE_TYPES,
  primaryContactRelation: CONTACT_RELATIONS,
};
const DRAFT_FIELDS = Object.keys(DRAFT_ALLOWED) as (keyof IntakeForm)[];

/** 只保留「白名單 enum 的合法成員或空字串」；其餘（姓名/自由文字/非法值/legacy 鍵）一律剔除。 */
function sanitizeDraft(src: Record<string, unknown>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const k of DRAFT_FIELDS) {
    const v = src[k];
    const allowed = DRAFT_ALLOWED[k] ?? [];
    if (typeof v === 'string' && (v === '' || allowed.includes(v))) safe[k] = v;
  }
  return safe;
}

const inSet = (arr: readonly string[], v: string) => v !== '' && arr.includes(v);

/** 嚴格真實日曆日（擋 2024-02-30 等被 Date 進位的無效日）。 */
function isRealIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** 嚴格純驗證：enum 白名單 + 真實日期 + 嚴格整數；回欄位→錯誤訊息。 */
export function validateIntake(f: IntakeForm): IntakeErrors {
  const e: IntakeErrors = {};
  // 2-F：訊息改回傳 i18n error-key（頁面以 t() 呈現）；下列判斷式邏輯一字不動。
  if (!inSet(SUBSYSTEM_KEYS, f.subsystem)) e.subsystem = 'errors.intake.subsystem';
  if (!f.name.trim()) e.name = 'errors.intake.name';
  if (!inSet(GENDERS, f.gender)) e.gender = 'errors.intake.gender';
  if (!f.birthDate) e.birthDate = 'errors.intake.birthDateRequired';
  else if (!isRealIsoDate(f.birthDate)) e.birthDate = 'errors.intake.dateFormat';
  else if (new Date(`${f.birthDate}T00:00:00Z`).getTime() > Date.now()) e.birthDate = 'errors.intake.birthFuture';
  if (!inSet(CMS_LEVELS, f.cmsLevel)) e.cmsLevel = 'errors.intake.cms';
  if (f.subsystem === 'livecare' && !f.bed.trim()) e.bed = 'errors.intake.bed';
  if (f.barthel !== '') {
    // 嚴格原字串：不 trim（擋 " 20 "、tab/newline 包住的值）。
    if (!/^\d{1,3}$/.test(f.barthel) || Number(f.barthel) > 100) e.barthel = 'errors.intake.barthel';
  }
  if (f.disabilityDegree !== '' && !inSet(DISABILITY_DEGREES, f.disabilityDegree)) e.disabilityDegree = 'errors.intake.disability';
  if (f.livingStatus !== '' && !inSet(LIVING_STATUS, f.livingStatus)) e.livingStatus = 'errors.intake.living';
  if (f.welfare !== '' && !inSet(WELFARE_TYPES, f.welfare)) e.welfare = 'errors.intake.welfare';
  if (f.primaryContactRelation !== '' && !inSet(CONTACT_RELATIONS, f.primaryContactRelation)) e.primaryContactRelation = 'errors.intake.relation';
  return e;
}

export function isIntakeValid(f: IntakeForm): boolean {
  return Object.keys(validateIntake(f)).length === 0;
}

function loadDraft(): IntakeForm {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return { ...EMPTY };
    const safe = sanitizeDraft(JSON.parse(raw) as Record<string, unknown>);
    // 🔴 載入即重寫：剔除 legacy 敏感鍵（如 name）與非法 enum 值，不讓舊資料殘留於 storage。
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(safe));
    } catch {
      /* ignore */
    }
    const merged = { ...EMPTY } as unknown as Record<string, string>;
    for (const k of DRAFT_FIELDS) if (k in safe) merged[k] = safe[k];
    return merged as unknown as IntakeForm;
  } catch {
    return { ...EMPTY };
  }
}

function saveDraft(f: IntakeForm): void {
  try {
    // 只寫白名單 enum 的合法成員；姓名/自由文字/非法值不入 storage。
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(sanitizeDraft(f as unknown as Record<string, unknown>)));
  } catch {
    /* 無痕/封鎖：忽略，草稿僅便利性 */
  }
}

export function clearDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

type Action = { type: 'set'; field: keyof IntakeForm; value: string } | { type: 'reset' };

function reducer(state: IntakeForm, action: Action): IntakeForm {
  switch (action.type) {
    case 'set': {
      const next = { ...state, [action.field]: action.value } as IntakeForm;
      saveDraft(next);
      return next;
    }
    case 'reset':
      clearDraft();
      return { ...EMPTY };
    default:
      return state;
  }
}

export function useIntakeForm() {
  const [form, dispatch] = useReducer(reducer, undefined, loadDraft);
  const setField = useCallback((field: keyof IntakeForm, value: string) => {
    dispatch({ type: 'set', field, value });
  }, []);
  const reset = useCallback(() => dispatch({ type: 'reset' }), []);
  const errors = validateIntake(form);
  return { form, errors, isValid: Object.keys(errors).length === 0, setField, reset };
}
