import { Injectable } from '@nestjs/common';
import { SmartContext } from '../auth/smart-context';
import { hasPatientScope } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';

/**
 * 🔴 CR-18 Round 2.1：pii-unmask 解密授權模型（Wilson 修正②，本 CR 高風險 L 邊界）。
 *
 * 設計依據：docs/design/CR-18-deid-architecture-turn.md §3（過目定稿，Wilson 2026-11-19）。
 * 轉向核心：解密「看原值」的權限**不寫死 supervisor**，改「機構管理人後台自管、資料驅動」：
 *   - 機構層級管理者（持機構 IdP 後台發的管理 scope）把 `pii-unmask` 能力位「指派」給本機構的人員（principal）。
 *   - 讀路徑解密三過閘：①請求者在本租戶「被指派 pii-unmask」②本租戶（以 ctx.tenant 為查詢鍵，天然綁定）
 *     ③patient-scope 僅限本住民；三過才可解密回原值，否則回遮罩（未授權顯式解密→403，故意違規被擋實證）。
 *   - 跨租戶邊界不可被自管打破：機構管理人只能指派/撤銷「本機構」能力位。
 *   - L 級稽核：每次「能力指派/撤銷」與「每次解密判定(allow/deny)」記 who/when/欄位/住民。
 *
 * 本服務只做授權模型（不含加密原語＝FieldCryptoService，亦不含讀/寫路徑接線——各自其輪）。
 * 指派資料本輪存記憶體（不碰 prisma/schema＝凍結/域外）；正式持久化於 assignments seam 接（列殘留）。
 */

/** 機構管理人所需 scope 的資源名——由機構自身後台 IdP 發 token 帶入（`{level}/PiiUnmaskAssignment.c`，資料驅動）。 */
export const PII_ADMIN_SCOPE_RESOURCE = 'PiiUnmaskAssignment';

export type UnmaskDenyReason =
  | 'not-assigned'
  | 'no-principal'
  | 'missing-patient-context'
  | 'cross-patient'
  | 'no-service-relationship'; // F6：user-level 與 target 住民無在案服務關係

export interface UnmaskDecision {
  allowed: boolean;
  reason?: UnmaskDenyReason;
}

export type PiiAuditEvent = 'assign' | 'revoke' | 'unmask-allow' | 'unmask-deny';

export interface PiiAuditEntry {
  event: PiiAuditEvent;
  /** who：請求/操作者 subject（fhirUser/sub）。 */
  who: string;
  tenant: string;
  /** when：ISO 時戳。 */
  at: string;
  /** assign/revoke 的對象 principal。 */
  target?: string;
  /** unmask 針對的住民。 */
  patient?: string;
  /** unmask 的欄位（稽核哪個 PII 被看）。 */
  field?: string;
  reason?: UnmaskDenyReason;
}

/** 稽核 sink seam：預設記憶體；正式接審計儲存於同 seam（不改本服務上層邏輯）。 */
export interface PiiAuditSink {
  record(entry: PiiAuditEntry): void;
}

class InMemoryAuditSink implements PiiAuditSink {
  readonly entries: PiiAuditEntry[] = [];
  record(entry: PiiAuditEntry): void {
    this.entries.push(entry);
  }
}

@Injectable()
export class PiiUnmaskService {
  /** tenant → 被指派 pii-unmask 的 principal 集合（資料驅動；機構管理人後台自管）。 */
  private readonly assignments = new Map<string, Set<string>>();
  /**
   * 🔴 F6（Wilson 裁）服務關係 seam：tenant → principal → 有在案服務關係的住民集合。
   * 本輪記憶體；正式由「在案照護/服務指派」資料（EpisodeOfCare/CarePlan 等）填充＝列殘留回 Wilson。
   */
  private readonly careRelationships = new Map<string, Map<string, Set<string>>>();
  private readonly sink: PiiAuditSink;
  private readonly memorySink?: InMemoryAuditSink;

  constructor(sink?: PiiAuditSink) {
    if (sink) {
      this.sink = sink;
    } else {
      this.memorySink = new InMemoryAuditSink();
      this.sink = this.memorySink;
    }
  }

