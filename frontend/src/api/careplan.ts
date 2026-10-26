// 照護計畫送出（整合 task3，對齊後端原子端點）：POST /careplan/case。
// 送「聚合輸入」（caseId/title/goals[]/tasks[{text,assigneeId}]/teamIds），由後端組 transaction Bundle
// 原子建 CarePlan+Goal+Task+CareTeam；前端不自組 Bundle、不送 client resource.id/conditional（後端只新建）。
// 🔴 mock-first＋Gate#11 fail-closed：DEV 明示 mock 模擬成功；PROD(FORCE_MOCK=false) 一律真 fetch、失敗拋錯不假成功。
//    caseId opaque 守衛＋encode 由頁層/守衛負責；carePlanId 回應以 isServerAssignedId 驗；
//    人員只送合法 roster opaque id（擋真名/非法 id 進 body）；錯誤訊息不回傳技術細節（頁層顯通用錯誤）。
// 🔑 冪等鍵（Codex R2 Major）：由「caseId＋正規化送出內容」推導——相同內容重試沿用同鍵(後端去重)，
//    內容/個案變動即換新鍵，避免不同 payload 誤用同鍵。
import { API_BASE, FORCE_MOCK } from '../config';
import { isOpaquePatientId, isServerAssignedId } from './fhir';
import { isCarePlanValid } from '../state/useCarePlanForm';
import type { CarePlanForm } from '../state/useCarePlanForm';
import { isRosterMember } from '../data/careTeamRoster';

export interface CarePlanResult {
  created: boolean;
  carePlanId: string;
}

/** 穩定序列化（鍵排序遞迴），使相同內容產生相同字串。 */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
}
/** 128-bit cyrb128（非 crypto 環境 fallback；碰撞抗性遠優於 32-bit FNV）。 */
function cyrb128(str: string): string {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0]
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

/** 內容導向冪等鍵：優先 SHA-256（256-bit 密碼學摘要），無 crypto.subtle 時退回 128-bit cyrb128。
 *  符合契約 [A-Za-z0-9._:-]{1,200}；碰撞抗性足以區分不同內容/caseId（Codex R3 Major）。 */
async function contentIdempotencyKey(body: unknown): Promise<string> {
  const data = stableStringify(body);
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (subtle) {
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(data));
    const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `cp-${hex}`;
  }
  return `cp-${cyrb128(data)}`;
}

function toBody(caseId: string, form: CarePlanForm) {
  return {
    caseId,
    title: form.title.trim(),
    goals: form.goals.map((g) => g.text.trim()).filter(Boolean),
    tasks: form.tasks
      .filter((t) => t.text.trim() && isRosterMember(t.assigneeId))
      .map((t) => ({ text: t.text.trim(), assigneeId: t.assigneeId })),
    teamIds: form.teamIds.filter(isRosterMember),
  };
}

export async function submitCarePlan(caseId: string, form: CarePlanForm): Promise<CarePlanResult> {
  if (!isOpaquePatientId(caseId)) throw new Error('careplan: 綁定個案 id 非合法識別碼');
  if (!isCarePlanValid(form)) throw new Error('careplan: 表單未通過驗證');
  const body = toBody(caseId, form);
  // mock-first：DEV 明示 mock 時模擬後端原子建立成功（不打後端）。PROD 恆 FORCE_MOCK=false → 走下方真 fetch fail-closed。
  if (FORCE_MOCK) return { created: true, carePlanId: 'cp-mock-0001' };
  const idempotencyKey = await contentIdempotencyKey(body); // 內容導向：同內容同鍵、內容變換鍵
  const res = await fetch(`${API_BASE}/careplan/case`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`careplan ${res.status}`);
  const data = (await res.json()) as { created?: unknown; carePlanId?: unknown };
  if (!isServerAssignedId(data.carePlanId)) {
    throw new Error('careplan: 回應 carePlanId 非合法識別碼');
  }
  // created 須為明確布林；缺漏/'yes'/數字等模糊值視為回應異常 → 拋錯（fail-closed）。
  if (typeof data.created !== 'boolean') {
    throw new Error('careplan: 回應 created 非布林（回應異常）');
  }
  return { created: data.created, carePlanId: data.carePlanId };
}
