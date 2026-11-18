/**
 * 意外模組 — 快捷捕捉層①＋事件編排層②（長照意外一鍵快報，M 級，生命安全域）。
 *
 * 定位（SPEC-LTCS-MASTER-v3 §3）：照服員現場手忙、戴手套、趕時間，意外黃金時間只有數十秒。
 * 本模組＝在既有紀錄之上加「一個快速統一入口＋自動後續」，**不重建資料模型**：
 *   ① 快捷捕捉層：一頁式「意外快報」→ 大按鈕選類型 → 自動蓋章 who/when/where/patient →
 *      可選身體部位(BodySite 碼＋座標)、嚴重度、照片(DocumentReference)、語音稿 → 一鍵送出。
 *   ② 事件編排層：意外→自動建內部通知 Task（僅內部，不對外送）＋升級計時器狀態機骨架＋單位看板彙整。
 *
 * 以 FHIR Observation 承載（**專屬 code 辨識，與 fall/wound/vital 不混**，不覆寫既有 fall/wound 紀錄，
 *   避免雙寫與破壞既有看板/統計契約）：patient=住民、valueString=嚴重度、component=類型/地點/座標/
 *   GPS/語音稿、bodySite=部位、derivedFrom=照片 DocumentReference、encounter=就診。
 * 病人隔離＋租戶＋Idempotency 重放＋readback。
 *
 * 🔴 紅線：本模組**不**做法定通報外送（§3③＝L 級，另案匝道）。Task 僅機構內部通知，無對外 outbox。
 */

// ── Incident Observation（① 快捷捕捉層）──
export const INCIDENT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsIncident';

export const INCIDENT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/incident-idempotency';

export const INCIDENT_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident';
export const INCIDENT_CODE = 'incident-report';

export const OBSERVATION_CATEGORY_SYSTEM =
  'http://terminology.hl7.org/CodeSystem/observation-category';

/** 意外類型 CodeSystem（component 綁定、硬擋白名單外）。 */
export const INCIDENT_TYPE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-type';

/**
 * 意外類型白名單（大圖示）。
 * fall/pressure-injury 為既有 fall/wound 域的同名事件，此處只在統一入口登記分類，
 * 深度 write-through 回 fall/wound 域屬後續增強（避免雙寫/冪等/契約破壞），列殘留。
 */
