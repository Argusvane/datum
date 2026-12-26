package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * A runtime that could not prove its program (fail-fast off, the program unreadable, or a program below the host's ABI
 * floor such as the kit's {@link TckFixtures#STALE_PROGRAM}, refused with {@code abi_mismatch}): the host still starts,
 * and every submission is answered 503, never accepted unchecked, and prints and verifies no PDF.
 */
public interface RuntimeDownContract extends HostContract {

    @Test
    @Order(1900)
    default void aRuntimeThatCannotProveItsProgramAnswers503ToEverySubmission() {
        Reply reply =
                http().postJson(target().api("/submissions"), TckFixtures.delivered(TckFixtures.envelope("CTL-01")));
        unavailable(reply);
    }

    /** The check is no verdict either: a runtime that is down answers it 503, never a 200 with a code in the errors. */
    @Test
    @Order(1901)
    default void aRuntimeThatCannotProveItsProgramAnswers503ToAJourneyCheck() {
        ObjectNode check = TckFixtures.JSON.createObjectNode();
        check.set("document", TckFixtures.envelope("CTL-01"));
        check.put("scope", "journey");
        Reply reply = http().postJson(target().api("/submissions/validate"), check.toString());
        unavailable(reply);
        assertThat(reply.json().has("accepted")).isFalse();
    }

    /** With the PDF routes on, neither a print nor a verify answers without a program. */
    @Test
    @Order(1902)
    default void aRuntimeThatCannotProveItsProgramPrintsAndVerifiesNothing() {
        String pdf = target().api("/pdf");
        assumeTrue(
                http().post(pdf, "text/plain", "{}".getBytes(StandardCharsets.UTF_8))
                                .status()
                        != 404,
                "the PDF routes are off");
        Reply print = http().postJson(pdf, TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        Reply verify = http().post(
                        target().api("/pdf/verify"),
                        "application/pdf",
                        "%PDF-1.7\n%%EOF\n".getBytes(StandardCharsets.US_ASCII));
        for (Reply reply : List.of(print, verify)) {
            unavailable(reply);
        }
    }

    private static void unavailable(Reply reply) {
        assertThat(reply.status()).as(reply.toString()).isEqualTo(503);
        assertThat(reply.code()).isEqualTo("server.unavailable");
        assertThat(reply.header("Retry-After"))
                .as("only server.busy carries it: " + reply)
                .isEmpty();
    }
}
