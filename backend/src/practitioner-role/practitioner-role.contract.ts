/**
 * 人員角色／督導關係（PractitionerRole）子系統契約（M 級）。
 *
 * 用途：把一位機構人員（Practitioner）綁定為「某機構（Organization）內的某角色（長照類別）」，
 * 並可記錄其**督導**（supervisor）＝另一筆 PractitionerRole（督導本人的角色）。
 * 「照服員↔個案」的服務對應已由 CarePlan 的 CareTeam（subject=個案、participant=Practitioner）表達，
 * 本模組不重做個案對應，專注於「人員—角色—機構—督導」這條組織關係。
 *
 * 對齊既有設計 profile（docs/deid fhir-type-table.json 的 LtcsPractitionerRole）：
 *   practitioner min 1 → LtcsPractitioner；organization min 1 → LtcsOrganization；code min 1；
 *   supervisor 延伸欄位（max 1）→ Reference(LtcsPractitionerRole)。
 */
export const PRACTITIONER_ROLE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsPractitionerRole';

/** Idempotency-Key 投影到的 identifier.system（重放只落一筆）。 */
export const PRACTITIONER_ROLE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/practitioner-role-idempotency';

/** 督導延伸欄位 URL（valueReference → PractitionerRole）。對齊 profile 的 supervisor slice。 */
export const SUPERVISOR_EXTENSION_URL =
  'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-supervisor';

/** 角色碼沿用長照人員類別（照服員／居家服務督導／專業服務／照顧管理）。 */
export {
  LTC_PERSONNEL_CATEGORIES,
  LTC_PERSONNEL_CATEGORY_SYSTEM,
  type LtcPersonnelCategory,
} from '../personnel/personnel.contract';

/** POST body（便利欄位；伺服器映射為 FHIR PractitionerRole）。 */
export interface SubmitPractitionerRoleBody {
  /** 人員 Practitioner id（必填；須為本租戶既有）。 */
  practitionerId?: unknown;
  /** 所屬機構 Organization id（必填；須為本租戶既有）。 */
  organizationId?: unknown;
  /** 角色（長照類別；須為白名單之一，硬擋）。 */
  category?: unknown;
  /** 督導的 PractitionerRole id（選填；須為本租戶既有、且不得督導自己）。 */
  supervisorRoleId?: unknown;
  /** 是否在職（選填；預設 true）。 */
  active?: unknown;
}
