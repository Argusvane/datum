package com.argusvane.datum.submissions.service;

import static com.argusvane.datum.submissions.Fixtures.envelope;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.core.ProgramUnavailableException;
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
import com.argusvane.datum.submissions.receiver.ReceiverAnswer;
import com.argusvane.datum.submissions.receiver.SubmissionReceiver;
import com.argusvane.datum.submissions.receiver.SubmissionRejectedException;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Accepted;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Checked;
import com.argusvane.datum.submissions.service.SubmissionOutcome.DryRun;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Rejected;
import com.argusvane.datum.submissions.spi.ChoiceOptionsProvider;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionMode;
import com.argusvane.datum.submissions.spi.SubmissionReceipt;
import com.argusvane.datum.submissions.spi.SubmissionRequest;
import com.argusvane.datum.web.json.DatumJsonMapper;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * End to end: the caller's {@code choiceOptions} as the real sandbox program reads them, the program read from the
 * generated assets and evaluated by Node ({@link NodeSandboxRuntime}). A select whose options the host's renderer draws
 * from a source at a path of its own (here {@code lookup.source}, which the definition does not carry at
 * {@code data.sourceId}) is held to exactly the options the caller gives; given none, it takes any text and still
 * refuses a shape no select takes. {@link ChoiceOptionsTest} proves the key rides in the context; this proves the
 * program reads it. Over the routes' receiver, the options come from the {@link ChoiceOptionsProvider} alone: an answer
 * outside them is refused, one inside accepted, options the body or the document carries change nothing, and a direct
 * caller's own options win over the provider's. The dry run behind a PDF ({@link SubmissionMode#PDF}, what the PDF
 * facade's {@code AnswerCheck} runs) reads them exactly as the dry run does, so no PDF is made for an answer the dry run
 * refuses. Skipped when no {@code node} 18+ is on the PATH.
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

    /** A form with one select, "province", whose options come from a source the definition does not name, on one journey. */
    private static ObjectNode form() {
        return Fixtures.json(
                "{\"id\":\"drawn\",\"version\":\"1\",\"schemaVersion\":\"1\",\"root\":{\"id\":\"root\",\"type\":\"form\","
                        + "\"configuration\":{},\"children\":{\"content\":[{\"id\":\"province\",\"type\":\"select\","
                        + "\"configuration\":{\"lookup\":{\"source\":\"provinces\"}}}]}},"
                        + "\"journey\":{\"journeys\":[{\"id\":\"main\",\"pages\":[{\"id\":\"p1\","
                        + "\"components\":[\"province\"]}]}]}}");
    }

    private static SubmissionService service() {
        return service(null);
    }

    private static SubmissionService service(ChoiceOptionsProvider provider) {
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
                .choiceOptionsProvider(provider)
                .events(event -> {})
                .build();
    }

    private static ObjectNode answer(String province) {
        ObjectNode document = envelope("drawn", "1", "{\"province\":" + province + "}");
        ((ObjectNode) document.get("submission")).putObject("journey").put("id", "main");
        return document;
    }

    private static SubmissionContext caller() {
        return SubmissionContext.of(SubmissionContext.BUS);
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
        SubmissionOutcome printable = service.pdfCheck(FormRef.fromDocument(), document, caller(), DRAWN);
        assertThat(printable).isInstanceOf(DryRun.class);
        assertThat(((DryRun) printable).accepted()).isFalse();
        assertThat(((DryRun) printable).errors()).singleElement().satisfies(error -> {
            assertThat(error.field()).isEqualTo("province");
            assertThat(error.code()).isEqualTo("option.notAllowed");
        });
        SubmissionOutcome inside = service.pdfCheck(FormRef.fromDocument(), answer("\"QC\""), caller(), DRAWN);
        assertThat(((DryRun) inside).accepted()).isTrue();
    }

    // ------------------------------------------------------------------------------------------ over the routes

    private static final long CAP = 64 * 1024;

    private static SubmissionReceiver receiver(SubmissionService service) {
        return SubmissionReceiver.builder()
                .service(service)
                .json(DatumJsonMapper.create(CAP))
                .maxBodyBytes(CAP)
                .build();
    }

    private static SubmissionRequest request() {
        return new SubmissionRequest("application/json", Map.of(), "203.0.113.9", null);
    }

    /** A delivery's body, with {@code choiceOptions} forged in the document and beside it. */
    private static byte[] delivery(String province) {
        ObjectNode document = forged(answer(province));
        ObjectNode body = Fixtures.json("{}");
        body.set("document", document);
        body.set("choiceOptions", Fixtures.json("{\"province\":[{\"value\":\"ZZ\"}]}"));
        return Fixtures.bytes(body);
    }

    /** A whole-journey check's body, with {@code choiceOptions} forged in the document and beside it. */
    private static byte[] check(String province) {
        ObjectNode body = Fixtures.json("{\"scope\":\"journey\"}");
        body.set("document", forged(answer(province)));
        body.set("choiceOptions", Fixtures.json("{\"province\":[{\"value\":\"ZZ\"}]}"));
        return Fixtures.bytes(body);
    }

    private static ObjectNode forged(ObjectNode document) {
        document.set("choiceOptions", Fixtures.json("{\"province\":[{\"value\":\"ZZ\"}]}"));
        ((ObjectNode) document.get("submission"))
                .set("choiceOptions", Fixtures.json("{\"province\":[{\"value\":\"ZZ\"}]}"));
        return document;
    }

    @Test
    void overTheRoutesTheProvidersOptionsHoldTheAnswerAndTheBodysChangeNothing() {
        AtomicInteger asked = new AtomicInteger();
        SubmissionReceiver receiver = receiver(service(request -> {
            asked.incrementAndGet();
            return Optional.of(DRAWN);
        }));

        ReceiverAnswer accepted = receiver.submit(request(), delivery("\"QC\""));
        assertThat(accepted.body().path("status").asString()).isEqualTo("accepted");
        assertThatThrownBy(() -> receiver.submit(request(), delivery("\"ZZ\"")))
                .isInstanceOfSatisfying(
                        SubmissionRejectedException.class,
                        refused -> assertThat(refused.errors()).singleElement().satisfies(error -> {
                            assertThat(error.field()).isEqualTo("province");
                            assertThat(error.code()).isEqualTo("option.notAllowed");
                        }));

        ReceiverAnswer inside = receiver.validate(request(), check("\"QC\""));
        assertThat(inside.body().path("accepted").asBoolean())
                .as("%s", inside.body())
                .isTrue();
        ReceiverAnswer outside = receiver.validate(request(), check("\"ZZ\""));
        assertThat(outside.body().path("accepted").asBoolean()).isFalse();
        assertThat(outside.body().path("errors").get(0).path("code").asString()).isEqualTo("option.notAllowed");

        assertThat(receiver.test(request(), delivery("\"ZZ\""))
                        .body()
                        .path("outcome")
                        .asString())
                .isEqualTo("rejected");
        assertThat(receiver.test(request(), delivery("\"QC\""))
                        .body()
                        .path("outcome")
                        .asString())
                .isEqualTo("accepted");
        assertThat(asked.get()).isEqualTo(6);
    }

    /** The body the PDF facade hands the dry run: {@code {document}}, with {@code choiceOptions} forged in the document. */
    private static byte[] print(String province) {
        ObjectNode body = Fixtures.json("{}");
        body.set("document", forged(answer(province)));
        return Fixtures.bytes(body);
    }

    @Test
    void behindAPdfTheProvidersOptionsHoldTheAnswerAsTheDryRunsDo() {
        AtomicInteger asked = new AtomicInteger();
        SubmissionReceiver receiver = receiver(service(request -> {
            asked.incrementAndGet();
            assertThat(request.mode()).isEqualTo(SubmissionMode.PDF);
            return Optional.of(DRAWN);
        }));

        ReceiverAnswer outside = receiver.receive(request(), print("\"ZZ\""), SubmissionMode.PDF);
        assertThat(outside.body().path("outcome").asString())
                .as("%s", outside.body())
                .isEqualTo("rejected");
        assertThat(outside.body().path("errors").get(0).path("field").asString())
                .isEqualTo("province");
        assertThat(outside.body().path("errors").get(0).path("code").asString()).isEqualTo("option.notAllowed");

        ReceiverAnswer inside = receiver.receive(request(), print("\"QC\""), SubmissionMode.PDF);
        assertThat(inside.body().path("outcome").asString())
                .as("%s", inside.body())
                .isEqualTo("accepted");
        assertThat(inside.body().path("values").path("province").asString()).isEqualTo("QC");
        assertThat(asked.get()).isEqualTo(2);
    }

    @Test
    void behindAPdfAProviderThatThrowsIs503BeforeAnyRun() {
        SubmissionReceiver receiver = receiver(service(request -> {
            throw new IllegalStateException("the region directory is down");
        }));
        assertThatThrownBy(() -> receiver.receive(request(), print("\"QC\""), SubmissionMode.PDF))
                .isInstanceOf(ProgramUnavailableException.class)
                .satisfies(e -> {
                    assertThat(((DatumException) e).code()).isEqualTo("server.unavailable");
                    assertThat(((DatumException) e).httpStatus()).isEqualTo(503);
                });
    }

    @Test
    void withoutAProviderTheRoutesTakeAnyTextWhateverTheBodyCarries() {
        SubmissionReceiver receiver = receiver(service());
        assertThat(receiver.submit(request(), delivery("\"QC\""))
                        .body()
                        .path("status")
                        .asString())
                .isEqualTo("accepted");
        ReceiverAnswer inside = receiver.validate(request(), check("\"QC\""));
        assertThat(inside.body().path("accepted").asBoolean())
                .as("%s", inside.body())
                .isTrue();
    }

    @Test
    void aDirectCallersOptionsWinOverTheProviders() {
        AtomicInteger asked = new AtomicInteger();
        SubmissionService service = service(request -> {
            asked.incrementAndGet();
            return Optional.of(DRAWN);
        });
        Map<String, List<Map<String, String>>> own = Map.of("province", List.of(Map.of("value", "ZZ")));
        assertThat(service.submit(FormRef.fromDocument(), answer("\"ZZ\""), caller(), own))
                .isInstanceOf(Accepted.class);
        refusedAtProvince(service.submit(FormRef.fromDocument(), answer("\"QC\""), caller(), own));
        assertThat(((DryRun) service.pdfCheck(FormRef.fromDocument(), answer("\"ZZ\""), caller(), own)).accepted())
                .isTrue();
        assertThat(((DryRun) service.pdfCheck(FormRef.fromDocument(), answer("\"QC\""), caller(), own)).accepted())
                .isFalse();
        assertThat(asked.get()).isZero();
        refusedAtProvince(service.submit(FormRef.fromDocument(), answer("\"ZZ\""), caller()));
        assertThat(asked.get()).isEqualTo(1);
    }
}
