package com.ltcsng.fhir;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.interceptor.api.Pointcut;
import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.interceptor.auth.AuthorizationInterceptor;
import ca.uhn.fhir.rest.server.interceptor.auth.PolicyEnum;
import com.nimbusds.jwt.JWTClaimsSet;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.CodeSystem;
import org.hl7.fhir.r4.model.Patient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.HashMap;

/**
 * Codex R1 #4：真執行 rule 判斷（非只數規則數）。
 * 用 AuthorizationInterceptor.applyRulesAndReturnDecision 實跑 HAPI 授權引擎，
 * 驗證 patient/X 的 token 可讀 Patient/X(ALLOW) 但不可讀 Patient/Y(DENY)。
 */
class InterceptorRuleExecutionTest {

    private static final FhirContext CTX = FhirContext.forR4();

    private TestJwt t;
    private LtcsngAuthorizationInterceptor itc;
    private String tokenPatientX;

    @BeforeEach
    void setup() throws Exception {
        t = new TestJwt();
        SmartAuthConfig cfg = new SmartAuthConfig(TestJwt.ISSUER, "https://unused/jwks", TestJwt.AUDIENCE, "tenant");
        SmartJwtValidator v = new SmartJwtValidator(t.jwkSource, TestJwt.ISSUER, TestJwt.AUDIENCE);
        itc = new LtcsngAuthorizationInterceptor(cfg, v);
        tokenPatientX = t.sign(TestJwt.base()
                .claim("scope", "patient/Patient.read")
                .claim("patient", "X")
                .claim("tenant", "A")
                .build());
    }

    private RequestDetails req() {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getRestOperationType()).thenReturn(RestOperationTypeEnum.READ);
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + tokenPatientX);
        when(rd.getTenantId()).thenReturn("A");
        when(rd.getFhirContext()).thenReturn(CTX);
        // onAnyType 的 operation 規則評估會呼叫 getServer().getFhirContext()；production 必有 server，測試補 mock。
        ca.uhn.fhir.rest.server.IRestfulServerDefaults server = mock(ca.uhn.fhir.rest.server.IRestfulServerDefaults.class);
        when(server.getFhirContext()).thenReturn(CTX);
        when(rd.getServer()).thenReturn(server);
        return rd;
    }

    private RequestDetails operationReq(String token, String resourceName) {
        RequestDetails rd = mock(RequestDetails.class);
        when(rd.getRestOperationType()).thenReturn(RestOperationTypeEnum.EXTENDED_OPERATION_TYPE);
        when(rd.getOperation()).thenReturn("$validate-code");
        when(rd.getResourceName()).thenReturn(resourceName);
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + token);
        when(rd.getTenantId()).thenReturn("A");
        when(rd.getFhirContext()).thenReturn(CTX);
        ca.uhn.fhir.rest.server.IRestfulServerDefaults server = mock(ca.uhn.fhir.rest.server.IRestfulServerDefaults.class);
        when(server.getFhirContext()).thenReturn(CTX);
        when(rd.getServer()).thenReturn(server);
        return rd;
    }

    @Test
    void patientX_canRead_ownRecord_ALLOW() {
        Patient x = new Patient();
        x.setId("Patient/X");
        AuthorizationInterceptor.Verdict verdict = itc.applyRulesAndReturnDecision(
                RestOperationTypeEnum.READ, req(), null, new IdType("Patient", "X"), x,
                Pointcut.STORAGE_PRESHOW_RESOURCES);
        assertEquals(PolicyEnum.ALLOW, verdict.getDecision());
    }

    @Test
    void patientX_cannotRead_otherPatientY_DENY() {
        Patient y = new Patient();
        y.setId("Patient/Y");
        AuthorizationInterceptor.Verdict verdict = itc.applyRulesAndReturnDecision(
                RestOperationTypeEnum.READ, req(), null, new IdType("Patient", "Y"), y,
                Pointcut.STORAGE_PRESHOW_RESOURCES);
        assertEquals(PolicyEnum.DENY, verdict.getDecision());
    }

    @Test
    void codeSystemRead_allowsCodeSystemValidateCode_butDeniesValueSetValidateCode() throws Exception {
        String token = t.sign(TestJwt.base()
                .claim("scope", "user/CodeSystem.read")
                .claim("tenant", "A")
                .build());

        AuthorizationInterceptor.Verdict codeSystemVerdict = itc.applyRulesAndReturnDecision(
                RestOperationTypeEnum.EXTENDED_OPERATION_TYPE,
                operationReq(token, "CodeSystem"), null, null, null,
                Pointcut.SERVER_INCOMING_REQUEST_PRE_HANDLED);
        assertEquals(PolicyEnum.ALLOW, codeSystemVerdict.getDecision());

        AuthorizationInterceptor.Verdict valueSetVerdict = itc.applyRulesAndReturnDecision(
                RestOperationTypeEnum.EXTENDED_OPERATION_TYPE,
                operationReq(token, "ValueSet"), null, null, null,
                Pointcut.SERVER_INCOMING_REQUEST_PRE_HANDLED);
        assertEquals(PolicyEnum.DENY, valueSetVerdict.getDecision());
    }

    @Test
    void terminologyAdmin_writeRuleAllowsOnlyManagedNhiCodeSystemInstance() throws Exception {
        String token = t.sign(TestJwt.base().claim("ltcsng_terminology_admin", true).build());
        RequestDetails rd = req();
        when(rd.getRestOperationType()).thenReturn(RestOperationTypeEnum.UPDATE);
        when(rd.getHeader("Authorization")).thenReturn("Bearer " + token);
        when(rd.getTenantId()).thenReturn(null);
        when(rd.getResourceName()).thenReturn("CodeSystem");
        when(rd.getUserData()).thenReturn(new HashMap<>());

        CodeSystem managed = new CodeSystem();
        managed.setId("CodeSystem/ltcs-NHIDrugCode");
        managed.setUrl("https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode");
        AuthorizationInterceptor.Verdict managedVerdict = itc.applyRulesAndReturnDecision(
                RestOperationTypeEnum.UPDATE, rd, null,
                new IdType("CodeSystem", "ltcs-NHIDrugCode"), managed,
                Pointcut.STORAGE_PRESTORAGE_RESOURCE_UPDATED);
        assertEquals(PolicyEnum.ALLOW, managedVerdict.getDecision());

        CodeSystem other = new CodeSystem();
        other.setId("CodeSystem/other");
        other.setUrl("https://example.invalid/CodeSystem/other");
        AuthorizationInterceptor.Verdict otherVerdict = itc.applyRulesAndReturnDecision(
                RestOperationTypeEnum.UPDATE, rd, null,
                new IdType("CodeSystem", "other"), other,
                Pointcut.STORAGE_PRESTORAGE_RESOURCE_UPDATED);
        assertEquals(PolicyEnum.DENY, otherVerdict.getDecision());
    }
}
