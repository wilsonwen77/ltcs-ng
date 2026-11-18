/**
 * 服務紀錄／每日照護紀錄（Procedure，LtcsServiceRecord profile）子系統契約（MODULE-MATRIX 行 63，M 級）。
 *
 * 用途：機構對住民「服務執行留痕」——護理/照服員實際做了哪項照護活動。
 * 服務活動類別＝**營運型活動碼**（身體清潔/翻身/進食協助…），非政府**給付碼 A/BA/BB**
 * （給付碼屬獨立 L 級給付金流模組，見 SPEC-BASELINE v2.3）。
 * 同一活動同日可重複（翻身多次），故以 Idempotency-Key 做重放保護，非內容去重。
 */
export const SERVICE_RECORD_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsServiceRecord';

export const SERVICE_RECORD_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/service-record-idempotency';

/** 照護活動類別 CodeSystem（營運型；Procedure.code 綁定、硬擋白名單外）。 */
export const SERVICE_ACTIVITY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-service-activity';

/** 常見長照日常照護活動（白名單；未知類別硬擋）。 */
export const SERVICE_ACTIVITIES = [
  'bathing', // 身體清潔／洗澡
  'repositioning', // 翻身拍背
  'feeding', // 進食協助
  'toileting', // 如廁協助
  'medication-assist', // 服藥協助／提醒
  'vital-signs', // 生命徵象量測
  'rehab-assist', // 活動／復健協助
  'escort', // 陪同就醫／外出
  'companionship', // 陪伴
] as const;
export type ServiceActivity = (typeof SERVICE_ACTIVITIES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Procedure）。 */
export interface SubmitServiceRecordBody {
  patientId?: unknown;
  /** 活動類別：須為 SERVICE_ACTIVITIES 之一（硬擋）。 */
  activity?: unknown;
  /** 執行時間 ISO8601（選填；省略＝伺服器當下）。 */
  performedDateTime?: unknown;
  /** 執行人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 備註自由文字（選填；經 write-pipeline 去識別）。 */
  note?: unknown;
}

// =============================================================================
// CR-11+12「一案一天一張單」：Encounter(當日當案)＋EVV 四段打卡＋GPS＋17 現場紀錄 enum。
// enum 值一律照實爬：docs/research/REAL-SYSTEM-PARITY-dayCare-20261118.md §11.2/11.5/11.6/11.7。
// 英文碼＝內部穩定碼（註解＝App 實爬中文標籤）；不自創值。
// 🔴 紅線：純照護紀錄，無金額/請款/給付碼價格/支審送出。冪等用既有 common/idempotency-fingerprint。
// =============================================================================

/** 當日當案服務單 Encounter profile。 */
export const DAY_SERVICE_ENCOUNTER_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsDayServiceEncounter';

/** EVV 四段打卡時間戳 extension（掛 Encounter）。 */
export const EVV_EXTENSION_URL =
  'https://fhir.ltcs-ng.tw/StructureDefinition/evv-clock';

/** EVV 打卡 GPS 座標 extension（掛 carsignin/carsignout 時間戳）。 */
export const EVV_GEOLOCATION_EXTENSION_URL =
  'https://fhir.ltcs-ng.tw/StructureDefinition/evv-geolocation';

/**
 * EVV 時間戳可信度標記 extension（掛 Encounter，與 evv-clock 同層）。
 * 🟠 P0 誠實標記：四段打卡時間由「客戶端自述」(client-asserted)，非伺服器時鐘或裝置時鐘佐證。
 * 完整地理圍欄比對 / 裝置時鐘防偽＝未來工作（CR-11+12 殘留，標而不做）。
 */
export const EVV_ASSERTION_EXTENSION_URL =
  'https://fhir.ltcs-ng.tw/StructureDefinition/evv-time-assertion';

/** EVV 打卡時間戳與 serviceDate 不同台北曆日時的錯誤碼（M2 戊：時間綁當日）。 */
export const EVV_DATE_MISMATCH_CODE = 'LTCS-DSU-400-EVV-DATE-MISMATCH';

/** 一案一天一張單冪等鍵 system（server 衍生 sha256(tenant,patient,serviceDate)）。 */
export const DAY_SERVICE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/day-service-unit-idempotency';

/** 現場紀錄 Observation.code CodeSystem（綁定、硬擋白名單外碼）。 */
export const FIELD_RECORD_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-field-record';

/** 現場紀錄 enum 值 CodeSystem（valueCodeableConcept.coding.system）。 */
export const FIELD_RECORD_VALUE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-field-record-value';

/** 上車打卡 / 機構簽到 / 機構簽退 / 下車打卡。順序：carsignin ≤ signin ≤ signout ≤ carsignout（§11.6）。 */
export const EVV_SEGMENTS = ['carsignin', 'signin', 'signout', 'carsignout'] as const;
export type EvvSegment = (typeof EVV_SEGMENTS)[number];

// ── 17 現場紀錄 enum（§11.2/11.5/11.7 實爬）──
/** 飲食質地：普通/碎食/軟食/自備/特殊/攪食/素食。 */
export const FOOD_TEXTURE = ['plain', 'minced', 'soft', 'self-prepared', 'special', 'pureed', 'vegetarian'] as const;
/** 進餐量（午餐/點心）：幾乎沒吃/不足一半/吃一半/大部分吃完/全吃完。 */
export const MEAL_AMOUNT = ['barely', 'less-than-half', 'half', 'most', 'all'] as const;
/** 情緒：愉快/穩定/不安/生氣/沮喪/煩躁。 */
export const MOOD = ['happy', 'stable', 'uneasy', 'angry', 'depressed', 'irritable'] as const;
/** 活動參與：主動/需鼓勵協助/無法參與。 */
export const PARTICIPATION = ['active', 'needs-encouragement', 'unable'] as const;
/** 用藥：不需服藥/需人員協助/自給。 */
export const MEDICATION_NEED = ['none', 'needs-assist', 'self'] as const;
/** 如廁協助：協助/帶領提醒/自行。 */
export const TOILET_ASSIST = ['assist', 'guided-remind', 'self'] as const;
/** 如廁清潔：協助/自行。 */
export const TOILET_CLEAN = ['assist', 'self'] as const;
/** 如廁次數：零/正常一次/二次多次/腹瀉水樣便/便秘。 */
export const TOILET_FREQUENCY = ['none', 'once', 'multiple', 'diarrhea', 'constipation'] as const;
/** 如廁顏色：正常/黃/深黃/其他。 */
export const TOILET_COLOR = ['normal', 'yellow', 'dark-yellow', 'other'] as const;
/** 衛生狀況：口罩配戴/手部消毒。 */
export const HYGIENE = ['mask', 'hand-sanitize'] as const;
/** 輔具狀況：輪椅一對一/活動輔器須陪伴/不須輔器須陪伴/不須陪伴。 */
export const ASSISTIVE_DEVICE = ['wheelchair-1to1', 'mobility-aid-escort', 'no-aid-escort', 'no-escort'] as const;
/** 刷牙假牙清潔：完全協助/提醒/協助/自行/拒絕。 */
export const TOOTH_CLEAN = ['full-assist', 'remind', 'assist', 'self', 'refuse'] as const;
/** 午休：1.5hr+/1.5hr內/1hr內/30min內/沒睡。 */
export const NAP = ['over-1.5h', 'within-1.5h', 'within-1h', 'within-30m', 'none'] as const;
/** 喝水：完全協助/提醒引導/自行/特殊。 */
export const DRINK = ['full-assist', 'remind-guide', 'self', 'special'] as const;

/**
 * 現場紀錄碼 → 合法 enum 值集合（categorical）。導尿管＝3×boolean、生理測量＝quantity，另處理。
 * 鍵＝FIELD_RECORD_CODE_SYSTEM 的 Observation.code；值須在 FIELD_RECORD_VALUE_SYSTEM 的集合內。
 */
export const FIELD_RECORDS = {
  'food-texture': FOOD_TEXTURE,
  'lunch-amount': MEAL_AMOUNT,
  'snack-amount': MEAL_AMOUNT,
  mood: MOOD,
  'participation-1': PARTICIPATION,
  'participation-2': PARTICIPATION,
  medication: MEDICATION_NEED,
  'toilet-assist': TOILET_ASSIST,
  'toilet-clean': TOILET_CLEAN,
  'toilet-frequency': TOILET_FREQUENCY,
  'toilet-color': TOILET_COLOR,
  hygiene: HYGIENE,
  'assistive-device': ASSISTIVE_DEVICE,
  'tooth-clean': TOOTH_CLEAN,
  nap: NAP,
  drink: DRINK,
} as const;
export type FieldRecordCode = keyof typeof FIELD_RECORDS;

/** 導尿管護理三問（§11.5「導尿管護理 3×是否」）：各為 boolean。 */
export const CATHETER_QUESTIONS = ['tube-secured', 'site-clean', 'output-normal'] as const;
export type CatheterQuestion = (typeof CATHETER_QUESTIONS)[number];

/** 生理測量（§11.5 cardiogram）：量值型，內部碼＋UCUM 單位。 */
export const VITAL_MEASURES = {
  'blood-pressure-systolic': { unit: 'mm[Hg]' },
  'blood-pressure-diastolic': { unit: 'mm[Hg]' },
  pulse: { unit: '/min' },
  temperature: { unit: 'Cel' },
} as const;
export type VitalMeasure = keyof typeof VITAL_MEASURES;

// ── 純函式驗證器（單元可測；controller 與測試共用）──

/** 現場紀錄 enum 值是否合法：code 在 FIELD_RECORDS、value 在該碼 enum 集合。否則 false（controller→400）。 */
export function isValidFieldRecord(code: unknown, value: unknown): code is FieldRecordCode {
  if (typeof code !== 'string' || !(code in FIELD_RECORDS)) return false;
  const allowed = FIELD_RECORDS[code as FieldRecordCode] as readonly string[];
  return typeof value === 'string' && allowed.includes(value);
}

/** GPS 座標是否合法（lat -90..90、long -180..180，皆有限數）。 */
export function isValidGps(lat: unknown, long: unknown): boolean {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90
    && typeof long === 'number' && Number.isFinite(long) && long >= -180 && long <= 180;
}

/** EVV 四段時間戳（部分可缺；提供者須合法 ISO 且遞增）。 */
export interface EvvClock {
  carsignin?: unknown;
  signin?: unknown;
  signout?: unknown;
  carsignout?: unknown;
}

/**
 * 驗 EVV 四段順序與時間合法性。回 null＝合法；回字串＝錯誤原因（controller→400）。
 * 規則：提供的段須為可解析 ISO；存在的段必須依 carsignin≤signin≤signout≤carsignout 非遞減。
 * 缺段允許（可能只打部分卡），但提供的段之間順序不得顛倒。
 */
export function validateEvvOrder(evv: EvvClock): string | null {
  const times: Array<{ seg: EvvSegment; ms: number }> = [];
  for (const seg of EVV_SEGMENTS) {
    const raw = (evv as Record<string, unknown>)[seg];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== 'string') return `evv.${seg} 非字串時間`;
    const ms = Date.parse(raw);
    if (Number.isNaN(ms)) return `evv.${seg} 非合法 ISO 時間`;
    times.push({ seg, ms });
  }
  for (let i = 1; i < times.length; i++) {
    if (times[i].ms < times[i - 1].ms) {
      return `EVV 順序違規：${times[i].seg} 早於 ${times[i - 1].seg}`;
    }
  }
  return null;
}

