import { MS } from "../clock";
import type { Flag, FlagSink } from "./flags";

/**
 * Timer job #1 — 證照到期掃描 (license expiry scan).
 *
 * Why a scheduler and not a Subscription: a license's expiry is reached by
 * TIME PASSING, not by any resource edit, so a FHIR Subscription never fires
 * for it. The scheduler scans all licenses on a timer and raises a flag for
 * any that expire within the warning window — recovering the alert the event
 * path cannot produce.
 */
export interface LicenseRecord {
  id: string;
  /** 租戶 (dedup/隔離必含，與 incident 一致；否則多租戶同 id 會互相吞掉告警，Codex Gate9)。 */
  tenant: string;
  /** FHIR reference of the holder, e.g. `Practitioner/123`. */
  holderRef: string;
  licenseType: string;
  /** Expiry instant, epoch ms. */
  expiresAt: number;
}

export interface LicenseScanConfig {
  /** Raise a flag when a license expires within this many days (or is already expired). */
  windowDays: number;
}

/** 單一證照的去重鍵前綴（含 tenant，防多租戶碰撞）。 */
function licenseKeyBase(lic: Pick<LicenseRecord, "tenant" | "id">): string {
  return `license-expiry:${lic.tenant}:${lic.id}`;
}

/** 證照告警鍵命名空間前綴（reconciler 用來辨識「本模組管的證照 flag」）。 */
export const LICENSE_FLAG_PREFIX = "license-expiry:";

/**
 * 對帳收斂用：回傳「當前【應存在】」的證照告警鍵（依當前快照）。reconciler 會關閉所有
 * 證照命名空間下【不在此集合】的既有 flag——涵蓋展延離窗、記錄被刪、expiring→expired 轉換。
 */
export function licenseActiveKeys(now: number, cfg: LicenseScanConfig, licenses: LicenseRecord[]): string[] {
  const threshold = now + cfg.windowDays * MS.day;
  const keys: string[] = [];
  for (const lic of licenses) {
    if (lic.expiresAt > threshold) continue; // 離窗 → 無應存在的告警
    const phase = lic.expiresAt <= now ? "expired" : "expiring";
    keys.push(`${licenseKeyBase(lic)}:${phase}`);
  }
  return keys;
}

export function scanLicenseExpiry(
  now: number,
  cfg: LicenseScanConfig,
  licenses: LicenseRecord[],
  sink: FlagSink,
): Flag[] {
  const created: Flag[] = [];
  const threshold = now + cfg.windowDays * MS.day;

  for (const lic of licenses) {
    if (lic.expiresAt > threshold) continue;

    const expired = lic.expiresAt <= now;
    const daysLeft = Math.ceil((lic.expiresAt - now) / MS.day);
    const flag: Flag = {
      // Phase in the key so an "expiring" warning and a later "expired"
      // escalation are each raised once (idempotent) but escalation still happens.
      dedupeKey: `${licenseKeyBase(lic)}:${expired ? "expired" : "expiring"}`,
      subject: lic.holderRef,
      code: expired ? "license-expired" : "license-expiring",
      severity: expired ? "critical" : "warning",
      message: expired
        ? `證照已逾期：${lic.licenseType}（${lic.id}）`
        : `證照即將到期：${lic.licenseType}（${lic.id}），剩 ${daysLeft} 天`,
      createdAt: now,
      data: {
        licenseId: lic.id,
        licenseType: lic.licenseType,
        expiresAt: lic.expiresAt,
        daysLeft,
      },
    };
    if (sink.upsert(flag).created) created.push(flag);
  }
  return created;
}
