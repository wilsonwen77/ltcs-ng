import { describe, it, expect } from "vitest";
import { FakeClock, MS } from "../src/domain/clock";
import { InMemoryFlagStore } from "../src/domain/scheduler/flags";
import { scanLicenseExpiry, licenseActiveKeys } from "../src/domain/scheduler/licenseExpiryScan";
import { scanIncidentDeadline, incidentActiveKeys } from "../src/domain/scheduler/incidentDeadlineScan";
import { reconcile } from "../src/domain/scheduler/reconciler";

/**
 * Gate#9：補掃（停機視窗 catch-up）＋ 時間邊界 ＋ reconciliation。
 *
 * durable scheduler 的價值不只「補一筆漏訊」，而是：即使掃描器停機一整段時間、
 * 期間多個「時間流逝型」條件各自到期/逾期，重啟後【單次】reconcile 以「當前快照」
 * 為準，一次補回整段停機視窗累積的全部告警；並對帳收斂（關閉條件已解除/相位轉換/
 * 記錄消失的舊告警）。重掃在【同一 store 生命期內】idempotent；真正「跨 process 重啟」
 * 的去重需持久 FlagSink（prod=FHIR Flag/Communication），屬 🔴 殘留，本檔不宣稱跨重啟去重。
 *
 * 純領域邏輯（FakeClock），不依賴 Redis。
 */
const T0 = 1_760_000_000_000;

describe("Gate#9 補掃：停機視窗 catch-up（單次掃描補回整段累積）", () => {
  it("掃描器停機 10 天、期間 1 證照進窗 + 2 意外逾期 → 重啟後單次 reconcile 一次補回 3 筆，重掃不重複", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const cfg = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

    const licenses = [
      { id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "照服員結業證書", expiresAt: T0 + 35 * MS.day },
    ];
    const incidents = [
      { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "elder-protection", occurredAt: T0, legalDeadlineAt: T0 + 30 * MS.hour },
      { id: "I2", tenant: "A", subjectRef: "Patient/8", category: "major-incident", occurredAt: T0, legalDeadlineAt: T0 + 50 * MS.hour },
    ];

    // T0：掃描器跑一次，三個條件都還不該告警（證照離窗、兩意外離 warn 窗）。
    const first = reconcile(clock, cfg, { licenses, incidents }, flags);
    expect(first.totalCreated, "T0 時無任何該告警條件").toBe(0);

    // 掃描器停機 10 天，完全沒跑。期間：證照進 30 天窗；兩意外早已逾期。
    clock.advance(10 * MS.day);

    // 重啟後【單次】reconcile：一次補回 license expiring(1) + incident overdue(2) = 3。
    const recovered = reconcile(clock, cfg, { licenses, incidents }, flags);
    expect(recovered.licenseFlagsCreated, "證照進窗應補回").toBe(1);
    expect(recovered.incidentFlagsCreated, "兩筆停機期間逾期的意外應補回").toBe(2);
    expect(recovered.totalCreated).toBe(3);

    // 停機期間兩意外從「未到 warn」直接變「overdue」→ 單次補掃直接補 overdue（不需先補 warn）。
    const codes = flags.list().map((f) => f.code).sort();
    expect(codes).toEqual(["incident-report-overdue", "incident-report-overdue", "license-expiring"]);
    // 強化：核對補回的對象正確（避免「數量對但對象錯」偽綠）。
    const incidentIds = flags.list().filter((f) => f.code === "incident-report-overdue").map((f) => f.data?.incidentId).sort();
    expect(incidentIds).toEqual(["I1", "I2"]);
    const licFlag = flags.list().find((f) => f.code === "license-expiring");
    expect(licFlag?.data?.licenseId).toBe("L1");

    // 再跑一次（同一 store 內重掃）→ 0 筆新增（dedupeKey idempotent）。
    // 註：這是「同一 store 生命期內」的冪等；真正「跨 process 重啟」的去重需持久 FlagSink
    //     （prod=FHIR Flag/Communication），屬 🔴 殘留，見 VERIFY；本測試不宣稱跨重啟去重。
    const again = reconcile(clock, cfg, { licenses, incidents }, flags);
    expect(again.totalCreated, "同 store 重掃不得重複補").toBe(0);
    expect(flags.list()).toHaveLength(3);
  });

  it("多租戶隔離：同一 license id 不同 tenant → 各自告警、不互相吞（dedupeKey 含 tenant）", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const licenses = [
      { id: "DUP", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 5 * MS.day },
      { id: "DUP", tenant: "B", holderRef: "Practitioner/2", licenseType: "x", expiresAt: T0 + 5 * MS.day },
    ];
    const out = scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags);
    expect(out, "兩租戶各一筆，不因同 id 碰撞被吞").toHaveLength(2);
    expect(flags.list()).toHaveLength(2);
  });

  it("停機跨越 warn→overdue：曾在 warn 窗內未被掃到，逾期後單次掃描補 overdue（且若之後才掃 warn 也不回填過期的 warn）", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const cfg = { warnWithinMs: 24 * MS.hour };
    const incidents = [
      { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "elder-protection", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour },
    ];

    // 停機跨過期限：第一次掃已是逾期後 → 只補 overdue（不補一個已無意義的 warn）。
    clock.advance(5 * MS.hour);
    const out = scanIncidentDeadline(clock.now(), cfg, incidents, flags);
    expect(out.map((f) => f.code)).toEqual(["incident-report-overdue"]);
    expect(flags.list()).toHaveLength(1);

    // 再掃一次：不得回填一個已過期無意義的 warn，也不重複 overdue。
    const rescan = scanIncidentDeadline(clock.now(), cfg, incidents, flags);
    expect(rescan).toHaveLength(0);
    expect(flags.list().map((f) => f.code)).toEqual(["incident-report-overdue"]);
  });
});

