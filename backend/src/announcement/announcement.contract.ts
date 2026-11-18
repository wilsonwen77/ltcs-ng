/**
 * 公告/訊息管理（Announcement）子系統契約（長照機構內部公告：系統公告／機構公告）。
 *
 * 以標準 FHIR Communication 承載（LtcsAnnouncement profile）：
 *   category        = 公告類型（system 系統公告 / institution 機構公告）
 *   topic.text      = 標題（必填；經 write-pipeline 去識別）
 *   payload[].contentString = 內容（必填；經 write-pipeline 去識別）
 *   sent            = 發布時間（發布時記錄）
 *   extension[audience]     = 目標對象（機構／角色）
 *   status          = 生命週期（草稿／已發布／下架）
 * 租戶隔離＋內容指紋冪等＋readback。鏡像既有 complaint（狀態機）＋device（content-fingerprint）範式，不覆寫既有契約。
 *
 * 🔴 租戶模型（跨租戶唯讀的落地方式；不改共享 tenant-authz）：
 *   機構公告（institution）＝以呼叫者租戶蓋章，限本租戶讀寫（標準 enforce(ctx.tenant)）。
 *   系統公告（system）＝以保留租戶碼 ANNOUNCEMENT_SYSTEM_TENANT 蓋章（由系統租戶 token 建立，
 *     走標準寫入 pipeline 自然蓋章，零寫入旁路），跨租戶【唯讀】：
 *     各租戶列表對系統部分呼叫 enforce(bundle, ANNOUNCEMENT_SYSTEM_TENANT)——完整複用 fail-closed
 *     逐物件授權，僅把比對租戶換成保留碼，非自訂旁路。機構租戶對系統公告做寫入（updateStatus）時
 *     enforce(ctx.tenant) 會因標籤為保留碼而丟 CROSS_TENANT 403 ＝ 系統公告對機構唯讀的強制保證。
 *     非系統租戶不得建立系統公告（category=system 須 ctx.tenant===保留碼）。
 *
 * 狀態機（Communication.status 皆 FHIR-valid；中文語意對照，沿用 complaint「用 FHIR 原生狀態值」前例）：
 *   preparation（草稿，建立初始）→ in-progress（已發布）→ stopped（下架）
 * 轉移規則（controller enforce；非法轉移→400）：
 *   preparation → in-progress | stopped
 *   in-progress → stopped
 *   stopped     → 終態（不可再推進）
 */
export const ANNOUNCEMENT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAnnouncement';

export const ANNOUNCEMENT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/announcement-idempotency';

/** 公告類型碼（標在 Communication.category，供 readback 與列表辨識此 Communication 為公告）。 */
export const ANNOUNCEMENT_CATEGORY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltcs-announcement';
export const ANNOUNCEMENT_CATEGORIES = ['system', 'institution'] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];

/** 目標對象（機構／角色）擴充欄位 url（Communication 無原生角色收件者欄位，以 extension 承載）。 */
export const ANNOUNCEMENT_AUDIENCE_EXT =
  'https://fhir.ltcs-ng.tw/StructureDefinition/announcement-audience';

/**
 * 系統公告保留租戶碼。系統公告以此碼蓋 meta.security，跨租戶唯讀。
 * 非真實機構租戶；一般機構租戶不得等於此值（否則機構公告會污染系統命名空間）。
 */
export const ANNOUNCEMENT_SYSTEM_TENANT = '__system__';

/**
 * 系統公告管理特權標記（虛擬特權資源型別；.c 權當 system-admin 能力）。
 *
 * 🔴 縱深防禦第二道獨立鎖（退修2輪 Major）：系統公告的跨租戶廣播特權不得只押 IdP 的 tenant claim
 * （ctx.tenant===保留碼）——smart-token 層僅驗 tenant 非空、不拒保留碼，IdP 設錯／租戶碼撞號即可廣播全租戶。
 * 故建立／管理系統公告(category=system) 另要求此專屬 scope（一般機構 token 永遠沒有），
 * 形成「tenant===保留碼 ∧ 專屬 scope」兩個獨立來源 claim 皆須命中的雙鎖。
 */
export const ANNOUNCEMENT_SYSTEM_SCOPE_RESOURCE = 'LtcsSystemAnnouncement';

/** 公告狀態（Communication.status 子集；建立時固定 preparation）。 */
export const ANNOUNCEMENT_STATUSES = ['preparation', 'in-progress', 'stopped'] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

/** 已發布狀態（跨租戶系統公告唯讀時只回已發布；對照中文「已發布」）。 */
export const ANNOUNCEMENT_PUBLISHED_STATUS: AnnouncementStatus = 'in-progress';

/** 建立後可推進的目標狀態（不含 preparation＝初始）。 */
export const ANNOUNCEMENT_UPDATE_STATUSES = ['in-progress', 'stopped'] as const;
export type AnnouncementUpdateStatus = (typeof ANNOUNCEMENT_UPDATE_STATUSES)[number];

/**
 * 合法狀態轉移表（from → 允許的 to 集合）。終態 stopped 映射空集合＝不可再推進。
 * controller 以此 enforce；任何不在集合中的目標→400（非法轉移）。
 */
export const ANNOUNCEMENT_TRANSITIONS: Readonly<
  Record<AnnouncementStatus, readonly AnnouncementUpdateStatus[]>
> = {
  preparation: ['in-progress', 'stopped'],
  'in-progress': ['stopped'],
  stopped: [],
};

/** POST body（建立公告；伺服器映射為 FHIR Communication，status 固定 preparation）。 */
export interface SubmitAnnouncementBody {
  /** 公告類型：system | institution。 */
  category?: unknown;
  /** 標題（必填；經 write-pipeline 去識別）。 */
  title?: unknown;
  /** 內容（必填；經 write-pipeline 去識別）。 */
  content?: unknown;
  /** 目標對象（機構／角色，必填；如 all-staff / caregiver / org:<id>）。 */
  audience?: unknown;
}

/** POST :id/status body（推進公告狀態；發布時記錄 sent 時間）。 */
export interface UpdateAnnouncementStatusBody {
  /** 目標狀態：in-progress（發布）| stopped（下架）（硬擋其他）。 */
  status?: unknown;
}
