import { BadRequestException } from '@nestjs/common';

/**
 * CR-13 個案主檔深欄位（intake/Patient profile 擴充）契約。
 *
 * 來源：`docs/research/REAL-SYSTEM-PARITY-dayCare-20261118.md` §2（照管家真後台「新增個案」表單實爬 schema）。
 * 設計：擴充既有 `/intake/case` 交易聚合——Patient 深欄位用 extension、照顧者/代理人用 RelatedPerson，
 *   全部走既有原子交易＋冪等＋租戶蓋章＋去識別管線（單一寫入 choke point，不另造）。
 *
 * 🔴 紅線（本檔一律守住）：
 *   - 純個案「結構」資料，無金流/給付金額/部分負擔倍數（福利身份只存「類別碼」，不碰 1.5~2.5 倍數）。
 *   - 去識別：照顧者/代理人身分證（最敏感 PII）**不落結構化 identifier.value**（那不會被去識別管線抹除），
 *     改以 `valueString` extension 承載 → 經 write-pipeline 去識別為 [REDACTED-ID]，杜絕真人 PII 外洩。
 *   - 官方碼不臆造：原住民族 16 族碼、照顧者 22 關係碼的「正式碼值」尚未到手 → 以 vendor 命名空間承載
 *     submit 值、**不強制白名單**，並標 residual「待 CR-PRE 正本覆核」。只有「障礙程度(4)／福利身份(4)」
 *     這兩組有把握的結構分級才強制 enum 白名單（違規 400）。
 */

// ── Patient extension（vendor 命名空間；正式 StructureDefinition 待 fhir-ig CR-PRE，故不動 packages/fhir-ig） ──
export const DISABILITY_LEVEL_EXT = 'https://ltcs-ng.tw/fhir/disability-level';
export const PATIENT_WELFARE_STATUS_EXT = 'https://ltcs-ng.tw/fhir/patient-welfare-status';
export const INDIGENOUS_EXT = 'https://ltcs-ng.tw/fhir/indigenous'; // 巢狀 status(boolean)＋people(族群)
export const FACILITY_MILEAGE_EXT = 'https://ltcs-ng.tw/fhir/facility-mileage-km'; // 到機構預估里程（純營運、無金額）
export const GENOGRAM_EXT = 'https://ltcs-ng.tw/fhir/genogram'; // valueReference → DocumentReference（只存參照）
export const ECOMAP_EXT = 'https://ltcs-ng.tw/fhir/ecomap'; // valueReference → DocumentReference（只存參照）

/** HL7 R4 官方 geolocation extension（服務地址經緯度；官方 URL、非自創）。掛在 Address.extension。 */
export const GEOLOCATION_EXT = 'http://hl7.org/fhir/StructureDefinition/geolocation';

// ── RelatedPerson（照顧者/代理人）extension ──
export const CAREGIVER_ROLE_EXT = 'https://ltcs-ng.tw/fhir/caregiver-role';
/** 🔴 身分證走此 valueString extension → 經去識別管線抹為 [REDACTED-ID]（不落 identifier.value）。 */
export const CAREGIVER_NATIONAL_ID_EXT = 'https://ltcs-ng.tw/fhir/caregiver-national-id';

// ── Coding systems ──
export const DISABILITY_LEVEL_SYSTEM = 'https://ltcs-ng.tw/disability-level';
export const PATIENT_WELFARE_STATUS_SYSTEM = 'https://ltcs-ng.tw/welfare-status';
export const INDIGENOUS_PEOPLE_SYSTEM = 'https://ltcs-ng.tw/indigenous-people';
export const CAREGIVER_RELATIONSHIP_SYSTEM = 'https://ltcs-ng.tw/caregiver-relationship';
export const CAREGIVER_ROLE_SYSTEM = 'https://ltcs-ng.tw/caregiver-role';

/** 障礙程度（官方：輕度/中度/重度/極重度）＝有把握的結構分級 → 強制白名單。 */
export const DISABILITY_LEVELS = ['mild', 'moderate', 'severe', 'profound'] as const;
/** 長照福利身份（一般戶/長照中低收/社會救助低收/長照低收）＝「類別碼」強制白名單；**不含任何倍數/金額**（紅線）。 */
export const WELFARE_STATUSES = ['general', 'mid-low-income', 'low-income', 'ltc-low-income'] as const;

