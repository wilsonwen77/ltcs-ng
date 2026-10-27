package com.ltcsng.fhir;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRule;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRuleBuilder;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRuleBuilderRuleOp;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRuleBuilderRuleOpClassifier;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRuleBuilderRuleOpClassifierFinished;
import ca.uhn.fhir.rest.server.interceptor.auth.RuleBuilder;
import com.nimbusds.jwt.JWTClaimsSet;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.IdType;
import org.hl7.fhir.r4.model.CodeSystem;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * SMART on FHIR scope → HAPI 授權規則映射（Codex R1 #2 強化：嚴格文法 + fail-closed）。
 *
 * <p>文法：{@code (patient|user|system)/(*|ResourceType).(read|write|*|<cruds>)}。
 * <b>不符文法、未知資源型別、patient context 無 launch patient → 一律跳過（不產生 allow）</b>，
 * 最終 denyAll 收尾 → 落入拒絕。<b>絕不因解析失敗而退回 allResources。</b></p>
 *
 * <ul>
 *   <li>cruds 逐字母精確（c=create,u=update,d=delete=寫；r=read,s=search=讀）；</li>
 *   <li>resource 以 FhirContext 精確解析為型別（{@code *}=全型別）；未知型別→跳過；</li>
 *   <li>{@code patient/*} 限縮到 launch patient 的 Patient compartment（跨病人→落入 deny）。</li>
 * </ul>
 */
public class SmartScopeMapper {

    private static final FhirContext FHIR = FhirContext.forR4();
    // 嚴格 SMART v1/v2 scope 文法
    private static final Pattern SCOPE =
            Pattern.compile("^(patient|user|system)/(\\*|[A-Za-z]+)\\.(read|write|\\*|[cruds]+)$");

    /**
     * 可由「專用 admin claim」授權、且豁免每租戶檢查的白名單 server 層維運 operation（僅非破壞性 reindex 家族）。
     * <p>Codex M-7（最小權限）退修：admin op **不由任何 SMART scope（含 system/*.read/system/*.*）取得**，
     * 必須持有獨立 claim <code>ltcsng_admin</code>（值為 op 名清單或 "*"）。避免「任一 system/*.read 即得全域
     * $reindex」造成反覆昂貴 reindex 的 DoS 與最小權限違反。破壞性 partition-management 一律不在此清單（break-glass）。</p>
     */
    static final java.util.Set<String> ADMIN_OPS = java.util.Set.of(
            "reindex", "mark-all-resources-for-reindexing", "perform-reindexing-pass");

    /** token 經 claim <code>ltcsng_admin</code> 實際獲授權的 admin op 子集（交集 ADMIN_OPS；"*"=全部）。 */
    static java.util.Set<String> adminOps(JWTClaimsSet claims) {
        String raw = null;
        try {
            Object v = claims.getClaim("ltcsng_admin");
            if (v instanceof String) raw = (String) v;
            else if (v instanceof List) raw = String.join(" ", ((List<?>) v).stream().map(String::valueOf).toList());
        } catch (Exception ignored) {
        }
        if (raw == null || raw.isBlank()) return java.util.Set.of();
        java.util.Set<String> out = new java.util.HashSet<>();
        for (String t : raw.split("\\s+")) {
            if (t.equals("*")) return new java.util.HashSet<>(ADMIN_OPS);
            if (ADMIN_OPS.contains(t)) out.add(t);
        }
        return out;
    }

    static boolean isTerminologyAdmin(JWTClaimsSet claims) {
        try {
            Object value = claims.getClaim("ltcsng_terminology_admin");
            return Boolean.TRUE.equals(value) || "true".equalsIgnoreCase(String.valueOf(value));
        } catch (Exception ignored) {
            return false;
        }
    }

    public List<IAuthRule> map(JWTClaimsSet claims) {
        IAuthRuleBuilder rb = new RuleBuilder();
        rb = rb.allow("smart-metadata").metadata().andThen();

        String patientId = str(claims, "patient");
        boolean readGranted = false;
        boolean terminologyReadGranted = false;
        boolean txnAllowed = false;   // 有任一資源 scope 才放行 transaction（空 scope token 不得交易）

        for (String scope : safeScope(claims).split("\\s+")) {
            if (scope.isBlank()) continue;
            Matcher m = SCOPE.matcher(scope);
            if (!m.matches()) continue;                       // 不合法 scope → fail-closed 跳過

            String ctx = m.group(1);
            String res = m.group(2);
            String access = m.group(3);

            boolean v1 = access.equals("read") || access.equals("write") || access.equals("*");
            boolean read = access.equals("read") || access.equals("*")
                    || (!v1 && (access.indexOf('r') >= 0 || access.indexOf('s') >= 0));
            // write = create/update（不含 delete）；delete 另計，最小權限。
            boolean write = access.equals("write") || access.equals("*")
                    || (!v1 && (access.indexOf('c') >= 0 || access.indexOf('u') >= 0));
            // delete：SMART write/*/「cruds 含 d」才授予刪除。租戶由攔截器 URL 檢查把關（跨租戶刪→403）。
            boolean del = access.equals("write") || access.equals("*")
                    || (!v1 && access.indexOf('d') >= 0);
            if (!read && !write && !del) continue;

            boolean patientCtx = ctx.equals("patient");
            if (patientCtx && (patientId == null || patientId.isBlank())) continue; // 無 launch patient → 跳過

            Class<? extends IBaseResource> cls = null;
            if (!res.equals("*")) {
                try {
                    cls = FHIR.getResourceDefinition(res).getImplementingClass();
                } catch (Exception e) {
                    continue;                                 // 未知資源型別 → fail-closed 跳過
                }
            }

            // txnAllowed 只在「真的產出規則」時設真（未知型別/無 launch patient 已被上面 continue 跳過）。
            if (read) {
                rb = applyRule(rb, "r:" + scope, Verb.READ, res, cls, patientCtx, patientId);
                readGranted = true;
                if (res.equals("*") || res.equals("CodeSystem")) terminologyReadGranted = true;
                txnAllowed = true;
            }
            if (write) {
                rb = applyRule(rb, "w:" + scope, Verb.WRITE, res, cls, patientCtx, patientId);
                txnAllowed = true;
            }
            // 硬約束：patient-scope「不得刪」→ 僅 user/system（!patientCtx）才建 delete 規則。
            if (del && !patientCtx) {
                rb = applyRule(rb, "d:" + scope, Verb.DELETE, res, cls, false, patientId);
                txnAllowed = true;
            }
        }

        // 維運 admin operation：僅由專用 claim ltcsng_admin 授權（非任何 SMART scope）；具名白名單、server 層。
        // 租戶豁免也只對這些 admin op 生效（見 LtcsngAuthorizationInterceptor）；資源 CRUD/$export 仍驗租戶。
        for (String op : adminOps(claims)) {
            rb = rb.allow("admin-op-" + op).operation().named(op).onServer().andAllowAllResponses().andThen();
        }

        // 國家術語為 HAPI 不可分區的全域資產；只有專用 claim 可在 DEFAULT partition 維護。
        if (isTerminologyAdmin(claims)) {
            String managed = "CodeSystem/" + LtcsngAuthorizationInterceptor.MANAGED_TERMINOLOGY_ID;
            rb = rb.allow("terminology-admin-read").read().instance(managed).andThen();
            rb = rb.allow("terminology-admin-write").write().instance(managed).andThen();
            rb = rb.allow("terminology-admin-delete").delete().instance(managed).andThen();
            rb = rb.allow("terminology-admin-validate-code").operation().named("validate-code").onType(CodeSystem.class)
                    .andAllowAllResponses().andThen();
        }

        // Gate6 Bulk $export：有 read scope 即可匯出，但 **非 ADMIN_OPS → 攔截器租戶檢查照常生效**
        // → A token 僅能 /tenant-A/$export（B→A 仍 403）；HAPI partition 再把輸出限於該 partition。高風險 egress 的租戶綁定由此雙層達成。
        if (readGranted) {
            rb = rb.allow("bulk-export-server").operation().named("export").onServer().andAllowAllResponses().andThen();
            rb = rb.allow("bulk-export-poll").operation().named("export-poll-status").onServer().andAllowAllResponses().andThen();
            rb = rb.allow("bulk-export-type").operation().named("export").onAnyType().andAllowAllResponses().andThen();
        }

        // CodeSystem $validate-code 是唯讀 terminology operation；只有 CodeSystem 或 wildcard read scope 可用。
        if (terminologyReadGranted) {
            rb = rb.allow("terminology-validate-code").operation().named("validate-code").onType(CodeSystem.class)
                    .andAllowAllResponses().andThen();
        }

        // FHIR transaction/batch：HAPI 唯一授權形式＝withAnyOperation().andApplyNormalRules()。
        // 放行機制而非租戶放寬——andApplyNormalRules 對 Bundle「每一筆 entry」重套上方 scope/patient 規則；
        // 租戶隔離由四層保證：① 攔截器 URL 租戶檢查（跨租戶請求→403）② URL_BASED partitioning（整批綁單一 partition）
        // ③ allow_references_across_partitions=false（跨 partition 參照被擋）④ 本 rule list 逐 entry 複驗。
        // 空 scope token（txnAllowed=false）不放行→落 denyAll。
        if (txnAllowed) {
            rb = rb.allow("smart-transaction").transaction().withAnyOperation().andApplyNormalRules().andThen();
        }

        return rb.denyAll("ltcsng-default-deny").build();
    }

    private enum Verb { READ, WRITE, DELETE }

    private IAuthRuleBuilder applyRule(IAuthRuleBuilder rb, String name, Verb verb,
                                       String res, Class<? extends IBaseResource> cls,
                                       boolean patientCtx, String patientId) {
        IAuthRuleBuilderRuleOp op;
        switch (verb) {
            case READ:   op = rb.allow(name).read();   break;
            case DELETE: op = rb.allow(name).delete(); break;
            default:     op = rb.allow(name).write();  break;
        }
        IAuthRuleBuilderRuleOpClassifier classifier =
                res.equals("*") ? op.allResources() : op.resourcesOfType(cls);
        IAuthRuleBuilderRuleOpClassifierFinished finished = patientCtx
                ? classifier.inCompartment("Patient", new IdType("Patient", patientId))
                : classifier.withAnyId();
        return finished.andThen();
    }

    static String str(JWTClaimsSet claims, String name) {
        try {
            Object v = claims.getClaim(name);
            return v == null ? null : String.valueOf(v);
        } catch (Exception e) {
            return null;
        }
    }

    static String safeScope(JWTClaimsSet claims) {
        // 優先讀自訂 claim smart_scope（SMART scope 放這、避免與 Keycloak 保留的 "scope" 衝突）；
        // 再 fallback 標準 scope / scp。
        try {
            for (String name : new String[]{"smart_scope", "scope", "scp"}) {
                Object s = claims.getClaim(name);
                if (s instanceof String && !((String) s).isBlank()) return (String) s;
                if (s instanceof List && !((List<?>) s).isEmpty()) {
                    return String.join(" ", ((List<?>) s).stream().map(String::valueOf).toList());
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }
}
