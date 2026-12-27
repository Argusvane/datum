package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The builder's routes of a host whose form repository cannot save, over a form it lets {@link HostTarget.Who#PERSON}
 * build ({@link HostTarget#buildForm()}). The reads answer as ever, every create and save is 501
 * {@code forms.readOnly} and stores nothing, and that answer keeps its place in the order of checks: the path, the type,
 * the length, {@code If-Match} and the strict parse are refused before it, and the definition's shape, its id, a form
 * that exists, the language changes and the kernel's check are never reached. A translations write is stored all the
 * same, since the catalogue has a store of its own. For a TEST deployment whose repository is read-only.
 */
public interface BuilderReadOnlyContract extends HostContract {

    private String form() {
        assumeTrue(target().buildForm() != null, "the host names no form a person may build");
        return target().buildForm();
    }

    private String copyOf(String key) {
        return target().api("/forms/" + key + "/definition?public=false");
    }

    private String urlOf(String key) {
        return target().api("/forms/" + key);
    }

    private String translationsOf(String key) {
        return target().api("/forms/" + key + "/translations");
    }

    private Reply read(String url, Map<String, String> headers) {
        return http().get(url, HostTarget.Who.PERSON, headers);
    }

    private Reply load() {
        Reply loaded = read(copyOf(form()), Map.of());
        assertThat(loaded.status()).as(loaded.toString()).isEqualTo(200);
        assertThat(loaded.header("ETag")).isPresent();
        return loaded;
    }

    private Reply loadCatalog() {
        Reply loaded = read(translationsOf(form()), Map.of());
        assertThat(loaded.status()).as(loaded.toString()).isEqualTo(200);
        assertThat(loaded.header("ETag")).as(loaded.toString()).isPresent();
        return loaded;
    }

    /** A write of this text as the person. */
    private Reply send(String method, String url, String body, Map<String, String> headers, String contentType) {
        Map<String, String> all = new HashMap<>(headers);
        all.put("Accept", "application/json");
        return http().send(method, url, contentType, body.getBytes(StandardCharsets.UTF_8), HostTarget.Who.PERSON, all);
    }

    private Reply send(String method, String url, String body, Map<String, String> headers) {
        return send(method, url, body, headers, "application/json");
    }

    private Reply send(String method, String url, String body) {
        return send(method, url, body, Map.of());
    }

    /** 501 with the one entry {@code forms.readOnly}, which belongs to no component. */
    private static void assertReadOnly(Reply reply, String what) {
        reply.assertRefused(501, "forms.readOnly", what);
        assertThat(reply.json().path("errors").size()).as(what + ": " + reply).isEqualTo(1);
        assertThat(reply.json().path("errors").path(0).has("field"))
                .as(what + ": " + reply)
                .isFalse();
    }

    private static ArrayNode content(ObjectNode definition) {
        return (ArrayNode) definition.get("root").get("children").get("content");
    }

    /** The catalogue of this translations read with one more language, qaa, and its form title. */
    private static String withLanguage(Reply read, String title) {
        ObjectNode held = (ObjectNode) read.json().get("catalog");
        held.putObject("qaa").putObject("form").put("title", title);
        ObjectNode sent = TckFixtures.JSON.createObjectNode();
        sent.set("catalog", held);
        return sent.toString();
    }

    private static String titleOf(Reply read) {
        return read.json()
                .path("catalog")
                .path("qaa")
                .path("form")
                .path("title")
                .asString();
    }

    /**
     * Runs writes a read-only host stores nothing of, then holds it to that. A host that did store is given the
     * definition back, so that a run against a writable one leaves the form as it found it.
     */
    private void storingNothing(Consumer<Reply> run) {
        Reply loaded = load();
        Reply catalog = loadCatalog();
        try {
            run.accept(loaded);
        } finally {
            if (!load().header("ETag").equals(loaded.header("ETag"))) {
                send("PUT", urlOf(form()), loaded.text(), Map.of("If-Match", "*"));
            }
        }
        Reply after = load();
        assertThat(after.header("ETag")).isEqualTo(loaded.header("ETag"));
        assertThat(after.json()).isEqualTo(loaded.json());
        Reply texts = loadCatalog();
        assertThat(texts.header("ETag")).isEqualTo(catalog.header("ETag"));
        assertThat(texts.json()).isEqualTo(catalog.json());
    }

    @Test
    @Order(1750)
    default void aReadOnlyHostAnswersTheBuildersReads() {
        String url = copyOf(form());
        Reply loaded = load();
        assertThat(loaded.header("Cache-Control").orElse("")).contains("no-store");
        String etag = loaded.header("ETag").orElseThrow();
        Reply again = read(url, Map.of("If-None-Match", etag));
        assertThat(again.status()).as(again.toString()).isEqualTo(304);
        assertThat(again.header("ETag")).hasValue(etag);
        assertThat(again.body()).isEmpty();
        Reply other = read(url, Map.of("If-Match", "\"" + "0".repeat(64) + "\""));
        other.assertRefused(409, "form.outdated", "If-Match with another tag");
        assertThat(other.header("ETag")).hasValue(etag);
        assertThat(loadCatalog().json().propertyNames()).containsExactly("catalog");
        read(copyOf(BuilderContract.NO_SUCH_FORM), Map.of()).assertRefused(404, "form.notFound", "a form nobody has");
    }

    @Test
    @Order(1751)
    default void everyCreateAndSaveIs501FormsReadOnlyAndNothingIsStored() {
        String url = urlOf(form());
        String translations = translationsOf(form());
        String id = "datum-tck-" + System.nanoTime();
        Reply before = loadCatalog();
        try {
            // The language the header below removes has to be there for its removal to show.
            Reply added = send("PUT", translations, withLanguage(before, "Read only"));
            assertThat(added.status()).as(added.toString()).isEqualTo(200);
            assertThat(titleOf(loadCatalog())).isEqualTo("Read only");
            storingNothing(loaded -> {
                ObjectNode changed = (ObjectNode) loaded.json();
                changed.put("version", "tck-read-only");
                content(changed)
                        .addObject()
                        .put("id", "tckro")
                        .put("type", "text")
                        .putObject("configuration");
                String body = changed.toString();
                for (Map<String, String> headers : List.of(
                        Map.<String, String>of(),
                        Map.of("If-Match", "*"),
                        Map.of("If-Match", loaded.header("ETag").orElseThrow()),
                        Map.of(BuilderContract.CHANGES, "{\"removed\":[\"qaa\"]}"))) {
                    assertReadOnly(send("PUT", url, body, headers), "PUT with " + headers);
                }
                changed.put("id", id);
                assertReadOnly(send("POST", target().api("/forms"), changed.toString()), "a create");
                Reply made = read(copyOf(id), Map.of());
                assertThat(made.status()).as(made.toString()).isEqualTo(404);
            });
        } finally {
            send("PUT", translations, before.text(), Map.of("If-Match", "*"));
        }
    }

    @Test
    @Order(1752)
    default void theChecksBeforeTheRepositoryStillRefuseAndThoseAfterItAreNotReached() {
        String url = urlOf(form());
        String forms = target().api("/forms");
        // Past the builder's default limit of 1 MiB, whichever way a megabyte is counted.
        String pastTheLimit = "{\"tck\":\"" + "a".repeat(1_100_000) + "\"}";
        storingNothing(loaded -> {
            for (String key : List.of(BuilderContract.NO_SUCH_FORM, form() + "@1")) {
                send("PUT", urlOf(key), "{}").assertRefused(404, "form.notFound", "PUT " + key);
            }
            for (String[] write : new String[][] {{"PUT", url}, {"POST", forms}}) {
                String method = write[0];
                send(method, write[1], "{}", Map.of(), "text/plain")
                        .assertRefused(415, "unsupported_media_type", method + " as text/plain");
                send(method, write[1], pastTheLimit).assertRefused(413, "bad_document", method + " over the limit");
                send(method, write[1], "{").assertRefused(400, "bad_document", method + " of broken JSON");
            }
            Reply stale = send("PUT", url, "{", Map.of("If-Match", "\"" + "0".repeat(64) + "\""));
            stale.assertRefused(409, "form.outdated", "a stale If-Match");
            assertThat(stale.header("ETag")).isEqualTo(loaded.header("ETag"));

            ObjectNode other = (ObjectNode) loaded.json();
            other.put("id", form() + "-other");
            ObjectNode risky = (ObjectNode) loaded.json();
            ObjectNode fx = content(risky).addObject();
            fx.put("id", "tckfx").put("type", "text").putObject("configuration");
            fx.putObject("rules")
                    .putObject("visibleWhen")
                    .put("run", "both")
                    .put("formula", "matches(name, \"(a|a?)+\")");
            String same = loaded.json().toString();
            List<Map.Entry<String, Reply>> notReached = new ArrayList<>();
            notReached.add(Map.entry("a body that is no definition", send("PUT", url, "{}")));
            notReached.add(Map.entry("another id", send("PUT", url, other.toString())));
            notReached.add(Map.entry("a risky pattern", send("PUT", url, risky.toString())));
            notReached.add(Map.entry(
                    "language changes that are not valid",
                    send("PUT", url, same, Map.of(BuilderContract.CHANGES, "{"))));
            notReached.add(Map.entry("a create of no definition", send("POST", forms, "{}")));
            notReached.add(Map.entry("a create of an id that exists", send("POST", forms, same)));
            notReached.forEach(entry -> assertReadOnly(entry.getValue(), entry.getKey()));
        });
    }

    @Test
    @Order(1753)
    default void aTranslationsWriteIsStoredSinceTheCatalogueHasAStoreOfItsOwn() {
        String url = translationsOf(form());
        Reply loaded = load();
        Reply before = loadCatalog();
        String first = before.header("ETag").orElseThrow();
        String title = "Read only " + System.nanoTime();
        String texts = withLanguage(before, title);
        try {
            Reply saved = send("PUT", url, texts, Map.of("If-Match", first));
            assertThat(saved.status()).as(saved.toString()).isEqualTo(200);
            assertThat(saved.json().propertyNames()).containsExactlyInAnyOrder("catalog", "savedAt");
            Reply now = loadCatalog();
            assertThat(now.header("ETag")).isEqualTo(saved.header("ETag"));
            assertThat(now.json().get("catalog")).isEqualTo(saved.json().get("catalog"));
            assertThat(titleOf(now)).isEqualTo(title);
            send("PUT", url, texts, Map.of("If-Match", first)).assertRefused(409, "form.outdated", "the old ETag");
            send("PUT", url, "[]").assertRefused(422, "catalog.invalid", "a list");
            send("PUT", translationsOf(BuilderContract.NO_SUCH_FORM), "{}")
                    .assertRefused(404, "form.notFound", "a form nobody has");
            assertThat(load().header("ETag")).isEqualTo(loaded.header("ETag"));
        } finally {
            send("PUT", url, before.text(), Map.of("If-Match", "*"));
        }
    }
}
