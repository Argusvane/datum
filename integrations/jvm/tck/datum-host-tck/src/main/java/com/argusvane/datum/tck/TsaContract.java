package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;

/**
 * The RFC 3161 timestamp server, open to anonymous clients or with a client key ({@link HostTarget#tsaClientKey()}, sent
 * as a bearer token): a query is answered with a granted {@code TimeStampResp} over the very digest and under the server's
 * policy, a query the server refuses is a rejection that says why, the checks before the body come in their order (403 for
 * a cookie, 415 for another type, 413), and the certificates are public in PEM and DER. The last test presents wrong keys
 * until the server takes no more from this address. The openssl round trip stays in the Spring tsa-server example.
 */
public interface TsaContract extends HostContract {

    private static byte[] sha256(byte[] data) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(data);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Far over {@code datum.tsa.max-request-size} (16 KiB by default). */
    int TOO_LARGE = 256 * 1024;

    String QUERY = "application/timestamp-query";

    private static byte[] aQuery() {
        return Der.timeStampRequest(sha256(new byte[] {1}), BigInteger.TEN);
    }

    /** The configured client key as a bearer token with these headers, or these alone for an open server. */
    private Map<String, String> withKey(Map<String, String> headers) {
        Map<String, String> all = new HashMap<>(headers);
        if (target().tsaClientKey() != null) {
            all.put("Authorization", "Bearer " + target().tsaClientKey());
        }
        return all;
    }

    private Reply post(String contentType, byte[] body, Map<String, String> headers) {
        return http().send("POST", target().tsaPath(), contentType, body, HostTarget.Who.VISITOR, headers);
    }

    private Reply stamp(byte[] query, Map<String, String> headers) {
        return post(QUERY, query, withKey(headers));
    }

    /** A refusal before the server reads the query as one: plain text, never the JSON error body. */
    private static void assertRefusal(Reply reply, int status, String what) {
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(status);
        assertThat(reply.mediaType()).as(what).isEqualTo("text/plain");
    }

    /** A rejection: 400 with a TimeStampResp whose PKIStatus is 2 and whose failure info names {@code bit}. */
    private static void assertRejection(Reply reply, int bit, String what) {
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(400);
        assertThat(reply.mediaType()).as(what).isEqualTo("application/timestamp-reply");
        assertThat(Der.pkiStatus(reply.body())).as(what).isEqualTo(2);
        assertThat(Der.failureNames(reply.body(), bit))
                .as("the rejection of " + what + " names failure bit " + bit)
                .isTrue();
    }

    /** The PEM certificates of a chain, in order. */
    private static List<String> certificates(Reply reply) {
        List<String> found = new ArrayList<>();
        Matcher block = Pattern.compile("-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----")
                .matcher(reply.text());
        while (block.find()) {
            found.add(block.group(1).replaceAll("\\s", ""));
        }
        return found;
    }

