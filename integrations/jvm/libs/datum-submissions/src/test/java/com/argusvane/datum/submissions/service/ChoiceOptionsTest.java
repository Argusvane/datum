package com.argusvane.datum.submissions.service;

import static com.argusvane.datum.submissions.Fixtures.envelope;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.forms.DefinitionService;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.snapshot.InMemoryDefinitionSnapshotStore;
import com.argusvane.datum.sandbox.protocol.SandboxService;
import com.argusvane.datum.sandbox.runtime.TestRuntime;
import com.argusvane.datum.submissions.Fixtures;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Accepted;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Checked;
import com.argusvane.datum.submissions.service.SubmissionOutcome.DryRun;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Unavailable;
import com.argusvane.datum.submissions.spi.ChoiceOptionsProvider;
import com.argusvane.datum.submissions.spi.HostContextRequest;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionMode;
import com.argusvane.datum.submissions.spi.SubmissionReceipt;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The caller's {@code choiceOptions} (the options it drew for its choices, by component id), as
 * {@code @argusvane/datum-submissions} takes them on {@code receive} and {@code validate}
 * ({@code service-choice-options.test.ts}): a per-call argument of {@code submit}, {@code validate}, {@code test} and
 * {@code pdfCheck} that rides in the run's context as {@code choiceOptions}, a copy, left out when null, never read from the document;
 * and options the run cannot take (not JSON data within the host context's bounds, or an entry that is not a list)
 * refuse the call as a host context the run cannot take does (503 {@code server.unavailable}), with no run. A call
 * that passes none asks the {@link ChoiceOptionsProvider} instead (what the routes rely on); a call that passes any
 * wins and the provider is not asked. The dry run behind a PDF reads them exactly as a dry run does.
 */
class ChoiceOptionsTest {

    private static final Map<String, List<Map<String, String>>> DRAWN = Map.of(
            "province", List.of(Map.of("value", "ON", "label", "Ontario"), Map.of("value", "QC", "label", "Quebec")));

    private TestRuntime runtime;
    private SandboxService sandbox;

    @BeforeEach
    void setUp() {
        runtime = new TestRuntime();
        sandbox = runtime.service();
    }

    private SubmissionService service() {
        return service(null);
    }

    private SubmissionService service(ChoiceOptionsProvider provider) {
        return SubmissionService.builder()
                .sandbox(() -> sandbox)
                .definitions(DefinitionService.builder()
                        .repository(new Fixtures.Repository(Fixtures.contact(), Fixtures.trip()))
                        .snapshots(new InMemoryDefinitionSnapshotStore(100))
                        .sandbox(() -> sandbox)
                        .events(event -> {})
                        .publicCacheSize(16)
                        .build())
                .dataSources(new DataSourceOptions(null, Duration.ofSeconds(2), null))
                .handler(submission -> new SubmissionReceipt("id-" + UUID.randomUUID(), "REF", null))
                .choiceOptionsProvider(provider)
                .events(event -> {})
                .build();
    }

    private static SubmissionContext caller() {
        return SubmissionContext.of(SubmissionContext.BUS);
    }

    private static ObjectNode contact() {
        return envelope("contact", "1", "{\"name\":\"Ada\"}");
    }

    private static ObjectNode tripDocument() {
        ObjectNode document = envelope("trip", "2", "{\"name\":\"Ada\"}");
        ((ObjectNode) document.get("submission")).putObject("journey").put("id", "main");
        return document;
    }

    private JsonNode lastChoiceOptions() {
        List<ObjectNode> contexts = runtime.contexts();
        return contexts.get(contexts.size() - 1).get("choiceOptions");
    }

    @Test
    void withNoneTheRunCarriesNoneAndTheOverloadsWithoutThemAreUnchanged() {
        SubmissionService service = service();
        assertThat(service.submit(FormRef.fromDocument(), contact(), caller())).isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions()).isNull();
        assertThat(service.submit(FormRef.fromDocument(), contact(), caller(), null))
                .isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions()).isNull();
        assertThat(service.validate(FormRef.fromDocument(), tripDocument(), caller()))
                .isInstanceOf(Checked.class);
        assertThat(lastChoiceOptions()).isNull();
        assertThat(service.test(FormRef.fromDocument(), contact(), caller())).isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions()).isNull();
        assertThat(service.pdfCheck(FormRef.fromDocument(), contact(), caller()))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions()).isNull();
        assertThat(service.pdfCheck(FormRef.fromDocument(), contact(), caller(), null))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions()).isNull();
    }

    @Test
    void theCallersOptionsRideInEveryRunAsGiven() {
        SubmissionService service = service();
        assertThat(service.submit(FormRef.fromDocument(), contact(), caller(), DRAWN))
                .isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(2);
        assertThat(lastChoiceOptions().path("province").get(1).path("value").asString())
                .isEqualTo("QC");
        assertThat(lastChoiceOptions().path("province").get(0).path("label").asString())
                .isEqualTo("Ontario");

        assertThat(service.validate(FormRef.fromDocument(), tripDocument(), JourneyCheck.journey(), caller(), DRAWN))
                .isInstanceOf(Checked.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(2);

        assertThat(service.test(FormRef.fromDocument(), contact(), null, caller(), Map.of("province", List.of())))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions().path("province").isArray()).isTrue();
        assertThat(lastChoiceOptions().path("province").isEmpty()).isTrue();

        assertThat(service.submit(FormRef.fromDocument(), contact(), caller(), Map.of()))
                .isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions().isObject()).isTrue();
        assertThat(lastChoiceOptions().isEmpty()).isTrue();

        assertThat(service.pdfCheck(FormRef.fromDocument(), contact(), caller(), DRAWN))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(2);
    }

    @Test
    void theRunReadsACopySoWhatTheCallerKeepsCannotChangeIt() {
        List<Map<String, String>> items = new ArrayList<>(List.of(Map.of("value", "ON")));
        Map<String, Object> kept = new HashMap<>(Map.of("province", items));
        ObjectNode written = HostContexts.choiceOptions(kept, "f");
        items.add(Map.of("value", "QC"));
        kept.put("other", List.of());
        assertThat(written.path("province").size()).isEqualTo(1);
        assertThat(written.has("other")).isFalse();
    }

    @Test
    void optionsForgedInTheDocumentNeverReachTheRun() {
        ObjectNode forged = contact();
        ((ObjectNode) forged.get("submission"))
                .set("choiceOptions", Fixtures.json("{\"province\":[{\"value\":\"ZZ\"}]}"));
        assertThat(service().submit(FormRef.fromDocument(), forged, caller())).isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions()).isNull();
    }

    @Test
    void optionsTheRunCannotTakeAreTheCallersFaultAndRunNothing() {
        List<Map<String, ?>> broken = new ArrayList<>();
        broken.add(Map.of("province", "ON"));
        broken.add(Map.of("province", Map.of("value", "ON")));
        Map<String, Object> nullEntry = new LinkedHashMap<>();
        nullEntry.put("province", null);
        broken.add(nullEntry);
        broken.add(Map.of("province", List.of(Map.of("value", Double.NaN))));
        broken.add(Map.of("province", List.of(Map.of("value", "\ud800"))));
        broken.add(Map.of("province", Collections.nCopies(HostContexts.MAX_VALUES, 1)));
        broken.add(Map.of("province", List.of(new HostContextTest.Unwritable())));
        SubmissionService service = service();
        for (Map<String, ?> each : broken) {
            int runs = runtime.validations();
            for (SubmissionOutcome outcome : List.of(
                    service.submit(FormRef.fromDocument(), contact(), caller(), each),
                    service.validate(FormRef.fromDocument(), tripDocument(), JourneyCheck.journey(), caller(), each),
                    service.test(FormRef.fromDocument(), contact(), null, caller(), each),
                    service.pdfCheck(FormRef.fromDocument(), contact(), caller(), each))) {
                assertThat(outcome).as("%s", each.keySet()).isInstanceOf(Unavailable.class);
                assertThat(((Unavailable) outcome).code()).isEqualTo("server.unavailable");
            }
            assertThat(runtime.validations()).as("no run").isEqualTo(runs);
        }
    }

    @Test
    void anEntryThatIsNoListIsNamedInTheReason() {
        assertThatThrownBy(() -> HostContexts.choiceOptions(Map.of("province", "ON"), "f"))
                .isInstanceOf(HostContexts.Failed.class)
                .hasMessageContaining("province")
                .hasMessageContaining("no list");
        assertThat(HostContexts.choiceOptions(null, "f")).isNull();
    }

    // ------------------------------------------------------------------------------------------ the provider

    /** A provider that records what it was asked and answers DRAWN. */
    private static final class Recording implements ChoiceOptionsProvider {
        final List<HostContextRequest> asked = new ArrayList<>();

        @Override
        public Optional<? extends Map<String, ? extends List<?>>> choiceOptions(HostContextRequest request) {
            asked.add(request);
            return Optional.of(DRAWN);
        }
    }

    @Test
    void withNoArgumentTheProvidersOptionsRideInEveryRunAndItIsToldTheRequest() {
        Recording provider = new Recording();
        SubmissionService service = service(provider);
        assertThat(service.submit(FormRef.fromDocument(), contact(), caller())).isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(2);
        assertThat(service.validate(FormRef.fromDocument(), tripDocument(), caller()))
                .isInstanceOf(Checked.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(2);
        assertThat(service.test(FormRef.fromDocument(), contact(), caller())).isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions().path("province").get(1).path("value").asString())
                .isEqualTo("QC");
        assertThat(service.pdfCheck(FormRef.fromDocument(), contact(), caller()))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(2);
        assertThat(provider.asked)
                .extracting(HostContextRequest::mode)
                .containsExactly(
                        SubmissionMode.SUBMIT, SubmissionMode.VALIDATE, SubmissionMode.TEST, SubmissionMode.PDF);
        assertThat(provider.asked.get(0).formKey()).isEqualTo("contact");
        assertThat(provider.asked.get(0).formVersion()).isEqualTo("1");
        assertThat(provider.asked.get(1).formKey()).isEqualTo("trip");
        assertThat(provider.asked.get(0).submission().channel()).isEqualTo(SubmissionContext.BUS);
    }

    @Test
    void theCallersArgumentWinsAndTheProviderIsNotAsked() {
        Recording provider = new Recording();
        SubmissionService service = service(provider);
        Map<String, List<Map<String, String>>> own = Map.of("province", List.of(Map.of("value", "ZZ")));
        assertThat(service.submit(FormRef.fromDocument(), contact(), caller(), own))
                .isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions().path("province").get(0).path("value").asString())
                .isEqualTo("ZZ");
        assertThat(service.validate(FormRef.fromDocument(), tripDocument(), JourneyCheck.journey(), caller(), own))
                .isInstanceOf(Checked.class);
        assertThat(lastChoiceOptions().path("province").size()).isEqualTo(1);
        assertThat(service.test(FormRef.fromDocument(), contact(), null, caller(), Map.of()))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions().isEmpty()).isTrue();
        assertThat(service.pdfCheck(FormRef.fromDocument(), contact(), caller(), own))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions().path("province").get(0).path("value").asString())
                .isEqualTo("ZZ");
        assertThat(provider.asked).isEmpty();
    }

    @Test
    void aProviderThatAnswersEmptySendsNoneOnEveryRunTheDryRunBehindAPdfIncluded() {
        SubmissionService service = service(request -> Optional.empty());
        assertThat(service.submit(FormRef.fromDocument(), contact(), caller())).isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions()).isNull();
        assertThat(service.pdfCheck(FormRef.fromDocument(), contact(), caller()))
                .isInstanceOf(DryRun.class);
        assertThat(lastChoiceOptions()).isNull();
    }

    @Test
    void optionsForgedInTheDocumentNeverReplaceTheProviders() {
        ObjectNode forged = contact();
        ((ObjectNode) forged.get("submission"))
                .set("choiceOptions", Fixtures.json("{\"province\":[{\"value\":\"ZZ\"}]}"));
        assertThat(service(new Recording()).submit(FormRef.fromDocument(), forged, caller()))
                .isInstanceOf(Accepted.class);
        assertThat(lastChoiceOptions().path("province").get(0).path("value").asString())
                .isEqualTo("ON");
    }

    @Test
    void aProviderThatFailsOrAnswersWhatTheRunCannotTakeIsTheHostsFaultAndRunsNothing() {
        List<ChoiceOptionsProvider> broken = new ArrayList<>();
        broken.add(request -> {
            throw new IllegalStateException("down");
        });
        broken.add(request -> null);
        broken.add(request -> Optional.of(Map.of("province", List.of(Map.of("value", Double.NaN)))));
        for (ChoiceOptionsProvider each : broken) {
            SubmissionService service = service(each);
            int runs = runtime.validations();
            for (SubmissionOutcome outcome : List.of(
                    service.submit(FormRef.fromDocument(), contact(), caller()),
                    service.validate(FormRef.fromDocument(), tripDocument(), caller()),
                    service.test(FormRef.fromDocument(), contact(), caller()),
                    service.pdfCheck(FormRef.fromDocument(), contact(), caller()))) {
                assertThat(outcome).isInstanceOf(Unavailable.class);
                assertThat(((Unavailable) outcome).code()).isEqualTo("server.unavailable");
            }
            assertThat(runtime.validations()).as("no run").isEqualTo(runs);
        }
    }

    @Test
    void aDatumExceptionTheProviderThrowsAnswersAsItself() {
        DatumException own = new DatumException("access.denied", 403, "No.");
        ChoiceOptionsProvider refusing = request -> {
            throw own;
        };
        HostContextRequest request = new HostContextRequest(
                "contact", "1", SubmissionMode.SUBMIT, SubmissionContext.of(SubmissionContext.BUS));
        assertThatThrownBy(() -> HostContexts.choiceOptions(null, refusing, request))
                .isSameAs(own);
        assertThat(HostContexts.choiceOptions(Map.of(), refusing, request)).isEmpty();
        assertThat(HostContexts.choiceOptions(null, null, request)).isNull();
    }
}
