// Batch5 排班/派工/交班表單：排班(日期/起訖/指派) + 派工(Task→roster) + 交班(note)。
// 沿用 intake/careplan 的「純驗證 + reducer」模式。人員一律以 roster opaque id 指派（不含真名）。
import { useCallback, useReducer } from 'react';
import { isRosterMember } from '../data/careTeamRoster';

export interface DispatchRow {
  key: string;
  text: string;
  assigneeId: string; // roster id（opaque）
}
export interface ScheduleForm {
  date: string; // yyyy-mm-dd
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  assigneeId: string; // 排班指派（roster id）
  tasks: DispatchRow[]; // 派工
  handover: string; // 交班備註（自由文字；敏感→不落草稿）
}

export interface ScheduleErrors {
  date?: string;
  startTime?: string;
  endTime?: string;
  assigneeId?: string;
  tasks?: Record<string, { text?: string; assignee?: string }>; // 錯誤拆內容/指派兩欄
}

let seq = 0;
const nk = () => `d-${++seq}`;
const initForm = (): ScheduleForm => ({ date: '', startTime: '', endTime: '', assigneeId: '', tasks: [], handover: '' });

function isRealIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
function parseHm(s: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

/** 嚴格純驗證：真實日期、HH:MM 且起<訖、排班指派為合法 roster、派工需描述+合法 roster。 */
export function validateSchedule(f: ScheduleForm): ScheduleErrors {
  const e: ScheduleErrors = {};
  // 2-F：訊息改回傳 i18n error-key；下列判斷式邏輯一字不動。
  if (!f.date) e.date = 'errors.schedule.dateRequired';
  else if (!isRealIsoDate(f.date)) e.date = 'errors.schedule.dateFormat';
  const start = parseHm(f.startTime);
  const end = parseHm(f.endTime);
  if (!f.startTime) e.startTime = 'errors.schedule.startRequired';
  else if (start === null) e.startTime = 'errors.schedule.timeFormat';
  if (!f.endTime) e.endTime = 'errors.schedule.endRequired';
  else if (end === null) e.endTime = 'errors.schedule.timeFormat';
  if (start !== null && end !== null && end <= start) e.endTime = 'errors.schedule.endOrder';
  if (!f.assigneeId || !isRosterMember(f.assigneeId)) e.assigneeId = 'errors.schedule.assignee';
  // 錯誤拆「內容」與「指派」兩欄，各綁各欄（Codex 退修 M2）。Object.create(null) 原型安全。
  const tErr: Record<string, { text?: string; assignee?: string }> = Object.create(null);
  for (const t of f.tasks) {
    const row: { text?: string; assignee?: string } = {};
    if (!t.text.trim()) row.text = 'errors.schedule.taskText';
    if (!t.assigneeId || !isRosterMember(t.assigneeId)) row.assignee = 'errors.schedule.assignee';
    if (row.text || row.assignee) tErr[t.key] = row;
  }
  if (Object.keys(tErr).length) e.tasks = tErr;
  return e;
}
export function isScheduleValid(f: ScheduleForm): boolean {
  const e = validateSchedule(f);
  return !e.date && !e.startTime && !e.endTime && !e.assigneeId && !e.tasks;
}

type Action =
  | { type: 'set'; field: 'date' | 'startTime' | 'endTime' | 'assigneeId' | 'handover'; value: string }
  | { type: 'addTask' }
  | { type: 'removeTask'; key: string }
  | { type: 'setTask'; key: string; field: 'text' | 'assigneeId'; value: string }
  | { type: 'reset' };

function reducer(state: ScheduleForm, a: Action): ScheduleForm {
  switch (a.type) {
    case 'set':
      return { ...state, [a.field]: a.value };
    case 'addTask':
      return { ...state, tasks: [...state.tasks, { key: nk(), text: '', assigneeId: '' }] };
    case 'removeTask':
      return { ...state, tasks: state.tasks.filter((t) => t.key !== a.key) };
    case 'setTask':
      return { ...state, tasks: state.tasks.map((t) => (t.key === a.key ? { ...t, [a.field]: a.value } : t)) };
    case 'reset':
      return initForm();
    default:
      return state;
  }
}

export function useScheduleForm() {
  const [form, dispatch] = useReducer(reducer, undefined, initForm);
  const api = {
    setField: useCallback((field: 'date' | 'startTime' | 'endTime' | 'assigneeId' | 'handover', value: string) => dispatch({ type: 'set', field, value }), []),
    addTask: useCallback(() => dispatch({ type: 'addTask' }), []),
    removeTask: useCallback((key: string) => dispatch({ type: 'removeTask', key }), []),
    setTask: useCallback((key: string, field: 'text' | 'assigneeId', value: string) => dispatch({ type: 'setTask', key, field, value }), []),
    reset: useCallback(() => dispatch({ type: 'reset' }), []),
  };
  const errors = validateSchedule(form);
  return { form, errors, isValid: isScheduleValid(form), ...api };
}
