// Batch4 照護計畫編輯表單：標題 + 目標(Goal) + 活動/派工(Task) + 照護團隊(CareTeam)。
// 沿用 intake/assessment 的「純驗證 + reducer」模式。人員一律以 roster opaque id 指派（不含真名）。
import { useCallback, useReducer } from 'react';
import { isRosterMember } from '../data/careTeamRoster';

export interface GoalRow {
  key: string;
  text: string;
}
export interface TaskRow {
  key: string;
  text: string;
  assigneeId: string; // roster id（opaque）
}
export interface CarePlanForm {
  title: string;
  goals: GoalRow[];
  tasks: TaskRow[];
  teamIds: string[]; // roster ids（opaque）
}

export interface CarePlanErrors {
  title?: string;
  goals?: Record<string, string>; // key -> 錯誤
  tasks?: Record<string, string>;
  team?: string;
}

let seq = 0;
const nk = () => `row-${++seq}`;

function initForm(): CarePlanForm {
  return { title: '', goals: [{ key: nk(), text: '' }], tasks: [], teamIds: [] };
}

/** 嚴格純驗證：至少一個非空目標；每個活動需非空描述且指派為合法 roster 人員；團隊成員須為合法 roster。 */
export function validateCarePlan(f: CarePlanForm): CarePlanErrors {
  const e: CarePlanErrors = {};
  // 2-F：訊息改回傳 i18n error-key；下列判斷式邏輯一字不動。
  if (!f.title.trim()) e.title = 'errors.careplan.title';
  const nonEmptyGoals = f.goals.filter((g) => g.text.trim());
  if (nonEmptyGoals.length === 0) {
    e.goals = { _: 'errors.careplan.goalsMin' };
  }
  // Object.create(null)：原型安全，避免 key='__proto__' 設到原型而被靜默吞掉。
  const tErr: Record<string, string> = Object.create(null);
  for (const t of f.tasks) {
    if (!t.text.trim()) tErr[t.key] = 'errors.careplan.taskText';
    else if (!t.assigneeId || !isRosterMember(t.assigneeId)) tErr[t.key] = 'errors.careplan.assignee';
  }
  if (Object.keys(tErr).length) e.tasks = tErr;
  // 團隊：所有成員必須為合法 roster id（擋注入真名/非法 id）。
  if (f.teamIds.some((id) => !isRosterMember(id))) e.team = 'errors.careplan.team';
  return e;
}
export function isCarePlanValid(f: CarePlanForm): boolean {
  const e = validateCarePlan(f);
  return !e.title && !e.goals && !e.tasks && !e.team;
}

type Action =
  | { type: 'setTitle'; value: string }
  | { type: 'addGoal' }
  | { type: 'removeGoal'; key: string }
  | { type: 'setGoal'; key: string; value: string }
  | { type: 'addTask' }
  | { type: 'removeTask'; key: string }
  | { type: 'setTask'; key: string; field: 'text' | 'assigneeId'; value: string }
  | { type: 'toggleTeam'; id: string }
  | { type: 'reset' };

function reducer(state: CarePlanForm, a: Action): CarePlanForm {
  switch (a.type) {
    case 'setTitle':
      return { ...state, title: a.value };
    case 'addGoal':
      return { ...state, goals: [...state.goals, { key: nk(), text: '' }] };
    case 'removeGoal':
      return { ...state, goals: state.goals.filter((g) => g.key !== a.key) };
    case 'setGoal':
      return { ...state, goals: state.goals.map((g) => (g.key === a.key ? { ...g, text: a.value } : g)) };
    case 'addTask':
      return { ...state, tasks: [...state.tasks, { key: nk(), text: '', assigneeId: '' }] };
    case 'removeTask':
      return { ...state, tasks: state.tasks.filter((t) => t.key !== a.key) };
    case 'setTask':
      return { ...state, tasks: state.tasks.map((t) => (t.key === a.key ? { ...t, [a.field]: a.value } : t)) };
    case 'toggleTeam':
      return {
        ...state,
        teamIds: state.teamIds.includes(a.id) ? state.teamIds.filter((x) => x !== a.id) : [...state.teamIds, a.id],
      };
    case 'reset':
      return initForm();
    default:
      return state;
  }
}

export function useCarePlanForm() {
  const [form, dispatch] = useReducer(reducer, undefined, initForm);
  const api = {
    setTitle: useCallback((value: string) => dispatch({ type: 'setTitle', value }), []),
    addGoal: useCallback(() => dispatch({ type: 'addGoal' }), []),
    removeGoal: useCallback((key: string) => dispatch({ type: 'removeGoal', key }), []),
    setGoal: useCallback((key: string, value: string) => dispatch({ type: 'setGoal', key, value }), []),
    addTask: useCallback(() => dispatch({ type: 'addTask' }), []),
    removeTask: useCallback((key: string) => dispatch({ type: 'removeTask', key }), []),
    setTask: useCallback((key: string, field: 'text' | 'assigneeId', value: string) => dispatch({ type: 'setTask', key, field, value }), []),
    toggleTeam: useCallback((id: string) => dispatch({ type: 'toggleTeam', id }), []),
    reset: useCallback(() => dispatch({ type: 'reset' }), []),
  };
  const errors = validateCarePlan(form);
  return { form, errors, isValid: isCarePlanValid(form), ...api };
}
