package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;

/**
 * The definition reads of the fixture form: the public copy (never the server-secret rule) under the plain key and
 * the catalog key {@code id@version} (as the security suite's SEC-02 asks), its {@code ETag} and the 304 it earns,
 * and 404 {@code form.notFound} for a version that is not current and for a form that does not exist. With the builder off
 * ({@link HostTarget#builderEnabled()} false) the author's copy, {@code ?public=false}, is not served: 404, never the
 * server-secret rule, and no route writes a form or its translations: a route the host has switched off is the
 * framework's own answer. The translations the form has (an empty catalogue when it has none) are read as the public
 * copy is, by the form's id alone, another site's page gets no CORS header, and a parameter the host cannot read is
 * named. A read answers no {@code HEAD}, takes {@code If-None-Match} by its grammar and refuses an {@code If-Match}
 * that names another copy. A version asked for by its hash ({@code ?sha256=}) is refused, never answered with the current
 * one as though it were that.
 */
public interface FormsContract extends HostContract {

    private String definition(String key) {
        return target().api("/forms/" + key + "/definition");
    }

    private String translations(String key) {
        return target().api("/forms/" + key + "/translations");
    }

    @Test
    @Order(1201)
    default void thePublicCopyOfTheFormAnswers200WithoutTheServerSecretRule() {
        String form = TckFixtures.FORM;
        for (String key : new String[] {form + "%40" + TckFixtures.VERSION, form, form + "@" + TckFixtures.VERSION}) {
            Reply reply = http().get(definition(key));
            assertThat(reply.status()).as(key + " " + reply).isEqualTo(200);
            assertThat(reply.mediaType()).endsWith("json");
            assertThat(reply.header("Cache-Control")).as(key).isPresent();
            assertThat(reply.text()).as(key).doesNotContain("server-secret").doesNotContain(TckFixtures.SECRET_MARKER);
            assertThat(reply.json().path("id").asString()).isEqualTo(form);
        }
        Reply otherVersion = http().get(definition(form + "%402"));
        assertThat(otherVersion.status()).as(otherVersion.toString()).isEqualTo(404);
        assertThat(otherVersion.code()).isEqualTo("form.notFound");
    }

    @Test
    @Order(1202)
    default void theDefinitionCarriesAnETagThatEarnsA304() {
        Reply reply = http().get(definition(TckFixtures.FORM));
        assertThat(reply.status()).isEqualTo(200);
        String etag = reply.header("ETag")
                .orElseThrow(
                        () -> new AssertionError("no ETag: " + reply.headers().map()));
        assertThat(etag)
                .as("the SHA-256 of the canonical definition")
                .isEqualTo(TckFixtures.sha256Tag(
                        TckFixtures.canonicalJson(reply.json()).getBytes(StandardCharsets.UTF_8)));
        Reply again = http().get(definition(TckFixtures.FORM), HostTarget.Who.VISITOR, Map.of("If-None-Match", etag));
        assertThat(again.status()).as(again.toString()).isEqualTo(304);
        assertThat(again.header("ETag")).hasValue(etag);
        assertThat(again.body()).isEmpty();
        Reply stale = http().get(
                        definition(TckFixtures.FORM),
                        HostTarget.Who.VISITOR,
                        Map.of("If-None-Match", "\"" + "0".repeat(64) + "\""));
        assertThat(stale.status()).as(stale.toString()).isEqualTo(200);
        assertThat(stale.header("ETag")).hasValue(etag);
    }

    @Test
    @Order(1203)
    default void aFormThatDoesNotExistIs404() {
        for (String key : new String[] {"datum-tck-no-such-form", "bad%20key"}) {
            Reply reply = http().get(definition(key));
            assertThat(reply.status()).as(key + " " + reply).isEqualTo(404);
            assertThat(reply.code()).as(key).isEqualTo("form.notFound");
            assertThat(reply.json().path("errors").path(0).has("field"))
                    .as(key + " " + reply)
                    .isFalse();
        }
    }

    @Test
    @Order(1204)
    default void theAuthorsCopyIsNotServedWithTheBuilderOff() {
        Assumptions.assumeFalse(
                target().builderEnabled(), "the builder is on: the builder contract reads the author's copy");
        for (String key :
                new String[] {TckFixtures.FORM, TckFixtures.FORM + "@" + TckFixtures.VERSION, "datum-tck-no-such-form"
                }) {
            Reply reply = http().get(definition(key) + "?public=false");
            assertThat(reply.status()).as(key + " " + reply).isEqualTo(404);
            assertThat(reply.text())
                    .as(key)
                    .doesNotContain(TckFixtures.SECRET_MARKER)
                    .doesNotContain("server-secret");
            assertThat(reply.header("ETag")).as(key).isEmpty();
        }
    }

    @Test
    @Order(1205)
    default void noFormCanBeWrittenWithTheBuilderOff() {
        Assumptions.assumeFalse(target().builderEnabled(), "the builder is on: the builder contract writes");
        String form = "/forms/" + TckFixtures.FORM;
        for (String[] route : new String[][] {{"POST", "/forms"}, {"PUT", form}, {"PUT", form + "/translations"}}) {
            Reply reply = http().send(
                            route[0],
                            target().api(route[1]),
                            "application/json",
                            "{}".getBytes(StandardCharsets.UTF_8),
                            HostTarget.Who.PERSON,
                            Map.of("Accept", "application/json"));
            assertThat(reply.status())
                    .as(route[0] + " " + route[1] + " " + reply)
                    .isIn(401, 403, 404, 405);
            if (reply.status() == 404 || reply.status() == 405) {
                assertThat(reply.text())
                        .as("a route that is off is not Datum's to answer: " + route[0] + " " + route[1])
                        .doesNotContain("\"errors\"");
            }
            assertThat(reply.text())
                    .as(route[0] + " " + route[1])
                    .doesNotContain("form.")
                    .doesNotContain("definition.");
        }
    }

