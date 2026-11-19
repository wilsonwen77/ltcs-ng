import {
  PiiUnmaskService,
  PII_ADMIN_SCOPE_RESOURCE,
} from '../src/deid/pii-unmask.service';
import { SmartContext } from '../src/auth/smart-context';
import { parseScopeList } from '../src/auth/scope';

/**
 * 🔴 CR-18 Round 2.1：pii-unmask 解密授權模型 L 級驗收（Wilson 修正②，高風險 L 邊界）。
 * 對應 packet acceptance A4（機構管理人自管解密＋三過閘＋跨租戶越界被擋）/A7（指派＋解密稽核）。
 * 全程測試假資料（假租戶/假 principal/假住民）。
 */

const TENANT_A = 'tenant-A';
const TENANT_B = 'tenant-B';
const ADMIN_A = 'admin-A';
const NURSE = 'nurse-1';
const PAT = 'pat-A1';

function ctx(opts: {
  tenant: string;
  subject?: string;
  scope?: string;
  patient?: string;
}): SmartContext {
  return {
    tenant: opts.tenant,
    clientId: 'c',
    subject: opts.subject,
    patient: opts.patient,
    scopes: parseScopeList(opts.scope ?? ''),
    rawScopeString: opts.scope ?? '',
    issuer: 'test',
    expiresAt: 0,
  };
}

// 機構管理人 token：帶 user/PiiUnmaskAssignment.c（機構後台 IdP 發）。
const adminCtx = (tenant = TENANT_A, subject = ADMIN_A): SmartContext =>
  ctx({ tenant, subject, scope: `user/${PII_ADMIN_SCOPE_RESOURCE}.c` });

// 一般讀取者（user-level，無 patient 限制）。
const readerCtx = (tenant = TENANT_A, subject = NURSE): SmartContext =>
  ctx({ tenant, subject, scope: 'user/Patient.r' });

// patient-level 讀取者（綁 launch patient）。
const patientReaderCtx = (patient = PAT, tenant = TENANT_A, subject = NURSE): SmartContext =>
  ctx({ tenant, subject, patient, scope: 'patient/Patient.r' });

