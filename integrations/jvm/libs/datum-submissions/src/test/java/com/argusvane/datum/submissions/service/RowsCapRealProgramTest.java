package com.argusvane.datum.submissions.service;

import static com.argusvane.datum.submissions.Fixtures.envelope;
import static org.assertj.core.api.Assertions.assertThat;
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
import com.argusvane.datum.sandbox.runtime.SandboxSettings;
import com.argusvane.datum.submissions.Fixtures;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Accepted;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Rejected;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionReceipt;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * End to end: the host's row cap ({@code datum.host.rows-cap}) as the real sandbox program reads it, the program read
 * from the generated assets and evaluated by Node ({@link NodeSandboxRuntime}). With no cap set the program holds a
 * collection to 500 rows and refuses 501 with {@code rows.max}; with the cap raised the same rows are accepted; with it
 * lowered, rows the default would take are refused. The unit tests of {@code HostOptionsTest} prove the key rides in the
 * context; this proves the program reads it. Skipped when no {@code node} 18+ is on the PATH.
 */
class RowsCapRealProgramTest {

    @BeforeAll
    static void needsNode() {
        assumeTrue(
                NodeSandboxRuntime.available(), "No node 18+ on the PATH: the real-program row cap test is skipped.");
    }

    /** A form with one data grid, "lines", of one text column and no maximum of its own. */
    private static ObjectNode form() {
        return Fixtures.json(
                "{\"id\":\"rows\",\"version\":\"1\",\"schemaVersion\":\"1\",\"root\":{\"id\":\"root\",\"type\":\"form\","
                        + "\"configuration\":{},\"children\":{\"content\":[{\"id\":\"lines\",\"type\":\"dataGrid\","
                        + "\"configuration\":{\"initialRows\":0},\"collection\":{\"collectionPath\":\"lines\"},"
                        + "\"children\":{\"content\":[{\"id\":\"sku\",\"type\":\"text\",\"configuration\":{}}]}}]}}}");
    }

    private static ObjectNode rows(int count) {
        StringBuilder values = new StringBuilder("{\"lines\":[");
        for (int row = 0; row < count; row++) {
            values.append(row == 0 ? "" : ",")
                    .append("{\"sku\":\"r")
                    .append(row)
                    .append("\"}");
        }
        return envelope("rows", "1", values.append("]}").toString());
    }

    /** A submission of {@code count} rows to a host whose settings are {@code settings}. */
    private static SubmissionOutcome submit(SandboxSettings settings, int count) {
        ProgramStore.Programs programs =
                new ProgramStore(Thread.currentThread().getContextClassLoader(), null, null).load();
        HostOptions hostOptions = settings.host().hostOptions(null);
        SandboxService sandbox = SandboxService.create(
                ProgramRunner.on(new NodeSandboxRuntime()),
                programs.sandbox(),
                new RunScript(programs.freezeSnippet()),
                ProgramLimits.defaults(),
                hostOptions);
        SubmissionService service = SubmissionService.builder()
                .sandbox(() -> sandbox)
                .definitions(DefinitionService.builder()
                        .repository(new Fixtures.Repository(form()))
                        .snapshots(new InMemoryDefinitionSnapshotStore(100))
                        .sandbox(() -> sandbox)
                        .events(event -> {})
                        .publicCacheSize(16)
                        .build())
                .dataSources(new DataSourceOptions(null, Duration.ofSeconds(2), null))
                .handler(submission -> new SubmissionReceipt("id-1", "ROWS-1", null))
                .events(event -> {})
                .build();
        return service.submit(
                FormRef.fromDocument(),
                rows(count),
                SubmissionContext.of(SubmissionContext.BUS).withSubmissionKey("rows-" + UUID.randomUUID()));
    }

    private static void refusedWithRowsMax(SubmissionOutcome outcome) {
        assertThat(outcome).isInstanceOf(Rejected.class);
        assertThat(((Rejected) outcome).errors()).singleElement().satisfies(error -> {
            assertThat(error.field()).isEqualTo("lines");
            assertThat(error.code()).isEqualTo("rows.max");
        });
    }

    @Test
    void withNoCapSetTheProgramHoldsACollectionToFiveHundredRows() {
        SandboxSettings defaults = SandboxSettings.defaults();
        assertThat(submit(defaults, 500)).isInstanceOf(Accepted.class);
        refusedWithRowsMax(submit(defaults, 501));
    }

    @Test
    void aRaisedCapAcceptsTheRowsTheDefaultRefusesAndStillRefusesOneMore() {
        SandboxSettings raised = SandboxSettings.builder().rowsCap(600L).build();
        assertThat(submit(raised, 501)).isInstanceOf(Accepted.class);
        assertThat(submit(raised, 600)).isInstanceOf(Accepted.class);
        refusedWithRowsMax(submit(raised, 601));
    }

    @Test
    void aLoweredCapRefusesWhatTheDefaultWouldTake() {
        SandboxSettings lowered = SandboxSettings.builder().rowsCap(3L).build();
        assertThat(submit(lowered, 3)).isInstanceOf(Accepted.class);
        refusedWithRowsMax(submit(lowered, 4));
    }
}
