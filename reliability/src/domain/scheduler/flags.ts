/**
 * Flag = a derived alert the scheduler (or event pipeline) raises when a
 * resource crosses a threshold (license expiring, incident deadline near).
 *
 * The scheduler is the SAFETY NET for the event-driven FHIR Subscription path:
 * Subscription only fires on resource change, so it silently misses time-based
 * conditions (time passing, deletes, "no longer matches"). The scheduler scans
 * current state on a timer and reconciles missing flags. Every flag has a
 * stable `dedupeKey` so re-scanning is idempotent (no duplicate alerts).
 */
export type FlagSeverity = "info" | "warning" | "critical";

export interface Flag {
  /**
   * Stable idempotency key, incl. tenant (and version where applicable), e.g.
   * `license-expiry:<tenant>:<id>:expiring` / `:expired`
   * `incident-deadline:<tenant>:<id>:<obligationVersion>:warn` / `:overdue` / `:late`
   */
  dedupeKey: string;
  /** FHIR reference of the subject, e.g. `Practitioner/123`, `Patient/9`. */
  subject: string;
  /** Machine code of the flag condition. */
  code: string;
  severity: FlagSeverity;
  message: string;
  createdAt: number;
  data?: Record<string, unknown>;
}

export interface FlagSink {
  has(dedupeKey: string): boolean;
  /**
   * Idempotent upsert. Returns created:false when the dedupeKey already existed
   * (so "new alert" counts stay idempotent across re-scans), BUT the stored
   * flag's content (subject/severity/message/data) is REFRESHED to the latest
   * snapshot while its first-seen createdAt is preserved — otherwise a corrected
   * deadline or changed subject would keep showing stale info until the phase
   * changes (Codex Gate9 M-NEW-01).
   */
  upsert(flag: Flag): { created: boolean };
  /**
   * 對帳收斂：條件已解除時關閉（移除）該告警。回傳 true 表示確有一筆被關閉。
   * (PoC：in-memory 移除；prod 對應 FHIR Flag.status=resolved / Communication 結案。)
   */
  resolve(dedupeKey: string): boolean;
  list(): Flag[];
}

export class InMemoryFlagStore implements FlagSink {
  private map = new Map<string, Flag>();

  has(dedupeKey: string): boolean {
    return this.map.has(dedupeKey);
  }

  upsert(flag: Flag): { created: boolean } {
    const existing = this.map.get(flag.dedupeKey);
    if (existing) {
      // 刷新內容到當前快照，但保留首次發現時間（createdAt 不變）。
      this.map.set(flag.dedupeKey, { ...flag, createdAt: existing.createdAt });
      return { created: false };
    }
    this.map.set(flag.dedupeKey, flag);
    return { created: true };
  }

  resolve(dedupeKey: string): boolean {
    return this.map.delete(dedupeKey);
  }

  list(): Flag[] {
    return [...this.map.values()];
  }
}
