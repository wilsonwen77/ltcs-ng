package com.ltcsng.fhir;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.parser.IParser;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * patient-scope 深掃 guard 單元測試（Gate5 §7；不起容器，直接 parse FHIR + 跑 guard）。
 * launch = pat-A1。負向＝故意違規被擋（p0b 契約向量，foreign Patient 與 Subscription.criteria 面）；
 * 正向＝反向不誤殺（本人 subject/participant/contained、純 OperationOutcome）。
 */
class PatientCompartmentGuardTest {

    private static final FhirContext CTX = FhirContext.forR4();
    private static final IParser JSON = CTX.newJsonParser();
    private static final String LAUNCH = "pat-A1";
    private final PatientCompartmentGuard guard = new PatientCompartmentGuard();

    private IBaseResource parse(String json) { return JSON.parseResource(json); }
    private void run(String json) { guard.assertSinglePatient(parse(json), LAUNCH); }

    // ───────── 反向：不得誤殺（須 ACCEPT）─────────
    @Test
    void reverse_subjectIsLaunch_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"Observation\",\"status\":\"final\",\"code\":{\"text\":\"x\"}," +
            "\"subject\":{\"reference\":\"Patient/pat-A1\"}}"));
    }

    @Test
    void reverse_appointmentParticipantActorLaunch_noTopSubject_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"Appointment\",\"status\":\"booked\"," +
            "\"participant\":[{\"actor\":{\"reference\":\"Patient/pat-A1\"},\"status\":\"accepted\"}]}"));
    }

    @Test
    void reverse_containedSubjectIsLaunch_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"CarePlan\",\"status\":\"active\",\"intent\":\"plan\"," +
            "\"subject\":{\"reference\":\"Patient/pat-A1\"}," +
            "\"contained\":[{\"resourceType\":\"Goal\",\"id\":\"g\",\"lifecycleStatus\":\"active\"," +
            "\"description\":{\"text\":\"x\"},\"subject\":{\"reference\":\"Patient/pat-A1\"}}]}"));
    }

    @Test
    void reverse_operationOutcomeNoPatient_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"OperationOutcome\",\"issue\":[{\"severity\":\"error\"," +
            "\"code\":\"processing\",\"diagnostics\":\"x\"}]}"));
    }

    // ───────── 負向：故意違規被擋（CROSS_PATIENT / UNBOUNDED）─────────
    @Test
    void block_foreignPatientRef_topLevel() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Task\",\"status\":\"requested\",\"intent\":\"order\"," +
            "\"for\":{\"reference\":\"Patient/pat-OTHER\"}}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_CROSS_PATIENT));
    }

    @Test
    void block_foreignPatientInContained() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"CarePlan\",\"status\":\"active\",\"intent\":\"plan\"," +
            "\"subject\":{\"reference\":\"Patient/pat-A1\"}," +
            "\"contained\":[{\"resourceType\":\"Goal\",\"id\":\"g\",\"lifecycleStatus\":\"active\"," +
            "\"description\":{\"text\":\"x\"},\"subject\":{\"reference\":\"Patient/pat-OTHER\"}}]}"));
    }

    @Test
    void block_V7_bundleResponseOutcome_foreignPatient() {
        // V7：他病人主體藏 entry.response.outcome 槽（BFF 只遞迴 entry.resource）→ guard 須擋。
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Bundle\",\"type\":\"transaction-response\",\"entry\":[{" +
            "\"response\":{\"status\":\"200\",\"outcome\":{\"resourceType\":\"CarePlan\"," +
            "\"status\":\"active\",\"intent\":\"plan\",\"subject\":{\"reference\":\"Patient/pat-OTHER\"}}}}]}"));
    }

    @Test
    void block_V10_dotSegmentBypass_unbindable() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Task\",\"status\":\"requested\",\"intent\":\"order\"," +
            "\"for\":{\"reference\":\"Patient/pat-A1/../pat-OTHER\"}}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_UNBOUNDED));
    }

    @Test
    void block_logicalPatientIdentifierOnly_unbindable() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Task\",\"status\":\"requested\",\"intent\":\"order\"," +
            "\"for\":{\"type\":\"Patient\",\"identifier\":{\"system\":\"s\",\"value\":\"v\"}}}"));
    }

    @Test
    void block_V9_subscriptionCriteriaForeignPatient() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Subscription\",\"status\":\"requested\",\"reason\":\"x\"," +
            "\"criteria\":\"Patient?_id=pat-OTHER\",\"channel\":{\"type\":\"rest-hook\"}}"));
    }

    @Test
    void reverse_subscriptionCriteriaLaunch_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"Subscription\",\"status\":\"requested\",\"reason\":\"x\"," +
            "\"criteria\":\"Observation?patient=pat-A1\",\"channel\":{\"type\":\"rest-hook\"}}"));
    }

    // ═════════ Codex 最終複審 Major 修正：負向回歸（故意違規被擋 + 訊息不洩漏 id）═════════

    // Major②(a)：無 type 的**絕對 URL** 指向他病人 Patient → 不得 fail-open 放行 → UNBOUNDED。
    @Test
    void block_absoluteUrlForeignPatient_unbindable() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Task\",\"status\":\"requested\",\"intent\":\"order\"," +
            "\"for\":{\"reference\":\"https://evil.example.com/fhir/Patient/pat-OTHER\"}}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_UNBOUNDED));
        assertTrue(!ex.getMessage().contains("pat-OTHER"));   // Major①：訊息不得洩漏他病人 id
    }

    // Major②(b)：**無 type** 但有 identifier（型別不明 logical 參照）→ 不得 fail-open → UNBOUNDED。
    @Test
    void block_untypedIdentifierOnlyRef_unbindable() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Task\",\"status\":\"requested\",\"intent\":\"order\"," +
            "\"for\":{\"identifier\":{\"system\":\"s\",\"value\":\"v\"}}}"));
    }

    // Major②(c)：他病人完整人口學以 **contained Patient 本體**夾帶(#fragment 指向)→ 不得只掃其內部
    // Reference → CROSS_PATIENT。
    @Test
    void block_containedForeignPatientDemographics() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"CarePlan\",\"status\":\"active\",\"intent\":\"plan\"," +
            "\"subject\":{\"reference\":\"#other\"}," +
            "\"contained\":[{\"resourceType\":\"Patient\",\"id\":\"other\"," +
            "\"name\":[{\"family\":\"王\",\"given\":[\"大明\"]}],\"birthDate\":\"1940-01-01\"}]}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_CROSS_PATIENT));
    }

    // Major②(c)：transaction Bundle entry.resource 夾帶他病人 Patient 本體 → CROSS_PATIENT。
    @Test
    void block_bundleEntryForeignPatientResource() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Bundle\",\"type\":\"transaction\",\"entry\":[{" +
            "\"request\":{\"method\":\"PUT\",\"url\":\"Patient/pat-OTHER\"}," +
            "\"resource\":{\"resourceType\":\"Patient\",\"id\":\"pat-OTHER\"," +
            "\"name\":[{\"family\":\"李\"}]}}]}"));
    }

    // Major①：對外 403 訊息不得回填 foreign 集合（他病人 id 不現於訊息）。
    @Test
    void block_foreignPatientRef_messageHasNoForeignId() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Task\",\"status\":\"requested\",\"intent\":\"order\"," +
            "\"for\":{\"reference\":\"Patient/pat-OTHER\"}}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_CROSS_PATIENT));
        assertTrue(!ex.getMessage().contains("pat-OTHER"));   // 不洩漏跨病人 id
    }

    // 反向不誤殺：contained Patient 本體**是本人**(id=launch)→ 放行。
    @Test
    void reverse_containedSelfPatient_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"CarePlan\",\"status\":\"active\",\"intent\":\"plan\"," +
            "\"subject\":{\"reference\":\"#pat-A1\"}," +
            "\"contained\":[{\"resourceType\":\"Patient\",\"id\":\"pat-A1\"," +
            "\"name\":[{\"family\":\"本人\"}]}]}"));
    }

    // ═════════ Stage1 Major1／NEW VECTOR：Provenance.target 歸屬（非 Patient 他人資源亦擋）═════════

    // target 含**非 Patient** 他人資源(Observation/other)→無法靜態證明屬本人→fail-closed CROSS_PATIENT。
    @Test
    void block_provenanceTargetForeignNonPatientResource() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Provenance\"," +
            "\"target\":[{\"reference\":\"Patient/pat-A1\"},{\"reference\":\"Observation/obs-OTHER\"}]," +
            "\"agent\":[{\"who\":{\"reference\":\"Practitioner/prac-1\"}}]}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_CROSS_PATIENT));
    }

    // target 指他病人 Patient→擋。
    @Test
    void block_provenanceTargetForeignPatient() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Provenance\"," +
            "\"target\":[{\"reference\":\"Patient/pat-OTHER\"}]," +
            "\"agent\":[{\"who\":{\"reference\":\"Practitioner/prac-1\"}}]}"));
    }

    // 反向不誤殺：target 僅本人、agent 為 Practitioner(非 Patient，使用者歸屬屬 Major2 殘留)→通過。
    @Test
    void reverse_provenanceTargetSelfOnly_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"Provenance\"," +
            "\"target\":[{\"reference\":\"Patient/pat-A1\"}]," +
            "\"agent\":[{\"who\":{\"reference\":\"Practitioner/prac-1\"}}]}"));
    }

    // ═════════ Stage1 NEW VECTOR 同根硬化：AuditEvent.entity.what 歸屬 ═════════

    // entity.what 含非 Patient 他人資源(Observation/other)→fail-closed CROSS_PATIENT。
    @Test
    void block_auditEventEntityForeignNonPatientResource() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"AuditEvent\"," +
            "\"entity\":[{\"what\":{\"reference\":\"Patient/pat-A1\"}}," +
            "{\"what\":{\"reference\":\"Observation/obs-OTHER\"}}]}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_CROSS_PATIENT));
    }

    // entity.what 指他病人 Patient→擋。
    @Test
    void block_auditEventEntityForeignPatient() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"AuditEvent\"," +
            "\"entity\":[{\"what\":{\"reference\":\"Patient/pat-OTHER\"}}]}"));
    }

    // 反向不誤殺：entity.what 僅本人→通過。
    @Test
    void reverse_auditEventEntitySelfOnly_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"AuditEvent\"," +
            "\"entity\":[{\"what\":{\"reference\":\"Patient/pat-A1\"}}]}"));
    }

    // ═════════ 共用深掃：本人版本參照誤殺修正（Codex delta Minor、裁 A）═════════

    // 一般 compartment 主深掃：subject 為本人**版本參照** Patient/pat-A1/_history/1 → 去版本段後＝本人 → 通過。
    @Test
    void reverse_subjectSelfVersionedRef_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"Observation\",\"status\":\"final\",\"code\":{\"text\":\"x\"}," +
            "\"subject\":{\"reference\":\"Patient/pat-A1/_history/1\"}}"));
    }

    // 他病人版本參照 → 去版本段後 id 仍為他人 → 照擋（CROSS_PATIENT），版本修正未放寬安全。
    @Test
    void block_subjectForeignVersionedRef() {
        ForbiddenOperationException ex = assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"Observation\",\"status\":\"final\",\"code\":{\"text\":\"x\"}," +
            "\"subject\":{\"reference\":\"Patient/pat-OTHER/_history/3\"}}"));
        assertTrue(ex.getMessage().contains(PatientCompartmentGuard.CODE_CROSS_PATIENT));
    }

    // AuditEvent.entity.what 本人版本參照 → 通過（同根共用修正生效）。
    @Test
    void reverse_auditEventEntitySelfVersionedRef_pass() {
        assertDoesNotThrow(() -> run(
            "{\"resourceType\":\"AuditEvent\"," +
            "\"entity\":[{\"what\":{\"reference\":\"Patient/pat-A1/_history/2\"}}]}"));
    }

    // AuditEvent.entity.what 他病人版本參照 → 仍擋。
    @Test
    void block_auditEventEntityForeignVersionedRef() {
        assertThrows(ForbiddenOperationException.class, () -> run(
            "{\"resourceType\":\"AuditEvent\"," +
            "\"entity\":[{\"what\":{\"reference\":\"Patient/pat-OTHER/_history/1\"}}]}"));
    }
}
