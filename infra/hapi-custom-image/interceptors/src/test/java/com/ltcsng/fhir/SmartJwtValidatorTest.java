package com.ltcsng.fhir;

import ca.uhn.fhir.rest.server.exceptions.AuthenticationException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.security.SecureRandom;
import java.util.Date;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * 故意違規矩陣（401 authn 層）＋繞過面（Codex R1 #1/#4）：
 * 壞簽/過期/aud 錯/iss 錯/缺 exp/缺 aud/HS256 混淆/alg=none/未知 kid → 全拒。
 */
class SmartJwtValidatorTest {

    private TestJwt t;
    private SmartJwtValidator v;

    @BeforeEach
    void setup() throws Exception {
        t = new TestJwt();
        v = new SmartJwtValidator(t.jwkSource, TestJwt.ISSUER, TestJwt.AUDIENCE);
    }

    @Test
    void validToken_passes() throws Exception {
        JWTClaimsSet c = v.validate(t.sign(TestJwt.base().claim("scope", "user/Patient.read").build()));
        assertEquals("u1", c.getSubject());
    }

    @Test
    void blankAudience_ctorThrows() {
        // Codex R1 #1：不得建立不驗 aud 的驗證器
        assertThrows(IllegalStateException.class,
                () -> new SmartJwtValidator(t.jwkSource, TestJwt.ISSUER, "  "));
    }

    @Test
    void tamperedSignature_throws401() throws Exception {
        String tok = t.sign(TestJwt.base().build());
        assertThrows(AuthenticationException.class, () -> v.validate(tok.substring(0, tok.length() - 3) + "AAA"));
    }

    @Test
    void expiredToken_throws401() throws Exception {
        String tok = t.sign(new JWTClaimsSet.Builder().issuer(TestJwt.ISSUER).audience(TestJwt.AUDIENCE)
                .expirationTime(new Date(System.currentTimeMillis() - 60_000)).build());
        assertThrows(AuthenticationException.class, () -> v.validate(tok));
    }

    @Test
    void wrongAudience_throws401() throws Exception {
        assertThrows(AuthenticationException.class, () -> v.validate(t.sign(TestJwt.base().audience("someone-else").build())));
    }

    @Test
    void missingAudience_throws401() throws Exception {
        String tok = t.sign(new JWTClaimsSet.Builder().issuer(TestJwt.ISSUER)
                .expirationTime(new Date(System.currentTimeMillis() + 60_000)).build());
        assertThrows(AuthenticationException.class, () -> v.validate(tok));
    }

    @Test
    void wrongIssuer_throws401() throws Exception {
        String tok = t.sign(new JWTClaimsSet.Builder().issuer("https://evil.example").audience(TestJwt.AUDIENCE)
                .expirationTime(new Date(System.currentTimeMillis() + 60_000)).build());
        assertThrows(AuthenticationException.class, () -> v.validate(tok));
    }

    @Test
    void missingExp_throws401() throws Exception {
        String tok = t.sign(new JWTClaimsSet.Builder().issuer(TestJwt.ISSUER).audience(TestJwt.AUDIENCE).build());
        assertThrows(AuthenticationException.class, () -> v.validate(tok));
    }

    @Test
    void hs256Confusion_throws401() throws Exception {
        // 對稱金鑰簽的 token 餵給只信 RSA 公鑰的驗證器 → 拒
        byte[] secret = new byte[32];
        new SecureRandom().nextBytes(secret);
        SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.HS256).keyID("test-kid").build(), TestJwt.base().build());
        jwt.sign(new MACSigner(secret));
        assertThrows(AuthenticationException.class, () -> v.validate(jwt.serialize()));
    }

    @Test
    void algNone_throws401() throws Exception {
        PlainJWT plain = new PlainJWT(TestJwt.base().build());
        assertThrows(AuthenticationException.class, () -> v.validate(plain.serialize()));
    }

    @Test
    void unknownKid_throws401() throws Exception {
        RSAKey other = new RSAKeyGenerator(2048).keyID("other-kid").generate();
        SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("other-kid").build(), TestJwt.base().build());
        jwt.sign(new RSASSASigner(other));
        assertThrows(AuthenticationException.class, () -> v.validate(jwt.serialize()));
    }
}
