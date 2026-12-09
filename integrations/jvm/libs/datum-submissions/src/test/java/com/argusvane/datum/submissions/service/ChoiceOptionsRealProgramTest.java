package com.argusvane.datum.submissions.service;

import static com.argusvane.datum.submissions.Fixtures.envelope;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.argusvane.datum.forms.DefinitionService;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.snapshot.InMemoryDefinitionSnapshotStore;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.RunScript;
import com.argusvane.datum.sandbox.protocol.SandboxService;
import com.argusvane.datum.sandbox.runtime.ProgramStore;
import com.argusvane.datum.sandbox.runtime.SandboxSettings;
import com.argusvane.datum.submissions.Fixtures;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Accepted;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Checked;
import com.argusvane.datum.submissions.service.SubmissionOutcome.DryRun;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Rejected;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionReceipt;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * End to end: the caller's {@code choiceOptions} as the real sandbox program reads them, the program read from the
 * generated assets and evaluated by Node ({@link NodeSandboxRuntime}). A select whose options the host's renderer draws
 * from a source at a path of its own (here {@code lookup.source}, which the definition does not carry at
 * {@code data.sourceId}) is held to exactly the options the caller gives; given none, it takes any text and still
 * refuses a shape no select takes. {@link ChoiceOptionsTest} proves the key rides in the context; this proves the
 * program reads it. Skipped when no {@code node} 18+ is on the PATH.
 */
class ChoiceOptionsRealProgramTest {

    private static final Map<String, List<Map<String, String>>> DRAWN = Map.of(
            "province", List.of(Map.of("value", "ON", "label", "Ontario"), Map.of("value", "QC", "label", "Quebec")));

    @BeforeAll
    static void needsNode() {
        assumeTrue(
                NodeSandboxRuntime.available(),
                "No node 18+ on the PATH: the real-program choice options test is skipped.");
    }

    /** A form with one select, "province", whose options come from a source the definition does not name. */
    private static ObjectNode form() {
        return Fixtures.json(
                "{\"id\":\"drawn\",\"version\":\"1\",\"schemaVersion\":\"1\",\"root\":{\"id\":\"root\",\"type\":\"form\","
                        + "\"configuration\":{},\"children\":{\"content\":[{\"id\":\"province\",\"type\":\"select\","
                        + "\"configuration\":{\"lookup\":{\"source\":\"provinces\"}}}]}}}");
    }

    private static SubmissionService service() {
        ProgramStore.Programs programs =
                new ProgramStore(Thread.currentThread().getContextClassLoader(), null, null).load();
        SandboxService sandbox = SandboxService.create(
                ProgramRunner.on(new NodeSandboxRuntime()),
                programs.sandbox(),
                new RunScript(programs.freezeSnippet()),
                ProgramLimits.defaults(),
                SandboxSettings.defaults().host().hostOptions(null));
        return SubmissionService.builder()
                .sandbox(() -> sandbox)
                .definitions(DefinitionService.builder()
                        .repository(new Fixtures.Repository(form()))
                        .snapshots(new InMemoryDefinitionSnapshotStore(100))
                        .sandbox(() -> sandbox)
                        .events(event -> {})
                        .publicCacheSize(16)
                        .build())
                .dataSources(new DataSourceOptions(null, Duration.ofSeconds(2), null))
                .handler(submission -> new SubmissionReceipt("id-1", "DRAWN-1", null))
                .events(event -> {})
                .build();
    }

    private static ObjectNode answer(String province) {
        return envelope("drawn", "1", "{\"province\":" + province + "}");
    }

    private static SubmissionContext caller() {
        return SubmissionContext.of(SubmissionContext.BUS).withSubmissionKey("drawn-" + UUID.randomUUID());
    }

    private static void refusedAtProvince(SubmissionOutcome outcome) {
        assertThat(outcome).isInstanceOf(Rejected.class);
        assertThat(((Rejected) outcome).errors()).singleElement().satisfies(error -> {
            assertThat(error.field()).isEqualTo("province");
            assertThat(error.code()).isEqualTo("option.notAllowed");
        });
    }

    @Test
    void theProgramHoldsTheAnswerToTheOptionsTheCallerGave() {
        SubmissionService service = service();
        assertThat(service.submit(FormRef.fromDocument(), answer("\"QC\""), caller(), DRAWN))
                .isInstanceOf(Accepted.class);
        refusedAtProvince(service.submit(FormRef.fromDocument(), answer("\"ZZ\""), caller(), DRAWN));
        refusedAtProvince(
                service.submit(FormRef.fromDocument(), answer("\"QC\""), caller(), Map.of("province", List.of())));
    }

    @Test
    void givenNoneTheProgramTakesAnyTextAndStillHoldsTheShape() {
        SubmissionService service = service();
        assertThat(service.submit(FormRef.fromDocument(), answer("\"ZZ\""), caller()))
                .isInstanceOf(Accepted.class);
        refusedAtProvince(service.submit(FormRef.fromDocument(), answer("5"), caller()));
    }

    @Test
    void theCheckAndTheDryRunReadThemToo() {
        SubmissionService service = service();
        ObjectNode document = answer("\"ZZ\"");
        SubmissionOutcome checked =
                service.validate(FormRef.fromDocument(), document, JourneyCheck.journey(), caller(), DRAWN);
        assertThat(checked).isInstanceOf(Checked.class);
        assertThat(((Checked) checked).accepted()).isFalse();
        SubmissionOutcome dry = service.test(FormRef.fromDocument(), document, null, caller(), DRAWN);
        assertThat(dry).isInstanceOf(DryRun.class);
        assertThat(((DryRun) dry).accepted()).isFalse();
    }
}
