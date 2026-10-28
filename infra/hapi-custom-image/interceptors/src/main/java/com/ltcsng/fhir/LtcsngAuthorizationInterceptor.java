package com.ltcsng.fhir;

import ca.uhn.fhir.interceptor.api.Hook;
import ca.uhn.fhir.interceptor.api.Interceptor;
import ca.uhn.fhir.interceptor.api.Pointcut;
import ca.uhn.fhir.rest.api.RestOperationTypeEnum;
import ca.uhn.fhir.rest.api.server.IPreResourceShowDetails;
import ca.uhn.fhir.rest.api.server.RequestDetails;
import ca.uhn.fhir.rest.api.server.ResponseDetails;
import ca.uhn.fhir.rest.server.exceptions.AuthenticationException;
import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import ca.uhn.fhir.rest.server.interceptor.auth.AuthorizationInterceptor;
import ca.uhn.fhir.rest.server.interceptor.auth.IAuthRule;
import ca.uhn.fhir.rest.server.interceptor.auth.RuleBuilder;
import com.nimbusds.jwt.JWTClaimsSet;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.CodeSystem;
import org.hl7.fhir.r4.model.ValueSet;

import java.util.List;

/**
 * LTCS-NG 伺服器端 SMART 授權攔截器（Gate 1 旁路關閉 / Gate 5 SMART 邊界）。
 *
 * <p>行為：</p>
 * <ul>
 *   <li>未設定授權伺服器(issuer/jwks_uri) → <b>fail-closed</b>：只放 /metadata，其餘拒。</li>
 *   <li>/metadata 無 token → 放行（SMART 探測）。</li>
 *   <li>資料請求無 Bearer → {@link AuthenticationException}(401)。</li>
 *   <li>JWT 驗簽/claims 失敗 → 401。</li>
 *   <li>token 租戶 ≠ 請求租戶 → {@link ForbiddenOperationException}(403)。</li>
 *   <li>通過 → 依 SMART scope 映射授權規則；未涵蓋者 denyAll→403。</li>
 * </ul>
 *
 * <p>以 no-arg 建構子由 starter {@code hapi.fhir.custom-interceptor-classes} 反射實例化。</p>
 */
@Interceptor
public class LtcsngAuthorizationInterceptor extends AuthorizationInterceptor {

    private final SmartAuthConfig config;
    private final SmartJwtValidator validator; // null = 未設定授權伺服器
    private final SmartScopeMapper mapper = new SmartScopeMapper();
    // Gate5 §7：patient-scope 伺服器層深掃 guard（第二層，補 HAPI 原生 compartment 的多參照/Bundle 槽縫）。
    private final PatientCompartmentGuard compartmentGuard = new PatientCompartmentGuard();
    // 整合輪 Stage 1：per-entry 租戶歸屬 guard（所有 token；transaction 每筆 entry 落地前驗 meta.security 租戶）。
    private final TenantProvenanceGuard tenantGuard = new TenantProvenanceGuard();
    /** RequestDetails.userData key：patient-scope 的 launch patient 裸 id（buildRuleList 存、storage hook 讀）。 */
    static final String UD_LAUNCH_PATIENT = "ltcsng.patientScope.launchPatient";
    static final String UD_TERMINOLOGY_ADMIN = "ltcsng.terminologyAdmin";
    static final String MANAGED_TERMINOLOGY_ID = "ltcs-NHIDrugCode";
    static final String MANAGED_TERMINOLOGY_CANONICAL = "https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode";

    /**
     * 受控術語資產表（DEFAULT 全域；terminology-admin 可維護、租戶對 CodeSystem 唯讀）：
     * 國家健保藥碼 CodeSystem，以及其兩個 ValueSet（NHIDrugCode 綁定、MedicationCode 多重編碼）。
     * 每列＝{resourceType, 固定 id, 固定 canonical}。
     */
    static final String[][] MANAGED_TERMINOLOGY = {
        { "CodeSystem", "ltcs-NHIDrugCode", "https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode" },
        { "ValueSet", "ltcs-NHIDrugCode", "https://fhir.ltcs-ng.tw/ValueSet/NHIDrugCode" },
        { "ValueSet", "ltcs-MedicationCode", "https://fhir.ltcs-ng.tw/ValueSet/MedicationCode" },
    };

