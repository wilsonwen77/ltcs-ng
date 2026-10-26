package com.ltcsng.fhir;

/**
 * SMART 授權設定：issuer / jwks_uri / audience / tenant claim 名。
 * 切換時由 docker-compose 以環境變數或系統屬性注入（見 GATE5-SMART-AUTH-DESIGN.md）。
 */
public class SmartAuthConfig {

    private final String issuer;
    private final String jwksUri;
    private final String audience;
    private final String tenantClaim;

    public SmartAuthConfig(String issuer, String jwksUri, String audience, String tenantClaim) {
        this.issuer = issuer;
        this.jwksUri = jwksUri;
        this.audience = audience;
        this.tenantClaim = (tenantClaim == null || tenantClaim.isBlank()) ? "tenant" : tenantClaim;
    }

    /** 從環境變數(優先)或系統屬性載入。 */
    public static SmartAuthConfig fromEnv() {
        return new SmartAuthConfig(
                get("LTCSNG_SMART_ISSUER", "ltcsng.smart.issuer"),
                get("LTCSNG_SMART_JWKS_URI", "ltcsng.smart.jwksUri"),
                get("LTCSNG_SMART_AUDIENCE", "ltcsng.smart.audience"),
                get("LTCSNG_SMART_TENANT_CLAIM", "ltcsng.smart.tenantClaim"));
    }

    private static String get(String env, String prop) {
        String v = System.getenv(env);
        if (v == null || v.isBlank()) v = System.getProperty(prop);
        return v;
    }

    /**
     * issuer+jwksUri+audience 三者齊備才算已設定；否則攔截器 fail-closed。
     * audience 必備（Codex R1 #1）：缺 audience 將導致不驗 aud→收別人服務的 token。
     */
    public boolean isConfigured() {
        return notBlank(issuer) && notBlank(jwksUri) && notBlank(audience);
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }

    public String getIssuer() { return issuer; }
    public String getJwksUri() { return jwksUri; }
    public String getAudience() { return audience; }
    public String getTenantClaim() { return tenantClaim; }
}