describe('PiiUnmaskService — CR-18 解密授權模型', () => {
  describe('A4 allow：機構管理人指派後，被指派者可解密', () => {
    it('指派前拒（fail-closed 預設拒）→ 指派後准（鑑別力）', () => {
      const s = new PiiUnmaskService();
      // 陰性對照：未指派 → 拒
      expect(s.authorizeUnmask(readerCtx(), { patient: PAT, field: 'national-id' }).allowed).toBe(false);
      s.assign(adminCtx(), NURSE);
      expect(s.authorizeUnmask(readerCtx(), { patient: PAT, field: 'national-id' }).allowed).toBe(true);
    });

    it('patient-level 被指派者解密本住民 → 准', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      expect(s.authorizeUnmask(patientReaderCtx(PAT), { patient: PAT, field: 'national-id' }).allowed).toBe(true);
    });
  });

  describe('A4 deny（故意違規被擋，403 穩定碼）', () => {
    it('未被指派者顯式要求解密 → requireUnmask 丟 403 INSUFFICIENT_SCOPE', () => {
      const s = new PiiUnmaskService();
      expect(() => s.requireUnmask(readerCtx(), { patient: PAT, field: 'national-id' }))
        .toThrow(/LTCS-AUTHZ-010-INSUFFICIENT-SCOPE/);
    });

    it('非機構管理人（無 PiiUnmaskAssignment.c scope）指派 → 丟 403 INSUFFICIENT_SCOPE', () => {
      const s = new PiiUnmaskService();
      expect(() => s.assign(readerCtx(), NURSE)).toThrow(/LTCS-AUTHZ-010-INSUFFICIENT-SCOPE/);
      // 陰性對照：有管理 scope 則成功
      expect(() => s.assign(adminCtx(), NURSE)).not.toThrow();
    });

    it('被指派後解密仍走 decision；授權者不丟（陰性對照）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      expect(() => s.requireUnmask(readerCtx(), { patient: PAT, field: 'national-id' })).not.toThrow();
    });
  });

  describe('A4 跨租戶自管不可越界', () => {
    it('A 租戶管理人指派 → 只在 A 生效；同一 principal 在 B 租戶脈絡 → 拒', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(TENANT_A), NURSE);
      expect(s.isAssigned(TENANT_A, NURSE)).toBe(true);
      expect(s.isAssigned(TENANT_B, NURSE)).toBe(false);
      // 同一人帶 B 租戶 token 讀 → 拒（指派不跨租戶外洩）
      expect(s.authorizeUnmask(readerCtx(TENANT_B, NURSE), { patient: PAT }).allowed).toBe(false);
    });

    it('A 管理人指定 targetTenant=B 指派 → 丟 403 CROSS-TENANT（自管越界被擋）', () => {
      const s = new PiiUnmaskService();
      expect(() => s.assign(adminCtx(TENANT_A), NURSE, TENANT_B)).toThrow(/LTCS-AUTHZ-011-CROSS-TENANT/);
      // 陰性對照：顯式指定本租戶 A → 成功
      expect(() => s.assign(adminCtx(TENANT_A), NURSE, TENANT_A)).not.toThrow();
    });

    it('A 管理人不能撤銷 B 租戶指派（跨租戶 revoke 越界被擋）', () => {
      const s = new PiiUnmaskService();
      expect(() => s.revoke(adminCtx(TENANT_A), NURSE, TENANT_B)).toThrow(/LTCS-AUTHZ-011-CROSS-TENANT/);
    });
  });

  describe('A4 patient-scope 三過閘', () => {
    it('patient-level 解密「他住民」→ 拒（cross-patient）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      const d = s.authorizeUnmask(patientReaderCtx(PAT), { patient: 'pat-OTHER' });
      expect(d.allowed).toBe(false);
      expect(d.reason).toBe('cross-patient');
    });

    it('patient-level 但缺 patient context → 拒（missing-patient-context）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      const noPat = ctx({ tenant: TENANT_A, subject: NURSE, scope: 'patient/Patient.r' });
      const d = s.authorizeUnmask(noPat, { patient: PAT });
      expect(d.allowed).toBe(false);
      expect(d.reason).toBe('missing-patient-context');
    });

    it('user-level 被指派者不受單一 patient 限制（可跨住民解密本租戶）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      expect(s.authorizeUnmask(readerCtx(), { patient: 'pat-ANY' }).allowed).toBe(true);
    });
  });

  describe('fail-closed 與撤銷', () => {
    it('無 subject（無可辨識請求者）→ 拒（no-principal）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      const noSub = ctx({ tenant: TENANT_A, subject: undefined, scope: 'user/Patient.r' });
      const d = s.authorizeUnmask(noSub, { patient: PAT });
      expect(d.allowed).toBe(false);
      expect(d.reason).toBe('no-principal');
    });

    it('撤銷後 → 由准轉拒（狀態變更鑑別力）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      expect(s.authorizeUnmask(readerCtx(), { patient: PAT }).allowed).toBe(true);
      s.revoke(adminCtx(), NURSE);
      expect(s.authorizeUnmask(readerCtx(), { patient: PAT }).allowed).toBe(false);
    });
  });

  describe('A7 稽核（who/when/欄位/住民）', () => {
    it('指派與解密各留稽核條目，含 who/tenant/時戳，解密含欄位與住民', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      s.authorizeUnmask(readerCtx(), { patient: PAT, field: 'national-id' }); // allow
      s.authorizeUnmask(ctx({ tenant: TENANT_A, subject: 'stranger', scope: 'user/Patient.r' }), { patient: PAT, field: 'national-id' }); // deny

      const log = s.auditEntries();
      const assignEntry = log.find((e) => e.event === 'assign');
      expect(assignEntry).toMatchObject({ who: ADMIN_A, tenant: TENANT_A, target: NURSE });
      expect(typeof assignEntry?.at).toBe('string');

      const allow = log.find((e) => e.event === 'unmask-allow');
      expect(allow).toMatchObject({ who: NURSE, tenant: TENANT_A, patient: PAT, field: 'national-id' });

      const deny = log.find((e) => e.event === 'unmask-deny');
      expect(deny).toMatchObject({ who: 'stranger', patient: PAT, field: 'national-id', reason: 'not-assigned' });
    });
  });

  describe('退修（對抗審 F1/F2/F7）', () => {
    it('F1：patient-scope 省略 target patient → 拒 missing-patient-context（修 fail-open；附陰性對照）', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      // 省略 target patient：以前 fail-open 誤准，修後應拒。
      const d = s.authorizeUnmask(patientReaderCtx(PAT), { field: 'national-id' });
      expect(d.allowed).toBe(false);
      expect(d.reason).toBe('missing-patient-context');
      // 陰性對照：帶對的住民 → 准（鑑別力）。
      expect(s.authorizeUnmask(patientReaderCtx(PAT), { patient: PAT, field: 'national-id' }).allowed).toBe(true);
    });

    it('F2：patient 層/萬用 token 不得冒充機構管理人（scope 升級旁路被擋；附陰性對照）', () => {
      const s = new PiiUnmaskService();
      const patientAdmin = ctx({ tenant: TENANT_A, subject: 'x', scope: `patient/${PII_ADMIN_SCOPE_RESOURCE}.c` });
      const userWildcard = ctx({ tenant: TENANT_A, subject: 'x', scope: 'user/*.c' });
      const systemWildcard = ctx({ tenant: TENANT_A, subject: 'x', scope: 'system/*.c' });
      expect(() => s.assign(patientAdmin, NURSE)).toThrow(/LTCS-AUTHZ-010-INSUFFICIENT-SCOPE/);
      expect(() => s.assign(userWildcard, NURSE)).toThrow(/LTCS-AUTHZ-010-INSUFFICIENT-SCOPE/);
      expect(() => s.assign(systemWildcard, NURSE)).toThrow(/LTCS-AUTHZ-010-INSUFFICIENT-SCOPE/);
      // 陰性對照：user 層明確能力位（既有 adminCtx）＋system 層明確能力位 → 准。
      expect(() => s.assign(adminCtx(), NURSE)).not.toThrow();
      const systemAdmin = ctx({ tenant: TENANT_A, subject: 'x', scope: `system/${PII_ADMIN_SCOPE_RESOURCE}.c` });
      expect(() => s.assign(systemAdmin, NURSE)).not.toThrow();
    });

    it('F7：requireUnmask 依 reason 回專屬穩定碼', () => {
      const s = new PiiUnmaskService();
      s.assign(adminCtx(), NURSE);
      // not-assigned → INSUFFICIENT_SCOPE(010)
      expect(() => s.requireUnmask(ctx({ tenant: TENANT_A, subject: 'stranger', scope: 'user/Patient.r' }), { patient: PAT }))
        .toThrow(/LTCS-AUTHZ-010-INSUFFICIENT-SCOPE/);
      // cross-patient → CROSS_PATIENT(014)
      expect(() => s.requireUnmask(patientReaderCtx(PAT), { patient: 'pat-OTHER' }))
        .toThrow(/LTCS-AUTHZ-014-CROSS-PATIENT/);
      // missing-patient-context（patient-scope 省略 target）→ MISSING_PATIENT_CONTEXT(008)
      expect(() => s.requireUnmask(patientReaderCtx(PAT), { field: 'national-id' }))
        .toThrow(/LTCS-AUTHZ-008-MISSING-PATIENT-CONTEXT/);
    });
  });
});
