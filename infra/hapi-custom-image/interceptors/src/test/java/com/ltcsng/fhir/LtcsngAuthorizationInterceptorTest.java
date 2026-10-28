package com.ltcsng.fhir;

import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.exceptions.AuthenticationException;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRule;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.hl7.fhir.r4.model.CodeSystem;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.ValueSet;

import java.util.List;
import java.util.HashMap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 故意違規矩陣 ①(無token→401)、⑥(跨租戶→403)、壞token→401、陽性對照。 */
class LtcsngAuthorizationInterceptorTest {

    private TestJwt t;
    private LtcsngAuthorizationInterceptor itc;

    @BeforeEach
    void setup() throws Exception {
        t = new TestJwt();
        SmartAuthConfig cfg = new SmartAuthConfig(TestJwt.ISSUER, "https://unused/jwks", TestJwt.AUDIENCE, "tenant");
        SmartJwtValidator v = new SmartJwtValidator(t.jwkSource, TestJwt.ISSUER, TestJwt.AUDIENCE);
        itc = new LtcsngAuthorizationInterceptor(cfg, v);
    }

    private RequestDetails req(String authHeader, RestOperationTypeEnum op, String tenant) {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getRestOperationType()).thenReturn(op);
        when(rd.getHeader("Authorization")).thenReturn(authHeader);
        when(rd.getTenantId()).thenReturn(tenant);
        return rd;
    }

    @Test
    void noToken_dataRequest_throws401() {
        RequestDetails rd = req(null, RestOperationTypeEnum.READ, "A");
        assertThrows(AuthenticationException.class, () -> itc.buildRuleList(rd));
    }

    @Test
    void noToken_metadata_rulesetIsMetadataPlusDeny_not_allowAll() {
        // Codex R2b：匿名 metadata 必須是「metadata allow + denyAll」=2 條，
        // 而非 allowAll()=1 條（過寬）。size==2 精確區分修正前後。
        RequestDetails rd = req(null, RestOperationTypeEnum.METADATA, null);
        List<IAuthRule> rules = itc.buildRuleList(rd);
        assertEquals(2, rules.size(), "匿名 metadata 應為 metadata-allow + denyAll，非 allowAll");
    }

    @Test
    void badToken_throws401() {
        RequestDetails rd = req("Bearer not-a-jwt", RestOperationTypeEnum.READ, "A");
        assertThrows(AuthenticationException.class, () -> itc.buildRuleList(rd));
    }

    @Test
    void crossTenant_throws403() throws Exception {
        String tok = t.sign(TestJwt.base().claim("scope", "patient/*.read").claim("tenant", "A").build());
        RequestDetails rd = req("Bearer " + tok, RestOperationTypeEnum.READ, "B");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(rd));
    }

    @Test
    void sameTenant_validToken_returnsRules() throws Exception {
        String tok = t.sign(TestJwt.base().claim("scope", "patient/*.read").claim("tenant", "A").build());
        RequestDetails rd = req("Bearer " + tok, RestOperationTypeEnum.READ, "A");
        List<IAuthRule> rules = itc.buildRuleList(rd);
        assertFalse(rules.isEmpty());
    }

    @Test
    void systemScope_resourceRead_stillTenantChecked_throws403() throws Exception {
        // Codex 退修：system token 對一般資源 READ 仍須驗租戶（無 tenant→擋），防跨租戶讀寫病患
        String tok = t.sign(TestJwt.base().claim("scope", "system/*.*").build()); // 無 tenant claim
        RequestDetails rd = req("Bearer " + tok, RestOperationTypeEnum.READ, "tenant-A");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(rd));
    }

    @Test
    void systemScopeNoAdminClaim_reindex_throws403() throws Exception {
        // Codex M-7：僅 system scope、無 ltcsng_admin claim → $reindex 不豁免租戶 → 擋（防全域 reindex DoS/最小權限）
        String tok = t.sign(TestJwt.base().claim("scope", "system/*.*").build());
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getRestOperationType()).thenReturn(RestOperationTypeEnum.EXTENDED_OPERATION_SERVER);
        when(rd.getOperation()).thenReturn("$reindex");
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + tok);
        when(rd.getTenantId()).thenReturn(null);
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(rd));
    }

    @Test
    void adminClaim_reindex_exemptFromTenant() throws Exception {
        // 持專用 ltcsng_admin=reindex claim → $reindex 租戶豁免、不丟
        String tok = t.sign(TestJwt.base().claim("ltcsng_admin", "reindex").build());
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getRestOperationType()).thenReturn(RestOperationTypeEnum.EXTENDED_OPERATION_SERVER);
        when(rd.getOperation()).thenReturn("$reindex");
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + tok);
        when(rd.getTenantId()).thenReturn(null);
        List<IAuthRule> rules = itc.buildRuleList(rd); // 不應丟
        assertFalse(rules.isEmpty());
    }

    @Test
    void nonWhitelistedServerOp_system_stillTenantChecked_throws403() throws Exception {
        // 非白名單 server op（例如 $export）即使 system scope 也須驗租戶（無 tenant→擋）
        String tok = t.sign(TestJwt.base().claim("scope", "system/*.*").build());
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getRestOperationType()).thenReturn(RestOperationTypeEnum.EXTENDED_OPERATION_SERVER);
        when(rd.getOperation()).thenReturn("$export");
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + tok);
        when(rd.getTenantId()).thenReturn("tenant-A");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(rd));
    }

    @Test
    void tenantUser_canReadGlobalCodeSystem_butCannotWriteIt() throws Exception {
        String tok = t.sign(TestJwt.base().claim("scope", "user/CodeSystem.read").claim("tenant", "tenant-A").build());
        RequestDetails read = req("Bearer " + tok, RestOperationTypeEnum.READ, null);
        when(read.getResourceName()).thenReturn("CodeSystem");
        // Codex Minor #5：唯讀只開放到「指定的受控碼表」本身；按固定 id 讀才放行。
        when(read.getId()).thenReturn(new IdType("CodeSystem", "ltcs-NHIDrugCode"));
        assertFalse(itc.buildRuleList(read).isEmpty());

        // Minor #5：對非指定 CodeSystem（或不帶 id 的列舉式讀）不再放行全域唯讀 → 跨租戶 deny。
        RequestDetails readOther = req("Bearer " + tok, RestOperationTypeEnum.READ, null);
        when(readOther.getResourceName()).thenReturn("CodeSystem");
        when(readOther.getId()).thenReturn(new IdType("CodeSystem", "some-other-codesystem"));
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(readOther));

        String writeTok = t.sign(TestJwt.base().claim("scope", "user/CodeSystem.write").claim("tenant", "tenant-A").build());
        RequestDetails write = req("Bearer " + writeTok, RestOperationTypeEnum.UPDATE, null);
        when(write.getResourceName()).thenReturn("CodeSystem");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(write));
    }

    @Test
    void terminologyAdmin_canMaintainOnlyGlobalCodeSystem() throws Exception {
        String tok = t.sign(TestJwt.base().claim("ltcsng_terminology_admin", true).build());
        RequestDetails codeSystem = req("Bearer " + tok, RestOperationTypeEnum.UPDATE, null);
        when(codeSystem.getResourceName()).thenReturn("CodeSystem");
        when(codeSystem.getUserData()).thenReturn(new HashMap<>());
        List<IAuthRule> rules = itc.buildRuleList(codeSystem);
        assertTrue(rules.stream().anyMatch(x -> "terminology-admin-write".equals(x.getName())));
        CodeSystem managed = new CodeSystem();
        managed.setId("CodeSystem/ltcs-NHIDrugCode");
        managed.setUrl("https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode");
        assertDoesNotThrow(() -> itc.tenantGuardPreCreate(managed, codeSystem),
                "global CodeSystem must bypass tenant tag guard only after verified admin claim");

        CodeSystem other = new CodeSystem();
        other.setId("CodeSystem/other");
        other.setUrl("https://example.invalid/CodeSystem/other");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreCreate(other, codeSystem));
        when(codeSystem.getId()).thenReturn(new IdType("CodeSystem", "ltcs-NHIDrugCode"));
        assertDoesNotThrow(() -> itc.tenantGuardPreDelete(null, codeSystem),
                "HAPI id-based DELETE may omit the resource; the fixed request id remains sufficient");

        RequestDetails otherDelete = req("Bearer " + tok, RestOperationTypeEnum.DELETE, null);
        when(otherDelete.getResourceName()).thenReturn("CodeSystem");
        when(otherDelete.getUserData()).thenReturn(new HashMap<>());
        when(otherDelete.getId()).thenReturn(new IdType("CodeSystem", "other"));
        otherDelete.getUserData().put(LtcsngAuthorizationInterceptor.UD_TERMINOLOGY_ADMIN, Boolean.TRUE);
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreDelete(null, otherDelete));

        // ValueSet 現已納入受控術語：terminology-admin 授權層放行（維護細節見
        // terminologyAdmin_canMaintainManagedValueSets_butNotOthers）。
        RequestDetails valueSet = req("Bearer " + tok, RestOperationTypeEnum.UPDATE, null);
        when(valueSet.getResourceName()).thenReturn("ValueSet");
        when(valueSet.getUserData()).thenReturn(new HashMap<>());
        assertFalse(itc.buildRuleList(valueSet).isEmpty());
    }

    @Test
    void nonAdmin_cannotWriteManagedCodeSystem_defaultDeny() throws Exception {
        // Codex 整合退修 Major #1（雙層防禦）：DEFAULT 分區、持 CodeSystem.write 但【無】terminology-admin
        // claim 的使用者——
        //   第一層（授權）：DEFAULT 分區保留，buildRuleList 直接拒（LTCS-AUTHZ-021，Codex delta #5）。
        //   第二層（落地）：即使資源進到 storage hook，仍「預設拒絕」覆寫受控碼表（LTCS-AUTHZ-020）。
        String tok = t.sign(TestJwt.base().claim("scope", "user/CodeSystem.write").claim("tenant", "DEFAULT").build());
        RequestDetails write = req("Bearer " + tok, RestOperationTypeEnum.UPDATE, "DEFAULT");
        when(write.getResourceName()).thenReturn("CodeSystem");
        when(write.getUserData()).thenReturn(new HashMap<>());
        // 第一層：授權即擋
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(write));

        // 第二層（獨立驗 storage hook，模擬資源已進落地階段）：
        // 1) 直接覆寫受控碼表（id+canonical 皆正確）→ 預設 deny
        CodeSystem managed = new CodeSystem();
        managed.setId("CodeSystem/ltcs-NHIDrugCode");
        managed.setUrl("https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreCreate(managed, write));

        // 2) 影子攻擊：固定 id、換掉 url（繞過只按 canonical 擋的後端）→ 仍被 id 命中 deny
        CodeSystem idShadow = new CodeSystem();
        idShadow.setId("CodeSystem/ltcs-NHIDrugCode");
        idShadow.setUrl("https://evil.invalid/CodeSystem/x");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreUpdate(null, idShadow, write));

        // 3) 影子攻擊：正確 canonical、換掉 id → 仍被 canonical 命中 deny
        CodeSystem urlShadow = new CodeSystem();
        urlShadow.setId("CodeSystem/sneaky-id");
        urlShadow.setUrl("https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreCreate(urlShadow, write));

        // 4) 按固定 id DELETE 受控碼表（resource 為 null）→ 預設 deny
        when(write.getId()).thenReturn(new IdType("CodeSystem", "ltcs-NHIDrugCode"));
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreDelete(null, write));

        // 5) 非受控的一般 CodeSystem 寫入不應被本預設拒絕閘擋（交回既有租戶 guard 判定；此處不應出現 AUTHZ-020）
        RequestDetails ordRd = req("Bearer " + tok, RestOperationTypeEnum.UPDATE, "DEFAULT");
        when(ordRd.getResourceName()).thenReturn("CodeSystem");
        when(ordRd.getUserData()).thenReturn(new HashMap<>());
        CodeSystem ordinary = new CodeSystem();
        ordinary.setId("CodeSystem/ordinary");
        ordinary.setUrl("https://example.org/CodeSystem/ordinary");
        try {
            itc.tenantGuardPreCreate(ordinary, ordRd);
        } catch (ForbiddenOperationException e) {
            assertFalse(String.valueOf(e.getMessage()).contains("LTCS-AUTHZ-020"),
                    "非受控 CodeSystem 不應被 managed-terminology 預設拒絕閘擋下");
        }
    }

    @Test
    void defaultTenantToken_cannotEnumerateOtherCodeSystemsOrAccessBusinessResources() throws Exception {
        // Codex delta #5：非 admin 但 token tenant=DEFAULT，不得靠租戶相等在 DEFAULT 分區取得泛用存取。
        String tok = t.sign(TestJwt.base().claim("scope", "user/CodeSystem.read").claim("tenant", "DEFAULT").build());

        // 指定受控碼表唯讀 → 允許（唯一放行）
        RequestDetails managedRead = req("Bearer " + tok, RestOperationTypeEnum.READ, "DEFAULT");
        when(managedRead.getResourceName()).thenReturn("CodeSystem");
        when(managedRead.getId()).thenReturn(new IdType("CodeSystem", "ltcs-NHIDrugCode"));
        assertFalse(itc.buildRuleList(managedRead).isEmpty());

        // 讀其他 CodeSystem（非指定 id）→ LTCS-AUTHZ-021 拒
        RequestDetails otherRead = req("Bearer " + tok, RestOperationTypeEnum.READ, "DEFAULT");
        when(otherRead.getResourceName()).thenReturn("CodeSystem");
        when(otherRead.getId()).thenReturn(new IdType("CodeSystem", "some-internal-codesystem"));
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(otherRead));

        // 列舉 SEARCH → 拒
        RequestDetails search = req("Bearer " + tok, RestOperationTypeEnum.SEARCH_TYPE, "DEFAULT");
        when(search.getResourceName()).thenReturn("CodeSystem");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(search));

        // 一般業務資源在 DEFAULT 分區（非 CodeSystem）→ 拒
        RequestDetails patient = req("Bearer " + tok, RestOperationTypeEnum.READ, "DEFAULT");
        when(patient.getResourceName()).thenReturn("Patient");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(patient));
    }

    @Test
    void terminologyAdmin_canMaintainManagedValueSets_butNotOthers() throws Exception {
        // 受控術語現含兩個 ValueSet（NHIDrugCode、MedicationCode）；terminology-admin 可維護、精確命中才放行。
        String tok = t.sign(TestJwt.base().claim("ltcsng_terminology_admin", true).build());
        RequestDetails rd = req("Bearer " + tok, RestOperationTypeEnum.UPDATE, null);
        when(rd.getResourceName()).thenReturn("ValueSet");
        when(rd.getUserData()).thenReturn(new HashMap<>());
        // 授權層放行 ValueSet（terminology 型別）
        assertFalse(itc.buildRuleList(rd).isEmpty());

        ValueSet vsNhi = new ValueSet();
        vsNhi.setId("ValueSet/ltcs-NHIDrugCode");
        vsNhi.setUrl("https://fhir.ltcs-ng.tw/ValueSet/NHIDrugCode");
        assertDoesNotThrow(() -> itc.tenantGuardPreUpdate(null, vsNhi, rd), "managed NHIDrugCode ValueSet 應放行");

        ValueSet vsMed = new ValueSet();
        vsMed.setId("ValueSet/ltcs-MedicationCode");
        vsMed.setUrl("https://fhir.ltcs-ng.tw/ValueSet/MedicationCode");
        assertDoesNotThrow(() -> itc.tenantGuardPreCreate(vsMed, rd), "managed MedicationCode ValueSet 應放行");

        // 非受控 ValueSet → 拒
        ValueSet other = new ValueSet();
        other.setId("ValueSet/other");
        other.setUrl("https://example.invalid/ValueSet/other");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreCreate(other, rd));

        // 影子：受控 id、錯 canonical（admin 需型別＋id＋canonical 精確命中）→ 拒
        ValueSet shadow = new ValueSet();
        shadow.setId("ValueSet/ltcs-NHIDrugCode");
        shadow.setUrl("https://evil.invalid/ValueSet/x");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreUpdate(null, shadow, rd));
    }

    @Test
    void nonAdmin_cannotWriteManagedValueSet_dualLayer() throws Exception {
        // 非 admin 於 DEFAULT 寫受控 ValueSet：第一層授權 AUTHZ-021 擋；第二層 storage AUTHZ-020 擋。
        String tok = t.sign(TestJwt.base().claim("scope", "user/ValueSet.write").claim("tenant", "DEFAULT").build());
        RequestDetails write = req("Bearer " + tok, RestOperationTypeEnum.UPDATE, "DEFAULT");
        when(write.getResourceName()).thenReturn("ValueSet");
        when(write.getUserData()).thenReturn(new HashMap<>());
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(write)); // 第一層

        ValueSet vsNhi = new ValueSet();
        vsNhi.setId("ValueSet/ltcs-NHIDrugCode");
        vsNhi.setUrl("https://fhir.ltcs-ng.tw/ValueSet/NHIDrugCode");
        assertThrows(ForbiddenOperationException.class, () -> itc.tenantGuardPreCreate(vsNhi, write)); // 第二層
    }

    @Test
    void validateCode_onlyAllowedWhenBoundToManagedCanonical() throws Exception {
        // Codex delta-2 #5：$validate-code 僅在 url 綁定指定受控 canonical 時放行；否則不得藉此探查其他 DEFAULT CodeSystem。
        String tok = t.sign(TestJwt.base().claim("scope", "user/CodeSystem.read").claim("tenant", "DEFAULT").build());
        final String managed = "https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode";

        // 綁定指定 canonical → 允許
        RequestDetails bound = req("Bearer " + tok, RestOperationTypeEnum.EXTENDED_OPERATION_TYPE, "DEFAULT");
        when(bound.getResourceName()).thenReturn("CodeSystem");
        when(bound.getOperation()).thenReturn("$validate-code");
        when(bound.getParameters()).thenReturn(java.util.Map.of("url", new String[] { managed }, "code", new String[] { "A001" }));
        assertFalse(itc.buildRuleList(bound).isEmpty());

        final String otherUrl = "https://other.invalid/CodeSystem/x";
        // 以下各種「夾帶他碼表」途徑一律 fail-closed 拒（全局修正，非只單一 url）：
        java.util.List<java.util.Map<String, String[]>> denied = java.util.List.of(
            java.util.Map.of("code", new String[] { "A001" }),                                          // 未綁任何碼表
            java.util.Map.of("url", new String[] { otherUrl }),                                          // 綁他碼表
            java.util.Map.of("url", new String[] { managed }, "system", new String[] { otherUrl }),      // 誘餌：受控+他表混合
            java.util.Map.of("url", new String[] { managed, otherUrl }),                                 // 重複 url：受控+他表
            java.util.Map.of("system", new String[] { otherUrl }),                                       // system 指他表
            java.util.Map.of("url", new String[] { managed }, "coding", new String[] { "{\"system\":\"" + otherUrl + "\"}" }),       // coding 攜他 system
            java.util.Map.of("url", new String[] { managed }, "codeableConcept", new String[] { "{}" }), // codeableConcept（不可剖析）
            java.util.Map.of("url", new String[] { managed }, "codeSystem", new String[] { "{}" })       // inline codeSystem（不可剖析）
        );
        for (java.util.Map<String, String[]> params : denied) {
            RequestDetails rd = req("Bearer " + tok, RestOperationTypeEnum.EXTENDED_OPERATION_TYPE, "DEFAULT");
            when(rd.getResourceName()).thenReturn("CodeSystem");
            when(rd.getOperation()).thenReturn("$validate-code");
            when(rd.getParameters()).thenReturn(params);
            assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(rd),
                "應拒：" + params.keySet());
        }
    }

    @Test
    void tenantUser_cannotReuseGlobalTerminologyBypassAgainstAnotherTenant() throws Exception {
        String tok = t.sign(TestJwt.base().claim("scope", "user/CodeSystem.read")
                .claim("tenant", "tenant-A").build());

        RequestDetails readOtherTenant = req("Bearer " + tok, RestOperationTypeEnum.READ, "tenant-B");
        when(readOtherTenant.getResourceName()).thenReturn("CodeSystem");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(readOtherTenant));

        RequestDetails validateOtherTenant = req("Bearer " + tok, RestOperationTypeEnum.EXTENDED_OPERATION_TYPE, "tenant-B");
        when(validateOtherTenant.getResourceName()).thenReturn("CodeSystem");
        when(validateOtherTenant.getOperation()).thenReturn("$validate-code");
        assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(validateOtherTenant));
    }

    @Test
    void terminologyAdmin_cannotMaintainCodeSystemInsideTenantPartition() throws Exception {
        String tok = t.sign(TestJwt.base().claim("ltcsng_terminology_admin", true).build());
        for (RestOperationTypeEnum operation : List.of(RestOperationTypeEnum.UPDATE, RestOperationTypeEnum.DELETE)) {
            RequestDetails rd = req("Bearer " + tok, operation, "tenant-B");
            when(rd.getResourceName()).thenReturn("CodeSystem");
            when(rd.getUserData()).thenReturn(new HashMap<>());
            assertThrows(ForbiddenOperationException.class, () -> itc.buildRuleList(rd));
        }
    }

    @Test
    void defaultPartitionRepresentation_isExactAndBlankFailsClosed() {
        assertTrue(LtcsngAuthorizationInterceptor.isDefaultPartition(null));
        assertTrue(LtcsngAuthorizationInterceptor.isDefaultPartition("DEFAULT"));
        assertFalse(LtcsngAuthorizationInterceptor.isDefaultPartition(""));
        assertFalse(LtcsngAuthorizationInterceptor.isDefaultPartition("tenant-A"));
    }
}
