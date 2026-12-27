package com.argusvane.datum.timestamp;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.contracts.DatumJson;
import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;

/**
 * The shared tokens ({@code integrations/shared/fixtures/timestamp-tokens.json}), read as every host reads them: each
 * names the problem every host must report for it, a sound token's every one-bit change among them.
 */
class SharedTokensTest {

    private static final JsonNode SHARED = shared();
    private static final byte[] DATA = bytes(SHARED.get("data"));

    static Stream<Arguments> cases() {
        return StreamSupport.stream(SHARED.get("cases").spliterator(), false)
                .map(entry -> Arguments.of(entry.get("name").stringValue(), entry));
    }

    static Stream<Arguments> flips() {
        return StreamSupport.stream(SHARED.get("flips").spliterator(), false)
                .map(entry -> Arguments.of(entry.get("name").stringValue(), entry));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("cases")
    void everyCaseNamesTheSharedProblem(String name, JsonNode entry) throws CertificateException {
        List<X509Certificate> known = new ArrayList<>();
        for (JsonNode certificate : entry.get("known")) {
            known.add((X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(bytes(certificate))));
        }
        assertThat(problem(bytes(entry.get("token")), known))
                .isEqualTo(
                        entry.get("problem").isNull()
                                ? null
                                : entry.get("problem").stringValue());
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("flips")
    void everyFlippedBitNamesTheSharedProblem(String name, JsonNode entry) {
        byte[] token = bytes(entry.get("token"));
        String problems = entry.get("problems").stringValue();
        assertThat(problem(token, List.of())).isNull();
        assertThat(problems).hasSize(token.length * 8);
        List<String> differs = new ArrayList<>();
        for (int i = 0; i < problems.length(); i++) {
            byte[] changed = token.clone();
            changed[i / 8] ^= (byte) (1 << (i % 8));
            JsonNode named = SHARED.get("letters").get(problems.substring(i, i + 1));
            String expected = named.isNull() ? null : named.stringValue();
            String found = problem(changed, List.of());
            if (!Objects.equals(found, expected)) {
                differs.add("byte " + i / 8 + " bit " + i % 8 + ": " + found + ", not " + expected);
            }
        }
        assertThat(differs).isEmpty();
    }

    private static String problem(byte[] token, List<X509Certificate> known) {
        TimestampToken read;
        try {
            read = TimestampToken.parse(token);
        } catch (IllegalArgumentException e) {
            return "unreadable";
        }
        TimestampToken.Problem problem = read.verifyOver(DATA, known).problem();
        return problem == null ? null : problem.code();
    }

    private static byte[] bytes(JsonNode base64) {
        return Base64.getDecoder().decode(base64.stringValue());
    }

    /** The file itself, from the nearest parent of the working directory that has it. */
    private static JsonNode shared() {
        for (Path dir = Path.of("").toAbsolutePath(); dir != null; dir = dir.getParent()) {
            Path file = dir.resolve("integrations/shared/fixtures/timestamp-tokens.json");
            if (Files.isRegularFile(file)) {
                return DatumJson.mapper().readTree(file.toFile());
            }
        }
        throw new IllegalStateException("integrations/shared/fixtures/timestamp-tokens.json was not found");
    }
}