    @Test
    @Order(1501)
    default void aQueryIsGrantedOverItsDigest() {
        byte[] data = new byte[48];
        new SecureRandom().nextBytes(data);
        byte[] digest = sha256(data);
        BigInteger nonce = new BigInteger(63, new SecureRandom());
        Reply reply = stamp(Der.timeStampRequest(digest, nonce), Map.of());
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.mediaType()).isEqualTo("application/timestamp-reply");
        assertThat(reply.header("Cache-Control"))
                .hasValueSatisfying(value -> assertThat(value).contains("no-store"));
        assertThat(Der.pkiStatus(reply.body())).isIn(0, 1);
        // The token's TSTInfo carries the digest and the nonce as sent.
        assertThat(Der.contains(reply.body(), digest))
                .as("the token names the digest")
                .isTrue();
        assertThat(Der.contains(reply.body(), nonce.toByteArray()))
                .as("the token carries the nonce")
                .isTrue();
        assertThat(Der.contains(reply.body(), Der.ONE_SECOND_ACCURACY))
                .as("the token states an accuracy of one second")
                .isTrue();
        byte[] policy = Der.tokenPolicy(reply.body(), digest);
        assertThat(policy).as("the token names its policy").isNotNull();
        Reply named =
                post("application/timestamp-request", Der.timeStampRequest(digest, nonce, policy), withKey(Map.of()));
        assertThat(named.status()).as(named.toString()).isEqualTo(200);
        assertThat(Der.tokenPolicy(named.body(), digest))
                .as("the policy of a token issued for it")
                .isEqualTo(policy);
    }

    @Test
    @Order(1502)
    default void aQueryTheServerRefusesIsARejectionThatSaysWhy() {
        assertRejection(
                stamp("not a TimeStampReq".getBytes(StandardCharsets.US_ASCII), Map.of()),
                Der.BAD_DATA_FORMAT,
                "bytes that are not a TimeStampReq");
        assertRejection(
                stamp(Der.timeStampRequest(sha256(new byte[] {2}), BigInteger.TWO, Der.NO_SUCH_POLICY), Map.of()),
                Der.UNACCEPTED_POLICY,
                "a policy the server does not issue under");
    }

    @Test
    @Order(1503)
    default void aCookieThenAnotherTypeThenAHugeBodyAreRefusedBeforeTheQueryIsRead() {
        assertRefusal(stamp(aQuery(), Map.of("Cookie", "JSESSIONID=datum-tck")), 403, "a browser session cookie");
        // The default session cookie rule is any cookie ("*"), not a list of known session names.
        assertRefusal(stamp(aQuery(), Map.of("Cookie", "a=b")), 403, "any cookie");
        assertRefusal(post("application/octet-stream", aQuery(), withKey(Map.of())), 415, "another content type");
        assertRefusal(
                post("application/octet-stream", aQuery(), withKey(Map.of("Cookie", "a=b"))),
                403,
                "a cookie and another content type");
        assertRefusal(stamp(new byte[TOO_LARGE], Map.of()), 413, "a huge body");
    }

    @Test
    @Order(1504)
    default void theCertificatesArePublic() {
        Reply all = http().get(target().tsaPath() + "/certificates");
        Reply chain = http().get(target().tsaPath() + "/certificate");
        for (Reply reply : List.of(all, chain)) {
            assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
            assertThat(reply.mediaType()).isEqualTo("application/x-pem-file");
            assertThat(reply.header("Cache-Control").orElse("")).contains("no-cache");
            assertThat(certificates(reply)).as(reply.toString()).isNotEmpty();
        }
        for (String route : List.of("/certificates", "/certificate")) {
            http().head(target().tsaPath() + route).assertHeadRefused(route);
        }
        List<String> current = certificates(chain);
        assertThat(certificates(all))
                .as("/certificates starts with the current chain")
                .startsWith(current.toArray(String[]::new));
        Reply der = http().get(target().tsaPath() + "/certificate?format=der");
        assertThat(der.status()).as(der.toString()).isEqualTo(200);
        assertThat(der.mediaType()).isEqualTo("application/pkix-cert");
        assertThat(Der.parse(der.body()).tag()).isEqualTo(0x30);
        assertThat(Base64.getEncoder().encodeToString(der.body()))
                .as("the signer's certificate")
                .isEqualTo(current.get(0));
    }

    @Test
    @Order(1505)
    default void anOpenServerReadsNoKey() {
        boolean signsIn = target().headers().keySet().stream().anyMatch("Authorization"::equalsIgnoreCase);
        assumeTrue(target().tsaClientKey() == null && !signsIn, "the server wants a client key");
        Reply reply = post(QUERY, aQuery(), Map.of("Authorization", "Bearer datum-tck-unknown"));
        assertThat(reply.status()).as("an unknown key: " + reply).isEqualTo(200);
    }

    @Test
    @Order(1506)
    default void aServerForClientsWantsAKeyAndTakesNoMoreAfterTooManyWrongOnes() {
        String key = target().tsaClientKey();
        assumeTrue(key != null, "the server is open, or no client key was given (datum.tck.tsa-client-key)");
        Map<String, String> right = Map.of("Authorization", "Bearer " + key);
        Map<String, String> wrong = Map.of("Authorization", "Bearer datum-tck-unknown");
        String basic = Base64.getEncoder().encodeToString(("anyone:" + key).getBytes(StandardCharsets.UTF_8));
        for (Map<String, String> good : List.of(right, Map.of("Authorization", "Basic " + basic))) {
            Reply reply = post(QUERY, aQuery(), good);
            assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        }
        for (Map<String, String> bad : List.of(Map.<String, String>of(), wrong)) {
            Reply reply = post(QUERY, aQuery(), bad);
            assertRefusal(reply, 401, "no key or an unknown one");
            assertThat(reply.header("WWW-Authenticate").orElse("")).contains("Bearer");
        }
        Reply last = post(QUERY, aQuery(), wrong);
        for (int i = 0; i < 100 && last.status() == 401; i++) {
            last = post(QUERY, aQuery(), wrong);
        }
        for (Reply reply : List.of(last, post(QUERY, aQuery(), right), post(QUERY, aQuery(), Map.of()))) {
            assertRefusal(reply, 429, "whatever key comes after too many wrong ones");
            assertThat(reply.header("Retry-After").orElse("")).matches("[1-9]\\d*");
        }
    }
}