    /** 寬鬆命中（防影子攻擊）：型別相符且 id 或 canonical 任一命中某受控資源。 */
    private static boolean touchesManagedTerminology(String type, String id, String url) {
        for (String[] m : MANAGED_TERMINOLOGY) {
            if (m[0].equals(type) && (m[1].equals(id) || m[2].equals(url))) return true;
        }
        return false;
    }

    /** 嚴格命中（admin 自身寫入必須精確）：型別＋id＋canonical 全符合同一受控資源。 */
    private static boolean isExactManagedTerminology(String type, String id, String url) {
        for (String[] m : MANAGED_TERMINOLOGY) {
            if (m[0].equals(type) && m[1].equals(id) && m[2].equals(url)) return true;
        }
        return false;
    }

    /** 受控術語的資源型別（CodeSystem/ValueSet）→ 回型別字串；其他型別回 null。 */
    private static boolean isTerminologyResourceType(String type) {
        return "CodeSystem".equals(type) || "ValueSet".equals(type);
    }

    /** 正式：no-arg，從環境載入設定。 */
    public LtcsngAuthorizationInterceptor() {
        this(SmartAuthConfig.fromEnv());
    }

    public LtcsngAuthorizationInterceptor(SmartAuthConfig cfg) {
        this.config = cfg;
        this.validator = cfg.isConfigured() ? SmartJwtValidator.fromConfig(cfg) : null;
    }

    /** 測試注入自備 validator（繞過遠端 JWKS）。 */
    public LtcsngAuthorizationInterceptor(SmartAuthConfig cfg, SmartJwtValidator validator) {
        this.config = cfg;
        this.validator = validator;
    }

    @Override
    public List<IAuthRule> buildRuleList(RequestDetails theRequestDetails) {
        boolean isMetadata = theRequestDetails.getRestOperationType() == RestOperationTypeEnum.METADATA;

        // 未設定授權伺服器 → fail-closed
        if (validator == null) {
            return new RuleBuilder()
                    .allow().metadata().andThen()
                    .denyAll("ltcsng-unconfigured-deny")
                    .build();
        }

        String auth = theRequestDetails.getHeader("Authorization");
        if (auth == null || !auth.startsWith("Bearer ")) {
            if (isMetadata) {
                // Codex R2b：匿名 metadata 只放行 metadata、其餘 denyAll（勿用 allowAll 過寬）。
                return new RuleBuilder()
                        .allow().metadata().andThen()
                        .denyAll("ltcsng-anon-non-metadata-deny")
                        .build();
            }
            throw new AuthenticationException("缺少 Bearer token"); // 401
        }

        String token = auth.substring("Bearer ".length()).trim();
        JWTClaimsSet claims = validator.validate(token); // 失敗→AuthenticationException(401)

        // 租戶 defense-in-depth（HAPI partitioning 之上再驗）。
        // 租戶豁免「僅限」server 層維運 admin operation，且該 op 由專用 claim ltcsng_admin 明確授權（非任何 SMART scope）；
        // 一般資源 CRUD、$export（型別層）一律驗租戶——避免 system token 跨租戶讀寫病患資料（Codex R-sysbypass/M-7 退修）。
        boolean adminServerOp =
                theRequestDetails.getRestOperationType() == RestOperationTypeEnum.EXTENDED_OPERATION_SERVER
                && SmartScopeMapper.adminOps(claims).contains(stripDollar(theRequestDetails.getOperation()));
        String tokenTenant = extractTenant(claims);
        String requestTenant = theRequestDetails.getTenantId();
        boolean defaultPartition = isDefaultPartition(requestTenant);
        boolean terminologyAdmin = defaultPartition && SmartScopeMapper.isTerminologyAdmin(claims)
                && isTerminologyResourceType(theRequestDetails.getResourceName());
        boolean sharedTerminologyRead = defaultPartition && isSharedTerminologyRead(theRequestDetails);
        if (!isMetadata && !adminServerOp) {
            if (defaultPartition) {
                // DEFAULT 分區為全域術語保留（Codex delta #5 release-invariant）：僅放行
                // terminology-admin 維護與「指定受控碼表」唯讀；其餘（含非 admin 以 tenant=DEFAULT
                // 取得的泛用 CodeSystem 存取）一律拒，避免靠租戶相等繞過最小權限。
                if (!terminologyAdmin && !sharedTerminologyRead) {
                    throw new ForbiddenOperationException(
                            "LTCS-AUTHZ-021: DEFAULT 分區為全域術語保留，一般請求不得存取");
                }
            } else if (!isTenantAllowed(tokenTenant, requestTenant)) {
                throw new ForbiddenOperationException(
                        "跨租戶拒絕: token.tenant=" + tokenTenant + " request.tenant=" + requestTenant);
            }
        }
        if (terminologyAdmin && theRequestDetails.getUserData() != null) {
            theRequestDetails.getUserData().put(UD_TERMINOLOGY_ADMIN, Boolean.TRUE);
        }

        // Gate5 §7：若為 patient-scope（含任一 patient/ scope）且有 launch patient，記入 userData 供 storage hook 深掃。
        if (hasPatientScope(claims)) {
            String launch = SmartScopeMapper.str(claims, "patient");
            if (launch != null && !launch.isBlank()) {
                theRequestDetails.getUserData().put(UD_LAUNCH_PATIENT, launch);
            }
        }

        return mapper.map(claims);
    }

