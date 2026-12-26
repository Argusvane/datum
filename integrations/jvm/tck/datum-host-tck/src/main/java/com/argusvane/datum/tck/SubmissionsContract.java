package com.argusvane.datum.tck;

import static com.argusvane.datum.tck.TckFixtures.codes;
import static com.argusvane.datum.tck.TckFixtures.delivered;
import static com.argusvane.datum.tck.TckFixtures.envelope;
import static com.argusvane.datum.tck.TckFixtures.goldenErrors;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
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
 * document, a missing scope, a page beside a journey scope, a page check with no page). A document out of shape, a
 * locale that is no language tag, a document nested past 64 levels and a check's members inside the envelope are 400 on
 * every route that reads one; a signed document is 503 {@code signing.not_set_up} on a host with no passkey
 * verification; and a journey is judged by the path its answers take. The fixture's {@code born} is
 * a type only the definition's {@code kinds} map gives a base, and an answer that base refuses is refused: a host that
 * serves an older copy of the fixture, without it, fails that test and installs the fixture again. The host serves
 * {@link TckFixtures#FORM} at version {@link TckFixtures#VERSION} and allows at least 20
 * submissions a minute from one address (the default is 60). Moved here from the Spring submissions example's IT.
 */
public interface SubmissionsContract extends HostContract {

    private Reply submit(String body) {
        return http().postJson(target().api("/submissions"), body);
    }

    /** A check's reply to {@code document} with these members beside it. */
    private Reply check(ObjectNode document, String members) {
        ObjectNode body = (ObjectNode) TckFixtures.JSON.readTree(members);
        body.set("document", document);
        return http().postJson(target().api("/submissions/validate"), body.toString());
    }

    /** A whole-journey check of {@code document}. */
    private Reply validate(ObjectNode document) {
        return check(document, "{\"scope\":\"journey\"}");
    }

    /** CTL-01's document with {@code change} applied to it. */
    private static ObjectNode changed(Consumer<ObjectNode> change) {
        ObjectNode document = envelope("CTL-01");
        change.accept(document);
        return document;
    }

    private static ObjectNode formOf(ObjectNode document) {
        return (ObjectNode) document.get("versionContext").get("form");
    }

    private static ObjectNode submissionOf(ObjectNode document) {
        return (ObjectNode) document.get("submission");
    }

    @Test
    @Order(1101)
    default void theGoldenValidDocumentIsAcceptedWithADigestAndAReceipt() {
        Reply reply = submit(delivered(envelope("CTL-01")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.mediaType()).endsWith("json");
        JsonNode body = reply.json();
        assertThat(body.path("status").asString()).isEqualTo("accepted");
        assertThat(body.path("digest").asString()).as(body.toString()).isEqualTo(TckFixtures.CTL01_DIGEST);
        assertThat(body.path("id").asString()).isNotBlank();
        assertThat(body.path("reference").asString()).as(body.toString()).isNotBlank();
        assertThat(!body.has("receipt") || body.get("receipt").isObject())
                .as("receipt is left out or an object: " + body)
                .isTrue();
        assertThat(!body.has("warnings") || body.get("warnings").isArray())
                .as("warnings is left out or a list: " + body)
                .isTrue();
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
     * {@code scope: "journey"} is refused, a null one too, not ignored). Each is a 400, answered before the kernel is
     * asked.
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

        Map<String, String> refused = new LinkedHashMap<>();
        refused.put("no scope", "{}");
        refused.put("another scope", "{\"scope\":\"all\"}");
        refused.put("pageId with scope journey", "{\"scope\":\"journey\",\"pageId\":\"p1\"}");
        refused.put("a null pageId with scope journey", "{\"scope\":\"journey\",\"pageId\":null}");
        refused.put("scope page with no pageId", "{\"scope\":\"page\"}");
        refused.put("scope page with a blank pageId", "{\"scope\":\"page\",\"pageId\":\"\"}");
        refused.put("a page the journey does not have", "{\"scope\":\"page\",\"pageId\":\"no-such-page\"}");
        refused.forEach((what, members) -> {
            Reply reply = check(document, members);
            reply.assertRefused(400, "bad_document", what);
            assertThat(reply.json().has("accepted"))
                    .as("a refused request is no verdict: " + reply)
                    .isFalse();
        });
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
    /**
     * A document whose members are missing or of the wrong type is the caller's mistake, said before its form is looked
     * up: a version that is missing or not text is no stale version, on a check as on a delivery.
     */
    @Test
    @Order(1111)
    default void aDocumentOutOfShapeIsRefusedBeforeItsFormIsLookedUp() {
        ObjectNode noVersion = changed(document -> formOf(document).remove("version"));
        ObjectNode numericVersion = changed(document -> formOf(document).put("version", 1));
        ObjectNode noValues = changed(document -> submissionOf(document).remove("values"));
        ObjectNode unknownAndEmpty = noValues.deepCopy();
        formOf(unknownAndEmpty).put("id", "datum-tck-no-such-form");
        Map<String, String> bodies = new LinkedHashMap<>();
        bodies.put("a list for a body", "[]");
        bodies.put("null for a body", "null");
        bodies.put("a null document", "{\"document\":null}");
        bodies.put("a list for a document", "{\"document\":[]}");
        bodies.put("no form id", delivered(changed(document -> formOf(document).remove("id"))));
        bodies.put("no version", delivered(noVersion));
        bodies.put("a number for a version", delivered(numericVersion));
        bodies.put("no values", delivered(noValues));
        bodies.put(
                "a list for values",
                delivered(changed(document -> submissionOf(document).putArray("values"))));
        bodies.put("no values for an unknown form", delivered(unknownAndEmpty));
        bodies.forEach((what, body) -> submit(body).assertRefused(400, "bad_document", what));
        validate(noVersion).assertRefused(400, "bad_document", "a check with no version");
        validate(numericVersion).assertRefused(400, "bad_document", "a check with a numeric version");
    }

    /** A locale that is no short language tag, null included, is refused; a check with none is read as one with a tag. */
    @Test
    @Order(1112)
    default void aLocaleIsAShortLanguageTagOnADeliveryAndACheck() {
        ObjectNode noTag = changed(document -> submissionOf(document).put("locale", "en_CA!"));
        ObjectNode nullLocale = changed(document -> submissionOf(document).putNull("locale"));
        for (ObjectNode document : List.of(noTag, nullLocale)) {
            submit(delivered(document)).assertRefused(400, "bad_document", "a delivery with a locale that is no tag");
            validate(document).assertRefused(400, "bad_document", "a check with a locale that is no tag");
        }
        validate(changed(document -> submissionOf(document).put("locale", "a".repeat(33))))
                .assertRefused(400, "bad_document", "a locale of 33 letters");
        for (ObjectNode document : List.of(
                changed(plain -> submissionOf(plain).remove("locale")),
                changed(plain -> submissionOf(plain).put("locale", "en-" + "a".repeat(29))))) {
            Reply reply = validate(document);
            assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
            assertThat(reply.json().path("accepted").asBoolean())
                    .as(reply.toString())
                    .isTrue();
        }
    }

    /** The document is at most 64 levels deep: a scalar is one, an object one more than its deepest member, an empty one two. */
    @Test
    @Order(1113)
    default void aDocumentNestsAtMostSixtyFourLevels() {
        ObjectNode atTheLimit = changed(document -> document.set("pad", TckFixtures.nestedObjects(62)));
        ObjectNode pastIt = changed(document -> document.set("pad", TckFixtures.nestedObjects(63)));
        Reply taken = validate(atTheLimit);
        assertThat(taken.status()).as("64 levels: " + taken).isEqualTo(200);
        validate(pastIt).assertRefused(400, "bad_document", "a check of 65 levels");
        submit(delivered(pastIt)).assertRefused(400, "bad_document", "a delivery of 65 levels");
    }

    /**
     * Nothing signed is taken unchecked. On a host with no passkey verification a signed wrapper, whatever its list holds,
     * and an envelope whose own list is not empty are 503 {@code signing.not_set_up}; an empty list on the envelope
     * signs nothing. A host that verifies passkeys ({@link Capability#PASSKEYS} named) refuses such a delivery with 422
     * {@code signature.invalid}, since the fixture form takes no signature, and says what is wrong with the answers first
     * when they are refused too.
     */
    @Test
    @Order(1114)
    default void aSignedDocumentIsNeverTakenUnchecked() {
        boolean verifies = target().capabilities().contains(Capability.PASSKEYS);
        TckFixtures.signedDocuments().forEach((what, document) -> {
            if (verifies) {
                submit(delivered(document)).assertSignatureRefused(what);
                return;
            }
            for (Reply reply : List.of(submit(delivered(document)), validate(document))) {
                reply.assertRefused(503, "signing.not_set_up", what);
                assertThat(reply.header("Retry-After"))
                        .as("only server.busy carries Retry-After: " + reply)
                        .isEmpty();
            }
        });
        if (verifies) {
            submit(delivered(TckFixtures.forge(envelope("CTL-02"))))
                    .assertRefused(422, "required", "refused answers with a signature");
        }
        Reply unsigned = validate(changed(document -> document.putArray("signatures")));
        assertThat(unsigned.status())
                .as("an envelope with no signature in its list: " + unsigned)
                .isEqualTo(200);
        ObjectNode noList = changed(document -> document.putObject("signatures"));
        validate(noList).assertRefused(400, "bad_document", "signatures that are no list");
        validate(TckFixtures.signedWrapper(noList))
                .assertRefused(400, "bad_document", "a payload whose signatures are no list");
    }

    /**
     * The path is worked out from the answers: one that ends at the fixture's exit page is refused as a whole and leaves
     * the page before it clean, and a page's check answers for that page.
     */
    @Test
    @Order(1115)
    default void aJourneyIsJudgedByThePathItsAnswersTake() {
        ObjectNode good = TckFixtures.controlValues("CTL-01");
        Reply unknown = submit(delivered(TckFixtures.journeyEnvelope(good, "{\"id\":\"no-such\"}")));
        unknown.assertRefused(422, "journey.unknown", "an unknown journey");
        assertThat(unknown.json().path("errors").path(0).has("field"))
                .as("field is left out: " + unknown)
                .isFalse();

        String journey = "{\"scope\":\"journey\"}";
        String page = "{\"scope\":\"page\",\"pageId\":\"p1\"}";
        assertTheVerdict(check(TckFixtures.journeyEnvelope(good, "{\"id\":5}"), journey), false, "journey.unknown@");
        ObjectNode stopping = TckFixtures.controlValues("CTL-01").put("name", TckFixtures.STOP);
        ObjectNode stopped = TckFixtures.journeyEnvelope(stopping, "{\"id\":\"main\"}");
        submit(delivered(stopped)).assertRefused(422, "journey.exit", "a path that ends at an exit");
        assertTheVerdict(check(stopped, journey), false, "journey.exit@");
        assertTheVerdict(check(stopped, page), true);
        ObjectNode blank = TckFixtures.journeyEnvelope(TckFixtures.controlValues("CTL-02"), "{\"id\":\"main\"}");
        assertTheVerdict(check(blank, page), false, "required@name");
    }

    private static void assertTheVerdict(Reply reply, boolean accepted, String... errors) {
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThatTheVerdictHasTheOneWireShape(reply.json());
        assertThat(reply.json().path("accepted").asBoolean())
                .as(reply.toString())
                .isEqualTo(accepted);
        assertThat(codes(reply.json().path("errors"))).as(reply.toString()).containsExactly(errors);
    }

    /** A check's refusals are a delivery's, and its own members go beside the document, never inside the envelope. */
    @Test
    @Order(1116)
    default void aCheckIsRefusedAsADeliveryIs() {
        validate(changed(document -> formOf(document).put("id", "datum-tck-no-such-form")))
                .assertRefused(404, "form.notFound", "a check for an unknown form");
        validate(TckFixtures.envelope("0", TckFixtures.controlValues("CTL-01")))
                .assertRefused(409, "form.outdated", "a check of a stale version");
        String url = target().api("/submissions/validate");
        http().post(url, "text/plain", "{}".getBytes(StandardCharsets.UTF_8))
                .assertRefused(415, "unsupported_media_type", "a check as text/plain");
        http().postJson(url, "{\"document\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}")
                .assertRefused(413, "bad_document", "a huge check");

        ObjectNode scoped = changed(document -> document.put("scope", "journey"));
        validate(scoped).assertRefused(400, "bad_document", "a check with a scope in its envelope");
        validate(changed(document -> document.put("pageId", "p1")))
                .assertRefused(400, "bad_document", "a check with a pageId in its envelope");
        validate(TckFixtures.signedWrapper(scoped))
                .assertRefused(400, "bad_document", "a check with a scope in a signed payload");
        submit(delivered(scoped)).assertRefused(400, "bad_document", "a delivery with a scope in its envelope");
    }
}
