package com.ltcsng.fhir;

import ca.uhn.fhir.interceptor.api.Hook;
import ca.uhn.fhir.interceptor.api.Interceptor;
import ca.uhn.fhir.interceptor.api.Pointcut;
import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.interceptor.auth.AuthorizedList;
import ca.uhn.fhir.rest.server.interceptor.auth.SearchNarrowingInterceptor;
import com.nimbusds.jwt.JWTClaimsSet;

import java.util.Map;

/**
 * patient-scope 搜尋窄化（Gate5 §7；Wilson 裁示 A）。
 *
 * <p>HAPI AuthorizationInterceptor 的 compartment 讀規則，對「搜尋」若未被窄化到 compartment 會整個 denyAll
 * （本人搜尋亦被誤殺）。本攔截器對 **patient-scope** 請求把搜尋窄化到 {@code Patient/<launch>} compartment，
 * 使本人搜尋通過（結果限自己）、跨病人自然排除；user/system scope 不窄化（租戶由 partition+授權層把關）。</p>
 *
 * <p>與 {@link LtcsngAuthorizationInterceptor}（授權+深掃 guard）、HAPI 原生 inCompartment 疊加：
 * 窄化＝讓本人搜尋可行；深掃 guard＝殘餘多參照/讀出把關。以 no-arg 由 custom-interceptor-classes 反射實例化。</p>
 */
@Interceptor
public class LtcsngSearchNarrowingInterceptor extends SearchNarrowingInterceptor {

    private final SmartAuthConfig config;
    private final SmartJwtValidator validator; // null = 未設定授權伺服器

    public LtcsngSearchNarrowingInterceptor() {
        this.config = SmartAuthConfig.fromEnv();
        this.validator = config.isConfigured() ? SmartJwtValidator.fromConfig(config) : null;
    }

    /** 測試注入。 */
    LtcsngSearchNarrowingInterceptor(SmartAuthConfig cfg, SmartJwtValidator validator) {
        this.config = cfg;
        this.validator = validator;
    }

    @Override
    protected AuthorizedList buildAuthorizedList(RequestDetails theRequestDetails) {
        String launch = patientScopeLaunch(theRequestDetails);
        if (launch == null) return null;                             // 非 patient-scope / 無 token → 不窄化（交授權層）
        // patient-scope：窄化到本人 Patient compartment。
        return new AuthorizedList().addCompartments("Patient/" + launch);
    }

    /**
     * patient-scope 推論側信道封鎖（Codex R2 `_has` + R3 M1-M3；裁示 C：SearchNarrowing 成熟層為主，
     * 對 narrowing 無法 scope 的向量 fail-closed 補擋）。HAPI compartment/narrowing 只窄主型別，以下仍可「資料相依
     * 回應(匹配↔403／不匹配↔200 空／total=1↔0)」洩漏跨病人**存在性**：
     * <ul>
     *   <li>R2：{@code _has}(反向鏈,#8446)、{@code _filter}、chained(`.`)、{@code :not/:above/:below}；</li>
     *   <li>R3-M1：{@code _include}/{@code _revinclude}（拉入關聯資源做存在性推論）；</li>
     *   <li>R3-M2：{@code _summary=count}/{@code _count=0}（只回 total、無 entry→深掃無資源可掃→total 洩漏）；</li>
     *   <li>R3-M3：history 操作（{@code _history} type/instance/system；narrowing 不窄化、刪除版 entry 無 body）。</li>
     * </ul>
     * patient-scope 命中 → 403 LTCS-AUTHZ-016。patient-scope 不需這些進階查詢（fail-closed、寧擋不洩）。
     */
    @Hook(Pointcut.SERVER_INCOMING_REQUEST_POST_PROCESSED)
    public void rejectInferenceSearchParams(RequestDetails theRequestDetails) {
        if (patientScopeLaunch(theRequestDetails) == null) return;   // 僅對 patient-scope 生效

        // R3-M3：history（narrowing 不涵蓋）；R4：vread（版本讀，避免 403-vs-404 enumeration 面與 read-by-id 不一致）→ 擋。
        RestOperationTypeEnum op = theRequestDetails.getRestOperationType();
        if (op == RestOperationTypeEnum.HISTORY_TYPE || op == RestOperationTypeEnum.HISTORY_INSTANCE
                || op == RestOperationTypeEnum.HISTORY_SYSTEM || op == RestOperationTypeEnum.VREAD) {
            throw new ForbiddenOperationException(
                    "LTCS-AUTHZ-016 patient-scope 禁用 history/vread 操作(防時序/版本/刪除版存在性推論): " + op);
        }

        Map<String, String[]> params = theRequestDetails.getParameters();
        if (params != null) {
            for (Map.Entry<String, String[]> e : params.entrySet()) {
                if (isInferenceParam(e.getKey(), e.getValue())) {
                    throw new ForbiddenOperationException(
                            "LTCS-AUTHZ-016 patient-scope 禁用推論型搜尋參數(防跨病人存在性推論): " + e.getKey());
                }
            }
        }
    }