    /** 是否含任一 patient-level scope（patient/...）→ 觸發 compartment 深掃。 */
    static boolean hasPatientScope(JWTClaimsSet claims) {
        for (String scope : SmartScopeMapper.safeScope(claims).split("\\s+")) {
            if (scope.startsWith("patient/")) return true;
        }
        return false;
    }

    // ── Gate5 §7：patient-scope 深掃 hook（第二層防禦，第一層＝SmartScopeMapper inCompartment 規則）──
    // 讀出端：每筆要回傳的資源深掃，非 launch 病人參照 → ForbiddenOperationException(403)。
    @Hook(Pointcut.STORAGE_PRESHOW_RESOURCES)
    public void patientCompartmentPreShow(IPreResourceShowDetails theDetails, RequestDetails theRequestDetails) {
        String launch = launchPatient(theRequestDetails);
        if (launch == null) return;
        for (int i = 0; i < theDetails.size(); i++) {
            compartmentGuard.assertSinglePatient(theDetails.getResource(i), launch);
        }
    }

    // 寫入端(create)：落地前深掃。
    @Hook(Pointcut.STORAGE_PRESTORAGE_RESOURCE_CREATED)
    public void patientCompartmentPreCreate(IBaseResource theResource, RequestDetails theRequestDetails) {
        String launch = launchPatient(theRequestDetails);
        if (launch != null) compartmentGuard.assertSinglePatient(theResource, launch);
    }

    // 寫入端(update)：落地前深掃新值。
    @Hook(Pointcut.STORAGE_PRESTORAGE_RESOURCE_UPDATED)
    public void patientCompartmentPreUpdate(IBaseResource theOldResource, IBaseResource theResource,
                                            RequestDetails theRequestDetails) {
        String launch = launchPatient(theRequestDetails);
        if (launch != null) compartmentGuard.assertSinglePatient(theResource, launch);
    }

