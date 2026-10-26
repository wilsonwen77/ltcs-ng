package com.ltcsng.fhir;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.util.FhirTerser;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.AuditEvent;
import org.hl7.fhir.r4.model.Provenance;
import org.hl7.fhir.r4.model.Reference;
import org.hl7.fhir.r4.model.Subscription;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * patient-scope 伺服器層深掃 guard（Wilson 裁示 A，Gate5 §7；Lane-I 主建）。
 *
 * <p>第二層防禦（第一層＝HAPI 原生 {@code inCompartment("Patient",launch)}；第三層＝SearchNarrowing）。
 * 補 BFF 手刻遞迴 + HAPI 原生 compartment 的縫（p0b 契約 V7/V8 Bundle 多槽、多參照/contained）。</p>
 *
 * <p>以 {@link FhirTerser} 一次遞迴蒐集資源樹（**含 contained、Bundle entry.resource 與 entry.response.outcome**）
 * 的所有 Reference，任一 **Patient literal 參照 ≠ {@code Patient/<launch>}** → {@link ForbiddenOperationException}
 * (LTCS-AUTHZ-014 CROSS_PATIENT)；Patient 型別主體卻無法綁乾淨 literal 本人(logical/urn/dot-segment/編碼) → fail-closed
 * (015 UNBOUNDED)。{@code Subscription.criteria} 指他病人 → 擋(V9)。</p>
 *
 * <p>反向不誤殺：純無 Patient 連結資源(OperationOutcome 純錯誤)、本人 subject/participant/contained 一律放行
 * （Group/其他型別參照不在此擋，交 HAPI {@code inCompartment} 規則判成員性）。</p>
 */
public final class PatientCompartmentGuard {

    static final String CODE_CROSS_PATIENT = "LTCS-AUTHZ-014";
    static final String CODE_UNBOUNDED = "LTCS-AUTHZ-015";

    private static final FhirContext CTX = FhirContext.forR4();

    /** 對 patient-scope 請求的資源深掃；launchPatientId＝token 的裸 patient claim（如 pat-A1）。 */
    public void assertSinglePatient(IBaseResource resource, String launchPatientId) {
        if (resource == null) return;
        if (launchPatientId == null || launchPatientId.isBlank()) {
            throw new ForbiddenOperationException(CODE_UNBOUNDED + " MISSING_PATIENT_CONTEXT");
        }
        String launchRef = "Patient/" + launchPatientId;
        Set<String> foreign = new LinkedHashSet<>();
        Set<String> unbindable = new LinkedHashSet<>();

        FhirTerser terser = CTX.newTerser();
        // 掃 root + 每個 embedded resource（contained / Bundle entry.resource / entry.response.outcome）的所有 Reference。
        // 用聯集確保覆蓋，不依賴單一 terser 呼叫是否遞迴 embedded。
        List<IBaseResource> targets = new ArrayList<>();
        targets.add(resource);
        targets.addAll(terser.getAllEmbeddedResources(resource, true));
        for (IBaseResource r : targets) {
            // Major②(c)：embedded（contained / Bundle entry）Patient **本體**——不只掃其內部 Reference，
            // 還要檢查它自己的身分＝launch。否則他病人完整人口學(姓名/生日/身分證)可被 contained 夾帶進
            // 本人 compartment 資源(#fragment 指向他)。root 本身為 Patient 交 HAPI inCompartment 規則，不在此擋。
            if (r != resource && r instanceof org.hl7.fhir.r4.model.Patient) {
                org.hl7.fhir.r4.model.Patient p = (org.hl7.fhir.r4.model.Patient) r;
                String pid = p.getIdElement() != null ? p.getIdElement().getIdPart() : null;
                // HAPI 對 contained resource 的 idPart 保留 '#' 前綴（實測 getIdPart()="#pat-A1"）→ 比對前去除。
                if (pid != null && pid.startsWith("#")) pid = pid.substring(1);
                if (pid == null || pid.isEmpty() || !pid.equals(launchPatientId)) {
                    foreign.add("contained-Patient");   // 固定標籤，不洩漏實際 id（Major①）
                }
            }
            for (Reference ref : terser.getAllPopulatedChildElementsOfType(r, Reference.class)) {
                classify(ref, launchRef, foreign, unbindable);
            }
            if (r instanceof Subscription) {
                checkSubscriptionCriteria((Subscription) r, launchPatientId, foreign);
            }
            if (r instanceof Provenance) {
                checkProvenanceTargets((Provenance) r, launchRef, foreign);
            }
            if (r instanceof AuditEvent) {
                checkAuditEventEntities((AuditEvent) r, launchRef, foreign);
            }
        }

        // Major①（Codex 最終複審）：對外 403 訊息**不得**回填 foreign/unbindable 集合——集合含他病人
        // 識別碼會洩漏跨病人 id／關聯存在性。改為泛化訊息（僅保留穩定 error code 供 client 判類別）。
        if (!foreign.isEmpty()) {
            throw new ForbiddenOperationException(
                    CODE_CROSS_PATIENT + " CROSS_PATIENT: 資源參照非本人病人 compartment");
        }
        if (!unbindable.isEmpty()) {
            throw new ForbiddenOperationException(
                    CODE_UNBOUNDED + " PATIENT_SCOPE_UNBOUNDED: 資源含無法綁定本人之病人參照");
        }
    }

