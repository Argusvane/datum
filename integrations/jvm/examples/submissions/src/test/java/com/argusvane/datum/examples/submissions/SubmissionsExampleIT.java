package com.argusvane.datum.examples.submissions;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.contracts.sandbox.OptionItem;
import com.argusvane.datum.forms.DataSourceNotFoundException;
import com.argusvane.datum.forms.datasource.DataSourceProvider;
import com.argusvane.datum.forms.datasource.DataSourceRequest;
import com.argusvane.datum.starter.test.DatumTck;
import com.argusvane.datum.tck.ConventionsContract;
import com.argusvane.datum.tck.DataSourcesContract;
import com.argusvane.datum.tck.FloodContract;
import com.argusvane.datum.tck.FormsContract;
import com.argusvane.datum.tck.HostTarget;
import com.argusvane.datum.tck.InspectContract;
import com.argusvane.datum.tck.Reply;
import com.argusvane.datum.tck.SubmissionsContract;
import com.argusvane.datum.tck.SubmissionsDryRunContract;
import com.argusvane.datum.tck.TckFixtures;
import java.util.List;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.StringNode;

/**
 * Story one end to end with the REAL runtime: the application boots with datum-sandbox-endive (the starter brings
 * it), proves both programs, and answers the security suite's golden control documents (CTL-01 valid, CTL-02 to
 * CTL-04 invalid) over HTTP, as the kernel decides them. The wire contract is the host test kit's (the submissions,
 * dry-run, inspect, conventions, forms, data source and flood contracts), the same classes every JVM host binding runs; what is this
 * example's own (its handler's references, the actuator) is tested here.
 */
@Tag("real-runtime")
// The flood cases' settings: a per-form limit FLD-01 reaches within 120 posts, and an address limit above the rest of
// the run (about 200 counted requests) that FLD-02 reaches within 400 bodies that do not parse.
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "datum.web.api.endpoints.test=true",
            "datum.web.api.endpoints.inspect=true",
            "datum.web.api.endpoints.data-sources=true",
            "datum.web.throttle.limit=30",
            "datum.web.throttle.address-limit=300"
        })
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class SubmissionsExampleIT
        implements SubmissionsContract,
                SubmissionsDryRunContract,
                InspectContract,
                ConventionsContract,
                FormsContract,
                DataSourcesContract,
                FloodContract {

    /** The kit's TEST-ONLY data sources: one answers what the request said, one item each, and one always fails. */
    @TestConfiguration(proxyBeanMethods = false)
    static class KitDataSources {

        @Bean
        DataSourceProvider datumTckDataSources() {
            return new DataSourceProvider() {
                @Override
                public List<OptionItem> items(DataSourceRequest request) {
                    return switch (request.sourceId()) {
                        case TckFixtures.ECHO_SOURCE ->
                            List.of(
                                    told("locale", request.locale()),
                                    told("form", request.formKey() == null ? "" : request.formKey()),
                                    told("q", request.query().getOrDefault("q", "")));
                        case TckFixtures.FAILING_SOURCE -> throw new IllegalStateException(TckFixtures.SOURCE_MARKER);
                        default -> throw new DataSourceNotFoundException(request.sourceId());
                    };
                }

                @Override
                public boolean exists(String id) {
                    return List.of(TckFixtures.ECHO_SOURCE, TckFixtures.FAILING_SOURCE)
                            .contains(id);
                }
            };
        }

        private static OptionItem told(String name, String text) {
            return new OptionItem(name, StringNode.valueOf(text), null, null, null);
        }
    }

    @LocalServerPort
    int port;

    @Override
    public HostTarget target() {
        return DatumTck.local(port);
    }

    @Test
    @Order(1)
    void theGoldenValidDocumentIsAnsweredWithTheHandlersReference() {
        Reply reply =
                http().postJson(target().api("/submissions"), TckFixtures.delivered(TckFixtures.envelope("CTL-01")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        JsonNode body = reply.json();
        assertThat(body.path("status").asString()).isEqualTo("accepted");
        // The example's handler numbers what it stores; this is the first submission of the run.
        assertThat(body.path("reference").asString()).isEqualTo("SUB-0001");
        assertThat(body.path("digest").asString()).hasSize(64);
    }

    @Test
    @Order(8)
    void healthSaysWhichStoresAreInMemory() {
        Reply health = http().get("/actuator/health");
        assertThat(health.status()).as(health.toString()).isEqualTo(200);
        JsonNode info = http().get("/actuator/info").json();
        assertThat(info.path("datum").path("throttle").asString()).isEqualTo("memory");
        assertThat(info.path("datum").has("idempotency")).isFalse();
    }
}