    // ── 整合輪 Stage 1：per-entry 租戶歸屬 hook（所有 token，不限 patient-scope）──
    // transaction/batch Bundle 內每筆寫入 entry 落地前各自觸發；偽造他租戶 tag／無 tag／多 tag → 403（零落地）。
    @Hook(Pointcut.STORAGE_PRESTORAGE_RESOURCE_CREATED)
    public void tenantGuardPreCreate(IBaseResource theResource, RequestDetails theRequestDetails) {
        assertManagedTerminologyWriteAllowed(theResource, theRequestDetails);
        if (isTerminologyAdminRequest(theResource, theRequestDetails)) return;
        tenantGuard.assertTenant(theResource, theRequestDetails == null ? null : theRequestDetails.getTenantId());
    }

    @Hook(Pointcut.STORAGE_PRESTORAGE_RESOURCE_UPDATED)
    public void tenantGuardPreUpdate(IBaseResource theOldResource, IBaseResource theResource,
                                     RequestDetails theRequestDetails) {
        assertManagedTerminologyWriteAllowed(theResource, theRequestDetails);
        if (isTerminologyAdminRequest(theResource, theRequestDetails)) return;
        tenantGuard.assertTenant(theResource, theRequestDetails == null ? null : theRequestDetails.getTenantId());
    }

    // Minor2(Codex)：補 DELETE——防 user/system transaction 跨租戶刪。被刪資源由 HAPI 從 DB 載入(帶本租戶 tag)；
    // 其租戶≠請求租戶 → 403（partition 之上的縱深）。theResource 為 null（按 id 刪未載入）時 guard 自然略過。
    @Hook(Pointcut.STORAGE_PRESTORAGE_RESOURCE_DELETED)
    public void tenantGuardPreDelete(IBaseResource theResource, RequestDetails theRequestDetails) {
        assertManagedTerminologyWriteAllowed(theResource, theRequestDetails);
        if (isTerminologyAdminRequest(theResource, theRequestDetails)) return;
        tenantGuard.assertTenant(theResource, theRequestDetails == null ? null : theRequestDetails.getTenantId());
    }

    // 讀出後備（Codex 退修 Major）：STORAGE_PRESHOW 在快取/RequestDetails null 情境可能不觸發，
    // 故於 SERVER_OUTGOING_RESPONSE 對「最終回應」(含 search/_include/history 的 Bundle 每筆 entry)統一深掃，
    // 保證 search 面讀出亦被 compartment 把關（fail-closed）。
    @Hook(Pointcut.SERVER_OUTGOING_RESPONSE)
    public void patientCompartmentOutgoing(RequestDetails theRequestDetails, ResponseDetails theResponseDetails) {
        String launch = launchPatient(theRequestDetails);
        if (launch == null || theResponseDetails == null) return;
        IBaseResource resp = theResponseDetails.getResponseResource();
        if (resp != null) compartmentGuard.assertSinglePatient(resp, launch);
    }

    private static String launchPatient(RequestDetails rd) {
        if (rd == null || rd.getUserData() == null) return null;
        Object v = rd.getUserData().get(UD_LAUNCH_PATIENT);
        return v == null ? null : String.valueOf(v);
    }

    /**
     * 受控健保碼表寫入「預設拒絕」（Codex 整合退修 Major #1）。
     *
     * <p>在任何 CodeSystem 建立／更新／刪除落地前先跑：只要寫入目標是受控的國家健保碼表
     * （以**固定 id 或固定 canonical 任一命中**認定，封住「換 url 繞過只按 canonical 擋的後端」），
     * 而請求**不是**已驗證的 terminology-admin（buildRuleList 設 {@code UD_TERMINOLOGY_ADMIN}）→
     * {@code LTCS-AUTHZ-020} 403。</p>
     *
     * <p>與 {@link #isTerminologyAdminRequest} 的分工：本法是「所有人預設 deny」閘；後者是
     * 已驗 admin 的「只能維護指定 id+canonical」形狀約束。非受控表的一般 CodeSystem 寫入不受本法影響。</p>
     */
    private static void assertManagedTerminologyWriteAllowed(IBaseResource resource, RequestDetails rd) {
        if (!targetsManagedTerminology(resource, rd)) return;
        boolean verifiedAdmin = rd != null && rd.getUserData() != null
                && Boolean.TRUE.equals(rd.getUserData().get(UD_TERMINOLOGY_ADMIN));
        if (!verifiedAdmin) {
            throw new ForbiddenOperationException(
                    "LTCS-AUTHZ-020: 受控術語資產（國家健保碼表及其 ValueSet）寫入預設拒絕；僅限專用 terminology-admin 維護");
        }
        // 已驗 admin：交由 isTerminologyAdminRequest 強制 id+canonical+DEFAULT 的精確形狀。
    }

