package com.argusvane.datum.tck;

import static com.argusvane.datum.tck.TckFixtures.codes;
import static com.argusvane.datum.tck.TckFixtures.delivered;
import static com.argusvane.datum.tck.TckFixtures.envelope;
import static com.argusvane.datum.tck.TckFixtures.goldenErrors;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Story one, the receiving routes, over the kit's fixture form with the REAL kernel: the golden control documents
 * (CTL-01 accepted, CTL-02 to CTL-04 refused with the kernel's errors), the journey check, the refusals that come
 * before the kernel is asked (409 stale version, 415, 413, 400, 404), and every delivery a new submission: the same
 * document twice is two receipts. The body is {@code {document}}: a bare document, and any other member beside
 * the document, is a 400.
 * A journey check has the one verdict shape
 * ({@code errors} blocking only, {@code notes} for the rest, no null {@code field}) and a strict request (400 for a bare
 * document, a missing scope, a page beside a journey scope, a page check with no page). The fixture's {@code born} is
 * a type only the definition's {@code kinds} map gives a base, and an answer that base refuses is refused: a host that
 * serves an older copy of the fixture, without it, fails that test and installs the fixture again. The host serves
 * {@link TckFixtures#FORM} at version {@link TckFixtures#VERSION} and allows at least 20
 * submissions a minute from one address (the default is 60). Moved here from the Spring submissions example's IT.
 */
public interface SubmissionsContract extends HostContract {

    private Reply submit(String body) {
        return http().postJson(target().api("/submissions"), body);
    }

    @Test
    @Order(1101)
    default void theGoldenValidDocumentIsAcceptedWithADigestAndAReceipt() {
        Reply reply = submit(delivered(envelope("CTL-01")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.mediaType()).endsWith("json");
        JsonNode body = reply.json();
        assertThat(body.path("status").asString()).isEqualTo("accepted");
        assertThat(body.path("digest").asString()).hasSize(64).matches("[0-9a-f]{64}");
        assertThat(body.path("id").asString()).isNotBlank();
        assertThat(body.has("handled")).as(body.toString()).isFalse();
    }

    @Test
    @Order(1102)
    default void theGoldenInvalidDocumentsAreRefusedWithTheKernelsErrors() {
        for (String control : new String[] {"CTL-02", "CTL-03", "CTL-04"}) {
            Reply reply = submit(delivered(envelope(control)));
            assertThat(reply.status()).as(control + " " + reply).isEqualTo(422);
            assertThat(codes(reply.json().path("errors"))).as(control).isEqualTo(goldenErrors(control));
        }
    }

    @Test
    @Order(1103)
    default void aJourneyCheckAnswersTheSuitesVerdict() {
        for (String control : new String[] {"CTL-01", "CTL-02"}) {
            ObjectNode document = envelope(control);
            ((ObjectNode) document.get("submission")).set("journey", TckFixtures.JSON.readTree("{\"id\":\"main\"}"));
            ObjectNode check = TckFixtures.JSON.createObjectNode();
            check.set("document", document);
            check.put("scope", "journey");
            Reply reply = http().postJson(target().api("/submissions/validate"), check.toString());
            assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
            JsonNode verdict = reply.json();
            assertThat(verdict.path("accepted").asBoolean())
                    .as(control)
                    .isEqualTo(TckFixtures.golden()
                            .path("controls")
                            .path(control)
                            .path("accepted")
                            .asBoolean());
            if (control.equals("CTL-02")) {
                assertThat(codes(verdict.path("errors"))).contains("required@name");
            }
            assertThatTheVerdictHasTheOneWireShape(verdict);
        }
    }

    /**
     * The verdict's one wire shape, on every host: {@code errors} holds only what blocks, each entry {@code {field?, code,
     * message?}} (no severity, and no {@code field} member when the finding names none, never {@code null}); {@code notes}
     * (warnings and info, each with its severity) is left out or a list. Nothing in either list is null-valued.
     */
    private static void assertThatTheVerdictHasTheOneWireShape(JsonNode verdict) {
        assertThat(verdict.propertyNames()).as(verdict.toString()).isSubsetOf("accepted", "errors", "notes");
        assertThat(verdict.path("errors").isArray()).as(verdict.toString()).isTrue();
        for (JsonNode error : verdict.path("errors")) {
            assertThat(error.propertyNames()).as(error.toString()).isSubsetOf("field", "code", "message");
            assertThat(error.path("code").isString()).as(error.toString()).isTrue();
            assertThat(error.has("field") && error.get("field").isNull())
                    .as("field is left out, not null: " + error)
                    .isFalse();
        }
        if (verdict.has("notes")) {
            assertThat(verdict.get("notes").isArray()).as(verdict.toString()).isTrue();
            assertThat(verdict.get("notes").size())
                    .as("notes is left out when empty")
                    .isPositive();
            for (JsonNode note : verdict.get("notes")) {
                assertThat(note.propertyNames()).as(note.toString()).isSubsetOf("field", "code", "severity", "message");
                assertThat(note.path("severity").asString()).as(note.toString()).isIn("warning", "info");
                assertThat(note.has("field") && note.get("field").isNull())
                        .as("field is left out, not null: " + note)
                        .isFalse();
            }
        }
        if (verdict.path("accepted").asBoolean()) {
            assertThat(verdict.path("errors").size())
                    .as("an accepted verdict has no blocking error")
                    .isZero();
        }
    }

    /**
     * The request is strict: the body is the {@code {document, ...}} wrapper, {@code scope} is {@code journey} or
     * {@code page}, a page check names its page and a whole-journey check names none ({@code pageId} beside
     * {@code scope: "journey"} is refused, not ignored). Each is a 400, answered before the kernel is asked.
     */
    @Test
    @Order(1107)
    default void aCheckIsStrictAboutItsRequest() {
        ObjectNode document = envelope("CTL-01");
        ((ObjectNode) document.get("submission")).set("journey", TckFixtures.JSON.readTree("{\"id\":\"main\"}"));
        String url = target().api("/submissions/validate");

        Reply bare = http().postJson(url, document.toString());
        assertThat(bare.status()).as("a bare document: " + bare).isEqualTo(400);
        assertThat(bare.code()).isEqualTo("bad_document");

        Reply noScope = http().postJson(url, TckFixtures.wrapped(document));
        assertThat(noScope.status()).as("no scope: " + noScope).isEqualTo(400);

        ObjectNode other = TckFixtures.JSON.createObjectNode();
        other.set("document", document);
        other.put("scope", "all");
        Reply unknownScope = http().postJson(url, other.toString());
        assertThat(unknownScope.status()).as("another scope: " + unknownScope).isEqualTo(400);

        ObjectNode withPage = TckFixtures.JSON.createObjectNode();
        withPage.set("document", document);
        withPage.put("scope", "journey");
        withPage.put("pageId", "p1");
        Reply pageBesideJourney = http().postJson(url, withPage.toString());
        assertThat(pageBesideJourney.status())
                .as("pageId with scope journey: " + pageBesideJourney)
                .isEqualTo(400);
        assertThat(pageBesideJourney.json().has("accepted")).isFalse();

        ObjectNode noPage = TckFixtures.JSON.createObjectNode();
        noPage.set("document", document);
        noPage.put("scope", "page");
        Reply pageWithoutId = http().postJson(url, noPage.toString());
        assertThat(pageWithoutId.status())
                .as("scope page with no pageId: " + pageWithoutId)
                .isEqualTo(400);
    }

    /**
     * The fixture's {@code born} is a {@code gcds-date}, a type only the definition's {@code kinds} map gives a base (a
     * date): a host that leaves the map out of the run accepts any text there.
     */
    @Test
    @Order(1108)
    default void aTypeTheDefinitionMapsIsCheckedAsItsBase() {
        ObjectNode values = TckFixtures.controlValues("CTL-01");
        values.put("born", "not a date");
        Reply refused = submit(delivered(TckFixtures.envelope(TckFixtures.VERSION, values)));
        assertThat(refused.status()).as(refused.toString()).isEqualTo(422);
        assertThat(codes(refused.json().path("errors"))).containsExactly("date@born");

        values.put("born", "1990-05-01");
        Reply accepted = submit(delivered(TckFixtures.envelope(TckFixtures.VERSION, values)));
        assertThat(accepted.status()).as(accepted.toString()).isEqualTo(200);
    }

    @Test
    @Order(1104)
    default void aStaleVersionTheWrongTypeAndAHugeBodyAreRefusedBeforeTheKernelIsAsked() {
        Reply stale = submit(delivered(TckFixtures.envelope("0", TckFixtures.controlValues("CTL-01"))));
        assertThat(stale.status()).as(stale.toString()).isEqualTo(409);
        assertThat(stale.code()).isEqualTo("form.outdated");

        Reply wrongType =
                http().post(target().api("/submissions"), "text/plain", "{}".getBytes(StandardCharsets.UTF_8));
        assertThat(wrongType.status()).as(wrongType.toString()).isEqualTo(415);
        assertThat(wrongType.code()).isEqualTo("unsupported_media_type");

        Reply huge = submit("{\"document\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}");
        assertThat(huge.status()).as(huge.toString()).isEqualTo(413);
        assertThat(huge.code()).isEqualTo("bad_document");
    }

    @Test
    @Order(1105)
    default void notJsonIs400AndAnUnknownFormIs404() {
        Reply notJson = submit("{\"document\":");
        assertThat(notJson.status()).as(notJson.toString()).isEqualTo(400);
        assertThat(notJson.code()).isEqualTo("bad_document");

        ObjectNode unknown = envelope("CTL-01");
        ((ObjectNode) unknown.get("versionContext").get("form")).put("id", "datum-tck-no-such-form");
        Reply missing = submit(delivered(unknown));
        assertThat(missing.status()).as(missing.toString()).isEqualTo(404);
        assertThat(missing.code()).isEqualTo("form.notFound");
    }

    @Test
    @Order(1106)
    default void everyDeliveryIsANewSubmission() {
        // A document no other test sends: the name differs from every golden control and from earlier runs.
        ObjectNode values = TckFixtures.controlValues("CTL-01");
        values.put("name", "Grace Hopper " + Long.toString(System.nanoTime() % 100000, 36));
        String body = delivered(TckFixtures.envelope(TckFixtures.VERSION, values));
        Reply first = submit(body);
        assertThat(first.status()).as(first.toString()).isEqualTo(200);
        assertThat(first.json().has("handled")).isFalse();

        // The same body again: judged and handed on again, another record with the same digest.
        Reply again = submit(body);
        assertThat(again.status()).as(again.toString()).isEqualTo(200);
        assertThat(again.json().path("id").asString())
                .isNotEqualTo(first.json().path("id").asString());
        assertThat(again.json().path("digest").asString())
                .isEqualTo(first.json().path("digest").asString());
    }

    /** The wrapper holds the document and, on a check, its scope and page: anything else is refused, never ignored. */
    @Test
    @Order(1109)
    default void aMemberBesideTheDocumentIsRefused() {
        ObjectNode delivery = TckFixtures.JSON.createObjectNode();
        delivery.set("document", envelope("CTL-01"));
        delivery.put("other", 1);
        Reply submitted = submit(delivery.toString());
        assertThat(submitted.status()).as(submitted.toString()).isEqualTo(400);
        assertThat(submitted.code()).isEqualTo("bad_document");

        ObjectNode check = delivery.deepCopy();
        check.put("scope", "journey");
        Reply checked = http().postJson(target().api("/submissions/validate"), check.toString());
        assertThat(checked.status()).as(checked.toString()).isEqualTo(400);
        assertThat(checked.code()).isEqualTo("bad_document");
    }

    /** A delivery is the wrapper: the document posted on its own is refused, never read as one. */
    @Test
    @Order(1110)
    default void aBareDocumentIsNoDelivery() {
        Reply bare = submit(envelope("CTL-01").toString());
        assertThat(bare.status()).as("a bare document: " + bare).isEqualTo(400);
        assertThat(bare.code()).isEqualTo("bad_document");
    }
}
