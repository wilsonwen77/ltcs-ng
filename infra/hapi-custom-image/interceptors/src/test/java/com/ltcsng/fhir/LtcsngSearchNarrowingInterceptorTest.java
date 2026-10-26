package com.ltcsng.fhir;

import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.interceptor.auth.AuthorizedList;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * SearchNarrowing 專屬單元（Codex R3 Minor m1）：patient-scope 推論側信道封鎖 + 窄化 + 不誤殺。
 * 自簽 token + mock RequestDetails，不起容器。涵蓋 R2(_has/_filter/chained) + R3-M1(_include/_revinclude)
 * + R3-M2(_summary=count/_count=0) + R3-M3(history)；user-scope 不擋；buildAuthorizedList 窄化本人 compartment。
 */
class LtcsngSearchNarrowingInterceptorTest {

    private TestJwt t;
    private LtcsngSearchNarrowingInterceptor itc;
    private String patientToken;
    private String userToken;

    @BeforeEach
    void setup() throws Exception {
        t = new TestJwt();
        SmartAuthConfig cfg = new SmartAuthConfig(TestJwt.ISSUER, "https://unused/jwks", TestJwt.AUDIENCE, "tenant");
        SmartJwtValidator v = new SmartJwtValidator(t.jwkSource, TestJwt.ISSUER, TestJwt.AUDIENCE);
        itc = new LtcsngSearchNarrowingInterceptor(cfg, v);
        patientToken = t.sign(TestJwt.base()
                .claim("scope", "patient/*.*").claim("patient", "pat-A1").claim("tenant", "A").build());
        userToken = t.sign(TestJwt.base()
                .claim("scope", "user/*.*").claim("tenant", "A").build());
    }