    private static String idPartOf(org.hl7.fhir.r4.model.IdType idElement) {
        return idElement == null ? null : idElement.getIdPart();
    }

    /** 寫入目標是否為受控術語（CodeSystem 或 ValueSet）：資源 id/canonical 寬鬆命中，或 id-targeted 請求（涵蓋 DELETE）。 */
    private static boolean targetsManagedTerminology(IBaseResource resource, RequestDetails rd) {
        if (resource instanceof CodeSystem) {
            CodeSystem cs = (CodeSystem) resource;
            if (touchesManagedTerminology("CodeSystem", idPartOf(cs.getIdElement()), cs.getUrl())) return true;
        }
        if (resource instanceof ValueSet) {
            ValueSet vs = (ValueSet) resource;
            if (touchesManagedTerminology("ValueSet", idPartOf(vs.getIdElement()), vs.getUrl())) return true;
        }
        return rd != null && rd.getId() != null && isTerminologyResourceType(rd.getResourceName())
                && touchesManagedTerminology(rd.getResourceName(), rd.getId().getIdPart(), null);
    }

    private static boolean isTerminologyAdminRequest(IBaseResource resource, RequestDetails rd) {
        boolean verifiedAdmin = rd != null && rd.getUserData() != null
                && Boolean.TRUE.equals(rd.getUserData().get(UD_TERMINOLOGY_ADMIN));
        if (!verifiedAdmin) return false;
        final String rn = rd.getResourceName();
        if (!isDefaultPartition(rd.getTenantId()) || !isTerminologyResourceType(rn)) {
            throw new ForbiddenOperationException("LTCS-AUTHZ-019: terminology admin 僅可維護 DEFAULT 的指定受控術語（CodeSystem/ValueSet）");
        }
        if (resource == null) {
            // DELETE by id：型別＋id 命中某受控資源（canonical 不在 body）。
            if (rd.getId() != null && touchesManagedTerminology(rn, rd.getId().getIdPart(), null)) return true;
            throw new ForbiddenOperationException("LTCS-AUTHZ-019: terminology admin DELETE 缺指定受控術語 id");
        }
        final String type;
        final String id;
        final String url;
        if (resource instanceof CodeSystem) {
            CodeSystem cs = (CodeSystem) resource; type = "CodeSystem"; id = idPartOf(cs.getIdElement()); url = cs.getUrl();
        } else if (resource instanceof ValueSet) {
            ValueSet vs = (ValueSet) resource; type = "ValueSet"; id = idPartOf(vs.getIdElement()); url = vs.getUrl();
        } else {
            throw new ForbiddenOperationException("LTCS-AUTHZ-019: terminology admin 僅可維護 CodeSystem/ValueSet");
        }
        if (!type.equals(rn) || !isExactManagedTerminology(type, id, url)) {
            throw new ForbiddenOperationException("LTCS-AUTHZ-019: terminology admin 不得維護其他術語資源（需型別＋id＋canonical 精確命中受控資產）");
        }
        return true;
    }

    /** URL-based partition 的全域資產只接受 HAPI DEFAULT；測試/內部表示可能為 null，空字串 fail-closed。 */
    static boolean isDefaultPartition(String requestTenant) {
        return requestTenant == null || "DEFAULT".equals(requestTenant);
    }

