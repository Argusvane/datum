package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * The RFC 9457 error body of a host started with problem details on ({@code datum.web.api.problem-details=true} on
 * Spring Boot). The {@code detail} is the first error's sentence, the same as without problem details. Only a 500 is
 * correlated, and no route makes one, so the test holds the refusal to carrying no {@code correlationId}.
 */
public interface ProblemDetailsContract extends HostContract {

    @Test
    @Order(1911)
    default void aRefusalIsAProblemDocumentWithTheSameErrors() {
        Reply reply = http().get(
                        target().api("/forms/datum-tck-no-such-form/definition"),
                        HostTarget.Who.VISITOR,
                        Map.of("X-Request-ID", "datum-tck-request"));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(404);
        assertThat(reply.mediaType()).isEqualTo("application/problem+json");
        JsonNode body = reply.json();
        assertThat(body.path("type").asString()).isEqualTo("about:blank");
        assertThat(body.path("status").asInt()).isEqualTo(404);
        assertThat(body.path("code").asString()).isEqualTo("form.notFound");
        assertThat(reply.code()).isEqualTo("form.notFound");
        assertThat(body.path("title").asString()).as(reply.toString()).isNotBlank();
        assertThat(body.path("detail").asString()).isEqualTo(WireRules.HOST_MESSAGES.get("404 form.notFound"));
        assertThat(body.has("correlationId"))
                .as("only a 500 is correlated: " + reply)
                .isFalse();
    }

    @Test
    @Order(1912)
    default void theDetailIsTheSentenceOfTheCode() {
        String definition = target().api("/forms/" + TckFixtures.FORM + "/definition");
        // A read of the public copy, which a visitor reaches with the builder on too.
        Map<String, Reply> refusals = new LinkedHashMap<>();
        refusals.put("400 bad_request", http().get(definition + "?sha256=" + "0".repeat(64)));
        refusals.put(
                "409 form.outdated",
                http().get(definition, HostTarget.Who.VISITOR, Map.of("If-Match", '"' + "0".repeat(64) + '"')));
        refusals.put("400 bad_document", http().postJson(target().api("/submissions"), "{"));
        refusals.forEach((refusal, reply) -> {
            String code = refusal.substring(4);
            String sentence = WireRules.HOST_MESSAGES.get(refusal);
            assertThat(reply.status()).as(reply.toString()).isEqualTo(Integer.parseInt(refusal.substring(0, 3)));
            assertThat(reply.mediaType()).as(refusal).isEqualTo("application/problem+json");
            assertThat(reply.json().path("code").asString()).as(refusal).isEqualTo(code);
            assertThat(reply.json().path("detail").asString()).as(refusal).isEqualTo(sentence);
            assertThat(reply.json().path("errors").path(0).path("message").asString())
                    .as(refusal)
                    .isEqualTo(sentence);
        });
    }
}