describe("Gate#9 對帳收斂（close-stale：以『當前應存在集合』關閉舊告警）", () => {
  const CFG = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

  it("意外準時通報後，reconcile 關閉先前的 due 告警", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const open = { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "elder-protection", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour };
    reconcile(clock, CFG, { licenses: [], incidents: [open] }, flags);
    expect(flags.list().map((f) => f.code)).toEqual(["incident-report-due"]);

    const reported = { ...open, reportedAt: T0 + 1 * MS.hour };
    const rep = reconcile(clock, CFG, { licenses: [], incidents: [reported] }, flags);
    expect(rep.flagsResolved).toBe(1);
    expect(flags.list()).toHaveLength(0);
  });

  it("已逾期(overdue)後才準時…不可能；但 overdue 後補登（late）→ 關閉 overdue、只留 late", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    // 先到逾期：產生 overdue。
    clock.set(T0 + 3 * MS.hour);
    const open = { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour };
    reconcile(clock, CFG, { licenses: [], incidents: [open] }, flags);
    expect(flags.list().map((f) => f.code)).toEqual(["incident-report-overdue"]);

    // 逾期後補報 → 應產生 late、關閉 overdue（只留違規事實 late）。
    const late = { ...open, reportedAt: T0 + 3 * MS.hour };
    const rep = reconcile(clock, CFG, { licenses: [], incidents: [late] }, flags);
    expect(rep.incidentFlagsCreated, "補報逾期應新增 late").toBe(1);
    const codes = flags.list().map((f) => f.code).sort();
    expect(codes, "只留 late，overdue 已關閉").toEqual(["incident-report-late"]);
  });

  it("warn→overdue 相位轉換：reconcile 關閉過期的 warn，只留 overdue", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const inc = { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour };
    // T0：接近期限 → warn。
    reconcile(clock, CFG, { licenses: [], incidents: [inc] }, flags);
    expect(flags.list().map((f) => f.code)).toEqual(["incident-report-due"]);
    // 過了期限再 reconcile → 產生 overdue、關閉 warn。
    clock.set(T0 + 3 * MS.hour);
    reconcile(clock, CFG, { licenses: [], incidents: [inc] }, flags);
    expect(flags.list().map((f) => f.code), "只留 overdue").toEqual(["incident-report-overdue"]);
  });

  it("記錄從快照消失（刪除）→ reconcile 關閉其孤兒告警", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const inc = { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour };
    reconcile(clock, CFG, { licenses: [], incidents: [inc] }, flags);
    expect(flags.list()).toHaveLength(1);
    // 下一輪快照已無此意外（例如記錄被移除）→ 舊告警應被關閉。
    const rep = reconcile(clock, CFG, { licenses: [], incidents: [] }, flags);
    expect(rep.flagsResolved).toBe(1);
    expect(flags.list()).toHaveLength(0);
  });

  it("身分改變（obligationVersion v1→v2）→ 關閉舊 v1 告警、建立 v2 新告警（不孤兒殘留）", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const v1 = { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour, obligationVersion: "v1" };
    reconcile(clock, CFG, { licenses: [], incidents: [v1] }, flags);
    const v2 = { ...v1, obligationVersion: "v2" };
    reconcile(clock, CFG, { licenses: [], incidents: [v2] }, flags);
    // 只應剩 v2 的一筆（v1 孤兒被關閉）。
    expect(flags.list()).toHaveLength(1);
    expect(flags.list()[0]!.dedupeKey).toContain(":v2:");
  });

  it("證照展延離窗後，reconcile 關閉先前的 expiring 告警", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const expiring = { id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 10 * MS.day };
    reconcile(clock, CFG, { licenses: [expiring], incidents: [] }, flags);
    expect(flags.list().map((f) => f.code)).toEqual(["license-expiring"]);
    const renewed = { ...expiring, expiresAt: T0 + 400 * MS.day };
    const rep = reconcile(clock, CFG, { licenses: [renewed], incidents: [] }, flags);
    expect(rep.flagsResolved).toBe(1);
    expect(flags.list()).toHaveLength(0);
  });
});

