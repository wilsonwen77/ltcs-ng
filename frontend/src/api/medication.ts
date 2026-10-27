import { API_BASE } from '../config';

export interface DrugCandidate {
  source: 'live' | 'mock';
  nhiCode: string;
  nameZh: string;
  nameEn: string;
  form: string;
  dose: string;
  doseUnit: string;
  manufacturer: string;
  atcCode: string;
  atcLabel: string;
  /** null = 尚未由可信來源判定。 */
  highAlert: boolean | null;
  controlled: boolean;
}

export interface Drug extends DrugCandidate {
  ingredient: string;
  licenseNo: string;
  indication: string;
  dosage: string;
  monographPdfUrl: string | null;
  cartonPdfUrl: string | null;
  appearanceImageUrl: string | null;
}

export interface DrugBinding {
  coding: { system: string; code: string; display: string }[];
  doseUnit?: string;
}

export const NHI_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode';
export const ATC_SYSTEM = 'http://www.whocc.no/atc';
export let lastSource: 'live' | 'mock' = 'live';

function liveCandidate(value: unknown): DrugCandidate {
  if (!value || typeof value !== 'object') throw new Error('medication: 回應格式不合法');
  const row = value as Record<string, unknown>;
  const strings = ['nhiCode', 'nameZh', 'nameEn', 'form', 'dose', 'doseUnit', 'manufacturer', 'atcCode', 'atcLabel'] as const;
  if (strings.some((key) => typeof row[key] !== 'string')
    || (typeof row.highAlert !== 'boolean' && row.highAlert !== null)
    || typeof row.controlled !== 'boolean') {
    throw new Error('medication: 回應格式不合法');
  }
  if (!(row.nhiCode as string).trim() || !(row.nameZh as string).trim()) throw new Error('medication: 回應格式不合法');
  return {
    source: 'live',
    nhiCode: row.nhiCode as string,
    nameZh: row.nameZh as string,
    nameEn: row.nameEn as string,
    form: row.form as string,
    dose: row.dose as string,
    doseUnit: row.doseUnit as string,
    manufacturer: row.manufacturer as string,
    atcCode: row.atcCode as string,
    atcLabel: row.atcLabel as string,
    highAlert: row.highAlert as boolean | null,
    controlled: row.controlled as boolean,
  };
}

export async function searchDrugs(query: string, limit = 10): Promise<DrugCandidate[]> {
  const q = query.trim();
  if (!q) return [];
  const cap = Math.max(1, Math.min(Math.trunc(limit) || 10, 10));
  const params = new URLSearchParams({ q, limit: String(cap) });
  const res = await fetch(`${API_BASE}/medication/search?${params}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`medication search ${res.status}`);
  const body = await res.json() as unknown;
  if (!Array.isArray(body)) throw new Error('medication: 回應格式不合法');
  const rows = body.map(liveCandidate);
  lastSource = 'live';
  return rows;
}

export async function getDrug(nhiCode: string): Promise<Drug | null> {
  const code = nhiCode.trim();
  if (!code) return null;
  const res = await fetch(`${API_BASE}/medication/${encodeURIComponent(code)}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`medication detail ${res.status}`);
  const body = await res.json() as Record<string, unknown>;
  const base = liveCandidate(body);
  const nullable = (key: string): string | null => body[key] === null ? null : typeof body[key] === 'string' ? body[key] as string : null;
  return {
    ...base,
    ingredient: typeof body.ingredient === 'string' ? body.ingredient : '',
    licenseNo: typeof body.licenseNo === 'string' ? body.licenseNo : '',
    indication: typeof body.indication === 'string' ? body.indication : '',
    dosage: typeof body.dosage === 'string' ? body.dosage : '',
    monographPdfUrl: nullable('monographPdfUrl'),
    cartonPdfUrl: nullable('cartonPdfUrl'),
    appearanceImageUrl: nullable('appearanceImageUrl'),
  };
}

/** 只有經正式後端驗證並標為 live 的候選可寫入 FHIR。 */
export function toBinding(drug: DrugCandidate): DrugBinding {
  if (drug.source !== 'live') throw new Error('medication: mock／非正式資料來源不得寫入正式 FHIR');
  if (!drug.nhiCode.trim()) throw new Error('medication: 無健保碼，不可綁定');
  const coding = [{ system: NHI_SYSTEM, code: drug.nhiCode, display: drug.nameZh }];
  if (drug.atcCode) coding.push({ system: ATC_SYSTEM, code: drug.atcCode, display: drug.atcLabel || drug.atcCode });
  return { coding, ...(drug.doseUnit ? { doseUnit: drug.doseUnit } : {}) };
}
