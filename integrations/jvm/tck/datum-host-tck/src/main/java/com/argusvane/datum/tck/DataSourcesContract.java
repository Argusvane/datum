package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * The options of a data source. The host wires a TEST-ONLY provider for two sources: {@link TckFixtures#ECHO_SOURCE}
 * answers one item per thing the request told the provider ({@code locale}, {@code form}, {@code q}: the value is the
 * name, the label what it was, empty when absent), and {@link TckFixtures#FAILING_SOURCE} fails with an error whose text
 * holds {@link TckFixtures#SOURCE_MARKER}.
 */
public interface DataSourcesContract extends HostContract {

    private Reply source(String rest, Map<String, String> headers) {
        return http().get(target().api("/data-sources/" + rest), HostTarget.Who.VISITOR, headers);
    }

    /** What the echo source was told, by name. */
    private static String told(Reply reply, String name) {
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        for (JsonNode item : reply.json().path("items")) {
            if (item.path("value").asString().equals(name)) {
                return item.path("label").asString();
            }
        }
        throw new AssertionError("no item with the value " + name + " in " + reply);
    }

    @Test
    @Order(1251)
    default void theOptionsAreItemsInTheAskedLocale() {
        Reply negotiated = source(TckFixtures.ECHO_SOURCE, Map.of("Accept-Language", "fr-CA"));
        assertThat(told(negotiated, "locale")).isEqualTo("fr-CA");
        Reply asked = source(TckFixtures.ECHO_SOURCE + "?locale=fr-CA", Map.of("Accept-Language", "en"));
        assertThat(told(asked, "locale")).isEqualTo("fr-CA");
        Reply unusable = source(TckFixtures.ECHO_SOURCE + "?locale=%21%21bad", Map.of("Accept-Language", "fr-CA"));
        assertThat(told(unusable, "locale")).isEqualTo("fr-CA");
        String route = target().api("/data-sources/" + TckFixtures.ECHO_SOURCE);
        http().head(route).assertHeadRefused(route);
    }

    @Test
    @Order(1252)
    default void theFormAndTheOtherParametersReachTheProvider() {
        Reply reply = source(TckFixtures.ECHO_SOURCE + "?form=" + TckFixtures.FORM + "&q=on%20the", Map.of());
        assertThat(told(reply, "form")).isEqualTo(TckFixtures.FORM);
        assertThat(told(reply, "q")).isEqualTo("on the");
    }

    @Test
    @Order(1253)
    default void aSourceThatDoesNotExistIs404() {
        Reply reply = source("datum-tck-no-such-source", Map.of());
        assertThat(reply.status()).as(reply.toString()).isEqualTo(404);
        assertThat(reply.code()).isEqualTo("data_source.notFound");
    }

    @Test
    @Order(1254)
    default void aSourceThatFailsIs503AndSaysNothingOfTheCause() {
        Reply reply = source(TckFixtures.FAILING_SOURCE, Map.of());
        assertThat(reply.status()).as(reply.toString()).isEqualTo(503);
        assertThat(reply.code()).isEqualTo("data_source.unavailable");
        assertThat(reply.header("Retry-After"))
                .as("only server.busy carries it: " + reply)
                .isEmpty();
        assertThat(reply.text()).doesNotContain(TckFixtures.SOURCE_MARKER);
    }
}
