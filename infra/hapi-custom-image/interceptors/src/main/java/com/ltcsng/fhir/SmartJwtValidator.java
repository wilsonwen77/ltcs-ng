package com.ltcsng.fhir;

import ca.uhn.fhir.rest.server.exceptions.AuthenticationException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.RemoteJWKSet;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.ConfigurableJWTProcessor;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;

import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * SMART JWT 驗證：以 JWKS 非對稱(RS256)驗簽，驗 iss/aud/exp。
 * 驗證失敗一律丟 {@link AuthenticationException}（HAPI 對應 HTTP 401）。
 *
 * <p>可注入任意 {@link JWKSource} 以利單元測試（自簽金鑰的 ImmutableJWKSet）。
 * 正式以 {@link #fromConfig} 建遠端 JWKS（RemoteJWKSet 內建快取與 kid 輪替）。</p>
 */
public class SmartJwtValidator {

    private final ConfigurableJWTProcessor<SecurityContext> processor;

    public SmartJwtValidator(JWKSource<SecurityContext> keySource, String issuer, String audience) {
        // Codex R1 #1：audience 必填。缺 aud 比對 = 收別人 resource server 的 token。
        if (audience == null || audience.isBlank()) {
            throw new IllegalStateException("audience 必填：拒絕建立不驗 aud 的 SMART 驗證器");
        }
        if (issuer == null || issuer.isBlank()) {
            throw new IllegalStateException("issuer 必填");
        }
        // 只接受 RS256（非對稱）；alg=none/HS256(對稱)因 keySelector 僅 RSA 公鑰而被拒。
        DefaultJWTProcessor<SecurityContext> p = new DefaultJWTProcessor<>();
        p.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, keySource));

        // exactMatch iss；requiredClaims 含 exp+aud（強制存在），audience 參數強制比對值
        JWTClaimsSet exact = new JWTClaimsSet.Builder().issuer(issuer).build();
        Set<String> required = new HashSet<>(Arrays.asList("exp", "aud"));
        p.setJWTClaimsSetVerifier(new DefaultJWTClaimsVerifier<>(audience, exact, required));

        this.processor = p;
    }

    /** 由設定建立遠端 JWKS 驗證器。 */
    public static SmartJwtValidator fromConfig(SmartAuthConfig cfg) {
        try {
            JWKSource<SecurityContext> src = new RemoteJWKSet<>(new URL(cfg.getJwksUri()));
            return new SmartJwtValidator(src, cfg.getIssuer(), cfg.getAudience());
        } catch (Exception e) {
            throw new IllegalStateException("建立 JWKS 來源失敗: " + e.getMessage(), e);
        }
    }

    /** 驗簽+claims；任何失敗→AuthenticationException(401)。 */
    public JWTClaimsSet validate(String token) {
        try {
            return processor.process(token, null);
        } catch (Exception e) {
            throw new AuthenticationException("JWT 驗證失敗: " + e.getMessage(), e);
        }
    }
}