    /** 一個 Reference 分類：Patient literal 非 launch→foreign；Patient 型別但無乾淨 literal→unbindable；非 Patient→忽略(交 inCompartment)。 */
    private void classify(Reference ref, String launchRef, Set<String> foreign, Set<String> unbindable) {
        String literal = ref.getReference();
        if (literal != null && !literal.isBlank()) {
            String norm = normalizePatientLiteral(literal);
            if (norm != null) {
                if (!norm.equals(launchRef)) foreign.add(norm);
                return;                          // 乾淨相對 Patient literal，已判定
            }
            // Major②(a)：非乾淨相對 literal——含**絕對 URL** .../Patient/{id}、dot-segment、%編碼、urn——
            // 若意圖指向 Patient 一律 fail-closed(不得靜默放行)。標籤固定不洩漏 literal(Major①)。
            if (isPatientTyped(literal, ref)) unbindable.add("patient-ref-unbindable");
            return;
        }
        // 無 literal：
        // - Patient 型別的 logical(identifier-only) → 無法綁本人 → fail-closed。
        // - Major②(b)：**無 type** 但有 identifier(型別不明的 logical 參照)→ 無法證明非他病人 Patient → fail-closed。
        if (ref.hasType() && "Patient".equals(ref.getType())) {
            unbindable.add("patient-logical-identifier");
        } else if (!ref.hasType() && ref.hasIdentifier()) {
            unbindable.add("untyped-identifier-ref");
        }
    }

    /** 僅接受乾淨相對 "Patient/<FHIR-id>"；dot-segment/編碼/urn/絕對 URL → 回 null（非可綁本人）。非 Patient 參照亦回 null。 */
    static String normalizePatientLiteral(String literal) {
        String s = literal.trim();
        int q = s.indexOf('?');
        if (q >= 0) s = s.substring(0, q);
        // 共用深掃：本人版本參照誤殺修正（Codex delta Minor，裁 A）。FHIR 版本特定參照 Patient/<id>/_history/<vid>
        // 指向同一資源，應視同 Patient/<id>。只安全去除**結尾單一** /_history/<vid> 段（[^/]+，不跨段）；
        // dot-segment(Patient/a/../b)不含 _history → 不受影響、仍 fail-closed。他病人版本參照去版本後 id 仍為他人→比對照擋。
        s = s.replaceFirst("/_history/[^/]+$", "");
        if (!s.startsWith("Patient/")) return null;
        String id = s.substring("Patient/".length());
        if (!id.matches("[A-Za-z0-9-]{1,64}")) return null;   // dot-segment/%編碼/斜線 → 不符 → null
        return "Patient/" + id;
    }

