package com.argusvane.datum.webauthn.codec;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigInteger;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import org.junit.jupiter.api.Test;

class CoseKeyExponentTest {

    private static final BigInteger MODULUS = BigInteger.ONE.shiftLeft(2047).add(BigInteger.valueOf(0x10001));

    @Test
    void takesAnOddExponentFromThreeToTwoToTheThirtyTwoBelowTheModulus() {
        assertThat(CoseKey.acceptableExponent(BigInteger.valueOf(3), MODULUS)).isTrue();
        assertThat(CoseKey.acceptableExponent(BigInteger.valueOf(65537), MODULUS))
                .isTrue();
        assertThat(CoseKey.acceptableExponent(BigInteger.ONE.shiftLeft(32).subtract(BigInteger.ONE), MODULUS))
                .isTrue();
    }

    @Test
    void refusesAnExponentThatMakesSignaturesForgeableOrIsNoRsaKey() {
        for (long e : new long[] {0, 1, 2, 4, 65536}) {
            assertThat(CoseKey.acceptableExponent(BigInteger.valueOf(e), MODULUS))
                    .as("e = %d", e)
                    .isFalse();
        }
        assertThat(CoseKey.acceptableExponent(BigInteger.ONE.shiftLeft(32).add(BigInteger.ONE), MODULUS))
                .isFalse();
        assertThat(CoseKey.acceptableExponent(BigInteger.valueOf(7), BigInteger.valueOf(5)))
                .isFalse();
        assertThat(CoseKey.acceptableExponent(null, MODULUS)).isFalse();
    }

    @Test
    void anOrdinaryRsaKeyStillFitsRs256() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        RSAPublicKey key = (RSAPublicKey) generator.generateKeyPair().getPublic();
        assertThat(CoseKey.fits(key, CoseKey.RS256)).isTrue();
    }
}