/** 照顧者/代理人角色碼（區分同為 RelatedPerson 的三種身分）。 */
export const CAREGIVER_ROLE = {
  primary: 'primary-caregiver',
  secondary: 'secondary-caregiver',
  agent: 'agent', // 代理人（法定代理/委任）
} as const;
export type CaregiverRole = (typeof CAREGIVER_ROLE)[keyof typeof CAREGIVER_ROLE];

/**
 * 家系圖/生態圖只收「參照」：DocumentReference/id 或 Binary/id。
 * 🔴 拒外部 URL / data: / 實體檔路徑（不建、不上傳、不外送二進位）。沿用 CR-16 電子章紅線正則。
 */
export const PROFILE_DOC_REF_RE = /^(DocumentReference|Binary)\/[A-Za-z0-9\-.]{1,64}$/;

/** 深欄位便利輸入（皆選填；由 Patient 物件剝離後映射，不污染 FHIR 資源）。 */
export interface CaseProfileFields {
  disabilityLevel?: unknown; // 障礙程度（enum 強制）
  welfareStatus?: unknown; // 長照福利身份（enum 強制；Patient 層，與 Coverage.welfareStatus 分離）
  indigenous?: unknown; // 原住民身分（boolean）
  indigenousPeople?: unknown; // 原住民族群（16 族官方碼待補、不強制）
  geolocation?: unknown; // 服務地址經緯度 { latitude, longitude }
  mileageToFacilityKm?: unknown; // 到機構預估里程（公里；純營運無金額）
  genogramRef?: unknown; // 家系圖 DocumentReference/Binary 參照
  ecomapRef?: unknown; // 生態圖 DocumentReference/Binary 參照
}

/** 照顧者/代理人便利輸入。 */
export interface CaregiverInput {
  name?: unknown; // HumanName（保留；照護聯絡人，同既有家屬先例）
  relationship?: unknown; // 關係（22 官方碼待補 → vendor 承載、不強制）
  phone?: unknown; // 電話（營運聯絡 → telecom，同既有先例）
  nationalId?: unknown; // 🔴 身分證 → valueString extension → 去識別為 [REDACTED-ID]
}

function bad(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function assertEnum(value: unknown, allowed: readonly string[], code: string, label: string): string {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    bad(code, `${label} 必須為 ${allowed.join('/')} 之一（白名單外一律拒）`);
  }
  return value as string;
}

function pushExt(out: Record<string, unknown>, ext: Record<string, unknown>): void {
  out.extension = [...(Array.isArray(out.extension) ? out.extension : []), ext];
}

/**
 * 把深欄位映射進 Patient（就地加 extension / address；便利鍵已由呼叫端剝離，不污染資源）。
 * 強制 enum（障礙程度/福利身份）違規 → 400；家系圖/生態圖非參照 → 400；經緯度/里程非法 → 400。
 */
