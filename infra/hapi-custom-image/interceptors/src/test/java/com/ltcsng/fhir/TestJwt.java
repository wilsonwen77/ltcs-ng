package com.ltcsng.fhir;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;

import java.util.Date;

/** 測試用：自簽 RSA 金鑰 + ImmutableJWKSet（不需網路），模擬授權伺服器簽發 JWT。 */
class TestJwt {

    static final String ISSUER = "https://issuer.ltcsng.test";
    static final String AUDIENCE = "ltcsng-fhir";

    final RSAKey key;
    final JWKSource<SecurityContext> jwkSource;

    TestJwt() throws Exception {
        key = new RSAKeyGenerator(2048).keyID("test-kid").generate();
        jwkSource = new ImmutableJWKSet<>(new JWKSet(key.toPublicJWK()));
    }

    String sign(JWTClaimsSet claims) throws Exception {
        SignedJWT jwt = new SignedJWT(
                new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("test-kid").build(),
                claims);
        jwt.sign(new RSASSASigner(key));
        return jwt.serialize();
    }

    /** 有效基底：正確 iss/aud、60 秒後到期。 */
    static JWTClaimsSet.Builder base() {
        return new JWTClaimsSet.Builder()
                .issuer(ISSUER)
                .audience(AUDIENCE)
                .subject("u1")
                .expirationTime(new Date(System.currentTimeMillis() + 60_000));
    }
}
