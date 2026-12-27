package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.util.Map;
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
 *       on Spring Boot). Where those routes are on it does the same to an inspect question, a print and a verify, at most 62 times each;
 *       a dry run shares the inspect question's limit. An address limit of 120 or less would answer the submissions in
 *       place of a per-form limit that is missing.</li>
 *   <li>FLD-02 ({@code Order.DEFAULT + 9001}): the address limit. It posts a body that does not parse until the host
 *       refuses, at most 400 times. The per-form limit cannot count such a body (its key names the form, which only the
 *       parsed body gives), so a host without the address limit answers 400 {@code bad_document} every time. A request of
 *       the wrong {@code Content-Type} is not counted, one over the body limit is, the check counts with the submission, and a read is never throttled. The kit
 *       runs from one address, so a host sets the address limit above the rest of a whole kit run and low enough for 400
 *       tries to reach it: {@code datum.web.throttle.address-limit=300} on Spring Boot. A full kit run posts about 230
 *       counted requests before FLD-02 with the per-form limit at 30 (the conventions contract 17 for each JSON write
 *       route, FLD-01 at most 31 and 31 more where the inspect route is on). FLD-01 posts about 60 more where the PDF routes are on, and the PDF contract its own:
 *       run the flood contract against a deployment of its own there.</li>
 *   <li>FLD-03 ({@code Order.DEFAULT + 9002}): the PDF routes from the address FLD-02 left over its limit. Skipped when they
 *       are off.</li>
 *   <li>FLD-04 ({@code Order.DEFAULT + 9003}): the inspect route adds to the same count. It waits for the next window (the
 *       {@code Retry-After}, at most 120 seconds, so a host sets no longer {@code datum.web.throttle.window}) and spends its
 *       budget on that route alone. Skipped when it is off.</li>
 * </ul>
 *
 * <p>The questions to the inspect route and the dry run go out as {@link HostTarget.Who#PERSON}, since a host may keep
 * those two routes for its form authors; every other request is a visitor's, so a host's password check slows none of
 * them.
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
        if (assertPerFormLimit(
                "/inspect",
                "application/json",
                "{\"op\":\"check\",\"form\":\"" + TckFixtures.FORM + "\"}",
                HostTarget.Who.PERSON)) {
            // The questions about a form and its dry runs are one count.
            Reply dryRun = postAsPerson(target().api("/submissions/test"), "application/json", body);
            if (dryRun.status() != 404) {
                dryRun.assertRefused(429, "flood", "a dry run of the form whose limit the questions spent");
            }
        }
        assertPerFormLimit("/pdf", "application/json", body, HostTarget.Who.VISITOR);
        // A file that is not a PDF is counted too.
        assertPerFormLimit("/pdf/verify", "application/pdf", "hello", HostTarget.Who.VISITOR);
    }

    /**
     * The per-form limit of a route refuses within 62 requests, too few to reach the address limit; a route that is
     * off is passed over.
     *
     * @return whether the route is on
     */
    private boolean assertPerFormLimit(String route, String contentType, String body, HostTarget.Who who) {
        Reply reply = null;
        for (int i = 0; i < 62; i++) {
            reply = post(target().api(route), contentType, body, who);
            if (reply.status() == 404) {
                return false;
            }
            if (reply.status() == 429) {
                break;
            }
        }
        assertFlood(reply);
        return true;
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

    /**
     * FLD-04: the inspect route adds to the address's count before it reads a body, and a wrong content type is not
     * counted. While the address is over its limit the case waits for the window to end ({@code Retry-After}, at most 120
     * seconds): only a window the questions spend themselves shows that they add to the count and do not just read it.
     */
    @Test
    @Order(Order.DEFAULT + 9003)
    default void theInspectRouteCountsAnAddressBeforeItReadsABody() throws InterruptedException {
        String inspect = target().api("/inspect");
        Reply wrongType = postAsPerson(inspect, "text/plain", "{}");
        assumeTrue(wrongType.status() != 404, "the inspect route is off");
        assertThat(wrongType.status()).as(wrongType.toString()).isEqualTo(415);
        Reply last = postAsPerson(inspect, "application/json", "{");
        if (last.status() == 429) {
            assertFlood(last);
            long wait = Long.parseLong(last.header("Retry-After").orElseThrow());
            assertThat(wait)
                    .as("the seconds until the limit's window ends, which this case waits")
                    .isLessThanOrEqualTo(120);
            // A second over, for a host that rounds the time left down.
            Thread.sleep((wait + 1) * 1000);
            last = postAsPerson(inspect, "application/json", "{");
        }
        assertThat(last.status())
                .as("a question that does not parse, from an address with budget left: " + last)
                .isEqualTo(400);
        for (int i = 0; i < 400 && last.status() != 429; i++) {
            last = postAsPerson(inspect, "application/json", "{");
        }
        assertFlood(last);
        // 429, not 413: the address is counted before the length is looked at.
        assertFlood(postAsPerson(
                inspect,
                "application/json",
                "{\"op\":\"check\",\"definition\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}"));
        // The questions alone spent the budget the routes share.
        http().postJson(target().api("/submissions"), "{")
                .assertRefused(429, "flood", "a submission from an address whose questions spent its budget");
    }

    private Reply postAsPerson(String url, String contentType, String body) {
        return post(url, contentType, body, HostTarget.Who.PERSON);
    }

    private Reply post(String url, String contentType, String body, HostTarget.Who who) {
        return http().send("POST", url, contentType, body.getBytes(StandardCharsets.UTF_8), who, Map.of());
    }

    private static void assertFlood(Reply reply) {
        assertThat(reply.status()).as(reply.toString()).isEqualTo(429);
        assertThat(reply.header("Retry-After").orElse("")).matches("[1-9]\\d*");
        assertThat(reply.code()).isEqualTo("flood");
    }
}