export function applyCaseProfile(out: Record<string, unknown>, f: CaseProfileFields): void {
  if (f.disabilityLevel !== undefined && f.disabilityLevel !== '') {
    const code = assertEnum(f.disabilityLevel, DISABILITY_LEVELS, 'LTCS-INTAKE-400-DISABILITY-LEVEL', '障礙程度');
    pushExt(out, { url: DISABILITY_LEVEL_EXT, valueCoding: { system: DISABILITY_LEVEL_SYSTEM, code } });
  }
  if (f.welfareStatus !== undefined && f.welfareStatus !== '') {
    const code = assertEnum(f.welfareStatus, WELFARE_STATUSES, 'LTCS-INTAKE-400-WELFARE-STATUS', '長照福利身份');
    pushExt(out, { url: PATIENT_WELFARE_STATUS_EXT, valueCoding: { system: PATIENT_WELFARE_STATUS_SYSTEM, code } });
  }
  // 原住民：status(boolean)；people(族群)＝16 族官方碼待補，vendor 承載、不強制白名單、不臆造。
  if (f.indigenous !== undefined || (f.indigenousPeople !== undefined && f.indigenousPeople !== '')) {
    const sub: Array<Record<string, unknown>> = [];
    if (f.indigenous !== undefined) sub.push({ url: 'status', valueBoolean: f.indigenous === true });
    if (typeof f.indigenousPeople === 'string' && f.indigenousPeople !== '') {
      sub.push({ url: 'people', valueCoding: { system: INDIGENOUS_PEOPLE_SYSTEM, code: f.indigenousPeople } });
    }
    if (sub.length > 0) pushExt(out, { url: INDIGENOUS_EXT, extension: sub });
  }
  if (f.mileageToFacilityKm !== undefined && f.mileageToFacilityKm !== '') {
    const km = typeof f.mileageToFacilityKm === 'number' ? f.mileageToFacilityKm : Number(f.mileageToFacilityKm);
    if (!Number.isFinite(km) || km < 0) bad('LTCS-INTAKE-400-MILEAGE', '到機構里程須為非負數字');
    pushExt(out, { url: FACILITY_MILEAGE_EXT, valueDecimal: km });
  }
  if (f.genogramRef !== undefined && f.genogramRef !== '') {
    assertDocRef(f.genogramRef, 'LTCS-INTAKE-400-GENOGRAM-REF', '家系圖');
    pushExt(out, { url: GENOGRAM_EXT, valueReference: { reference: f.genogramRef } });
  }
  if (f.ecomapRef !== undefined && f.ecomapRef !== '') {
    assertDocRef(f.ecomapRef, 'LTCS-INTAKE-400-ECOMAP-REF', '生態圖');
    pushExt(out, { url: ECOMAP_EXT, valueReference: { reference: f.ecomapRef } });
  }
  // 服務地址經緯度 → HL7 geolocation extension，掛在既有（或新建）Address.extension。
  if (f.geolocation !== undefined && f.geolocation !== null && typeof f.geolocation === 'object') {
    const g = f.geolocation as { latitude?: unknown; longitude?: unknown };
    const lat = typeof g.latitude === 'number' ? g.latitude : Number(g.latitude);
    const lng = typeof g.longitude === 'number' ? g.longitude : Number(g.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      bad('LTCS-INTAKE-400-GEOLOCATION', '服務地址經緯度非法（緯度 -90~90、經度 -180~180）');
    }
    const geoExt = { url: GEOLOCATION_EXT, extension: [{ url: 'latitude', valueDecimal: lat }, { url: 'longitude', valueDecimal: lng }] };
    const addresses = Array.isArray(out.address) ? [...(out.address as Array<Record<string, unknown>>)] : [];
    if (addresses.length > 0) {
      const first = { ...addresses[0] };
      first.extension = [...(Array.isArray(first.extension) ? first.extension : []), geoExt];
      addresses[0] = first;
    } else {
      addresses.push({ extension: [geoExt] });
    }
    out.address = addresses;
  }
}

function assertDocRef(value: unknown, code: string, label: string): void {
  if (typeof value !== 'string' || !PROFILE_DOC_REF_RE.test(value)) {
    bad(code, `${label}只收 DocumentReference/id 或 Binary/id 參照（拒外部 URL/data:/實體檔）`);
  }
}

/**
 * 把照顧者/代理人便利輸入映射為 RelatedPerson「部分資源」（patient 參照由呼叫端補上）。
 * 姓名保留；關係 vendor 承載（22 碼待補不臆造）；電話→telecom；🔴 身分證→valueString extension（會被去識別）。
 */
export function mapCaregiver(input: CaregiverInput, role: CaregiverRole): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.name !== undefined) out.name = input.name; // HumanName 保留（照護聯絡人）
  if (typeof input.relationship === 'string' && input.relationship !== '') {
    out.relationship = [{ coding: [{ system: CAREGIVER_RELATIONSHIP_SYSTEM, code: input.relationship }], text: input.relationship }];
  } else if (input.relationship !== undefined) {
    out.relationship = input.relationship; // 已是 FHIR 結構 → 原樣
  }
  if (typeof input.phone === 'string' && input.phone !== '') {
    out.telecom = [{ system: 'phone', value: input.phone }];
  }
  const ext: Array<Record<string, unknown>> = [{ url: CAREGIVER_ROLE_EXT, valueCode: role }];
  if (typeof input.nationalId === 'string' && input.nationalId !== '') {
    ext.push({ url: CAREGIVER_NATIONAL_ID_EXT, valueString: input.nationalId }); // → 去識別 [REDACTED-ID]
  }
  out.extension = ext;
  return out;
}
