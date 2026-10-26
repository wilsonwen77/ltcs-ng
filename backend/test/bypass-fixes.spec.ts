import { TenantAuthzService, FhirResource } from '../src/tenant/tenant-authz.service';
import { AuthzForbiddenException } from '../src/common/authz-error';

/**
 * 對抗式測試：重現 Codex R3 抓到的 3 個繞過，證明修正後一律被擋。
 * (作者不可只驗 happy-path → 這裡專打 Codex 重現的攻擊向量)
 */
const SYS = 'https://ltcs.local/tenant';
const svc = new TenantAuthzService({ tenant: { securitySystem: SYS } } as any);

const tag = (code: string) => ({ system: SYS, code });
const tagged = (type: string, id: string, codes: string[], extra: Record<string, unknown> = {}): FhirResource => ({
  resourceType: type,
  id,
  meta: { security: codes.map(tag) },
  ...extra,
});

describe('Codex R3 繞過修正 — 租戶', () => {
  it('雙標籤繞過(dual_tag)：A+B 標籤、caller=A → 不得放行 (AMBIGUOUS)', () => {
    const res = tagged('Patient', 'p1', ['A', 'B']);
    expect(() => svc.assertResource(res, 'A')).toThrow(AuthzForbiddenException);
    try { svc.assertResource(res, 'A'); } catch (e: any) {
      expect(e.getResponse().code).toBe('LTCS-AUTHZ-013-AMBIGUOUS-TENANT');
    }
  });

  it('巢狀 Bundle 繞過(nested_bundle)：外層 A、內層 Bundle 夾帶 B 資源 → 403 CROSS-TENANT', () => {
    const nested: FhirResource = {
      resourceType: 'Bundle', type: 'searchset',
      entry: [{ resource: {
        resourceType: 'Bundle', type: 'collection',
        entry: [{ resource: tagged('Patient', 'B1', ['B']) }],
      } as FhirResource }],
    };
    expect(() => svc.enforce(nested, 'A')).toThrow(/CROSS-TENANT/);
  });

  it('同租戶、單層正常 → 放行', () => {
    const ok: FhirResource = {
      resourceType: 'Bundle', type: 'searchset',
      entry: [{ resource: tagged('Patient', 'A1', ['A']) }],
    };
    expect(() => svc.enforce(ok, 'A')).not.toThrow();
  });

  it('頂層 Bundle 自身帶 B 標籤(空entry) → 不得放行(Codex模組審)', () => {
    const bundleB: FhirResource = {
      resourceType: 'Bundle', type: 'collection', id: 'bundle-B',
      meta: { security: [tag('B')] }, entry: [],
    } as FhirResource;
    expect(() => svc.enforce(bundleB, 'A')).toThrow(/CROSS-TENANT/);
  });
});

describe('Codex R3 繞過修正 — patient scope (C-2)', () => {
  it('patient token 讀同租戶他人(patient_scope_other_patient) → 403 CROSS-PATIENT', () => {
    const other = tagged('Patient', 'B', ['A']); // 同租戶 A、但不是 launch patient
    expect(() => svc.enforcePatientScope(other, 'launchPat')).toThrow(/CROSS-PATIENT/);
  });

  it('Observation subject=他人 → 403', () => {
    const obs = tagged('Observation', 'o1', ['A'], { subject: { reference: 'Patient/someoneElse' } });
    expect(() => svc.enforcePatientScope(obs, 'launchPat')).toThrow(/CROSS-PATIENT/);
  });

  it('無病人關聯、無法證明歸屬 → fail-closed 403 (UNBOUNDED)', () => {
    const noLink = tagged('Device', 'd1', ['A']);
    expect(() => svc.enforcePatientScope(noLink, 'launchPat')).toThrow(/UNBOUNDED/);
  });

  it('正好是 launch patient 本人 → 放行', () => {
    const self = tagged('Patient', 'launchPat', ['A']);
    expect(() => svc.enforcePatientScope(self, 'launchPat')).not.toThrow();
  });

  it('Observation subject=launch patient → 放行', () => {
    const obs = tagged('Observation', 'o2', ['A'], { subject: { reference: 'Patient/launchPat' } });
    expect(() => svc.enforcePatientScope(obs, 'launchPat')).not.toThrow();
  });

  it('subject=本人但 performer 夾帶他病人 → 403(Codex模組審：所有Patient參照都要檢查)', () => {
    const obs = tagged('Observation', 'o3', ['A'], {
      subject: { reference: 'Patient/launchPat' },
      performer: [{ reference: 'Patient/otherPat', display: 'Other Full Name' }],
    });
    expect(() => svc.enforcePatientScope(obs, 'launchPat')).toThrow(/CROSS-PATIENT/);
  });
});

describe('Gate#4 寫入端租戶強制', () => {
  const codes = (r: FhirResource) =>
    (r.meta?.security ?? []).filter((t) => t.system === SYS).map((t) => t.code);

  it('客戶端換 tenant(帶他租戶標籤) → 拒 CROSS-TENANT', () => {
    const body: FhirResource = { resourceType: 'Patient', meta: { security: [tag('B')] } };
    expect(() => svc.stampWriteTenant(body, 'A')).toThrow(/CROSS-TENANT/);
  });

  it('客戶端加第二 tenant(A+B) → 拒', () => {
    const body: FhirResource = { resourceType: 'Patient', meta: { security: [tag('A'), tag('B')] } };
    expect(() => svc.stampWriteTenant(body, 'A')).toThrow(AuthzForbiddenException);
  });

  it('無標籤 → 強制蓋上唯一 token 租戶 A', () => {
    const out = svc.stampWriteTenant({ resourceType: 'Patient' }, 'A');
    expect(codes(out)).toEqual(['A']);
  });

  it('保留非租戶 security tag、租戶正規化單一', () => {
    const body: FhirResource = {
      resourceType: 'Patient',
      meta: { security: [{ system: 'http://hl7.org/fhir/v3/Confidentiality', code: 'R' }, tag('A')] },
    };
    const out = svc.stampWriteTenant(body, 'A');
    expect(codes(out)).toEqual(['A']);
    expect((out.meta?.security ?? []).some((t) => t.code === 'R')).toBe(true);
  });

  it('transaction Bundle 任一 entry 他租戶 → 整批拒', () => {
    const bundle: FhirResource = {
      resourceType: 'Bundle', type: 'transaction',
      entry: [
        { resource: { resourceType: 'Patient', meta: { security: [tag('A')] } } },
        { resource: { resourceType: 'Observation', meta: { security: [tag('B')] } } },
      ],
    };
    expect(() => svc.stampWriteTenant(bundle, 'A')).toThrow(/CROSS-TENANT/);
  });

  it('transaction Bundle 全同租戶/無標 → 全蓋 A', () => {
    const bundle: FhirResource = {
      resourceType: 'Bundle', type: 'transaction',
      entry: [{ resource: { resourceType: 'Patient' } }, { resource: { resourceType: 'Observation', meta: { security: [tag('A')] } } }],
    };
    const out = svc.stampWriteTenant(bundle, 'A');
    for (const e of out.entry ?? []) expect(codes(e.resource as FhirResource)).toEqual(['A']);
  });
});
