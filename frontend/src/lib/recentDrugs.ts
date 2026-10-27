import type { DrugCandidate } from '../api/medication';

/**
 * 藥品「近期查看／我的最愛」本機捷徑（SPEC §四-2 便利方法）。
 *
 * 僅存**公開藥品主檔欄位**（DrugCandidate，source=live；健保碼/藥名/劑型等），
 * 絕不存病人關聯或任何 PII；本機 localStorage、每瀏覽器自管，不外送。
 * 全程 try/catch fail-safe：讀不到/壞資料→回空陣列，絕不丟例外、不阻斷畫面。
 * 只接受 source==='live' 的候選，杜絕把 mock/非正式資料存成捷徑後回寫 FHIR。
 */
const RECENT_KEY = 'ltcs.med.recent.v1';
const FAV_KEY = 'ltcs.med.favorites.v1';
const RECENT_MAX = 8;
const FAV_MAX = 20;

function isLiveCandidate(value: unknown): value is DrugCandidate {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  const strings = ['nhiCode', 'nameZh', 'nameEn', 'form', 'dose', 'doseUnit', 'manufacturer', 'atcCode', 'atcLabel'];
  return row.source === 'live'
    && strings.every((k) => typeof row[k] === 'string')
    && (row.nhiCode as string).trim() !== ''
    && (typeof row.highAlert === 'boolean' || row.highAlert === null)
    && typeof row.controlled === 'boolean';
}

function read(key: string): DrugCandidate[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isLiveCandidate);
  } catch {
    return []; // 私密視窗/封鎖/壞資料 → fail-safe 空
  }
}

function write(key: string, list: DrugCandidate[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* 容量滿/封鎖 → 靜默略過，不阻斷畫面 */
  }
}

/** 近期查看（最新在前）。 */
export function readRecent(): DrugCandidate[] {
  return read(RECENT_KEY);
}

/** 記一筆近期查看：僅 live 候選；依健保碼去重、最新置頂、上限 RECENT_MAX。回傳更新後清單。 */
export function pushRecent(candidate: DrugCandidate): DrugCandidate[] {
  if (!isLiveCandidate(candidate)) return readRecent();
  const next = [candidate, ...readRecent().filter((c) => c.nhiCode !== candidate.nhiCode)].slice(0, RECENT_MAX);
  write(RECENT_KEY, next);
  return next;
}

/** 我的最愛。 */
export function readFavorites(): DrugCandidate[] {
  return read(FAV_KEY);
}

export function isFavorite(nhiCode: string): boolean {
  return readFavorites().some((c) => c.nhiCode === nhiCode);
}

/** 切換最愛：已在→移除；不在→加入（僅 live、上限 FAV_MAX）。回傳更新後清單。 */
export function toggleFavorite(candidate: DrugCandidate): DrugCandidate[] {
  const current = readFavorites();
  const exists = current.some((c) => c.nhiCode === candidate.nhiCode);
  let next: DrugCandidate[];
  if (exists) {
    next = current.filter((c) => c.nhiCode !== candidate.nhiCode);
  } else {
    if (!isLiveCandidate(candidate)) return current;
    next = [candidate, ...current].slice(0, FAV_MAX);
  }
  write(FAV_KEY, next);
  return next;
}
