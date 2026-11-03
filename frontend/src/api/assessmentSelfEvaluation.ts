// 機構評鑑自評表（讀取骨架）：讀後端 GET /assessment-self-evaluations/active（QuestionnaireResponse）。
// 🔴 不計分、不顯示官方配分數字（紅線待官方正本）；本層只整理「服務類型×四大項×題目×答案×狀態」結構。
// 🔴 fail-closed：PROD(NO_FALLBACK) 失敗一律拋錯、不退 mock；DEV 後端未起時退示範骨架（lastSource=mock）。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { SELF_EVALUATION_MOCK } from '../data/assessmentSelfEvaluationMock';

const EXTENSION_SYSTEM = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-assessment-self-evaluation';
const QUESTIONNAIRE = 'https://fhir.ltcs-ng.tw/Questionnaire/ltcs-facility-self-evaluation';

export const SELF_EVAL_SERVICE_TYPES = ['home', 'community', 'residential'] as const;
export type SelfEvalServiceType = (typeof SELF_EVAL_SERVICE_TYPES)[number];
export const SELF_EVAL_SECTIONS = ['management', 'professional-care', 'safety-environment', 'rights'] as const;
export type SelfEvalSection = (typeof SELF_EVAL_SECTIONS)[number];
export const SELF_EVAL_STATUSES = ['in-progress', 'completed'] as const;
export type SelfEvalStatus = (typeof SELF_EVAL_STATUSES)[number];

export interface SelfEvalRow {
  id: string;
  serviceType: SelfEvalServiceType;
  section: SelfEvalSection;
  questionCode: string;
  questionText: string;
  /** 自評答案（字串/數字/布林擇一轉顯示字串）；🔴 非官方配分。 */
  answer: string;
  status: SelfEvalStatus;
}

interface QrResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  questionnaire?: unknown;
  item?: Array<{ linkId?: unknown; text?: unknown; answer?: Array<Record<string, unknown>> }>;
  extension?: Array<{ url?: unknown; extension?: Array<{ url?: unknown; valueCode?: unknown; valueString?: unknown }> }>;
}

export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

function innerValue(r: QrResource, key: string): string {
  const outer = (r.extension ?? []).find((e) => e.url === EXTENSION_SYSTEM);
  const v = (outer?.extension ?? []).find((e) => e.url === key)?.valueCode;
  return typeof v === 'string' ? v : '';
}

function answerText(node: Record<string, unknown> | undefined): string {
  if (!node) return '';
  if (typeof node.valueString === 'string') return node.valueString;
  if (typeof node.valueInteger === 'number') return String(node.valueInteger);
  if (typeof node.valueBoolean === 'boolean') return node.valueBoolean ? '是' : '否';
  return '';
}

/** QuestionnaireResponse → 顯示列；非本自評問卷/缺必要欄位者略過。 */
function toRow(r: QrResource): SelfEvalRow | null {
  if (r?.resourceType !== 'QuestionnaireResponse' || r.questionnaire !== QUESTIONNAIRE || typeof r.id !== 'string') return null;
  const serviceType = innerValue(r, 'serviceType');
  const section = innerValue(r, 'section');
  if (!(SELF_EVAL_SERVICE_TYPES as readonly string[]).includes(serviceType)) return null;
  if (!(SELF_EVAL_SECTIONS as readonly string[]).includes(section)) return null;
  const item = r.item?.[0];
  const questionCode = typeof item?.linkId === 'string' ? item.linkId : '';
  const questionText = typeof item?.text === 'string' ? item.text : '';
  if (!questionCode) return null;
  const status: SelfEvalStatus = r.status === 'completed' ? 'completed' : 'in-progress';
  return {
    id: r.id,
    serviceType: serviceType as SelfEvalServiceType,
    section: section as SelfEvalSection,
    questionCode,
    questionText,
    answer: answerText(item?.answer?.[0]),
    status,
  };
}

function toRows(entries: unknown[]): SelfEvalRow[] {
  const rows: SelfEvalRow[] = [];
  for (const e of entries) {
    const row = toRow(e as QrResource);
    if (row) rows.push(row);
  }
  return rows;
}

function mockRows(serviceType?: SelfEvalServiceType): SelfEvalRow[] {
  lastSource = 'mock';
  const all = toRows(SELF_EVALUATION_MOCK);
  return serviceType ? all.filter((r) => r.serviceType === serviceType) : all;
}

/**
 * 讀機構自評表（可依服務類型過濾）。
 * 🔴 PROD fail-closed：失敗拋錯、不退 mock；DEV 後端未起退示範骨架。
 */
export async function listSelfEvaluations(serviceType?: SelfEvalServiceType): Promise<SelfEvalRow[]> {
  if (FORCE_MOCK) return mockRows(serviceType);
  try {
    const qs = serviceType ? `?serviceType=${encodeURIComponent(serviceType)}` : '';
    const res = await fetch(`${API_BASE}/assessment-self-evaluations/active${qs}`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`self-evaluation: active ${res.status}`);
    let body: { entries?: unknown };
    try {
      body = (await res.json()) as { entries?: unknown };
    } catch {
      throw new Error('self-evaluation: active 回應無效');
    }
    lastSource = 'live';
    const rows = toRows(Array.isArray(body.entries) ? body.entries : []);
    return serviceType ? rows.filter((r) => r.serviceType === serviceType) : rows;
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed
    console.warn('[selfEvaluation] 後端不可用，fallback 到示範骨架：', (err as Error).message);
    return mockRows(serviceType);
  }
}
