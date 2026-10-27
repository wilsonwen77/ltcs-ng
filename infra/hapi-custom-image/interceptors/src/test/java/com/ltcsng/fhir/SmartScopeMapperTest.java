package com.ltcsng.fhir;

import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRule;
import com.nimbusds.jwt.JWTClaimsSet;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * scope→rule 映射（Codex R1 #2 強化）：合法 scope 產規則；
 * 不合法/未知型別/patient 無 launch patient → fail-closed（只剩 metadata+denyAll=2）。
 * 註：IAuthRule 介面未公開 getMode()，故以規則組成條數驗證；
 * 「真執行 rule 判斷（allow/deny）」見 InterceptorRuleExecutionTest。
 */
class SmartScopeMapperTest {

    private final SmartScopeMapper m = new SmartScopeMapper();

    private int rules(String scope) {
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("scope", scope).build());
        return r.size();
    }

    @Test
    void userReadScope_7rules_withExportAndTxn() {
        // read scope → metadata + read + export(3) + transaction + denyAll = 7
        assertEquals(7, rules("user/Patient.read"), "metadata + read + export(3) + transaction + denyAll");
    }

    @Test
    void userWriteScope_5rules_noExport() {
        // SMART .write = create/update/delete → metadata + write + delete + transaction + denyAll = 5（無 read→無 export）
        assertEquals(5, rules("user/Observation.write"), "write(含 delete) + transaction，不含 export");
    }

    @Test
    void userDeleteOnlyScope_4rules() {
        // cruds 僅 d → metadata + delete + transaction + denyAll = 4（無 read/write/export）
        assertEquals(4, rules("user/Observation.d"), "delete only：metadata + delete + transaction + denyAll");
    }

    @Test
    void wildcardStar_9rules() {
        assertEquals(10, rules("user/*.*"), "metadata + read + write + delete + export(3) + validate-code + transaction + denyAll");
    }

    @Test
    void codeSystemRead_grantsValidateCodeOperation() {
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("scope", "user/CodeSystem.read").build());
        assertTrue(r.stream().anyMatch(x -> "terminology-validate-code".equals(x.getName())),
                "CodeSystem read scope must allow the read-only $validate-code operation");
    }

    @Test
    void unrelatedRead_doesNotGrantValidateCodeOperation() {
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("scope", "user/Patient.read").build());
        assertFalse(r.stream().anyMatch(x -> "terminology-validate-code".equals(x.getName())),
                "unrelated read scope must not gain terminology operation access");
    }

    @Test
    void txnRule_present_whenScopeGranted() {
        // transaction 規則存在（名稱 smart-transaction）——/intake/case 的交易 Bundle 需此放行。
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("scope", "user/*.*").build());
        assertTrue(r.stream().anyMatch(x -> "smart-transaction".equals(x.getName())),
                "有 scope → 應含 transaction 放行規則");
    }

    @Test
    void txnRule_absent_whenNoScope_failClosed() {
        // 空 scope token 不得交易：無 transaction 規則、僅 metadata + denyAll。
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().build());
        assertFalse(r.stream().anyMatch(x -> "smart-transaction".equals(x.getName())),
                "無 scope → 不得有 transaction 規則（fail-closed）");
    }

    @Test
    void patientScope_noDeleteRule() {
        // 硬約束：patient-scope「不得刪」→ 有 launch patient 的 patient/*.* 不含 delete 規則。
        // metadata + read + write + export(3) + transaction + denyAll = 8（無 delete）。
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder()
                .claim("scope", "patient/*.*").claim("patient", "X").build());
        assertEquals(9, r.size(), "patient-scope 無 delete 規則，但 wildcard read 可執行 validate-code");
        assertFalse(r.stream().anyMatch(x -> x.getName() != null && x.getName().startsWith("d:")),
                "patient-scope 不得產生 delete 規則");
    }

    @Test
    void noScope_2rules_failClosed() {
        assertEquals(2, m.map(new JWTClaimsSet.Builder().build()).size(), "無 scope → metadata + denyAll");
    }

    @Test
    void malformedScope_2rules_failClosed() {
        // 垃圾字串、空資源、非法 access → 全不符文法 → 不產生 allow
        assertEquals(2, rules("garbage patient/.read user/Patient.xyz Observation.read"),
                "不合法 scope 一律跳過，不退回 allResources");
    }

    @Test
    void unknownResourceType_2rules_failClosed() {
        assertEquals(2, rules("user/NotARealResource.read"), "未知資源型別 → 跳過（fail-closed）");
    }

    @Test
    void patientScope_withoutLaunchPatient_2rules_failClosed() {
        // patient/ context 但 token 無 patient claim → 無法限 compartment → 跳過
        assertEquals(2, rules("patient/Patient.read"), "patient scope 無 launch patient → 跳過");
    }

    @Test
    void systemScopeAlone_noAdminOps_9rules() {
        // Codex M-7：system scope 本身不授權任何 admin op（需 ltcsng_admin claim）。
        // 含 read → metadata+read+write+delete+export(3)+transaction+denyAll=9；無 reindex 等 admin op。
        assertEquals(10, rules("system/*.*"), "system scope 含 export+validate-code+transaction 但不得取得 admin operation");
    }

    @Test
    void adminClaim_reindex_grantsOneOp_3rules() {
        // 僅 ltcsng_admin=reindex、無 SMART scope → metadata + reindex op + denyAll = 3
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("ltcsng_admin", "reindex").build());
        assertEquals(3, r.size());
    }

    @Test
    void adminClaim_star_grantsAllAdminOps() {
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("ltcsng_admin", "*").build());
        assertEquals(2 + SmartScopeMapper.ADMIN_OPS.size(), r.size(), "metadata+denyAll + 全部 admin op");
    }

    @Test
    void adminOps_onlyFromDedicatedClaim_notFromScope() {
        // system/*.* scope 不產生任何 admin op
        assertTrue(SmartScopeMapper.adminOps(new JWTClaimsSet.Builder().claim("scope", "system/*.*").build()).isEmpty());
        // ltcsng_admin claim 僅取白名單內、濾掉無效 op
        assertEquals(java.util.Set.of("reindex"),
                SmartScopeMapper.adminOps(new JWTClaimsSet.Builder().claim("ltcsng_admin", "reindex bogus-op partition-management-delete-partition").build()));
    }

    @Test
    void terminologyAdminClaim_grantsOnlyCodeSystemMaintenanceRules() {
        List<IAuthRule> r = m.map(new JWTClaimsSet.Builder().claim("ltcsng_terminology_admin", true).build());
        assertTrue(r.stream().anyMatch(x -> "terminology-admin-read".equals(x.getName())));
        assertTrue(r.stream().anyMatch(x -> "terminology-admin-write".equals(x.getName())));
        assertTrue(r.stream().anyMatch(x -> "terminology-admin-delete".equals(x.getName())));
        assertTrue(r.stream().anyMatch(x -> "terminology-admin-validate-code".equals(x.getName())));
        assertEquals(6, r.size(), "metadata + CodeSystem read/write/delete/validate-code + denyAll");
    }
}