    static boolean isSharedTerminologyRead(RequestDetails rd) {
        if (rd == null || !"CodeSystem".equals(rd.getResourceName())) return false;
        RestOperationTypeEnum op = rd.getRestOperationType();
        // 最小權限（Codex 整合退修 Minor #5）：唯讀只開放到「指定的受控健保碼表」本身，
        // 不放行列舉 DEFAULT 內所有 CodeSystem（SEARCH_TYPE/HISTORY_TYPE 移除），避免未來放入
        // 內部/限制性碼表時權限超出凍結規格。
        if (op == RestOperationTypeEnum.READ || op == RestOperationTypeEnum.VREAD) {
            return rd.getId() != null && MANAGED_TERMINOLOGY_ID.equals(rd.getId().getIdPart());
        }
        // 型別層 $validate-code（術語驗證，唯讀）：只在「明確且唯一綁定指定受控 canonical」時放行。
        // Codex delta-2/3 #5 全局修正：採 fail-closed allow-list——涵蓋 $validate-code 可指定碼表的【所有】途徑
        // （url／system 字串參數、重複參數、以及 codeSystem/coding/codeableConcept 複雜型別），
        // 任一指向他碼表、或出現授權層無法安全剖析的參數形式，一律不放行，杜絕以受控 canonical 當誘餌夾帶他表。
        return op == RestOperationTypeEnum.EXTENDED_OPERATION_TYPE
                && "validate-code".equals(stripDollar(rd.getOperation()))
                && isUnambiguousManagedValidateCode(rd);
    }

    /**
     * $validate-code 是否「明確且唯一」綁定指定受控碼表 canonical（fail-closed）。
     * 放行條件（全部成立）：
     *   1. 至少一個字串 selector（url/system）等於受控 canonical；
     *   2. 不存在任何值為「非受控 canonical」的 url/system selector（含重複參數）；
     *   3. 不出現授權層無法安全剖析碼表歸屬的參數形式（codeSystem inline、coding、codeableConcept）。
     * 任一條件不符 → 不放行（避免藉混合/重複/複雜型別參數探查其他 DEFAULT CodeSystem）。
     */
    private static boolean isUnambiguousManagedValidateCode(RequestDetails rd) {
        java.util.Map<String, String[]> params = rd.getParameters();
        if (params == null) return false;
        boolean boundToManaged = false;
        for (String key : new String[] { "url", "system" }) {
            String[] vals = params.get(key);
            if (vals == null) continue;
            for (String v : vals) {
                if (MANAGED_TERMINOLOGY_CANONICAL.equals(v)) {
                    boundToManaged = true;
                } else {
                    return false; // 任一 selector 指向他碼表/可疑值 → fail-closed 拒
                }
            }
        }
        // 無法在授權層安全判定碼表歸屬的複雜參數形式：一旦出現即視為不可證明 → 拒。
        for (String ambiguous : new String[] { "codeSystem", "coding", "codeableConcept" }) {
            if (params.get(ambiguous) != null) return false;
        }
        return boundToManaged; // 必須至少明確綁定一次受控 canonical
    }

    String extractTenant(JWTClaimsSet claims) {
        try {
            Object t = claims.getClaim(config.getTenantClaim());
            return t == null ? null : String.valueOf(t);
        } catch (Exception e) {
            return null;
        }
    }

    /** 去除 operation 名稱前導 $（HAPI getOperation 可能回 "$reindex"）；null→空字串。 */
    static String stripDollar(String op) {
        if (op == null) return "";
        return op.startsWith("$") ? op.substring(1) : op;
    }

    /** token 租戶須存在且等於請求租戶；任一為空→不放行（fail-closed）。 */
    static boolean isTenantAllowed(String tokenTenant, String requestTenant) {
        if (tokenTenant == null || tokenTenant.isBlank()) return false;
        if (requestTenant == null || requestTenant.isBlank()) return false;
        return tokenTenant.equals(requestTenant);
    }
}