export const INCIDENT_TYPES = [
  'fall', // 跌倒
  'pressure-injury', // 壓傷
  'choking', // 嗆咳
  'wander', // 走失（安全）
  'conflict', // 衝突
  'other', // 其他
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

/** 嚴重度 4 級（無傷/輕/中/重）；valueString 承載，供快速標紅與升級判定。 */
export const INCIDENT_SEVERITIES = ['none', 'minor', 'moderate', 'severe'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

/** 發生地點 CodeSystem（component 綁定、硬擋白名單外）。 */
export const INCIDENT_LOCATION_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-location';
export const INCIDENT_LOCATIONS = [
  'bedside', // 床邊
  'bathroom', // 浴廁
  'corridor', // 走廊
  'dining', // 餐廳
  'activity-room', // 活動室
  'room', // 房間
  'outdoor', // 戶外
  'other', // 其他
] as const;
export type IncidentLocation = (typeof INCIDENT_LOCATIONS)[number];

/** 身體部位 CodeSystem（bodySite 綁定、硬擋白名單外；非肢體事件可略）。 */
export const INCIDENT_BODYSITE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-bodysite';
export const INCIDENT_BODYSITES = [
  'head', 'face', 'neck', 'chest', 'abdomen', 'back', 'sacrum', 'hip',
  'arm-left', 'arm-right', 'hand-left', 'hand-right',
  'leg-left', 'leg-right', 'foot-left', 'foot-right', 'other',
] as const;
export type IncidentBodySite = (typeof INCIDENT_BODYSITES)[number];

/** 身體圖座標 component（valueString="x,y"，皆 0..1 正規化；供身體圖驅動查詢）。 */
export const INCIDENT_BODYSITE_COORD_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-bodysite-coord';
export const INCIDENT_BODYSITE_COORD_CODE = 'bodysite-coord';

/** GPS component（valueString="lat,lng"；可選，現場定位輔助）。 */
export const INCIDENT_GPS_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-gps';
export const INCIDENT_GPS_CODE = 'gps';

/** 已採取行動 component（valueString）。 */
export const INCIDENT_ACTION_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-action';
export const INCIDENT_ACTION_CODE = 'action-taken';

/** 語音稿欄位預留 component（valueString；接 §4 語音 Phase2「確認後寫入」）。 */
export const INCIDENT_VOICE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-voice';
export const INCIDENT_VOICE_CODE = 'voice-transcript';

/** POST /incidents body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitIncidentBody {
  /** 住民（必填；未選 fail-closed）。 */
  patientId?: unknown;
  /** 意外類型：須為 INCIDENT_TYPES 之一（必填；硬擋白名單外）。 */
  incidentType?: unknown;
  /** 嚴重度：須為 INCIDENT_SEVERITIES 之一（必填；硬擋）。 */
  severity?: unknown;
  /** 發生地點：須為 INCIDENT_LOCATIONS 之一（選填；硬擋白名單外）。 */
  where?: unknown;
  /** GPS 緯度（選填，-90..90；lat+lng 須成對）。 */
  gpsLat?: unknown;
  /** GPS 經度（選填，-180..180；lat+lng 須成對）。 */
  gpsLng?: unknown;
  /** 身體部位：須為 INCIDENT_BODYSITES 之一（選填；硬擋白名單外）。 */
  bodySite?: unknown;
  /** 身體圖 X 座標（選填 0..1；x+y 須成對且需 bodySite）。 */
  bodySiteX?: unknown;
  /** 身體圖 Y 座標（選填 0..1；x+y 須成對且需 bodySite）。 */
  bodySiteY?: unknown;
  /** 發生什麼（選填；去識別）。 */
  narrative?: unknown;
  /** 已採取行動（選填；去識別）。 */
  actionTaken?: unknown;
  /** 照片存證 DocumentReference id（選填；本模組不建立 DocRef，只關聯 derivedFrom）。 */
  photoDocumentReferenceId?: unknown;
  /** 語音稿（選填；預留欄位，接語音捷徑）。 */
  voiceTranscript?: unknown;
  /** 就診 Encounter id（選填）。 */
  encounterId?: unknown;
  /** 事件時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  // ── CR-17 法規骨架欄位（法規事件單模式；提供任一即進模式、必填欄位見 controller）──
  /** 法規事件類別：須為 INCIDENT_ACCIDENT_CATEGORIES 之一（法規單模式必填；硬擋白名單外）。 */
  accidentCategory?: unknown;
  /** 法規傷害嚴重程度：須為 INCIDENT_INJURY_SEVERITIES 之一（法規單模式必填；硬擋白名單外）。 */
  injurySeverity?: unknown;
  /** 評估人員 Practitioner id（法規單模式必填）。 */
  assessorId?: unknown;
  /** 評估日期 YYYY-MM-DD（法規單模式必填）。 */
  assessmentDate?: unknown;
  /** 後續追蹤（選填；去識別）。 */
  followUp?: unknown;
  /** 追蹤日期 YYYY-MM-DD（選填）。 */
  followUpDate?: unknown;
  /** 原因分析（選填；去識別）。 */
  rootCauseAnalysis?: unknown;
  /** 檢討改善（選填；去識別）。 */
  improvement?: unknown;
  /** 機構主管簽核 Practitioner id（選填）。 */
  supervisorId?: unknown;
  /** ② 事件編排：通知角色（選填，預設 nursing；硬擋白名單外）。 */
  notifyRole?: unknown;
  /** ② 升級計時器：N 分鐘未確認可升級（選填 1..1440，預設 15）。 */
  escalateAfterMinutes?: unknown;
}

// ── CR-17 法規骨架：事件類別／傷害嚴重程度 enum（定義文字照官方 esis EmergencyAccidentReport，別自創）──

/** 法規事件類別 CodeSystem（component 綁定、硬擋白名單外）。 */
export const INCIDENT_ACCIDENT_CATEGORY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-accident-category';
export const INCIDENT_ACCIDENT_CATEGORY_VALUESET_URL =
  'https://fhir.ltcs-ng.tw/ValueSet/ltc-incident-accident-category';
/** 9 類（8＋其他）；display＝官方定義文字。 */
export const INCIDENT_ACCIDENT_CATEGORIES = [
  'medication', // 藥物相關事件
  'tube', // 管路事件
  'fall', // 跌倒事件
  'care-related', // 照顧相關事件
  'unexpected-cardiac-arrest', // 不預期心跳停止事件
  'security', // 治安事件
  'public-accident', // 公共意外事件
  'violence', // 暴力衝突傷害事件
  'other', // 其他事件（請說明）
] as const;
export type IncidentAccidentCategory = (typeof INCIDENT_ACCIDENT_CATEGORIES)[number];
export const INCIDENT_ACCIDENT_CATEGORY_DISPLAY: Record<IncidentAccidentCategory, string> = {
  medication: '藥物相關事件',
  tube: '管路事件',
  fall: '跌倒事件',
  'care-related': '照顧相關事件',
  'unexpected-cardiac-arrest': '不預期心跳停止事件',
  security: '治安事件',
  'public-accident': '公共意外事件',
  violence: '暴力衝突傷害事件',
  other: '其他事件',
};

/** 法規傷害嚴重程度 CodeSystem（6 級，含死亡/無法判定；與快捷層 severity 分離）。 */
export const INCIDENT_INJURY_SEVERITY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-injury-severity';
export const INCIDENT_INJURY_SEVERITY_VALUESET_URL =
  'https://fhir.ltcs-ng.tw/ValueSet/ltc-incident-injury-severity';
export const INCIDENT_INJURY_SEVERITIES = [
  'death', // 死亡
  'severe', // 重度
  'moderate', // 中度
  'mild', // 輕度
  'none', // 無傷害
  'undetermined', // 無法判定
] as const;
export type IncidentInjurySeverity = (typeof INCIDENT_INJURY_SEVERITIES)[number];
export const INCIDENT_INJURY_SEVERITY_DISPLAY: Record<IncidentInjurySeverity, string> = {
  death: '死亡',
  severe: '重度',
  moderate: '中度',
  mild: '輕度',
  none: '無傷害',
  undetermined: '無法判定傷害嚴重程度',
};

/** FHIR ValueSet 資源（供對照/驗證；compose.include 全碼＋官方 display）。 */
function buildValueSet(url: string, system: string, codes: readonly string[], display: Record<string, string>) {
  return {
    resourceType: 'ValueSet',
    url,
    status: 'active',
    compose: {
      include: [{ system, concept: codes.map((code) => ({ code, display: display[code] })) }],
    },
  } as const;
}
export const INCIDENT_ACCIDENT_CATEGORY_VALUESET = buildValueSet(
  INCIDENT_ACCIDENT_CATEGORY_VALUESET_URL,
  INCIDENT_ACCIDENT_CATEGORY_SYSTEM,
  INCIDENT_ACCIDENT_CATEGORIES,
  INCIDENT_ACCIDENT_CATEGORY_DISPLAY,
);
export const INCIDENT_INJURY_SEVERITY_VALUESET = buildValueSet(
  INCIDENT_INJURY_SEVERITY_VALUESET_URL,
  INCIDENT_INJURY_SEVERITY_SYSTEM,
  INCIDENT_INJURY_SEVERITIES,
  INCIDENT_INJURY_SEVERITY_DISPLAY,
);

/** 法規骨架 extension URL（分析／追蹤／簽核）。 */
export const INCIDENT_EXT_BASE = 'https://fhir.ltcs-ng.tw/StructureDefinition';
export const INCIDENT_EXT_ASSESSOR = `${INCIDENT_EXT_BASE}/ltc-incident-assessor`;
export const INCIDENT_EXT_ASSESSMENT_DATE = `${INCIDENT_EXT_BASE}/ltc-incident-assessment-date`;
export const INCIDENT_EXT_FOLLOWUP = `${INCIDENT_EXT_BASE}/ltc-incident-followup`;
export const INCIDENT_EXT_FOLLOWUP_DATE = `${INCIDENT_EXT_BASE}/ltc-incident-followup-date`;
export const INCIDENT_EXT_ROOT_CAUSE = `${INCIDENT_EXT_BASE}/ltc-incident-root-cause`;
export const INCIDENT_EXT_IMPROVEMENT = `${INCIDENT_EXT_BASE}/ltc-incident-improvement`;
export const INCIDENT_EXT_SUPERVISOR = `${INCIDENT_EXT_BASE}/ltc-incident-supervisor`;

// ── Incident 通知 Task（② 事件編排層）──
export const INCIDENT_TASK_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsIncidentTask';

export const INCIDENT_TASK_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/incident-task-idempotency';

export const INCIDENT_TASK_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-task';
export const INCIDENT_TASK_CODE = 'incident-notify';

/** 通知角色白名單（僅機構內部通知；無對外送）。 */
export const INCIDENT_NOTIFY_ROLE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-notify-role';
export const INCIDENT_NOTIFY_ROLES = ['nursing', 'supervisor'] as const;
export type IncidentNotifyRole = (typeof INCIDENT_NOTIFY_ROLES)[number];

/**
 * 升級狀態機骨架（businessStatus.text）：
 *   awaiting-ack（待確認）→ acknowledged（已確認）；逾時（period.end < now 且仍 awaiting-ack）＝可升級。
 * 🔴 升級「只是狀態」，不觸發任何對外送出（法定通報＝§3③ L 紅線，另案）。
 */
export const INCIDENT_TASK_BUSINESS_AWAITING = 'awaiting-ack';
export const INCIDENT_TASK_BUSINESS_ACK = 'acknowledged';

export const INCIDENT_ESCALATE_DEFAULT_MINUTES = 15;
export const INCIDENT_ESCALATE_MIN_MINUTES = 1;
export const INCIDENT_ESCALATE_MAX_MINUTES = 1440;
