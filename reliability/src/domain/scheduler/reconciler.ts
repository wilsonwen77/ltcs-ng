import type { Clock } from "../clock";
import type { FlagSink } from "./flags";
import {
  scanLicenseExpiry,
  licenseActiveKeys,
  LICENSE_FLAG_PREFIX,
  type LicenseRecord,
  type LicenseScanConfig,
} from "./licenseExpiryScan";
import {
  scanIncidentDeadline,
  incidentActiveKeys,
  INCIDENT_FLAG_PREFIX,
  type IncidentRecord,
  type IncidentScanConfig,
} from "./incidentDeadlineScan";

/**
 * The durable-scheduler reconciliation pass. Runs both timer scans against the
 * current snapshot and reports what was (re)created. Running it on a timer is
 * what lets missed Subscription events be recovered; running it repeatedly is
 * safe because every flag is idempotent via its dedupeKey.
 */
export interface ReconcileInput {
  licenses: LicenseRecord[];
  incidents: IncidentRecord[];
}

export interface ReconcileConfig {
  license: LicenseScanConfig;
  incident: IncidentScanConfig;
}

export interface ReconcileReport {
  ranAt: number;
  licenseFlagsCreated: number;
  incidentFlagsCreated: number;
  totalCreated: number;
  /** 對帳收斂：條件已解除而被關閉的告警數（證照離窗、意外準時通報）。 */
  flagsResolved: number;
}

export function reconcile(
  clock: Clock,
  cfg: ReconcileConfig,
  input: ReconcileInput,
  sink: FlagSink,
): ReconcileReport {
  const now = clock.now();
  // 1) 補掃：為當前仍成立的條件補回缺漏的告警（idempotent）。
  const lic = scanLicenseExpiry(now, cfg.license, input.licenses, sink);
  const inc = scanIncidentDeadline(now, cfg.incident, input.incidents, sink);
  // 2) 對帳收斂：以「當前應存在的告警鍵集合」為準，關閉本模組命名空間下所有不在集合的既有
  //    flag。涵蓋：條件解除（準時通報/展延離窗）、相位轉換（warn→overdue、expiring→expired）、
  //    記錄被刪、身分(tenant/version)改變造成的孤兒告警。
  //    ⚠️ 前提（Codex Gate9）：input 必須是「完整、權威」的當前快照。本步驟會關閉任何未出現在
  //    input 的 managed flag，因此接真 FHIR 時，若採逐頁/逐租戶抓取或抓取失敗後拿到部分資料就
  //    reconcile，會誤關其他租戶/其他頁的有效告警。整合層必須保證完整快照，或改為「依 tenant/
  //    查詢範圍限定 active set 與關閉範圍」。
  const activeKeys = new Set<string>([
    ...licenseActiveKeys(now, cfg.license, input.licenses),
    ...incidentActiveKeys(now, cfg.incident, input.incidents),
  ]);
  let flagsResolved = 0;
  for (const flag of sink.list()) {
    const managed =
      flag.dedupeKey.startsWith(LICENSE_FLAG_PREFIX) || flag.dedupeKey.startsWith(INCIDENT_FLAG_PREFIX);
    if (managed && !activeKeys.has(flag.dedupeKey)) {
      if (sink.resolve(flag.dedupeKey)) flagsResolved += 1;
    }
  }
  return {
    ranAt: now,
    licenseFlagsCreated: lic.length,
    incidentFlagsCreated: inc.length,
    totalCreated: lic.length + inc.length,
    flagsResolved,
  };
}
