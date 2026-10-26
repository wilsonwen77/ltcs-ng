// 照護計畫送出（整合 task3＋Stage4 退修）：POST /careplan/case。
// 送「聚合輸入」（caseId/title/goals[]/tasks[{text,assigneeId}]/teamIds），由後端組 transaction Bundle
// 原子建 CarePlan+Goal+Task+CareTeam；前端不自組 Bundle、不送 client resource.id/conditional（後端只新建）。
// 🔴 mock-first＋Gate#11 fail-closed：DEV 明示 mock 模擬成功；PROD(FORCE_MOCK=false) 一律真 fetch、失敗拋錯不假成功。
//    F2：回應須 created===true 才算建立成功（false/模糊值→拋錯，頁面顯失敗、不導頁）。
//    caseId opaque 守衛＋encode 由頁層/守衛負責；carePlanId 回應以 isServerAssignedId 驗；
//    人員只送合法 roster opaque id（擋真名/非法 id 進 body）；錯誤訊息不回傳技術細節（頁層顯通用錯誤）。
// ⚠️ F1：後端此端點為「非冪等」——每次 POST 都新建、不做內容去重；故前端不送 Idempotency-Key、不做去重假設。
//    ⚠️ 殘留（Stage4 delta）：!ok 不等於「後端未建立」——503/網路中斷可能發生在後端已建立之後，
//       此時重送會建立第二份。前端無法單憑 !ok 判定；重送前應由使用者確認（UX 待補），屬非冪等端點固有風險。
import { API_BASE, FORCE_MOCK } from '../config';
import { isOpaquePatientId, isServerAssignedId } from './fhir';
import { isCarePlanValid } from '../state/useCarePlanForm';
import type { CarePlanForm } from '../state/useCarePlanForm';
import { isRosterMember } from '../data/careTeamRoster';

export interface CarePlanResult {
  created: boolean;
  carePlanId: string;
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
  const res = await fetch(`${API_BASE}/careplan/case`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`careplan ${res.status}`);
  const data = (await res.json()) as { created?: unknown; carePlanId?: unknown };
  if (!isServerAssignedId(data.carePlanId)) {
    throw new Error('careplan: 回應 carePlanId 非合法識別碼');
  }
  // 🔴 F2 fail-closed：必須 created===true 才算成功；false/缺漏/'yes'/數字等一律拋錯（頁面顯失敗、不導頁）。
  if (data.created !== true) {
    throw new Error('careplan: 後端未確認建立（created 非 true）');
  }
  return { created: true, carePlanId: data.carePlanId };
}
