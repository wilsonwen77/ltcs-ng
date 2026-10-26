import type { Flag, FlagSink } from "./flags";

/**
 * Timer job #2 — 意外通報法定期限倒數 (incident statutory-notification deadline).
 *
 * The legal reporting clock (e.g. elder-protection 24h, privacy-breach 72h)
 * counts down with wall-clock time. No resource change happens as the deadline
 * nears, so a Subscription never fires. The scheduler scans open (unreported)
 * obligations on a timer, warns as the deadline approaches, and ESCALATES to a
 * critical flag once it is overdue.
 */
export interface IncidentRecord {
  id: string;
  /** 租戶 (dedup/隔離必含，Codex R3)。 */
  tenant: string;
  /** FHIR reference of the subject (resident), e.g. `Patient/9`. */
  subjectRef: string;
  /** Category, e.g. elder-protection | major-incident | privacy-breach. */
  category: string;
  occurredAt: number;
  /** Statutory notification deadline, epoch ms. */
  legalDeadlineAt: number;
  /** Set once the obligation has been reported; undefined = still open. */
  reportedAt?: number;
  /** 法規/義務版本 (規則改版時 dedup 不可碰撞，Codex R3)。 */
  obligationVersion?: string;
}

export interface IncidentScanConfig {
  /** Start warning when the deadline is within this many ms. */
  warnWithinMs: number;
}

function incidentKeyBase(inc: Pick<IncidentRecord, "tenant" | "id" | "obligationVersion">): string {
  return `incident-deadline:${inc.tenant}:${inc.id}:${inc.obligationVersion ?? "v1"}`;
}

/** 意外告警鍵命名空間前綴（reconciler 用來辨識「本模組管的意外 flag」）。 */
export const INCIDENT_FLAG_PREFIX = "incident-deadline:";

/**
 * 對帳收斂用：回傳「當前【應存在】」的意外告警鍵（依當前快照），與 scanIncidentDeadline 的
 * 相位判定一致。reconciler 會關閉意外命名空間下【不在此集合】的既有 flag——涵蓋：
 *   - 準時通報 → 無應存在（關閉舊 warn/overdue）
 *   - 逾期補報 → 僅 late（關閉舊 warn/overdue、保留 late 違規事實）
 *   - warn→overdue 轉換 → 僅 overdue（關閉舊 warn）
 *   - 記錄被刪 / tenant,version 身分改變 → 舊 key 不在集合 → 關閉
 */
export function incidentActiveKeys(now: number, cfg: IncidentScanConfig, incidents: IncidentRecord[]): string[] {
  const keys: string[] = [];
  for (const inc of incidents) {
    const base = incidentKeyBase(inc);
    if (inc.reportedAt !== undefined) {
      if (inc.reportedAt <= inc.legalDeadlineAt) continue; // 準時 → 無
      keys.push(`${base}:late`);
      continue;
    }
    const remaining = inc.legalDeadlineAt - now;
    if (remaining <= 0) keys.push(`${base}:overdue`);
    else if (remaining <= cfg.warnWithinMs) keys.push(`${base}:warn`);
    // 其餘（離期限尚遠）→ 無應存在的告警
  }
  return keys;
}

export function scanIncidentDeadline(
  now: number,
  cfg: IncidentScanConfig,
  incidents: IncidentRecord[],
  sink: FlagSink,
): Flag[] {
  const created: Flag[] = [];

  for (const inc of incidents) {
    const keyBase = incidentKeyBase(inc);

    // 已通報：僅「準時通報(reportedAt <= 期限)」才算義務達成可略過。
    // 停機跨期限後才補報(reportedAt > 期限) = 逾期違規，仍須記一筆(Codex R3：不可因已報而消失)。
    if (inc.reportedAt !== undefined) {
      if (inc.reportedAt <= inc.legalDeadlineAt) continue; // on-time：達成
      const lateFlag: Flag = {
        dedupeKey: `${keyBase}:late`,
        subject: inc.subjectRef,
        code: "incident-report-late",
        severity: "critical",
        message: `意外通報逾期後才補報：${inc.category}（${inc.id}）`,
        createdAt: now,
        data: {
          incidentId: inc.id,
          tenant: inc.tenant,
          category: inc.category,
          legalDeadlineAt: inc.legalDeadlineAt,
          reportedAt: inc.reportedAt,
          lateMs: inc.reportedAt - inc.legalDeadlineAt,
        },
      };
      if (sink.upsert(lateFlag).created) created.push(lateFlag);
      continue;
    }

    const remaining = inc.legalDeadlineAt - now;
    const overdue = remaining <= 0; // now==deadline 即視為逾期(Codex R3 邊界)

    if (!overdue && remaining > cfg.warnWithinMs) continue; // not near the deadline yet

    const phase = overdue ? "overdue" : "warn";
    const minutesLeft = Math.ceil(remaining / 60_000);
    const flag: Flag = {
      // Separate phase keys => the warn fires once AND the overdue escalation
      // fires once; re-scans never duplicate either. 含 tenant+版本 防碰撞。
      dedupeKey: `${keyBase}:${phase}`,
      subject: inc.subjectRef,
      code: overdue ? "incident-report-overdue" : "incident-report-due",
      severity: overdue ? "critical" : "warning",
      message: overdue
        ? `意外通報已逾法定期限：${inc.category}（${inc.id}）`
        : `意外通報期限倒數：${inc.category}（${inc.id}），剩 ${minutesLeft} 分鐘`,
      createdAt: now,
      data: {
        incidentId: inc.id,
        tenant: inc.tenant,
        category: inc.category,
        legalDeadlineAt: inc.legalDeadlineAt,
        remainingMs: remaining,
        overdue,
      },
    };
    if (sink.upsert(flag).created) created.push(flag);
  }
  return created;
}
