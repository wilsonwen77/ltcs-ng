// 照顧計畫檢視 mock（FHIR 資源 shape）。🔴 人員走 Practitioner/<roster opaque id>；無真名。
// backend 好了由 api/carePlanView.ts 換接真資料。
export const CARE_PLAN_VIEW_MOCK: Record<string, unknown>[] = [
  { resourceType: 'CarePlan', status: 'active', intent: 'plan', subject: { reference: 'Patient/pat-1' }, title: '居家復能照護計畫' },
  { resourceType: 'Goal', lifecycleStatus: 'active', subject: { reference: 'Patient/pat-1' }, description: { text: '三個月內可自行進食' } },
  { resourceType: 'Goal', lifecycleStatus: 'active', subject: { reference: 'Patient/pat-1' }, description: { text: '維持下肢行動能力' } },
  { resourceType: 'Task', status: 'requested', intent: 'order', for: { reference: 'Patient/pat-1' }, owner: { reference: 'Practitioner/prac-7f3a' }, description: '每日復健運動' },
  { resourceType: 'Task', status: 'requested', intent: 'order', for: { reference: 'Patient/pat-1' }, owner: { reference: 'Practitioner/prac-4c08' }, description: '每週物理治療評估' },
  { resourceType: 'CareTeam', status: 'active', subject: { reference: 'Patient/pat-1' }, participant: [
    { member: { reference: 'Practitioner/prac-7f3a' } },
    { member: { reference: 'Practitioner/prac-22b9' } },
    { member: { reference: 'Practitioner/prac-91de' } },
  ] },
];