    private RequestDetails req(String token, RestOperationTypeEnum op, Map<String, String[]> params) {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + token);
        when(rd.getRestOperationType()).thenReturn(op);
        when(rd.getParameters()).thenReturn(params);
        return rd;
    }

    private Map<String, String[]> p(String k, String v) {
        Map<String, String[]> m = new HashMap<>();
        m.put(k, new String[]{v});
        return m;
    }

    // ── patient-scope 推論向量 → 403 ──
    @Test void block_has()        { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_has:Observation:performer:subject", "Patient/pat-OTHER")); }
    @Test void block_filter()     { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_filter", "subject eq Patient/pat-OTHER")); }
    @Test void block_chained()    { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("subject.name", "X")); }
    @Test void block_not()        { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("code:not", "x")); }
    @Test void block_include()    { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_include", "Observation:subject")); }
    @Test void block_revinclude() { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_revinclude", "Observation:performer")); }
    @Test void block_summaryCount(){ assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_summary", "count")); }
    @Test void block_count0()     { assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_count", "0")); }
    @Test void block_historyType(){ assertReject(RestOperationTypeEnum.HISTORY_TYPE, new HashMap<>()); }
    @Test void block_historyInstance(){ assertReject(RestOperationTypeEnum.HISTORY_INSTANCE, new HashMap<>()); }
    @Test void block_vread(){ assertReject(RestOperationTypeEnum.VREAD, new HashMap<>()); }          // R4
    @Test void block_count00(){ assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_count", "00")); } // R4 前導零
    @Test void block_countNonNumeric(){ assertReject(RestOperationTypeEnum.SEARCH_TYPE, p("_count", "x")); } // R4 非數字 fail-closed

    // ── R4 Bundle entry.request.url 推論 → 擋 ──
    @Test void block_bundleEntry_history() {
        org.hl7.fhir.r4.model.Bundle b = bundleWithEntryUrl("Observation/1/_history");
        assertThrowsBundle(b);
    }
    @Test void block_bundleEntry_has() {
        org.hl7.fhir.r4.model.Bundle b = bundleWithEntryUrl("Patient?_has:Observation:performer:subject=Patient/pat-OTHER");
        assertThrowsBundle(b);
    }
    @Test void block_bundleEntry_count0() {
        org.hl7.fhir.r4.model.Bundle b = bundleWithEntryUrl("Observation?_count=0");
        assertThrowsBundle(b);
    }
    @Test void pass_bundleEntry_normal() {
        assertDoesNotThrowBundle(bundleWithEntryUrl("Observation?code=1234-5"));
    }
    // R5 誤殺修：參數值含 _history 的字串不得被路徑段判定誤擋。
    @Test void pass_bundleEntry_nameHistoryValue() {
        assertDoesNotThrowBundle(bundleWithEntryUrl("Patient?name=_history"));
    }

    private void assertDoesNotThrowBundle(org.hl7.fhir.r4.model.Bundle b) {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + patientToken);
        when(rd.getResource()).thenReturn(b);
        assertDoesNotThrow(() -> itc.rejectInferenceInBundleEntries(rd));
    }

    private org.hl7.fhir.r4.model.Bundle bundleWithEntryUrl(String url) {
        org.hl7.fhir.r4.model.Bundle b = new org.hl7.fhir.r4.model.Bundle();
        b.setType(org.hl7.fhir.r4.model.Bundle.BundleType.TRANSACTION);
        org.hl7.fhir.r4.model.Bundle.BundleEntryComponent e = b.addEntry();
        e.getRequest().setMethod(org.hl7.fhir.r4.model.Bundle.HTTPVerb.GET).setUrl(url);
        return b;
    }

    private void assertThrowsBundle(org.hl7.fhir.r4.model.Bundle b) {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + patientToken);
        when(rd.getResource()).thenReturn(b);
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class,
                () -> itc.rejectInferenceInBundleEntries(rd));
        org.junit.jupiter.api.Assertions.assertTrue(ex.getMessage().contains("LTCS-AUTHZ-016"));
    }

    // ── 反向不誤殺（patient-scope 正常搜尋）──
    @Test void pass_normalSearchParam() {
        assertDoesNotThrow(() -> itc.rejectInferenceSearchParams(
                req(patientToken, RestOperationTypeEnum.SEARCH_TYPE, p("code", "1234-5"))));
    }
    @Test void pass_summaryNonCount() {
        assertDoesNotThrow(() -> itc.rejectInferenceSearchParams(
                req(patientToken, RestOperationTypeEnum.SEARCH_TYPE, p("_summary", "data"))));
    }
    @Test void pass_countNonZero() {
        assertDoesNotThrow(() -> itc.rejectInferenceSearchParams(
                req(patientToken, RestOperationTypeEnum.SEARCH_TYPE, p("_count", "50"))));
    }

    // ── user-scope 不受此限 ──
    @Test void userScope_notBlocked() {
        assertDoesNotThrow(() -> itc.rejectInferenceSearchParams(
                req(userToken, RestOperationTypeEnum.HISTORY_TYPE, p("_has:Observation:performer:subject", "Patient/x"))));
    }

    // ── 窄化：patient-scope → compartment 非空；user/壞 token → null ──
    @Test void narrow_patientScope_nonNull() {
        AuthorizedList al = itc.buildAuthorizedList(req(patientToken, RestOperationTypeEnum.SEARCH_TYPE, new HashMap<>()));
        assertNotNull(al);
    }
    @Test void narrow_userScope_null() {
        assertNull(itc.buildAuthorizedList(req(userToken, RestOperationTypeEnum.SEARCH_TYPE, new HashMap<>())));
    }
    @Test void narrow_noToken_null() {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getHeader("Authorization")).thenReturn(null);
        assertNull(itc.buildAuthorizedList(rd));
    }

    private void assertReject(RestOperationTypeEnum op, Map<String, String[]> params) {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class,
                () -> itc.rejectInferenceSearchParams(req(patientToken, op, params)));
        org.junit.jupiter.api.Assertions.assertTrue(ex.getMessage().contains("LTCS-AUTHZ-016"));
    }
}