    /**
     * 參照是否「意圖指向 Patient」：type=Patient，或 literal 以 Patient/ 開頭（即使髒），
     * 或 Major②(a) **絕對 URL** 其路徑含 .../Patient/{id}（無 type 也要認）。
     */
    private static boolean isPatientTyped(String literal, Reference ref) {
        if (ref.hasType() && "Patient".equals(ref.getType())) return true;
        String s = literal.trim();
        int q = s.indexOf('?');
        if (q >= 0) s = s.substring(0, q);
        if (s.startsWith("Patient/")) return true;
        // 絕對 URL 或含前綴相對：路徑含 .../Patient/{id} 區段（Patient 後緊跟斜線，不誤判 "/PatientHistory/"）
        return s.matches("(?i).*/Patient/[^/].*");
    }

    /** V9：Subscription.criteria 針對 Patient 且 _id/patient/subject 指非 launch → foreign。 */
    private void checkSubscriptionCriteria(Subscription sub, String launchId, Set<String> foreign) {
        String criteria = sub.getCriteria();
        if (criteria == null || criteria.isBlank()) return;
        String c = criteria.trim();
        String query = c.contains("?") ? c.substring(c.indexOf('?') + 1) : c;
        for (String kv : query.split("&")) {
            int eq = kv.indexOf('=');
            if (eq < 0) continue;
            String k = kv.substring(0, eq).trim();
            String v = kv.substring(eq + 1).trim();
            if (k.equals("_id") || k.equals("patient") || k.equals("subject")) {
                String id = v.startsWith("Patient/") ? v.substring("Patient/".length()) : v;
                if (!id.isEmpty() && !id.equals(launchId)) {
                    foreign.add("Subscription.criteria:" + k + "=" + v);
                }
            }
        }
    }

    /**
     * Major1／NEW VECTOR（Codex Stage1）：patient-scope 下 {@code Provenance.target} 每個參照必須為
     * {@code Patient/launch} literal；他病人、**非 Patient 資源**（如 Observation/other）、無 literal(logical)
     * 皆「無法靜態證明屬本人」→ fail-closed（server 層不做 DB lookup，寧嚴不漏）。
     * agent 的非 Patient（使用者）歸屬屬 Major2 殘留，本輪不在此擋；agent 的 Patient 參照由主深掃涵蓋。
     */
    private void checkProvenanceTargets(Provenance prov, String launchRef, Set<String> foreign) {
        for (Reference t : prov.getTarget()) {
            String lit = t.getReference();
            String norm = (lit == null || lit.isBlank()) ? null : normalizePatientLiteral(lit);
            if (norm == null || !norm.equals(launchRef)) {
                foreign.add("provenance-target");   // 固定標籤，不洩漏實際參照
            }
        }
    }

    /**
     * Codex Stage1 NEW VECTOR（同 Major1 同根）：patient-scope 下 {@code AuditEvent.entity.what} 可指任意資源
     * （FHIR R4），現有深掃忽略非 Patient 參照 → 可夾 {@code Patient/launch} ＋ {@code Observation/他人}。
     * 比照 {@link #checkProvenanceTargets}：entity.what 每筆須 normalize 為 {@code Patient/launch}，
     * 否則（他病人／非 Patient 他資源／無 literal）→ fail-closed（server 層不做 DB lookup，寧嚴不漏）。
     * agent.who 的非 Patient（使用者）歸屬屬 Major2 殘留，不在此擋；其 Patient 參照由主深掃涵蓋。
     */
    private void checkAuditEventEntities(AuditEvent ae, String launchRef, Set<String> foreign) {
        for (AuditEvent.AuditEventEntityComponent e : ae.getEntity()) {
            if (!e.hasWhat()) continue;
            String lit = e.getWhat().getReference();
            String norm = (lit == null || lit.isBlank()) ? null : normalizePatientLiteral(lit);
            if (norm == null || !norm.equals(launchRef)) {
                foreign.add("auditevent-entity");   // 固定標籤，不洩漏實際參照
            }
        }
    }

}