  /**
   * 機構管理人把 pii-unmask 指派給本機構某人員（principal）。
   * 守門：①actor 具機構管理人 scope（否則 403 INSUFFICIENT_SCOPE）
   *       ②只能指派「本租戶」——指定他租戶 → 403 CROSS_TENANT（跨租戶自管不可越界）。
   * 成功則稽核 who/when/target/tenant。
   */
  assign(adminCtx: SmartContext, targetPrincipal: string, targetTenant?: string): void {
    this.requireAdmin(adminCtx);
    const tenant = this.resolveSameTenant(adminCtx, targetTenant);
    if (!targetPrincipal) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, '指派對象 principal 不得為空');
    }
    // 🔴 F3（Wilson 裁，SoD 職責分離）：機構管理人不得自派 pii-unmask 給自己——
    //   指派權與解密權分離，防單人自授看全機構身分證。
    if (adminCtx.subject && targetPrincipal === adminCtx.subject) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, '機構管理人不得自派 pii-unmask（職責分離 SoD）');
    }
    const set = this.assignments.get(tenant) ?? new Set<string>();
    set.add(targetPrincipal);
    this.assignments.set(tenant, set);
    this.audit('assign', adminCtx, { target: targetPrincipal });
  }

  /** 機構管理人撤銷本機構某人員的 pii-unmask；守門同 assign；成功稽核。 */
  revoke(adminCtx: SmartContext, targetPrincipal: string, targetTenant?: string): void {
    this.requireAdmin(adminCtx);
    const tenant = this.resolveSameTenant(adminCtx, targetTenant);
    this.assignments.get(tenant)?.delete(targetPrincipal);
    this.audit('revoke', adminCtx, { target: targetPrincipal });
  }

  /** 查詢某租戶某 principal 是否被指派（fail-closed：缺值一律 false）。 */
  isAssigned(tenant: string, principal: string): boolean {
    if (!tenant || !principal) return false;
    return this.assignments.get(tenant)?.has(principal) ?? false;
  }

  /**
   * 🔴 F6 服務關係 seam（本輪記憶體；正式由在案照護/服務指派資料填充＝列殘留）：
   * 登錄 principal 與住民「在案服務關係」。租戶隔離（以 tenant 為外層鍵）。
   */
  linkServiceRelationship(tenant: string, principal: string, patient: string): void {
    if (!tenant || !principal || !patient) return;
    const byPrincipal = this.careRelationships.get(tenant) ?? new Map<string, Set<string>>();
    const patients = byPrincipal.get(principal) ?? new Set<string>();
    patients.add(patient);
    byPrincipal.set(principal, patients);
    this.careRelationships.set(tenant, byPrincipal);
  }

  /** 解除某 principal 與某住民的服務關係。 */
  unlinkServiceRelationship(tenant: string, principal: string, patient: string): void {
    this.careRelationships.get(tenant)?.get(principal)?.delete(patient);
  }

  /** 查 principal 與住民是否有在案服務關係（fail-closed：缺值一律 false；租戶隔離）。 */
  hasServiceRelationship(tenant: string, principal: string, patient: string): boolean {
    if (!tenant || !principal || !patient) return false;
    return this.careRelationships.get(tenant)?.get(principal)?.has(patient) ?? false;
  }

  /**
   * 解密授權三過閘決策（不丟例外，供讀路徑決定「解密 or 遮罩」）；並稽核 allow/deny（who/when/欄位/住民）。
   */
  authorizeUnmask(ctx: SmartContext, opts: { patient?: string; field?: string } = {}): UnmaskDecision {
    const decision = this.decide(ctx, opts.patient);
    this.audit(decision.allowed ? 'unmask-allow' : 'unmask-deny', ctx, {
      patient: opts.patient,
      field: opts.field,
      reason: decision.reason,
    });
    return decision;
  }

  /** 顯式要求解密但未授權 → 403（供「故意違規被擋」實證；穩定碼依 reason 對應）。 */
  requireUnmask(ctx: SmartContext, opts: { patient?: string; field?: string } = {}): void {
    const decision = this.authorizeUnmask(ctx, opts);
    if (!decision.allowed) {
      throw new AuthzForbiddenException(this.reasonToCode(decision.reason), `pii-unmask 未授權(${decision.reason})`);
    }
  }

  /** 🔴 F7 修：deny reason → 專屬穩定碼（利 QF-08 稽核/前端分流；複用既有 enum，不加域外碼）。 */
  private reasonToCode(reason?: UnmaskDenyReason): AuthzCode {
    switch (reason) {
      case 'cross-patient':
        return AuthzCode.CROSS_PATIENT;
      case 'missing-patient-context':
        return AuthzCode.MISSING_PATIENT_CONTEXT;
      default: // not-assigned / no-principal
        return AuthzCode.INSUFFICIENT_SCOPE;
    }
  }

  /** 稽核條目（記憶體 sink 時可讀；供測試與事後查）。自訂 sink 則回空陣列（由該 sink 自負查詢）。 */
  auditEntries(): readonly PiiAuditEntry[] {
    return this.memorySink ? this.memorySink.entries : [];
  }

  private decide(ctx: SmartContext, patient?: string): UnmaskDecision {
    const who = ctx?.subject ?? '';
    if (!who) return { allowed: false, reason: 'no-principal' }; // fail-closed：無可辨識請求者
    if (!this.isAssigned(ctx.tenant, who)) return { allowed: false, reason: 'not-assigned' };
    if (hasPatientScope(ctx.scopes)) {
      // patient-scope：patient-level token 僅能解密「本 launch patient」的 PII。
      // 🔴 F1 修（對抗審 Critical）：移除原 `patient !== undefined` 放行護欄——patient-scope 下必須「證明」是本住民；
      //   缺 launch patient（ctx.patient）或呼叫端未綁資源住民（target undefined）皆無法證明→拒，不符→跨住民拒。
      if (!ctx.patient) return { allowed: false, reason: 'missing-patient-context' };
      if (patient === undefined) return { allowed: false, reason: 'missing-patient-context' };
      if (patient !== ctx.patient) return { allowed: false, reason: 'cross-patient' };
    } else {
      // 🔴 F6 修（Wilson 裁）：user-level（非患者層）收斂到「服務關係」——不得解全租戶住民。
      //   必帶 target 住民（否則無法查關係→拒）；且須與該住民有在案服務關係，否則拒。
      if (patient === undefined) return { allowed: false, reason: 'missing-patient-context' };
      if (!this.hasServiceRelationship(ctx.tenant, who, patient)) {
        return { allowed: false, reason: 'no-service-relationship' };
      }
    }
    return { allowed: true };
  }

  /**
   * 機構管理人以 scope 標示（機構 IdP 後台發，資料驅動）；缺 → 403 INSUFFICIENT_SCOPE。
   * 🔴 F2 修（對抗審 Major）：機構管理人能力位不得被 scope 升級旁路——不用 scopesAllow（其不看 level 且吃 '*'）；
   *   只認 user/system 層、「明確」命名 PiiUnmaskAssignment 的 .c（禁 '*' 萬用、禁 patient 層冒充管理人）。
   */
  private requireAdmin(ctx: SmartContext): void {
    const isAdmin = !!ctx && ctx.scopes.some(
      (s) => (s.level === 'user' || s.level === 'system')
        && s.resourceType === PII_ADMIN_SCOPE_RESOURCE
        && s.ops.has('c'),
    );
    if (!isAdmin) {
      throw new AuthzForbiddenException(
        AuthzCode.INSUFFICIENT_SCOPE,
        '需機構管理人權限方可指派/撤銷 pii-unmask（限 user/system 層明確能力位，禁萬用/病人層升級）',
      );
    }
  }

  /** 解析目標租戶並強制「不得跨租戶」：預設綁 adminCtx.tenant；指定他租戶 → 403 CROSS_TENANT。 */
  private resolveSameTenant(adminCtx: SmartContext, targetTenant?: string): string {
    const tenant = targetTenant ?? adminCtx.tenant;
    if (tenant !== adminCtx.tenant) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, '機構管理人不得跨租戶指派/撤銷 pii-unmask');
    }
    if (!tenant) {
      throw new AuthzForbiddenException(AuthzCode.MISSING_TENANT, '缺租戶脈絡，拒絕 pii-unmask 指派');
    }
    return tenant;
  }

  private audit(event: PiiAuditEvent, ctx: SmartContext, extra: Partial<PiiAuditEntry>): void {
    this.sink.record({
      event,
      who: ctx?.subject ?? '',
      tenant: ctx?.tenant ?? '',
      at: new Date().toISOString(),
      ...extra,
    });
  }
}
