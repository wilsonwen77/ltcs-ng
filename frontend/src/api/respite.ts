// 喘息服務紀錄（Observation/LtcsRespiteRecord）：記住民喘息服務型態（場域）＋服務時段＋長照3.0 戶外延伸旗標。
// 🔴 紅線：本層一律不碰 GA 給付碼、金額、年度額度、部分負擔——只做「服務發生」記錄骨架。
// 🔴 fail-closed：PROD(NO_FALLBACK) 失敗一律拋錯、不退 mock；DEV 後端未起時退示範資料（lastSource=mock）。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { isOpaquePatientId } from './fhir';
import { RESPITE_MOCK } from '../data/respiteMock';

const RESPITE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-respite';
const RESPITE_CODE = 'respite-service-record';
const SERVICE_SETTING_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/RespiteServiceSetting';
const OUTDOOR_EXTENSION_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-respite-outdoor-extension';

/** 喘息服務型態（場域）；對齊 Lane-G RespiteServiceSetting 的 5 個場域碼（outdoor-extension 為旗標、不列場域）。 */
export const RESPITE_SERVICE_SETTINGS = ['home', 'day-care', 'residential', 'small-scale-night', 'community-station'] as const;
export type RespiteServiceSetting = (typeof RESPITE_SERVICE_SETTINGS)[number];

export interface RespiteInput {
  patientId: string;
  setting: RespiteServiceSetting;
  start: string; // ISO8601
  end: string; // ISO8601（須晚於 start）
  outdoorExtension?: boolean; // 僅 setting==='home' 可為 true（長照3.0）
  note?: string;
}

export interface RespiteRow {
  id: string;
  setting: RespiteServiceSetting | null;
  start: string;
  end: string;
  outdoorExtension: boolean;
  note: string;
}

interface RespiteResource {
  resourceType?: unknown;
  id?: unknown;
  effectivePeriod?: { start?: unknown; end?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
  extension?: Array<{ url?: unknown; valueBoolean?: unknown }>;
  note?: Array<{ text?: unknown }>;
}

export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `resp-${c.randomUUID()}`;
  return `resp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRespite(r: RespiteResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === RESPITE_CODE_SYSTEM && c.code === RESPITE_CODE);
}

function settingOf(r: RespiteResource): RespiteServiceSetting | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === SERVICE_SETTING_SYSTEM && typeof c.code === 'string' && (RESPITE_SERVICE_SETTINGS as readonly string[]).includes(c.code)) {
        return c.code as RespiteServiceSetting;
      }
    }
  }
  return null;
}

function outdoorOf(r: RespiteResource): boolean {
  return (r.extension ?? []).some((e) => e.url === OUTDOOR_EXTENSION_URL && e.valueBoolean === true);
}

function toRow(r: RespiteResource): RespiteRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isRespite(r)) return null;
  return {
    id: r.id,
    setting: settingOf(r),
    start: typeof r.effectivePeriod?.start === 'string' ? r.effectivePeriod.start : '',
    end: typeof r.effectivePeriod?.end === 'string' ? r.effectivePeriod.end : '',
    outdoorExtension: outdoorOf(r),
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

function toRows(entries: unknown[]): RespiteRow[] {
  const rows: RespiteRow[] = [];
  for (const e of entries) {
    const row = toRow(e as RespiteResource);
    if (row) rows.push(row);
  }
  return rows;
}

function mockRows(): RespiteRow[] {
  lastSource = 'mock';
  return toRows(RESPITE_MOCK);
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`respite: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`respite: ${action} 回應無效`);
  }
}

/** 建立一筆喘息服務紀錄（後端場域白名單＋時段檢核＋戶外旗標僅居家＋病人隔離＋readback）。寫入一律 fail-closed（失敗丟）。 */
export async function createRespite(input: RespiteInput): Promise<RespiteRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('respite: 個案識別碼無效');
  if (!(RESPITE_SERVICE_SETTINGS as readonly string[]).includes(input.setting)) throw new Error('respite: 服務型態無效');
  if (Number.isNaN(Date.parse(input.start)) || Number.isNaN(Date.parse(input.end))) throw new Error('respite: 服務時段格式無效');
  if (Date.parse(input.end) <= Date.parse(input.start)) throw new Error('respite: 結束須晚於開始');
  if (input.outdoorExtension && input.setting !== 'home') throw new Error('respite: 戶外延伸僅居家喘息可標記');
  const res = await fetch(`${API_BASE}/respites`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      setting: input.setting,
      start: input.start,
      end: input.end,
      ...(input.outdoorExtension ? { outdoorExtension: true } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('respite: POST 回應無效');
  const row = toRow((result as { resource: RespiteResource }).resource);
  if (!row) throw new Error('respite: 回應非喘息 Observation');
  return row;
}

/**
 * 列個案喘息紀錄。
 * 🔴 PROD fail-closed：失敗拋錯、不退 mock；DEV 後端未起退示範資料（lastSource=mock）。
 */
export async function listRespites(patientId: string): Promise<RespiteRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('respite: 個案識別碼無效');
  if (FORCE_MOCK) return mockRows();
  try {
    const res = await fetch(`${API_BASE}/respites/active?patientId=${encodeURIComponent(patientId)}`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    });
    const body = (await responseJson(res, 'GET')) as { entries?: unknown };
    lastSource = 'live';
    return toRows(Array.isArray(body.entries) ? body.entries : []);
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed
    console.warn('[respite] 後端不可用，fallback 到示範資料：', (err as Error).message);
    return mockRows();
  }
}