    /** R4：transaction/batch Bundle 的 entry.request.url 不在外層 getParameters，於 PRE_HANDLED(Bundle 已解析)逐 entry 掃。 */
    @Hook(Pointcut.SERVER_INCOMING_REQUEST_PRE_HANDLED)
    public void rejectInferenceInBundleEntries(RequestDetails theRequestDetails) {
        if (patientScopeLaunch(theRequestDetails) == null) return;
        org.hl7.fhir.instance.model.api.IBaseResource res = theRequestDetails.getResource();
        if (!(res instanceof org.hl7.fhir.r4.model.Bundle)) return;
        org.hl7.fhir.r4.model.Bundle b = (org.hl7.fhir.r4.model.Bundle) res;
        for (org.hl7.fhir.r4.model.Bundle.BundleEntryComponent entry : b.getEntry()) {
            if (!entry.hasRequest() || !entry.getRequest().hasUrl()) continue;
            String url = entry.getRequest().getUrl();
            int q = url.indexOf('?');
            String path = q >= 0 ? url.substring(0, q) : url;
            // history/vread 以「路徑段」精確判定（Type/_history、Instance/{id}/_history、vread .../_history/{vid}）；
            // 避免子字串誤殺參數值(如 ?name=_history)。
            for (String seg : path.split("/")) {
                if (seg.equalsIgnoreCase("_history")) {
                    throw new ForbiddenOperationException(
                            "LTCS-AUTHZ-016 patient-scope Bundle entry 禁用 history/vread: " + url);
                }
            }
            if (q < 0) continue;
            for (String kv : url.substring(q + 1).split("&")) {
                int eq = kv.indexOf('=');
                String key = eq >= 0 ? kv.substring(0, eq) : kv;
                String[] vals = eq >= 0 ? new String[]{urlDecode(kv.substring(eq + 1))} : new String[0];
                if (isInferenceParam(key, vals)) {
                    throw new ForbiddenOperationException(
                            "LTCS-AUTHZ-016 patient-scope Bundle entry 禁用推論型搜尋參數: " + url);
                }
            }
        }
    }

    /** 統一的推論型參數判定（外層 getParameters 與 Bundle entry URL 共用）。 */
    static boolean isInferenceParam(String key, String[] values) {
        String k = key.toLowerCase();
        if (k.equals("_has") || k.startsWith("_has:")                  // R2 反向鏈(#8446)
                || k.equals("_filter")                                 // R2 任意述詞
                || key.contains(".")                                   // R2 chained
                || k.contains(":not") || k.contains(":above") || k.contains(":below") // R2 推論修飾子
                || k.equals("_include") || k.startsWith("_include:")   // R3-M1
                || k.equals("_revinclude") || k.startsWith("_revinclude:")) { // R3-M1
            return true;
        }
        if (k.equals("_summary") && valueEquals(values, "count")) return true;  // R3-M2 count-only
        if (k.equals("_count") && anyZeroInt(values)) return true;              // R3-M2 / R4：整數語義(含前導零)
        return false;
    }

    private static boolean valueEquals(String[] values, String want) {
        if (values == null) return false;
        for (String v : values) if (v != null && v.trim().equalsIgnoreCase(want)) return true;
        return false;
    }

    /** R4：_count 以整數語義判零（擋 "0"/"00"/"000"...；非數字保守擋）。 */
    private static boolean anyZeroInt(String[] values) {
        if (values == null) return false;
        for (String v : values) {
            if (v == null) continue;
            String t = v.trim();
            if (t.isEmpty()) continue;
            try {
                if (Integer.parseInt(t) == 0) return true;
            } catch (NumberFormatException ex) {
                return true;                           // 非整數 count → 保守擋(fail-closed)
            }
        }
        return false;
    }

    private static String urlDecode(String s) {
        try {
            return java.net.URLDecoder.decode(s, java.nio.charset.StandardCharsets.UTF_8);
        } catch (Exception e) {
            return s;
        }
    }

    /** 驗 token→若 patient-scope 回 launch patient 裸 id，否則 null（非 patient-scope / 無 / 壞 token）。 */
    private String patientScopeLaunch(RequestDetails rd) {
        if (validator == null) return null;
        String auth = rd.getHeader("Authorization");
        if (auth == null || !auth.startsWith("Bearer ")) return null;
        JWTClaimsSet claims;
        try {
            claims = validator.validate(auth.substring("Bearer ".length()).trim());
        } catch (Exception e) {
            return null;
        }
        if (!LtcsngAuthorizationInterceptor.hasPatientScope(claims)) return null;
        String launch = SmartScopeMapper.str(claims, "patient");
        return (launch == null || launch.isBlank()) ? null : launch;
    }
}
