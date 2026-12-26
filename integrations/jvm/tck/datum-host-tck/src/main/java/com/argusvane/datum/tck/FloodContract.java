package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;

/**
 * The flood limits ({@code datum.web.throttle.*}): asking too often is 429 {@code flood} with {@code Retry-After}.
 * Every case spends the address's budget, so they are numbered to run after every other contract and after a host's own
 * tests that carry no {@code @Order}.
 *
 * <ul>
 *   <li>FLD-01 ({@code Order.DEFAULT + 9000}): the per-form limit. It posts the refused CTL-02 document (no record is
 *       made) until the host refuses, at most 120 times, so a host sets a low limit ({@code datum.web.throttle.limit=30}
 *       on Spring Boot). When the PDF routes are on it does the same to a print and to a verify, at most 62 times each.</li>
 *   <li>FLD-02 ({@code Order.DEFAULT + 9001}): the address limit. It posts a body that does not parse until the host
 *       refuses, at most 400 times. The per-form limit cannot count such a body (its key names the form, which only the
 *       parsed body gives), so a host without the address limit answers 400 {@code bad_document} every time. A request of
 *       the wrong {@code Content-Type} is not counted, one over the body limit is, the check counts with the submission, and a read is never throttled. The kit
 *       runs from one address, so a host sets the address limit above the rest of a whole kit run and low enough for 400
 *       tries to reach it: {@code datum.web.throttle.address-limit=300} on Spring Boot. A full kit run posts about 200
 *       counted requests before FLD-02 with the per-form limit at 30 (the conventions contract 15 for each JSON write
 *       route, FLD-01 at most 31). FLD-01 posts about 60 more where the PDF routes are on, and the PDF contract its own:
 *       run the flood contract against a deployment of its own there.</li>
 *   <li>FLD-03 ({@code Order.DEFAULT + 9002}): the PDF routes from the address FLD-02 left over its limit. Skipped when they
 *       are off.</li>
 * </ul>
 */
public interface FloodContract extends HostContract {

    /** FLD-01: the per-form limit. */
    @Test
    @Order(Order.DEFAULT + 9000)
    default void askingTooOftenIs429WithRetryAfter() {
        String body = TckFixtures.delivered(TckFixtures.envelope("CTL-02"));
        Reply last = null;
        for (int i = 0; i < 120; i++) {
            last = http().postJson(target().api("/submissions"), body);
            if (last.status() == 429) {
                break;
            }
        }
        assertThat(last.status()).as(last.toString()).isEqualTo(429);
        assertThat(last.header("Retry-After").orElse(""))
                .as("Retry-After is whole seconds")
                .matches("[1-9][0-9]*");
        assertThat(last.code()).isEqualTo("flood");
        assertPerFormLimit("/pdf", "application/json", body);
        // A file that is not a PDF is counted too.
        assertPerFormLimit("/pdf/verify", "application/pdf", "hello");
    }

    /**
     * The per-form limit of a PDF route refuses within 62 requests, too few to reach the address limit; a route that is
     * off is passed over.
     */
    private void assertPerFormLimit(String route, String contentType, String body) {
        Reply reply = null;
        for (int i = 0; i < 62; i++) {
            reply = http().post(target().api(route), contentType, body.getBytes(StandardCharsets.UTF_8));
            if (reply.status() == 404) {
                return;
            }
            if (reply.status() == 429) {
                break;
            }
        }
        assertFlood(reply);
    }

    /**
     * FLD-02: the address limit counts a request before its body is parsed, in one count over the routes it covers. Past
     * it a check and a body over the size cap are 429 as well, and a body of the wrong type is still 415.
     */
    @Test
    @Order(Order.DEFAULT + 9001)
    default void aBodyThatDoesNotParseIsCountedBeforeTheParse() {
        for (int i = 0; i < 400; i++) {
            Reply wrongType =
                    http().post(target().api("/submissions"), "text/plain", "{".getBytes(StandardCharsets.UTF_8));
            assertThat(wrongType.status()).as("text/plain: " + wrongType).isEqualTo(415);
        }
        Reply last = null;
        for (int i = 0; i < 400; i++) {
            last = http().postJson(target().api("/submissions"), "{");
            if (i == 0) {
                assertThat(last.status())
                        .as("the first body that does not parse, after 400 of the wrong type: " + last)
                        .isEqualTo(400);
            }
            if (last.status() == 429) {
                break;
            }
        }
        assertThat(last.status())
                .as(
                        "after 400 bodies that do not parse (a host without the address limit answers 400 bad_document every time): "
                                + last)
                .isEqualTo(429);
        assertThat(last.header("Retry-After").orElse(""))
                .as("Retry-After is whole seconds")
                .matches("[1-9][0-9]*");
        assertThat(last.code()).isEqualTo("flood");

        http().postJson(target().api("/submissions/validate"), "{")
                .assertRefused(429, "flood", "a check from the same address");
        http().postJson(
                        target().api("/submissions"),
                        "{\"document\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}")
                .assertRefused(429, "flood", "a huge body");
        http().post(target().api("/submissions"), "text/plain", "{}".getBytes(StandardCharsets.UTF_8))
                .assertRefused(415, "unsupported_media_type", "text/plain past the limit");
        Reply read = http().get(target().api("/forms/" + TckFixtures.FORM + "/definition"));
        assertThat(read.status()).as("only POST routes are throttled: " + read).isNotEqualTo(429);
    }

    /** FLD-03: the PDF routes count an address before they read a body, and a wrong content type is not counted. */
    @Test
    @Order(Order.DEFAULT + 9002)
    default void thePdfRoutesCountAnAddressBeforeTheyReadABody() {
        String pdf = target().api("/pdf");
        Reply wrongType = http().post(pdf, "text/plain", "{}".getBytes(StandardCharsets.UTF_8));
        assumeTrue(wrongType.status() != 404, "the PDF routes are off");
        assertThat(wrongType.status()).as(wrongType.toString()).isEqualTo(415);
        for (int i = 0; i < 400 && http().postJson(pdf, "{").status() != 429; i++) {}
        assertFlood(http().postJson(pdf, "{"));
        // 429, not 413: the address is counted before the length is looked at.
        assertFlood(http().postJson(pdf, "{\"document\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}"));
        Reply last = null;
        for (int i = 0; i < 400; i++) {
            last = http().post(
                            target().api("/pdf/verify"), "application/pdf", "hello".getBytes(StandardCharsets.UTF_8));
            if (last.status() == 429 || last.status() == 404) {
                break;
            }
        }
        if (last.status() != 404) {
            assertFlood(last);
        }
    }

    private static void assertFlood(Reply reply) {
        assertThat(reply.status()).as(reply.toString()).isEqualTo(429);
        assertThat(reply.header("Retry-After").orElse("")).matches("[1-9]\\d*");
        assertThat(reply.code()).isEqualTo("flood");
    }
}
