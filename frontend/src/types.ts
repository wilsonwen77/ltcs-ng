// 領域型別（PoC 個案管理縱向切片）

export type Subsystem = 'homecare' | 'daycare' | 'livecare';

export type CaseStatus = 'active' | 'onboarded' | 'inactive';

export type Role = 'caregiver' | 'supervisor' | 'family' | 'system';

export interface Observation {
  code: string;
  display: string;
  value: string;
  effective: string; // yyyy-mm-dd
}

export interface PatientCase {
  id: string;
  subsystem: Subsystem;
  displayName: string; // 去敏顯示（姓＋○）
  gender: 'male' | 'female' | 'unknown';
  age: number | null;
  bed: string | null;
  cmsLevel: string | null; // CMS 失能等級
  status: CaseStatus;
  statusLabel: string;
  agencyType: string;
  conditions: string[];
  disabilityDegree: string | null;
  livingStatus: string | null;
  language: string | null;
  welfare: string | null;
  primaryContactRelation: string | null;
  lastAssessmentDate: string | null;
  observations: Observation[];
}

export const SUBSYSTEMS: { key: Subsystem; label: string; short: string; icon: string }[] = [
  { key: 'homecare', label: '居家服務', short: '居家', icon: '🏠' },
  { key: 'daycare', label: '日間照顧', short: '日照', icon: '☀️' },
  { key: 'livecare', label: '住宿機構', short: '住宿', icon: '🛏️' },
];

export const ROLES: { key: Role; label: string; home: string }[] = [
  { key: 'caregiver', label: '照服員', home: '今日照護 / 床邊紀錄' },
  { key: 'supervisor', label: '督導 / 主管', home: '人力與告警看板' },
  { key: 'family', label: '家屬', home: '親人照護近況' },
  { key: 'system', label: '系統管理', home: '租戶與稽核' },
];
