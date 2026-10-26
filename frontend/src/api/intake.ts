// 入案送出：方案 A，一次呼叫 BFF 聚合端點 POST /intake/case，由後端交易性串接
// 建 Patient→EpisodeOfCare→CarePlan/CareTeam→派工。契約：Lane-B 2026-10-23 定稿。
// 🔴 Gate#11 fail-closed：寫入失敗(403/503/網路/回應異常)一律拋錯，絕不退 mock、不產生假個案。
import { API_BASE } from '../config';
import { maskName, isOpaquePatientId } from './fhir';
import { isIntakeValid } from '../state/useIntakeForm';
import type { IntakeForm } from '../state/useIntakeForm';

export interface IntakeResult {
  created: boolean; // true=新建(201) / false=冪等重放(200)
  caseId: string;
  patientId: string;
  displayName: string; // 遮罩後（去敏鐵規）
}

/** 產生一次性冪等鍵（由呼叫端持有、重試沿用、成功才換）。符合契約 [A-Za-z0-9._:-]{1,200}。 */
export function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** CMS 等級顯示值 → 契約代碼：第4級→CMS-4、第1a級→CMS-1a、第1b級→CMS-1b、第1級→CMS-1。
 *  D2：支援 10 級（含 1a/1b/1）；token 允許數字後接 a/b，避免 1a/1b 被靜默丟。 */
export function cmsCode(level: string): string | undefined {
  const m = /^第(\d+[ab]?)級$/.exec(level);
  return m ? `CMS-${m[1]}` : undefined;
}

/** IntakeForm → /intake/case 契約 body（僅送契約定義欄位；選填欄空則略）。
 *  🔴 巴氏量表/身障程度刻意「不送」——改由開案後評估(Batch3)採集（非靜默丟棄，UI 標示待評估）。 */
function toIntakeBody(form: IntakeForm) {
  const rp = form.contactName.trim()
    ? {
        relatedPerson: {
          name: form.contactName.trim(),
          ...(form.contactPhone.trim() ? { phone: form.contactPhone.trim() } : {}),
          ...(form.primaryContactRelation ? { relationship: form.primaryContactRelation } : {}),
        },
      }
    : {};
  return {
    patient: {
      name: form.name,
      ...(form.gender ? { gender: form.gender } : {}),
      ...(form.birthDate ? { birthDate: form.birthDate } : {}),
      ...(form.language.trim() ? { preferredLanguage: form.language.trim() } : {}),
      ...(form.livingStatus ? { livingSituation: form.livingStatus } : {}),
    },
    episodeOfCare: {
      status: 'active',
      ...(cmsCode(form.cmsLevel) ? { cmsLevel: cmsCode(form.cmsLevel) } : {}),
      ...(form.subsystem ? { type: form.subsystem } : {}),
      ...(form.agencyType.trim() ? { serviceType: form.agencyType.trim() } : {}),
    },
    ...(form.welfare ? { coverage: { welfareStatus: form.welfare } } : {}),
    ...rp,
    ...(form.bed.trim() ? { bedAssignment: { bed: form.bed.trim() } } : {}),
  };
}

export async function submitIntake(form: IntakeForm, idempotencyKey: string): Promise<IntakeResult> {
  // 送出前純驗證把關：不完整/非法資料不送（fail-closed）。
  if (!isIntakeValid(form)) throw new Error('intake: 表單未通過驗證');
  const res = await fetch(`${API_BASE}/intake/case`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(toIntakeBody(form)),
  });
  // 403（授權/CSRF/跨租戶）、503（交易回滾）、其他非 2xx 一律拋錯、不假建案。
  if (!res.ok) throw new Error(`intake/case ${res.status}`);
  const data = (await res.json()) as { created?: unknown; caseId?: unknown; patientId?: unknown; displayName?: unknown };
  // patientId/caseId 必須是 opaque 識別碼；拒絕空白/含真名/斜線（fail-closed、防真名進 URL）。
  if (!isOpaquePatientId(data.patientId) || !isOpaquePatientId(data.caseId)) {
    throw new Error('intake/case: 回應 id 非合法識別碼');
  }
  const nameSource = typeof data.displayName === 'string' ? data.displayName : form.name;
  return {
    created: data.created !== false, // 201 新建；200 重放時後端回 created:false
    caseId: data.caseId,
    patientId: data.patientId,
    displayName: maskName(nameSource),
  };
}
