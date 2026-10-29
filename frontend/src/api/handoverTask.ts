import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

export const TASK_PRIORITIES = ['routine', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export type TaskStatus = 'requested' | 'in-progress' | 'completed' | 'cancelled';
export type TaskUpdateStatus = 'in-progress' | 'completed' | 'cancelled';

export interface TaskInput {
  patientId: string;
  description: string;
  priority?: TaskPriority;
}

export interface TaskRow {
  id: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  authoredOn: string;
}

interface TaskResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  priority?: unknown;
  description?: unknown;
  authoredOn?: unknown;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `htask-${c.randomUUID()}`;
  return `htask-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`handover-task: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`handover-task: ${action} 回應無效`);
  }
}

function toRow(r: TaskResource): TaskRow | null {
  if (r?.resourceType !== 'Task' || typeof r.id !== 'string') return null;
  const status = r.status;
  return {
    id: r.id,
    description: typeof r.description === 'string' ? r.description : '',
    status: (status === 'in-progress' || status === 'completed' || status === 'cancelled' || status === 'requested')
      ? status : 'requested',
    priority: r.priority === 'urgent' ? 'urgent' : 'routine',
    authoredOn: typeof r.authoredOn === 'string' ? r.authoredOn : '',
  };
}

/** 建立一筆交班待辦（status=requested）。失敗一律丟。 */
export async function createTask(input: TaskInput): Promise<TaskRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('handover-task: 個案識別碼無效');
  if (input.description.trim() === '') throw new Error('handover-task: 待辦內容必填');
  const res = await fetch(`${API_BASE}/handover-tasks`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      description: input.description.trim(),
      ...(input.priority ? { priority: input.priority } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('handover-task: POST 回應無效');
  const row = toRow((result as { resource: TaskResource }).resource);
  if (!row) throw new Error('handover-task: 回應非 Task');
  return row;
}

/** 推進待辦狀態（完成/取消/進行中）。失敗一律丟。 */
export async function setTaskStatus(id: string, status: TaskUpdateStatus): Promise<TaskRow> {
  const res = await fetch(`${API_BASE}/handover-tasks/${encodeURIComponent(id)}/status`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ status }),
  });
  const result = await responseJson(res, 'status');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('handover-task: status 回應無效');
  const row = toRow((result as { resource: TaskResource }).resource);
  if (!row) throw new Error('handover-task: 回應非 Task');
  return row;
}

/** 列個案交班待辦（最新在前）。失敗一律丟。 */
export async function listTasks(patientId: string): Promise<TaskRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('handover-task: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/handover-tasks/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: TaskRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as TaskResource);
    if (row) rows.push(row);
  }
  return rows;
}
