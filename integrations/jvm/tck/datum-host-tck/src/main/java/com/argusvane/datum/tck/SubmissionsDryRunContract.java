package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The dry-run route ({@code POST /submissions/test}, off unless {@code datum.web.api.endpoints.test=true}): the report
 * holds the values the kernel kept for the golden valid document, exactly as the golden file has them, and is one flat
 * report of exactly fourteen members in one order, accepted or refused, the same on every host. What a delivery is
 * refused for before any run (400, 404, 409, 413, 415, 503 {@code signing.not_set_up}) the dry run is refused for too. The
 * body is {@code {document}} and nothing else, as a
 * delivery's is. Every dry run goes out as {@link HostTarget.Who#PERSON}, since a host may keep the route for its form
 * authors.
 */
public interface SubmissionsDryRunContract extends HostContract {

    @Test
    @Order(1150)
    default void aDryRunReportsTheValuesTheKernelKeptForTheGoldenDocument() {
        Reply reply = dryRun(TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        JsonNode report = reply.json();
        assertThat(report.path("outcome").asString()).isEqualTo("accepted");
        assertThat(report.path("values"))
                .isEqualTo(TckFixtures.golden().path("controls").path("CTL-01").path("values"));
    }

    /** The report's members, in the order they come and the wire page lists them. No other member is allowed. */
    List<String> DRY_RUN_MEMBERS = List.of(
            "outcome",
            "stage",
            "errors",
            "sent",
            "values",
            "clientDerived",
            "clockDependent",
            "serverRules",
            "visibilitySkipped",
            "document",
            "digest",
            "logs",
            "sandbox",
            "signature");

    @Test
    @Order(1151)
    default void anAcceptedDryRunIsOneFlatReportOfFourteenMembers() {
        Reply reply = dryRun(TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        JsonNode report = reply.json();
        assertTheReportShape(report);
        assertThat(report.path("outcome").asString()).isEqualTo("accepted");
        assertThat(report.get("stage").isNull())
                .as("stage is null when accepted: " + report)
                .isTrue();
        assertThat(report.get("values").isObject()).as("values: " + report).isTrue();
        assertThat(report.get("document").isString())
                .as("a run happened, so there is a document: " + report)
                .isTrue();
        assertThat(report.get("digest").isString())
                .as("a run happened, so there is a digest: " + report)
                .isTrue();
        assertThat(report.get("digest").asString()).isEqualTo(TckFixtures.CTL01_DIGEST);
        assertThat(report.get("serverRules")).isEqualTo(TckFixtures.JSON.readTree("[\"secret\"]"));
        assertThat(report.get("errors").size()).as(report.toString()).isZero();
        assertThat(report.get("sandbox").isObject())
                .as("a run happened, so there is a sandbox: " + report)
                .isTrue();
    }

    @Test
    @Order(1152)
    default void aRefusedDryRunKeepsTheSameShapeAndNamesTheStage() {
        Reply reply = dryRun(TckFixtures.wrapped(TckFixtures.envelope("CTL-02")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        JsonNode report = reply.json();
        assertTheReportShape(report);
        assertThat(report.path("outcome").asString()).isEqualTo("rejected");
        assertThat(report.path("stage").asString()).as(report.toString()).isEqualTo("sandbox");
        assertThat(report.get("errors").size())
                .as("a refusal lists its findings: " + report)
                .isPositive();
        assertThat(report.path("errors").path(0).path("severity").asString()).isEqualTo("error");
        assertThat(report.get("values").isNull() || report.get("values").isObject())
                .as("values: " + report)
                .isTrue();
        assertThat(report.get("digest").asString())
                .as("the run happened, so there is a digest: " + report)
                .matches("^[0-9a-f]{64}$");
    }

    /** The dry run's body is a delivery's: a member beside the document and a bare document are refused. */
    @Test
    @Order(1153)
    default void aDryRunTakesTheDocumentAndNothingElse() {
        ObjectNode document = TckFixtures.envelope("CTL-01");
        for (String member : List.of("{\"logLevel\":\"debug\"}", "{\"scope\":\"journey\"}")) {
            ObjectNode beside = (ObjectNode) TckFixtures.JSON.readTree(member);
            beside.set("document", document);
            dryRun(beside.toString()).assertRefused(400, "bad_document", "a member beside the document");
        }
        dryRun(document.toString()).assertRefused(400, "bad_document", "a bare document");
    }

    private Reply dryRun(String body) {
        return dryRun("application/json", body);
    }

    private Reply dryRun(String contentType, String body) {
        return http().send(
                        "POST",
                        target().api("/submissions/test"),
                        contentType,
                        body.getBytes(StandardCharsets.UTF_8),
                        HostTarget.Who.PERSON,
                        Map.of());
    }

    /** An unknown journey is found before any run: the report says what was sent and that nothing ran. */
    @Test
    @Order(1154)
    default void aRefusalBeforeAnyRunReportsWhatWasSentAndNoRun() {
        ObjectNode sent = TckFixtures.controlValues("CTL-01").put("not_a_field", "kept");
        Reply reply = dryRun(TckFixtures.wrapped(TckFixtures.journeyEnvelope(sent, "{\"id\":\"no-such\"}")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        JsonNode report = reply.json();
        assertTheReportShape(report);
        assertThat(report.path("outcome").asString()).isEqualTo("rejected");
        assertThat(report.path("stage").asString()).isEqualTo("journey");
        assertThat(report.path("errors").size()).as(report.toString()).isEqualTo(1);
        JsonNode finding = report.path("errors").path(0);
        assertThat(finding.path("code").asString()).isEqualTo("journey.unknown");
        assertThat(finding.path("field").isNull()).as(report.toString()).isTrue();
        assertThat(report.get("sent")).isEqualTo(sent);
        for (String member : List.of("values", "document", "digest", "sandbox", "signature")) {
            assertThat(report.get(member).isNull())
                    .as(member + ", no run happened: " + report)
                    .isTrue();
        }
        for (String member : List.of("clientDerived", "clockDependent", "serverRules", "visibilitySkipped", "logs")) {
            assertThat(report.get(member).size())
                    .as(member + ", no run happened: " + report)
                    .isZero();
        }
    }

    /** What a delivery is refused for before any run, the dry run is refused for. */
    @Test
    @Order(1155)
    default void aDryRunIsRefusedAsADeliveryIs() {
        ObjectNode noVersion = TckFixtures.envelope("CTL-01");
        ((ObjectNode) noVersion.get("versionContext").get("form")).remove("version");
        dryRun(TckFixtures.wrapped(noVersion)).assertRefused(400, "bad_document", "no version");
        ObjectNode values = TckFixtures.controlValues("CTL-01");
        dryRun(TckFixtures.wrapped(TckFixtures.envelope("datum-tck-no-such-form", TckFixtures.VERSION, values)))
                .assertRefused(404, "form.notFound", "an unknown form");
        dryRun(TckFixtures.wrapped(TckFixtures.envelope("0", values)))
                .assertRefused(409, "form.outdated", "a stale version");
        dryRun("{\"document\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}")
                .assertRefused(413, "bad_document", "a huge body");
        dryRun("text/plain", "{}").assertRefused(415, "unsupported_media_type", "text/plain");
    }

    /**
     * Nothing signed is dry run unchecked: a host with no passkey verification refuses it, and one that has it
     * ({@link Capability#PASSKEYS} named) reports it rejected at its signature.
     */
    @Test
    @Order(1156)
    default void aSignedDocumentIsNotDryRunUnchecked() {
        boolean verifies = target().capabilities().contains(Capability.PASSKEYS);
        TckFixtures.signedDocuments().forEach((what, document) -> {
            Reply reply = dryRun(TckFixtures.wrapped(document));
            if (!verifies) {
                reply.assertRefused(503, "signing.not_set_up", what);
                return;
            }
            assertThat(reply.status()).as(what + ": " + reply).isEqualTo(200);
            assertThat(reply.json().path("outcome").asString())
                    .as(what + ": " + reply)
                    .isEqualTo("rejected");
            assertThat(reply.json().path("stage").asString())
                    .as(what + ": " + reply)
                    .isEqualTo("signature");
        });
    }

    /**
     * The one shape of a dry-run report: exactly {@link #DRY_RUN_MEMBERS}, in that order (no {@code accepted}, no nested
     * {@code report}, no {@code notes}); {@code errors} entries with all six keys (null where unknown, severity never null); the four
     * lists string arrays; {@code logs} an array; {@code sandbox} and {@code signature} null or an object.
     */
    private static void assertTheReportShape(JsonNode report) {
        List<String> members = new ArrayList<>();
        report.propertyNames().forEach(members::add);
        assertThat(members).as(report.toString()).containsExactlyElementsOf(DRY_RUN_MEMBERS);
        assertThat(report.get("outcome").asString()).isIn("accepted", "rejected");
        JsonNode stage = report.get("stage");
        assertThat(stage.isNull() || stage.isString()).as("stage: " + stage).isTrue();
        if (stage.isString()) {
            assertThat(stage.asString()).isIn("journey", "sandbox", "signature", "server");
        }
        assertThat(report.get("errors").isArray()).as(report.toString()).isTrue();
        for (JsonNode error : report.get("errors")) {
            List<String> keys = new ArrayList<>();
            error.propertyNames().forEach(keys::add);
            assertThat(keys)
                    .as(error.toString())
                    .containsExactlyInAnyOrder("field", "code", "message", "severity", "stage", "source");
            assertThat(error.get("code").isString()).as(error.toString()).isTrue();
            assertThat(error.get("severity").isString())
                    .as("severity defaults to error: " + error)
                    .isTrue();
        }
        assertThat(report.get("sent").isObject()).as("sent: " + report).isTrue();
        JsonNode values = report.get("values");
        assertThat(values.isNull() || values.isObject()).as("values: " + values).isTrue();
        for (String list : new String[] {"clientDerived", "clockDependent", "serverRules", "visibilitySkipped"}) {
            assertThat(report.get(list).isArray()).as(list + ": " + report).isTrue();
            for (JsonNode id : report.get(list)) {
                assertThat(id.isString()).as(list + ": " + report).isTrue();
            }
        }
        assertThat(report.get("document").isNull() || report.get("document").isString())
                .as(report.toString())
                .isTrue();
        JsonNode digest = report.get("digest");
        assertThat(digest.isNull() || digest.isString()).as(report.toString()).isTrue();
        if (digest.isString()) {
            assertThat(digest.asString())
                    .as("digest is the SHA-256 of document")
                    .isEqualTo(sha256(report.get("document").asString()));
        }
        assertThat(report.get("logs").isArray()).as(report.toString()).isTrue();
        JsonNode sandbox = report.get("sandbox");
        assertThat(sandbox.isNull() || sandbox.isObject()).as(report.toString()).isTrue();
        if (sandbox.isObject()) {
            List<String> keys = new ArrayList<>();
            sandbox.propertyNames().forEach(keys::add);
            assertThat(keys).containsExactlyInAnyOrder("elapsedMs", "rules", "unknownFields", "logLevel");
            assertThat(sandbox.get("elapsedMs").isNumber())
                    .as(sandbox.toString())
                    .isTrue();
            assertThat(sandbox.get("elapsedMs").asDouble())
                    .as(sandbox.toString())
                    .isNotNegative();
            assertThat(sandbox.get("rules").isArray()).as(sandbox.toString()).isTrue();
            for (JsonNode id : sandbox.get("rules")) {
                assertThat(id.isString()).as(sandbox.toString()).isTrue();
            }
        }
        JsonNode signature = report.get("signature");
        assertThat(signature.isNull() || signature.isObject())
                .as(report.toString())
                .isTrue();
        if (signature.isObject()) {
            assertThat(signature.get("status").isString())
                    .as(signature.toString())
                    .isTrue();
            assertThat(signature.get("errors").isArray())
                    .as(signature.toString())
                    .isTrue();
        }
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
