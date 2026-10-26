import { describe, it, expect } from "vitest";
import { FakeClock, MS } from "../src/domain/clock";
import { InMemoryFlagStore } from "../src/domain/scheduler/flags";
import { scanLicenseExpiry } from "../src/domain/scheduler/licenseExpiryScan";
import { scanIncidentDeadline } from "../src/domain/scheduler/incidentDeadlineScan";
import { reconcile } from "../src/domain/scheduler/reconciler";

const T0 = 1_760_000_000_000; // fixed epoch base for determinism

describe("durable scheduler — recovers conditions a Subscription misses", () => {
  it("Subscription 漏訊可被 scheduler 補回：到期證照無人發 Flag，掃描後補回", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();

    // A license expiring in 10 days. The event-driven Subscription SHOULD have
    // raised a flag but missed it (store is empty — simulating the lost event).
    const licenses = [
      { id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "照服員結業證書", expiresAt: T0 + 10 * MS.day },
      { id: "L2", tenant: "A", holderRef: "Practitioner/2", licenseType: "護理師執照", expiresAt: T0 + 200 * MS.day }, // far off
    ];
    expect(flags.list()).toHaveLength(0);

    // Scheduler scan reconciles the missing flag.
    const created = scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags);
    expect(created).toHaveLength(1);
    expect(flags.list()).toHaveLength(1);
    const flag = flags.list()[0]!;
    expect(flag.code).toBe("license-expiring");
    expect(flag.subject).toBe("Practitioner/1");
    expect(flag.data?.daysLeft).toBe(10);
  });

  it("idempotent：重複掃描不產生重複 Flag（已處理則不再補）", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const licenses = [
      { id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "照服員結業證書", expiresAt: T0 + 5 * MS.day },
    ];

    const first = scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags);
    const second = scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0); // nothing new on re-scan
    expect(flags.list()).toHaveLength(1);
  });

  it("意外通報期限倒數：接近期限發 warning，逾期後升級 critical（各一次）", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [
      {
        id: "I1",
        tenant: "A",
        subjectRef: "Patient/9",
        category: "elder-protection",
        occurredAt: T0 - MS.hour,
        legalDeadlineAt: T0 + 1 * MS.hour, // within the 24h warn window
      },
    ];

    const warn = scanIncidentDeadline(clock.now(), { warnWithinMs: 24 * MS.hour }, incidents, flags);
    expect(warn).toHaveLength(1);
    expect(warn[0]!.code).toBe("incident-report-due");
    expect(warn[0]!.severity).toBe("warning");

    // Re-scan before the deadline: no new flag (warn already raised once).
    expect(scanIncidentDeadline(clock.now(), { warnWithinMs: 24 * MS.hour }, incidents, flags)).toHaveLength(0);

    // Time passes past the legal deadline -> escalate to a critical overdue flag.
    clock.advance(2 * MS.hour);
    const overdue = scanIncidentDeadline(clock.now(), { warnWithinMs: 24 * MS.hour }, incidents, flags);
    expect(overdue).toHaveLength(1);
    expect(overdue[0]!.code).toBe("incident-report-overdue");
    expect(overdue[0]!.severity).toBe("critical");

    expect(flags.list()).toHaveLength(2); // warn + overdue, no duplicates
  });

  it("已通報的事件不再告警", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [
      {
        id: "I2",
        tenant: "A",
        subjectRef: "Patient/9",
        category: "privacy-breach",
        occurredAt: T0 - MS.hour,
        legalDeadlineAt: T0 + 30 * 60_000,
        reportedAt: T0 - 10 * 60_000, // already reported
      },
    ];
    expect(scanIncidentDeadline(clock.now(), { warnWithinMs: 72 * MS.hour }, incidents, flags)).toHaveLength(0);
  });

  // --- Codex R3 對抗測試：停機晚報/邊界/租戶 ---
  it("停機跨期限後才補報(reportedAt > 期限) → 仍記一筆 critical 逾期(不可消失)", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [{
      id: "I-late", tenant: "A", subjectRef: "Patient/9", category: "elder-protection",
      occurredAt: T0 - 5 * MS.hour, legalDeadlineAt: T0 - 2 * MS.hour,
      reportedAt: T0 - 1 * MS.hour, // 逾期 1 小時後才補報
    }];
    const out = scanIncidentDeadline(clock.now(), { warnWithinMs: 24 * MS.hour }, incidents, flags);
    expect(out).toHaveLength(1);
    expect(out[0]!.code).toBe("incident-report-late");
    expect(out[0]!.severity).toBe("critical");
  });

  it("now == 期限 即視為逾期(邊界)", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [{ id: "I-edge", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0 - MS.hour, legalDeadlineAt: T0 }];
    const out = scanIncidentDeadline(clock.now(), { warnWithinMs: MS.hour }, incidents, flags);
    expect(out[0]!.code).toBe("incident-report-overdue");
  });

  it("同 id 不同租戶 → 各自告警不碰撞(dedup 含 tenant)", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [
      { id: "DUP", tenant: "A", subjectRef: "Patient/1", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 30 * 60_000 },
      { id: "DUP", tenant: "B", subjectRef: "Patient/2", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 30 * 60_000 },
    ];
    const out = scanIncidentDeadline(clock.now(), { warnWithinMs: MS.hour }, incidents, flags);
    expect(out).toHaveLength(2); // 兩租戶各一，未因同 id 碰撞
  });

  it("reconcile() 一次跑完兩個 timer job 並回報新增數", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const report = reconcile(
      clock,
      { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } },
      {
        licenses: [{ id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 3 * MS.day }],
        incidents: [{ id: "I1", tenant: "A", subjectRef: "Patient/9", category: "major-incident", occurredAt: T0, legalDeadlineAt: T0 + MS.hour }],
      },
      flags,
    );
    expect(report.licenseFlagsCreated).toBe(1);
    expect(report.incidentFlagsCreated).toBe(1);
    expect(report.totalCreated).toBe(2);
  });
});
