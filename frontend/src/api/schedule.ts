// Batch5 排班/派工/交班送出：POST /schedule（綁個案）。
// ⚠️ 排班後端契約未定（worker-b）；本實作建到規劃介面、fail-closed，契約定後局部對齊。
// 🔴 Gate#11 fail-closed：失敗一律拋錯不假成功；caseId/scheduleId opaque 守衛；
//    人員只送合法 roster opaque id（擋真名/非法 id）；冪等鍵內容導向(SHA-256)。
// ⚠️ 依賴：ASCII 真名當 id 需後端鎖格式(UUID)；交班自由文字去識別屬後端 ingestion（同 Observation 自由文字）。
import { API_BASE } from '../config';
import { isOpaquePatientId, isServerAssignedId } from './fhir';
import { contentIdempotencyKey } from '../lib/idempotency';
import { isScheduleValid } from '../state/useScheduleForm';
import type { ScheduleForm } from '../state/useScheduleForm';
import { isRosterMember } from '../data/careTeamRoster';

export interface ScheduleResult {
  created: boolean;
  scheduleId: string;
}

function toBody(caseId: string, form: ScheduleForm) {
  return {
    caseId,
    date: form.date,
    startTime: form.startTime,
    endTime: form.endTime,
    assigneeId: form.assigneeId,
    tasks: form.tasks
      .filter((t) => t.text.trim() && isRosterMember(t.assigneeId))
      .map((t) => ({ text: t.text.trim(), assigneeId: t.assigneeId })),
    ...(form.handover.trim() ? { handover: form.handover.trim() } : {}),
  };
}

export async function submitSchedule(caseId: string, form: ScheduleForm): Promise<ScheduleResult> {
  if (!isOpaquePatientId(caseId)) throw new Error('schedule: 綁定個案 id 非合法識別碼');
  if (!isScheduleValid(form)) throw new Error('schedule: 表單未通過驗證');
  const body = toBody(caseId, form);
  const idempotencyKey = await contentIdempotencyKey('sch', body);
  const res = await fetch(`${API_BASE}/schedule`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`schedule ${res.status}`);
  const data = (await res.json()) as { created?: unknown; scheduleId?: unknown };
  if (!isServerAssignedId(data.scheduleId)) {
    throw new Error('schedule: 回應 scheduleId 非合法識別碼');
  }
  if (typeof data.created !== 'boolean') {
    throw new Error('schedule: 回應 created 非布林（回應異常）');
  }
  return { created: data.created, scheduleId: data.scheduleId };
}