    @Test
    @Order(1206)
    default void theTranslationsAreACatalogWithAnETagThatEarnsA304() {
        String url = translations(TckFixtures.FORM);
        Reply reply = http().get(url);
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.json().path("catalog").isObject()).as(reply.toString()).isTrue();
        String etag = reply.header("ETag")
                .orElseThrow(
                        () -> new AssertionError("no ETag: " + reply.headers().map()));
        assertThat(etag).matches("\"[^\"]+\"");
        assertThat(reply.header("Cache-Control")).hasValue("no-cache");
        Reply again = http().get(url, HostTarget.Who.VISITOR, Map.of("If-None-Match", etag));
        assertThat(again.status()).as(again.toString()).isEqualTo(304);
        assertThat(again.header("ETag")).hasValue(etag);
        assertThat(again.header("Cache-Control")).as("the 304").hasValue("no-cache");
        assertThat(again.body()).isEmpty();
        // A catalogue belongs to the form, not to a version of it.
        for (String key : new String[] {"datum-tck-no-such-form", TckFixtures.FORM + "@" + TckFixtures.VERSION}) {
            Reply missing = http().get(translations(key));
            assertThat(missing.status()).as(key + " " + missing).isEqualTo(404);
            assertThat(missing.code()).as(key).isEqualTo("form.notFound");
        }
    }

    @Test
    @Order(1207)
    default void theHostAddsNoCorsHeaderOfItsOwn() {
        String otherSite = "https://datum-tck.invalid";
        Reply reply = http().get(definition(TckFixtures.FORM), HostTarget.Who.VISITOR, Map.of("Origin", otherSite));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.header("Access-Control-Allow-Origin").orElse(""))
                .as("a page of " + otherSite + " is let in")
                .isNotIn("*", otherSite);
    }

    @Test
    @Order(1208)
    default void aParameterThatIsNotValidIsNamed() {
        // With the builder on, the application's security may take any copy but the public one for the author's and
        // answer first, so the request is someone's who may build.
        boolean builder = target().builderEnabled();
        Assumptions.assumeTrue(
                !builder || target().buildForm() != null,
                "the builder is on: this needs a person who may build (build-form)");
        Reply reply = http().get(
                        definition(TckFixtures.FORM) + "?public=banana",
                        builder ? HostTarget.Who.PERSON : HostTarget.Who.VISITOR,
                        Map.of());
        assertThat(reply.status()).as(reply.toString()).isEqualTo(400);
        assertThat(reply.code()).isEqualTo("bad_request");
        assertThat(reply.json().path("errors").path(0).path("field").asString()).isEqualTo("public");
    }

    @Test
    @Order(1209)
    default void aReadDoesNotAnswerHead() {
        for (String url : List.of(definition(TckFixtures.FORM), translations(TckFixtures.FORM))) {
            http().head(url).assertHeadRefused(url);
        }
    }

    @Test
    @Order(1210)
    default void aConditionalReadTakesTagsByTheirGrammar() {
        String other = "\"" + "0".repeat(64) + "\"";
        for (String url : List.of(definition(TckFixtures.FORM), translations(TckFixtures.FORM))) {
            String etag = http().get(url).header("ETag").orElseThrow(() -> new AssertionError("no ETag: " + url));
            String bare = etag.replace("\"", "");
            for (String outside : List.of(bare, etag + ", x", "*, " + etag)) {
                conditional(url, etag, Map.of("If-None-Match", outside), 200);
            }
            conditional(url, etag, Map.of("If-None-Match", other + ", W/" + etag), 304);
            conditional(url, etag, Map.of("If-None-Match", "*"), 304);
            conditional(url, etag, Map.of("If-Match", etag), 200);
            conditional(url, etag, Map.of("If-Match", "*"), 200);
            for (String tag : List.of(other, bare, "W/" + etag)) {
                Reply refused = conditional(url, etag, Map.of("If-Match", tag, "If-None-Match", etag), 409);
                assertThat(refused.code()).as(url + " If-Match " + tag).isEqualTo("form.outdated");
            }
        }
    }

    @Test
    @Order(1211)
    default void aVersionIsNotServedByItsHash() {
        // Without `public` this is a read of the public copy, which a visitor reaches with the builder on too.
        refusedByItsHash(definition(TckFixtures.FORM), "", HostTarget.Who.VISITOR);
        String buildForm = target().buildForm();
        if (target().builderEnabled() && buildForm != null) {
            refusedByItsHash(definition(buildForm), "?public=false", HostTarget.Who.PERSON);
        }
    }

    private void refusedByItsHash(String url, String query, HostTarget.Who who) {
        String current = http().get(url + query, who, Map.of()).header("ETag").orElse("");
        for (String hash : List.of(current.replace("\"", ""), "0".repeat(64), "")) {
            String asked = (query.isEmpty() ? "?" : query + "&") + "sha256=" + hash;
            Reply reply = http().get(url + asked, who, Map.of());
            assertThat(reply.status()).as(asked + " " + reply).isEqualTo(400);
            assertThat(reply.code()).as(asked).isEqualTo("bad_request");
            assertThat(reply.json().path("errors").path(0).path("field").asString())
                    .as(asked)
                    .isEqualTo("sha256");
        }
    }

    private Reply conditional(String url, String etag, Map<String, String> headers, int status) {
        Reply reply = http().get(url, HostTarget.Who.VISITOR, headers);
        assertThat(reply.status()).as(url + " " + headers + " " + reply).isEqualTo(status);
        assertThat(reply.header("ETag")).as(url + " " + headers).hasValue(etag);
        return reply;
    }
}
