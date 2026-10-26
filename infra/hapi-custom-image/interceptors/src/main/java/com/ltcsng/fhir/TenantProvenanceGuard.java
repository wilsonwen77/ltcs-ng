package com.ltcsng.fhir;

import ca.uhn.fhir.rest.server.exceptions.ForbiddenOperationException;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.r4.model.Coding;
import org.hl7.fhir.r4.model.Meta;
import org.hl7.fhir.r4.model.Resource;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 伺服器層 per-entry 租戶歸屬 guard（整合輪 Stage 1，Wilson/控制中樞 2026-10-26）。
 *
 * <p>目標：讓 transaction Bundle 的**每一筆寫入 entry 在落地前**即被強制「可歸屬到本請求租戶」，
 * 使 BFF 不必在 controller 事後 readVerify。與 BFF {@code stampWriteTenant}（寫入前蓋唯一租戶 tag）
 * 構成縱深——BFF 蓋章為第一層；本 guard 在 HAPI server 層複驗，擋「繞過 BFF 直打 HAPI」或「偽造歸屬」。</p>
 *
 * <p>規則（fail-closed，provenance 語義 c：無法歸屬就擋）：每筆寫入資源的 {@code meta.security} 必須帶
 * **唯一**、且 {@code code == 請求租戶} 的本系統（{@value #TENANT_SYSTEM}）租戶標記。無標／多標／不符 → 403。
 * 合法寫入一律經 BFF stampWriteTenant 蓋章（write-pipeline），故不誤殺正常流量。</p>
 *
 * <p>patient-compartment、以及 Provenance.target/agent 指向他病人，由 {@link PatientCompartmentGuard}
 * 的深掃（掃所有 Reference）在同一 pre-storage 時機涵蓋；本 guard 專責**租戶**歸屬面。
 * 錯誤訊息固定、不回填實際租戶碼（比照 compartment guard 的不洩漏教訓）。</p>
 */
public final class TenantProvenanceGuard {

    /** 與 BFF {@code configuration.ts tenant.securitySystem} 一致。 */
    static final String TENANT_SYSTEM = "https://ltcs-ng.tw/fhir/tenant";
    static final String CODE_CROSS_TENANT = "LTCS-AUTHZ-017";
    static final String CODE_UNATTRIBUTABLE = "LTCS-AUTHZ-018";

    /**
     * 每筆寫入資源落地前：meta.security 租戶標記必須存在、唯一、== 請求租戶，否則 fail-closed。
     *
     * @param resource      待寫入資源（transaction 內每筆 entry 會各自觸發）
     * @param requestTenant 請求租戶（HAPI URL_BASED partition 的 tenantId）
     */
    public void assertTenant(IBaseResource resource, String requestTenant) {
        if (resource == null) return;
        if (requestTenant == null || requestTenant.isBlank()) {
            // 資源寫入必在租戶 partition 脈絡；無租戶脈絡＝無法歸屬 → fail-closed。
            throw new ForbiddenOperationException(
                    CODE_UNATTRIBUTABLE + " MISSING_TENANT_CONTEXT: 寫入缺請求租戶脈絡");
        }
        // Minor1(Codex)：以**原始 tag 數**判唯一性（不可用 Set 去重——否則兩個同碼 tag、或合法 tag+空白
        // code 同 system tag 會假性通過）。本系統 tag 必須恰為「一個」。
        List<String> tags = rawTenantTags(resource);
        if (tags.isEmpty()) {
            throw new ForbiddenOperationException(
                    CODE_UNATTRIBUTABLE + " UNATTRIBUTABLE: 寫入資源無租戶標記(無法歸屬本請求)");
        }
        if (tags.size() > 1) {
            throw new ForbiddenOperationException(
                    CODE_CROSS_TENANT + " AMBIGUOUS_TENANT: 寫入資源含多個租戶標記");
        }
        String only = tags.get(0);
        if (only == null || only.isBlank()) {
            throw new ForbiddenOperationException(
                    CODE_UNATTRIBUTABLE + " UNATTRIBUTABLE: 租戶標記 code 空白(無法歸屬)");
        }
        if (!only.equals(requestTenant)) {
            throw new ForbiddenOperationException(
                    CODE_CROSS_TENANT + " CROSS_TENANT: 寫入資源租戶標記非本請求租戶");
        }
    }

    /** 本系統（TENANT_SYSTEM）的每一個 security tag 各一項（**保留重複、保留空白 code**，供唯一性判定）。 */
    static List<String> rawTenantTags(IBaseResource resource) {
        List<String> out = new ArrayList<>();
        if (!(resource instanceof Resource)) return out;
        Resource r = (Resource) resource;
        if (!r.hasMeta()) return out;
        Meta meta = r.getMeta();
        for (Coding c : meta.getSecurity()) {
            if (TENANT_SYSTEM.equals(c.getSystem())) {
                out.add(c.getCode());   // 可能為 null/空白；計入 tag 數
            }
        }
        return out;
    }

    /** 取資源 meta.security 上本系統的不重複租戶碼（供其他用途；唯一性判定改用 {@link #rawTenantTags}）。 */
    static Set<String> tenantCodes(IBaseResource resource) {
        Set<String> out = new LinkedHashSet<>();
        for (String c : rawTenantTags(resource)) {
            if (c != null && !c.isBlank()) out.add(c);
        }
        return out;
    }
}
