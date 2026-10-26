/**
 * 啟動時上游 FHIR 守門 (Lane-I landmine 防護)。
 *
 * 目的：若 FHIR_BASE_URL 誤指到「非 FHIR 伺服器」(例如本機 8080 的 member-local 會員系統)，
 * 必須在啟動時擋下，避免 BFF 把 FHIR 寫入/查詢打到他系統造成污染/誤讀。
 *
 * 判別 /metadata：
 * - 回 FHIR CapabilityStatement → 正確 FHIR server，放行。
 * - 連得到但「不是 CapabilityStatement」(非 FHIR，疑似會員系統) → 🔴 危險，startup 應 FAIL。
 * - 連不到 (逾時/拒連) → 不危險 (PoC 期間 HAPI 可能未起) → 只警告、不擋。
 */
export interface UpstreamCheck {
  ok: boolean; // 確認是 FHIR server
  reachable: boolean; // 連得到 (不論是否 FHIR)
  reason: string;
}

type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

export async function checkFhirUpstream(baseUrl: string, fetchImpl?: FetchLike): Promise<UpstreamCheck> {
  const f = (fetchImpl ?? (globalThis.fetch as unknown as FetchLike));
  const url = baseUrl.replace(/\/$/, '') + '/metadata';
  let res: { ok: boolean; status: number; text: () => Promise<string> };
  try {
    res = await f(url, { headers: { Accept: 'application/fhir+json' }, signal: AbortSignal.timeout(4000) });
  } catch (e) {
    return { ok: false, reachable: false, reason: `unreachable: ${(e as Error).name}` };
  }
  // 連得到。先要求 HTTP 2xx (Major：忽略狀態會讓 404 回 CapabilityStatement-ish 也放行)。
  if (!res.ok) {
    return { ok: false, reachable: true, reason: `/metadata HTTP ${res.status} — 非健康 FHIR server` };
  }
  let body: { resourceType?: string; fhirVersion?: string } | undefined;
  try {
    body = JSON.parse(await res.text());
  } catch {
    return { ok: false, reachable: true, reason: 'metadata 非 JSON — 疑似非 FHIR server (member-local?)' };
  }
  const isCapStmt = body?.resourceType === 'CapabilityStatement' || body?.resourceType === 'Conformance';
  // 要求 fhirVersion 存在 (真 FHIR CapabilityStatement 必帶)，降低他系統偽裝 resourceType 的風險。
  if (isCapStmt && typeof body?.fhirVersion === 'string' && body.fhirVersion !== '') {
    return { ok: true, reachable: true, reason: `FHIR CapabilityStatement (fhirVersion=${body.fhirVersion})` };
  }
  return {
    ok: false,
    reachable: true,
    reason: `/metadata 非有效 FHIR CapabilityStatement (resourceType=${String(body?.resourceType)}, fhirVersion=${String(body?.fhirVersion)}) — 誤指非 FHIR 上游 (member-local?)`,
  };
}

/**
 * 啟動斷言：連得到但非 FHIR → 丟錯拒啟動 (防污染他系統)；連不到 → 回警告字串 (不擋)；是 FHIR → 回 null。
 */
export async function assertFhirUpstream(baseUrl: string, fetchImpl?: FetchLike): Promise<string | null> {
  const check = await checkFhirUpstream(baseUrl, fetchImpl);
  if (check.reachable && !check.ok) {
    throw new Error(`[fhir-upstream] 拒絕啟動：${baseUrl} ${check.reason}`);
  }
  if (!check.reachable) {
    return `[fhir-upstream] 上游未連通 (PoC 期間 HAPI 未起可忽略)：${baseUrl} ${check.reason}`;
  }
  return null;
}