/**
 * 台北曆日（YYYY-MM-DD）。台北為固定 UTC+8 無日光節約，故 epoch+8h 後取 UTC 日期即台北曆日。
 * 回 null＝非合法 ISO 時間（上游 validateEvvOrder 已先擋，這裡 defensive）。
 */
export function taipeiDateKey(iso: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * M2 戊：EVV 四段打卡每段時間戳的「台北曆日」必須 === serviceDate，否則拒。
 * 防跨日打卡（如 serviceDate=11-18 卻把某段時間打在 11-19）汙染一案一天單。
 * 提供的段才檢查（缺段允許）；回 null＝全部同日，否則回含錯誤碼的訊息。
 */
export function validateEvvDateMatch(evv: EvvClock, serviceDate: string): string | null {
  for (const seg of EVV_SEGMENTS) {
    const raw = (evv as Record<string, unknown>)[seg];
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const day = taipeiDateKey(raw);
    if (day !== serviceDate) {
      return `${EVV_DATE_MISMATCH_CODE}：evv.${seg} 台北曆日(${day ?? '非法'}) 與 serviceDate(${serviceDate}) 不同日`;
    }
  }
  return null;
}

/** POST body（便利欄位；伺服器映射為 Encounter＋Observation）。 */
export interface SubmitDayServiceUnitBody {
  patientId?: unknown;
  /** 服務日期（台北曆日 YYYY-MM-DD）；與 patient 構成一案一天冪等鍵。 */
  serviceDate?: unknown;
  /** EVV 四段時間戳（部分可缺）。 */
  evv?: EvvClock;
  /** carsignin/carsignout 的 GPS：{ carsignin?: {lat,long}, carsignout?: {lat,long} }。 */
  gps?: unknown;
  /** 現場紀錄：{ code: value } 逐筆 categorical enum。 */
  fieldRecords?: unknown;
  /** 導尿管三問：{ 'tube-secured': boolean, ... }。 */
  catheter?: unknown;
  /** 生理測量：{ pulse: number, temperature: number, ... }。 */
  vitals?: unknown;
  /** 執行人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 備註自由文字（選填；經 write-pipeline 去識別）。 */
  note?: unknown;
}
