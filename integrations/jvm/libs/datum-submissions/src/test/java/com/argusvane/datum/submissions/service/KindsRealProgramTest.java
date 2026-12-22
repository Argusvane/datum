package com.argusvane.datum.submissions.service;

import static com.argusvane.datum.submissions.Fixtures.envelope;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.argusvane.datum.forms.DefinitionService;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.snapshot.InMemoryDefinitionSnapshotStore;
import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.RunScript;
import com.argusvane.datum.sandbox.protocol.SandboxService;
import com.argusvane.datum.sandbox.runtime.ProgramStore;
import com.argusvane.datum.submissions.Fixtures;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Accepted;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Rejected;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionError;
import com.argusvane.datum.submissions.spi.SubmissionReceipt;
import java.time.Duration;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * End to end: a design system's field is checked as the engine type the definition's {@code kinds} map gives it, by the
 * real sandbox program evaluated by Node ({@link NodeSandboxRuntime}). Skipped when no {@code node} 18+ is on the PATH.
 */
class KindsRealProgramTest {

    @BeforeAll
    static void needsNode() {
        assumeTrue(NodeSandboxRuntime.available(), "No node 18+ on the PATH: the real-program kinds test is skipped.");
    }

    private static ObjectNode form() {
        return Fixtures.json(
                "{\"id\":\"mapped\",\"version\":\"1\",\"kinds\":{\"gcds-checkbox\":\"checkbox\",\"gcds-date\":\"date\"},"
                        + "\"root\":{\"id\":\"root\",\"type\":\"form\",\"configuration\":{},\"children\":{\"content\":["
                        + "{\"id\":\"agree\",\"type\":\"gcds-checkbox\",\"configuration\":{\"required\":true}},"
                        + "{\"id\":\"born\",\"type\":\"gcds-date\",\"configuration\":{}}]}}}");
    }

    private static SubmissionOutcome submit(String values) {
        ProgramStore.Programs programs =
                new ProgramStore(Thread.currentThread().getContextClassLoader(), null, null).load();
        SandboxService sandbox = SandboxService.create(
                ProgramRunner.on(new NodeSandboxRuntime()),
                programs.sandbox(),
                new RunScript(programs.freezeSnippet()),
                ProgramLimits.defaults(),
                HostOptions.defaults());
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
                .handler(submission -> new SubmissionReceipt("id-1", "MAPPED-1", null))
                .events(event -> {})
                .build()
                .submit(
                        FormRef.fromDocument(),
                        envelope("mapped", "1", values),
                        SubmissionContext.of(SubmissionContext.BUS));
    }

    @Test
    void aMappedTypeIsCheckedAsItsBase() {
        assertThat(submit("{\"agree\":false,\"born\":\"not a date\"}"))
                .isInstanceOfSatisfying(
                        Rejected.class,
                        rejected -> assertThat(rejected.errors())
                                .extracting(SubmissionError::field, SubmissionError::code)
                                .containsExactlyInAnyOrder(tuple("agree", "required"), tuple("born", "date")));
        assertThat(submit("{\"agree\":true,\"born\":\"1990-05-01\"}")).isInstanceOf(Accepted.class);
    }
}
