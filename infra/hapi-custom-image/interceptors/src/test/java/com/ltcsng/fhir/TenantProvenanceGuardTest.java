package com.ltcsng.fhir;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.parser.IParser;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.Bundle;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * server 層 per-entry 租戶歸屬 guard 單元（整合輪 Stage 1）。requestTenant=tenant-A。
 * 負向＝故意違規被擋（他租戶／無 tag／多 tag／偽造 Provenance 租戶）；正向＝本租戶通過；
 * 並模擬 transaction Bundle 逐 entry 強制（他租戶 entry→擋、本租戶→過）。
 */
class TenantProvenanceGuardTest {

    private static final FhirContext CTX = FhirContext.forR4();
    private static final IParser JSON = CTX.newJsonParser();
    private static final String TENANT_A = "tenant-A";
    private final TenantProvenanceGuard guard = new TenantProvenanceGuard();

    private IBaseResource parse(String json) { return JSON.parseResource(json); }
    private void run(String json, String tenant) { guard.assertTenant(parse(json), tenant); }

    private String resWithTenant(String type, String tenantCode) {
        return "{\"resourceType\":\"" + type + "\",\"meta\":{\"security\":[{"
                + "\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"" + tenantCode + "\"}]}}";
    }

    // ── 正向：本租戶標記 → 通過 ──
    @Test void pass_sameTenant() {
        assertDoesNotThrow(() -> run(resWithTenant("Observation", "tenant-A"), TENANT_A));
    }
    @Test void pass_sameTenant_withOtherNonTenantSecurity() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"Observation\",\"meta\":{\"security\":["
            + "{\"system\":\"http://terminology.hl7.org/CodeSystem/v3-ActReason\",\"code\":\"HTEST\"},"
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"tenant-A\"}]}}", TENANT_A));
    }

    // ── 負向：故意違規被擋 ──
    @Test void block_foreignTenant() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class,
            () -> run(resWithTenant("Observation", "tenant-B"), TENANT_A));
        assertTrue(ex.getMessage().contains(TenantProvenanceGuard.CODE_CROSS_TENANT));
        assertTrue(!ex.getMessage().contains("tenant-B"));   // 不洩漏他租戶碼
    }
    @Test void block_noTenantTag() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class,
            () -> run("{\"resourceType\":\"Observation\"}", TENANT_A));
        assertTrue(ex.getMessage().contains(TenantProvenanceGuard.CODE_UNATTRIBUTABLE));
    }
    @Test void block_multiTenantTag() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Observation\",\"meta\":{\"security\":["
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"tenant-A\"},"
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"tenant-B\"}]}}", TENANT_A));
        assertTrue(ex.getMessage().contains(TenantProvenanceGuard.CODE_CROSS_TENANT));
    }
    @Test void block_nonSystemTagTreatedAsUntagged() {
        // 只有別 system 的 security、無本系統租戶標記 → 視為無法歸屬 → 擋。
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Observation\",\"meta\":{\"security\":["
            + "{\"system\":\"https://other.example/tenant\",\"code\":\"tenant-A\"}]}}", TENANT_A));
    }
    @Test void block_missingRequestTenant() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class,
            () -> run(resWithTenant("Observation", "tenant-A"), null));
        assertTrue(ex.getMessage().contains(TenantProvenanceGuard.CODE_UNATTRIBUTABLE));
    }

    // ── Provenance 本體：偽造他租戶 Provenance（b 併入 c 的租戶面）→ 擋 ──
    @Test void block_foreignTenantProvenance() {
        assertThrows(ForbiddenOperationException.class,
            () -> run(resWithTenant("Provenance", "tenant-B"), TENANT_A));
    }

    // ── 模擬 transaction：逐 entry.resource 強制（HAPI 對每筆 entry 觸發 STORAGE_PRESTORAGE）──
    @Test void transaction_foreignTenantEntry_blocked() {
        Bundle b = (Bundle) parse(
            "{\"resourceType\":\"Bundle\",\"type\":\"transaction\",\"entry\":["
            + "{\"resource\":" + resWithTenant("Observation", "tenant-A") + "},"
            + "{\"resource\":" + resWithTenant("Condition", "tenant-B") + "}]}");   // 第二筆他租戶
        boolean blocked = false;
        for (Bundle.BundleEntryComponent e : b.getEntry()) {
            try {
                guard.assertTenant(e.getResource(), TENANT_A);
            } catch (ForbiddenOperationException ex) {
                blocked = true;   // 他租戶 entry 落地前被擋
            }
        }
        assertTrue(blocked);
    }
    @Test void transaction_allSameTenant_pass() {
        Bundle b = (Bundle) parse(
            "{\"resourceType\":\"Bundle\",\"type\":\"transaction\",\"entry\":["
            + "{\"resource\":" + resWithTenant("Observation", "tenant-A") + "},"
            + "{\"resource\":" + resWithTenant("Condition", "tenant-A") + "}]}");
        assertDoesNotThrow(() -> {
            for (Bundle.BundleEntryComponent e : b.getEntry()) guard.assertTenant(e.getResource(), TENANT_A);
        });
    }

    // ── Minor1(Codex)：唯一性以原始 tag 數判定，Set 去重不得假通過 ──
    @Test void block_duplicateSameTenantTags() {
        // 兩個同碼 tenant-A tag → 非唯一 → AMBIGUOUS（舊 Set 去重會誤放行）。
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Observation\",\"meta\":{\"security\":["
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"tenant-A\"},"
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"tenant-A\"}]}}", TENANT_A));
        assertTrue(ex.getMessage().contains(TenantProvenanceGuard.CODE_CROSS_TENANT));
    }
    @Test void block_tenantTagPlusBlankCodeSameSystem() {
        // 合法 tag + 同 system 空白 code tag → 兩個 tag → 非唯一 → 擋。
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Observation\",\"meta\":{\"security\":["
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"tenant-A\"},"
            + "{\"system\":\"https://ltcs-ng.tw/fhir/tenant\",\"code\":\"\"}]}}", TENANT_A));
    }
}