describe("Gate#9 時間邊界", () => {
  it("證照：到期日剛好等於 now + windowDays（窗邊含）→ 告警 expiring，daysLeft=windowDays", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const licenses = [{ id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 30 * MS.day }];
    const out = scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags);
    expect(out).toHaveLength(1);
    expect(out[0]!.code).toBe("license-expiring");
    expect(out[0]!.data?.daysLeft).toBe(30);
  });

  it("證照：到期日剛好等於 now（邊界）→ 視為已逾期 expired", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const licenses = [{ id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 }];
    const out = scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags);
    expect(out[0]!.code).toBe("license-expired");
    expect(out[0]!.data?.daysLeft).toBe(0);
  });

  it("證照：到期日超出窗一絲（now + windowDays + 1ms）→ 不告警", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const licenses = [{ id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 30 * MS.day + 1 }];
    expect(scanLicenseExpiry(clock.now(), { windowDays: 30 }, licenses, flags)).toHaveLength(0);
  });

  it("意外：剩餘時間剛好等於 warnWithinMs（窗邊含）→ 發 warning", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [{ id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 24 * MS.hour }];
    const out = scanIncidentDeadline(clock.now(), { warnWithinMs: 24 * MS.hour }, incidents, flags);
    expect(out).toHaveLength(1);
    expect(out[0]!.code).toBe("incident-report-due");
    expect(out[0]!.severity).toBe("warning");
  });

  it("意外：剩餘時間超出 warn 窗一絲（warnWithinMs + 1ms）→ 不告警", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const incidents = [{ id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 + 24 * MS.hour + 1 }];
    expect(scanIncidentDeadline(clock.now(), { warnWithinMs: 24 * MS.hour }, incidents, flags)).toHaveLength(0);
  });
});

describe("Gate#9 內容刷新 + scan↔activeKeys parity", () => {
  const CFG = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

  it("同相位下底層資料修正 → 既有告警內容刷新（期限/對象），createdAt 保留，不新增（M-NEW-01）", () => {
    const clock = new FakeClock(T0);
    const flags = new InMemoryFlagStore();
    const inc = { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "elder-protection", occurredAt: T0, legalDeadlineAt: T0 + 2 * MS.hour };
    reconcile(clock, CFG, { licenses: [], incidents: [inc] }, flags);
    const before = flags.list()[0]!;
    expect(before.data?.legalDeadlineAt).toBe(T0 + 2 * MS.hour);
    expect(before.subject).toBe("Patient/9");

    // 期限被更正、對象更正（相位仍為 warn）→ 再 reconcile：內容刷新、createdAt 不變、不新增。
    const corrected = { ...inc, legalDeadlineAt: T0 + 5 * MS.hour, subjectRef: "Patient/10" };
    clock.advance(1);
    const rep = reconcile(clock, CFG, { licenses: [], incidents: [corrected] }, flags);
    expect(rep.incidentFlagsCreated, "相位未變不算新增").toBe(0);
    const after = flags.list()[0]!;
    expect(after.data?.legalDeadlineAt, "期限刷新").toBe(T0 + 5 * MS.hour);
    expect(after.subject, "對象刷新").toBe("Patient/10");
    expect(after.createdAt, "首次發現時間保留").toBe(before.createdAt);
    expect(flags.list()).toHaveLength(1);
  });

  it("parity：scan 產生的告警鍵集合與 activeKeys 應存在集合【完全相等】（雙向、防相位判定漂移）", () => {
    const now = T0 + 10 * MS.hour;
    // 全為「會產生告警」的相位（warn/overdue/late、expiring/expired），兩邊集合應完全相等。
    const incidents = [
      { id: "W", tenant: "A", subjectRef: "P/1", category: "x", occurredAt: T0, legalDeadlineAt: now + 2 * MS.hour },
      { id: "O", tenant: "A", subjectRef: "P/2", category: "x", occurredAt: T0, legalDeadlineAt: now - 1 * MS.hour },
      { id: "L", tenant: "A", subjectRef: "P/3", category: "x", occurredAt: T0, legalDeadlineAt: now - 2 * MS.hour, reportedAt: now - 1 },
    ];
    const licenses = [
      { id: "LE", tenant: "A", holderRef: "Pr/1", licenseType: "x", expiresAt: now + 5 * MS.day },
      { id: "LX", tenant: "A", holderRef: "Pr/2", licenseType: "x", expiresAt: now - 1 },
    ];
    const incFlags = new InMemoryFlagStore();
    const incScan = new Set(scanIncidentDeadline(now, CFG.incident, incidents, incFlags).map((f) => f.dedupeKey));
    const incActive = new Set(incidentActiveKeys(now, CFG.incident, incidents));
    expect([...incScan].sort(), "incident：scan 鍵集合應等於 active 集合").toEqual([...incActive].sort());

    const licFlags = new InMemoryFlagStore();
    const licScan = new Set(scanLicenseExpiry(now, CFG.license, licenses, licFlags).map((f) => f.dedupeKey));
    const licActive = new Set(licenseActiveKeys(now, CFG.license, licenses));
    expect([...licScan].sort(), "license：scan 鍵集合應等於 active 集合").toEqual([...licActive].sort());

    // 另驗：準時通報 / 遠期 → 兩邊皆不產生鍵。
    const noneInc = [
      { id: "OK", tenant: "A", subjectRef: "P/9", category: "x", occurredAt: T0, legalDeadlineAt: now + 1 * MS.hour, reportedAt: now - 1 },
      { id: "F", tenant: "A", subjectRef: "P/8", category: "x", occurredAt: T0, legalDeadlineAt: now + 90 * MS.hour },
    ];
    expect(scanIncidentDeadline(now, CFG.incident, noneInc, new InMemoryFlagStore())).toHaveLength(0);
    expect(incidentActiveKeys(now, CFG.incident, noneInc)).toHaveLength(0);
  });
});
