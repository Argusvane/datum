package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Consumer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The builder's write routes over a form the host lets {@link HostTarget.Who#PERSON} build
 * ({@link HostTarget#buildForm()}): only someone who may build saves (a visitor and {@link HostTarget.Who#OTHER_PERSON}
 * are refused 401 or 403 by the application's security, whose body is its own: framework-first; with
 * Datum's JSON handlers installed it is {@code access.denied}), a save names its version with {@code If-Match} and answers the new
 * {@code ETag}, a page that fell behind is told 409 {@code form.outdated}, the kernel refuses a risky pattern and a
 * duplicate id (422) before anything is stored, a body whose id is not the key is 422, and creating an id that exists
 * is 409 {@code form.exists}. The rest holds the parts every host must agree on: what the author's copy and a save
 * answer, how {@code If-Match} is read, where a finding is, what a warning says, what {@code X-Datum-Locale-Changes} may
 * hold, and the translations read and write. A case that stores something puts the form and its translations back;
 * {@link #aCreateAnswersWhereTheFormIsAndWhatWasStored} creates a form with an id of its own, which stays (there is no
 * route that deletes one). The host's own storage checks (audit rows, snapshots) are not part of this contract.
 */
public interface BuilderContract extends HostContract {

    /** The key of a form no host has. */
    String NO_SUCH_FORM = "datum-tck-no-such-form";

    /** One character, two UTF-16 units. */
    String EMOJI = "\uD83D\uDE00";

    /** The request header a save names its language changes in. */
    String CHANGES = "X-Datum-Locale-Changes";

    /** The reply header that lists the languages whose translations a save removed. */
    String REMOVED = "X-Datum-Removed-Locales";

    private String form() {
        assumeTrue(target().buildForm() != null, "the host names no form a person may build");
        return target().buildForm();
    }

    private Reply load() {
        Reply loaded = http().get(
                        target().api("/forms/" + form() + "/definition?public=false"), HostTarget.Who.PERSON, Map.of());
        assertThat(loaded.status()).as(loaded.toString()).isEqualTo(200);
        assertThat(loaded.header("ETag")).isPresent();
        return loaded;
    }

    private Reply put(String key, ObjectNode definition, HostTarget.Who who, String ifMatch) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Accept", "application/json");
        if (ifMatch != null) {
            headers.put("If-Match", ifMatch);
        }
        return http().send(
                        "PUT",
                        target().api("/forms/" + key),
                        "application/json",
                        definition.toString().getBytes(StandardCharsets.UTF_8),
                        who,
                        headers);
    }

    private static ArrayNode content(ObjectNode definition) {
        return (ArrayNode) definition.get("root").get("children").get("content");
    }

    private static Set<String> codes(Reply reply) {
        Set<String> codes = new TreeSet<>();
        reply.json()
                .path("errors")
                .forEach(error -> codes.add(error.path("code").asString()));
        return codes;
    }

    private String copyOf(String key) {
        return target().api("/forms/" + key + "/definition?public=false");
    }

    private String translationsOf(String key) {
        return target().api("/forms/" + key + "/translations");
    }

    /** A JSON write as the person, with the headers given. */
    private Reply write(String method, String url, String body, Map<String, String> headers) {
        return write(method, url, body, headers, HostTarget.Who.PERSON);
    }

    private Reply write(String method, String url, String body, Map<String, String> headers, HostTarget.Who who) {
        Map<String, String> all = new HashMap<>(headers);
        all.put("Accept", "application/json");
        return http().send(method, url, "application/json", body.getBytes(StandardCharsets.UTF_8), who, all);
    }

    /** {@code GET <api>/forms/{form}/translations} as the person: 200 with an ETag. */
    private Reply loadCatalog() {
        Reply loaded = http().get(translationsOf(form()), HostTarget.Who.PERSON, Map.of());
        assertThat(loaded.status()).as(loaded.toString()).isEqualTo(200);
        assertThat(loaded.header("ETag")).as(loaded.toString()).isPresent();
        return loaded;
    }

    private static Set<String> members(JsonNode value) {
        return new TreeSet<>(value.propertyNames());
    }

    /** What every host says of a PDF layout id that cannot be part of an address; it shows 64 characters of the id. */
    private static String unusableLayoutId(String id) {
        return "The PDF layout id \"" + id.substring(0, Math.min(64, id.length()))
                + "\" may hold only letters, digits, \"_\", \".\", \":\" and \"-\", at most 128: it is part of the PDF's address.";
    }

    private static String message(Reply reply) {
        return reply.json().path("errors").path(0).path("message").asString();
    }

    /** What a refusal refuses with: 422, the code first, one {@code kernel} place for each error, and a sentence. */
    private static void assertRefused(Reply reply, String code, String where) {
        assertThat(reply.status()).as(code + " " + reply).isEqualTo(422);
        assertThat(reply.code()).as(reply.toString()).isEqualTo(code);
        JsonNode places = reply.json().path("kernel");
        assertThat(places.size())
                .as("one place for each error: " + reply)
                .isEqualTo(reply.json().path("errors").size());
        assertThat(places.path(0).path("code").asString()).as(reply.toString()).isEqualTo(code);
        if (where != null) {
            assertThat(places.path(0).path("where").asString())
                    .as(reply.toString())
                    .isEqualTo(where);
        }
        assertThat(message(reply)).as(reply.toString()).isNotBlank();
    }

    /** Runs a case that stores something, then puts back the definition and the translations it found. */
    private void puttingBack(Consumer<Reply> run) {
        Reply loaded = load();
        Reply catalog = loadCatalog();
        try {
            run.accept(loaded);
        } finally {
            Map<String, String> headers = Map.of("If-Match", "*");
            write("PUT", target().api("/forms/" + form()), loaded.text(), headers);
            write("PUT", translationsOf(form()), catalog.text(), headers);
        }
    }

    @Test
    @Order(1701)
    default void onlySomeoneWhoMayBuildSaves() {
        Reply loaded = load();
        ObjectNode definition = (ObjectNode) loaded.json();
        for (HostTarget.Who who : new HostTarget.Who[] {HostTarget.Who.VISITOR, HostTarget.Who.OTHER_PERSON}) {
            Reply refused = put(form(), definition, who, loaded.header("ETag").orElseThrow());
            // The application's security refuses: 401 or 403, the body unchecked (Spring Security's own
            // handlers write none; Datum's DatumSecurityResponses write access.denied).
            assertThat(refused.status()).as(who + " " + refused).isIn(401, 403);
        }
        assertThat(load().header("ETag")).isEqualTo(loaded.header("ETag"));
    }

    @Test
    @Order(1702)
    default void aSaveAnswersItsTagAndAPageThatFellBehindIsTold409() {
        puttingBack(loaded -> {
            ObjectNode definition = (ObjectNode) loaded.json();
            definition.put("version", "tck-" + System.nanoTime());
            Reply saved = put(
                    form(),
                    definition,
                    HostTarget.Who.PERSON,
                    loaded.header("ETag").orElseThrow());
            assertThat(saved.status()).as(saved.toString()).isEqualTo(200);
            String sha = saved.json().path("sha256").asString();
            assertThat(sha).matches("[0-9a-f]{64}");
            assertThat(saved.header("ETag")).hasValue("\"" + sha + "\"");
            assertThat(load().header("ETag")).isEqualTo(saved.header("ETag"));

            Reply stale = put(
                    form(),
                    definition,
                    HostTarget.Who.PERSON,
                    loaded.header("ETag").orElseThrow());
            assertThat(stale.status()).as(stale.toString()).isEqualTo(409);
            assertThat(stale.code()).isEqualTo("form.outdated");
            assertThat(stale.header("ETag")).isEqualTo(saved.header("ETag"));
        });
    }

    @Test
    @Order(1703)
    default void theKernelRefusesARiskyPatternAndDuplicateIdsAndNothingIsStored() {
        Reply loaded = load();
        ObjectNode risky = (ObjectNode) loaded.json();
        ObjectNode fx = content(risky).addObject();
        fx.put("id", "tckfx");
        fx.put("type", "text");
        fx.putObject("configuration");
        fx.putObject("rules").putObject("visibleWhen").put("run", "both").put("formula", "matches(name, \"(a|a?)+\")");
        Reply refused =
                put(form(), risky, HostTarget.Who.PERSON, loaded.header("ETag").orElseThrow());
        assertThat(refused.status()).as(refused.toString()).isEqualTo(422);
        assertThat(refused.code()).isEqualTo("pattern.risky");
        assertThat(refused.json().path("kernel").path(0).path("where").asString())
                .isEqualTo("rules:tckfx:visibleWhen");

        ObjectNode duplicates = (ObjectNode) loaded.json();
        for (int i = 0; i < 2; i++) {
            content(duplicates)
                    .addObject()
                    .put("id", "tckdup")
                    .put("type", "text")
                    .putObject("configuration");
        }
        Reply duplicate = put(
                form(), duplicates, HostTarget.Who.PERSON, loaded.header("ETag").orElseThrow());
        assertThat(duplicate.status()).as(duplicate.toString()).isEqualTo(422);
        assertThat(duplicate.code()).isEqualTo("component.id.duplicate");
        assertThat(load().header("ETag"))
                .as("the stored form is the one from before")
                .isEqualTo(loaded.header("ETag"));
    }

    @Test
    @Order(1704)
    default void aBodyWhoseIdIsNotTheKeyIs422AndCreatingAnIdThatExistsIs409() {
        Reply loaded = load();
        ObjectNode other = (ObjectNode) loaded.json();
        other.put("id", form() + "-other");
        Reply mismatch =
                put(form(), other, HostTarget.Who.PERSON, loaded.header("ETag").orElseThrow());
        assertThat(mismatch.status()).as(mismatch.toString()).isEqualTo(422);
        assertThat(codes(mismatch)).contains("definition.id.mismatch");

        JsonNode existing = loaded.json();
        Reply exists = http().send(
                        "POST",
                        target().api("/forms"),
                        "application/json",
                        existing.toString().getBytes(StandardCharsets.UTF_8),
                        HostTarget.Who.PERSON,
                        Map.of("Accept", "application/json"));
        assertThat(exists.status()).as(exists.toString()).isEqualTo(409);
        assertThat(exists.code()).isEqualTo("form.exists");
    }

    @Test
    @Order(1705)
    default void everyBuilderRouteRefusesSomeoneWhoMayNotBuildBeforeItLooksForTheForm() {
        for (HostTarget.Who who : new HostTarget.Who[] {HostTarget.Who.VISITOR, HostTarget.Who.OTHER_PERSON}) {
            for (String key : new String[] {form(), NO_SUCH_FORM}) {
                Reply read = http().get(copyOf(key), who, Map.of());
                assertThat(read.status()).as(who + " " + key + " " + read).isIn(401, 403);
            }
            for (String[] route : new String[][] {
                {"POST", target().api("/forms")},
                {"PUT", translationsOf(form())},
                {"PUT", target().api("/forms/" + NO_SUCH_FORM)}
            }) {
                Reply refused = write(route[0], route[1], "{}", Map.of(), who);
                assertThat(refused.status())
                        .as(who + " " + route[0] + " " + route[1] + " " + refused)
                        .isIn(401, 403);
            }
        }
    }

    @Test
    @Order(1706)
    default void theAuthorsCopyIsWholeAndEarnsA304AndAFormNobodyHasIsNotFound() {
        puttingBack(loaded -> {
            ObjectNode secret = (ObjectNode) loaded.json();
            ObjectNode ruled = content(secret).addObject();
            ruled.put("id", "tcksecret").put("type", "text").putObject("configuration");
            ruled.putObject("rules")
                    .putObject("visibleWhen")
                    .put("run", "server-secret")
                    .put("formula", "tcksecret != \"tck-marker\"");
            Reply saved = put(form(), secret, HostTarget.Who.PERSON, null);
            assertThat(saved.status()).as(saved.toString()).isEqualTo(200);
            Reply whole = load();
            assertThat(whole.text()).contains("server-secret").contains("tck-marker");
            String etag = whole.header("ETag").orElseThrow();
            Reply again = http().get(copyOf(form()), HostTarget.Who.PERSON, Map.of("If-None-Match", etag));
            assertThat(again.status()).as(again.toString()).isEqualTo(304);
            assertThat(again.header("ETag")).hasValue(etag);
            assertThat(again.body()).isEmpty();
            Reply other =
                    http().get(copyOf(form()), HostTarget.Who.PERSON, Map.of("If-Match", "\"" + "0".repeat(64) + "\""));
            assertThat(other.status()).as(other.toString()).isEqualTo(409);
            assertThat(other.code()).isEqualTo("form.outdated");
            assertThat(other.header("ETag")).hasValue(etag);
        });
        for (Reply reply : List.of(
                http().get(copyOf(NO_SUCH_FORM), HostTarget.Who.PERSON, Map.of()),
                write("PUT", target().api("/forms/" + NO_SUCH_FORM), "{}", Map.of()),
                write("PUT", translationsOf(NO_SUCH_FORM), "{}", Map.of()),
                write("PUT", target().api("/forms/" + form() + "@1"), "{}", Map.of()))) {
            assertThat(reply.status()).as(reply.toString()).isEqualTo(404);
            assertThat(reply.code()).as(reply.toString()).isEqualTo("form.notFound");
        }
    }

    @Test
    @Order(1707)
    default void aCreateAnswersWhereTheFormIsAndWhatWasStored() {
        ObjectNode definition = (ObjectNode) load().json();
        String id = "datum-tck-" + System.nanoTime();
        definition.put("id", id);
        String forms = target().api("/forms");

        Reply badHeader = write("POST", forms, definition.toString(), Map.of(CHANGES, "{\"removed\":\"qaa\"}"));
        assertThat(badHeader.status()).as(badHeader.toString()).isEqualTo(400);
        assertThat(badHeader.code()).isEqualTo("bad_document");
        assertThat(http().get(copyOf(id), HostTarget.Who.PERSON, Map.of()).status())
                .as("the refused create")
                .isEqualTo(404);

        Reply created = write("POST", forms, definition.toString(), Map.of(CHANGES, "{\"removed\":[\"qaa\"]}"));
        assertThat(created.status()).as(created.toString()).isEqualTo(201);
        assertThat(created.header("Location").orElse(""))
                .endsWith(target().apiPath() + "/forms/" + id + "/definition?public=false");
        JsonNode body = created.json();
        assertThat(created.header("ETag")).hasValue("\"" + body.path("sha256").asString() + "\"");
        assertThat(created.header(REMOVED)).as(created.toString()).isEmpty();
        assertThat(body.path("key").asString()).isEqualTo(id);
        assertThat(body.path("version").asString())
                .isEqualTo(definition.path("version").asString());
        assertThat(body.path("savedAt").asString()).matches("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ");
        assertThat(body.path("catalog").toString()).isEqualTo("{}");
        for (String list : new String[] {"warnings", "kernelWarnings"}) {
            assertThat(body.path(list).isArray()).as(list + " in " + body).isTrue();
        }
        assertThat(body.path("removedLocales").toString()).isEqualTo("[]");
        Reply read = http().get(copyOf(id), HostTarget.Who.PERSON, Map.of());
        assertThat(read.status()).as(read.toString()).isEqualTo(200);
        assertThat(read.header("ETag")).isEqualTo(created.header("ETag"));

        definition.put("id", id + "/x");
        Reply slashed = write("POST", forms, definition.toString(), Map.of());
        assertRefused(slashed, "definition.id.invalid", "definition.id");
        assertThat(message(slashed))
                .isEqualTo(
                        "A new form's id is 1 to 128 letters, digits, dots, hyphens or underscores: it is the form's address.");
    }

    @Test
    @Order(1708)
    default void ifMatchTakesAStrongTagAListOrAStarAndNoOtherPreconditionIsRead() {
        Reply loaded = load();
        String etag = loaded.header("ETag").orElseThrow();
        String url = target().api("/forms/" + form());
        assertThat(write("PUT", url, loaded.text(), Map.of()).status())
                .as("no If-Match")
                .isEqualTo(200);
        for (String value : new String[] {"*", etag, "\"other\", " + etag, "W/" + etag + " , " + etag + ","}) {
            Reply saved = write("PUT", url, loaded.text(), Map.of("If-Match", value));
            assertThat(saved.status()).as(value + " " + saved).isEqualTo(200);
            assertThat(saved.header("ETag")).as(value).hasValue(etag);
        }
        for (String value :
                new String[] {"W/" + etag, "", etag.replace("\"", ""), "\"*\"", "\"other\", W/" + etag, etag + " x"}) {
            Reply refused = write("PUT", url, loaded.text(), Map.of("If-Match", value));
            assertThat(refused.status()).as(value + " " + refused).isEqualTo(409);
            assertThat(refused.code()).as(value).isEqualTo("form.outdated");
            assertThat(refused.header("ETag")).as(value).hasValue(etag);
        }
        Reply others = write(
                "PUT",
                url,
                loaded.text(),
                Map.of(
                        "If-None-Match", etag,
                        "If-Unmodified-Since", "Thu, 01 Jan 1970 00:00:00 GMT",
                        "If-Modified-Since", "Fri, 31 Dec 9999 23:59:59 GMT"));
        assertThat(others.status()).as("the other preconditions " + others).isEqualTo(200);
    }

    @Test
    @Order(1709)
    default void aDefinitionThatIsRefusedSaysWhereAndWhyInTheSamePlaceOnEveryHost() {
        Reply loaded = load();
        refuse(loaded, "definition.version.invalid", "definition.version", it -> it.remove("version"));
        refuse(loaded, "definition.id.invalid", "definition.id", it -> it.remove("id"));
        refuse(
                loaded,
                "definition.schemaVersion.invalid",
                "definition.schemaVersion",
                it -> it.remove("schemaVersion"));
        refuse(loaded, "definition.version.tooLong", "definition.version", it -> it.put("version", "v".repeat(65)));
        refuse(loaded, "definition.tooDeep", null, it -> {
            ArrayNode level = content(it);
            for (int i = 0; i < 40; i++) {
                ObjectNode group = level.addObject().put("id", "tckdeep" + i).put("type", "group");
                group.putObject("configuration");
                level = group.putObject("children").putArray("content");
            }
        });
        refuse(loaded, "option.tooMany", "root > content > tckmany", it -> {
            ObjectNode many = content(it).addObject().put("id", "tckmany").put("type", "select");
            ArrayNode options = many.putObject("configuration").putArray("options");
            for (int i = 0; i < 2001; i++) {
                options.addObject().put("value", "" + i).put("label", "" + i);
            }
        });
        Reply risky = refuse(loaded, "pattern.risky", "rules:tckfx:visibleWhen", it -> {
            ObjectNode fx = content(it).addObject().put("id", "tckfx").put("type", "text");
            fx.putObject("configuration");
            fx.putObject("rules")
                    .putObject("visibleWhen")
                    .put("run", "both")
                    .put("formula", "matches(name, \"(a|a?)+\")");
        });
        assertThat(message(risky)).as("the message about the pattern").contains("(a|a?)+");
        for (String id : List.of("tck/layout", "tck layout", "tckl\u00e4yout", "l".repeat(129))) {
            for (Reply reply : savedAndCreated(loaded, id, it -> {})) {
                assertRefused(reply, "pdf.layout.invalid", "pdf");
                assertThat(message(reply)).as("the layout id's sentence").isEqualTo(unusableLayoutId(id));
            }
        }
        // An id that may be used, in a definition refused for its version alone: nothing is stored.
        for (String id : List.of("Tck9_.:-", "l".repeat(128))) {
            for (Reply reply : savedAndCreated(loaded, id, it -> it.remove("version"))) {
                assertRefused(reply, "definition.version.invalid", "definition.version");
                assertThat(reply.json().path("errors").size())
                        .as("the errors beside the layout id " + id + ": " + reply)
                        .isEqualTo(1);
            }
        }
        assertThat(load().header("ETag")).as("the stored form").isEqualTo(loaded.header("ETag"));
    }

    /** The replies to a save and to a create of the loaded form with one PDF layout of this id. */
    private List<Reply> savedAndCreated(Reply loaded, String layoutId, Consumer<ObjectNode> change) {
        ObjectNode wrong = (ObjectNode) loaded.json();
        ObjectNode layout = wrong.putObject("pdf")
                .putArray("layouts")
                .addObject()
                .put("id", layoutId)
                .put("kind", "generated");
        layout.putObject("root").put("id", "tckpage").put("type", "section").putObject("configuration");
        change.accept(wrong);
        Reply saved = put(form(), wrong, HostTarget.Who.PERSON, null);
        wrong.put("id", "datum-tck-layout");
        return List.of(saved, write("POST", target().api("/forms"), wrong.toString(), Map.of()));
    }

    private Reply refuse(Reply loaded, String code, String where, Consumer<ObjectNode> change) {
        ObjectNode wrong = (ObjectNode) loaded.json();
        change.accept(wrong);
        Reply reply = put(form(), wrong, HostTarget.Who.PERSON, null);
        assertRefused(reply, code, where);
        return reply;
    }

    @Test
    @Order(1710)
    default void aTypeNoComponentDrawsIsSavedWithAWarningInWordsAndItsPlace() {
        puttingBack(loaded -> {
            ObjectNode odd = (ObjectNode) loaded.json();
            content(odd)
                    .addObject()
                    .put("id", "tckodd")
                    .put("type", "tck-unknown")
                    .putObject("configuration");
            ObjectNode when = content(odd).addObject().put("id", "tckwhen").put("type", "text");
            when.putObject("configuration");
            when.putObject("rules").putObject("visibleWhen").put("run", "both").put("formula", "\"abc\"");
            Reply saved = put(form(), odd, HostTarget.Who.PERSON, null);
            assertThat(saved.status()).as(saved.toString()).isEqualTo(200);
            assertThat(saved.json().path("warnings"))
                    .as(saved.toString())
                    .anySatisfy(warning -> assertThat(warning.asString())
                            .contains("tck-unknown")
                            .contains(" "));
            ObjectNode type = TckFixtures.JSON.createObjectNode();
            type.put("code", "component.type.unknown").put("where", "root > content > tckodd");
            ObjectNode formula = TckFixtures.JSON.createObjectNode();
            formula.put("code", "condition.notBoolean").put("where", "rules:tckwhen:visibleWhen");
            assertThat(saved.json().path("kernelWarnings")).as(saved.toString()).contains(type, formula);
        });
    }

    @Test
    @Order(1711)
    default void aLanguageTheFormDropsLosesItsTranslationsAndARenamedOneKeepsThem() {
        puttingBack(loaded -> {
            saveLanguages(loaded, List.of("qaa", "qab"), null, "");
            ObjectNode texts = (ObjectNode) loadCatalog().json().path("catalog");
            for (String code : List.of("qaa", "qab", "qac")) {
                texts.putObject(code).putObject("form").put("title", code);
            }
            Reply written = write("PUT", translationsOf(form()), texts.toString(), Map.of());
            assertThat(written.status()).as(written.toString()).isEqualTo(200);

            assertThat(own(saveLanguages(loaded, List.of("qab"), null, "qaa")))
                    .as("after qaa was dropped")
                    .containsExactly("qab", "qac");
            assertThat(own(saveLanguages(loaded, List.of("qab"), "{\"removed\":[\"qac\"]}", "qac")))
                    .as("after qac, which no definition declared, was removed")
                    .containsExactly("qab");
            JsonNode renamed =
                    saveLanguages(loaded, List.of("qad"), "{\"renamed\":[{\"from\":\"qab\",\"to\":\"qad\"}]}", "");
            assertThat(own(renamed)).as("after qab was renamed").containsExactly("qad");
            assertThat(renamed.path("qad").path("form").path("title").asString())
                    .as("the renamed language's text")
                    .isEqualTo("qab");
        });
    }

    private static Set<String> own(JsonNode catalog) {
        Set<String> codes = members(catalog);
        codes.removeIf(code -> !code.matches("qa[a-d]"));
        return codes;
    }

    /**
     * Saves the loaded definition with these languages added, and checks what the save says of the languages it removed
     * ({@code removed}: one code, or "" for none) and that it answers the catalogue as it is now; answers that catalogue.
     */
    private JsonNode saveLanguages(Reply loaded, List<String> codes, String changes, String removed) {
        ObjectNode definition = (ObjectNode) loaded.json();
        ObjectNode localization =
                definition.get("localization") instanceof ObjectNode held ? held : definition.putObject("localization");
        ArrayNode languages = localization.get("supportedLocales") instanceof ArrayNode held
                ? held
                : localization.putArray("supportedLocales");
        codes.forEach(code -> languages.addObject().put("code", code).put("label", code));
        Map<String, String> headers = changes == null ? Map.of() : Map.of(CHANGES, changes);
        Reply saved = write("PUT", target().api("/forms/" + form()), definition.toString(), headers);
        assertThat(saved.status()).as(saved.toString()).isEqualTo(200);
        assertThat(saved.json().path("removedLocales").toString())
                .isEqualTo(removed.isEmpty() ? "[]" : "[\"" + removed + "\"]");
        assertThat(saved.header(REMOVED).orElse("")).isEqualTo(removed);
        JsonNode catalog = loadCatalog().json().path("catalog");
        assertThat(saved.json().path("catalog"))
                .as("the catalogue the save answers")
                .isEqualTo(catalog);
        return catalog;
    }

    @Test
    @Order(1712)
    default void languageChangesThatAreNotInTheDocumentedShapeAre400AfterTheShape() {
        Reply loaded = load();
        ObjectNode changed = (ObjectNode) loaded.json();
        changed.put("version", "tck-changes");
        String url = target().api("/forms/" + form());
        for (String value : new String[] {
            "{",
            "[]",
            "{\"removed\":null}",
            "{\"removed\":\"qaa\"}",
            "{\"removed\":[\"not a locale\"]}",
            "{\"removed\":[\"qaa\",\"qaa\"]}",
            "{\"removed\":[\"qaa\"],\"renamed\":[{\"from\":\"qaa\",\"to\":\"qab\"}]}",
            "{\"renamed\":[{\"from\":\"qaa\",\"to\":\"qaa\"}]}",
            "{\"renamed\":[{\"from\":\"qaa\",\"to\":\"qac\"},{\"from\":\"qab\",\"to\":\"qac\"}]}",
            "{\"removed\":" + languages(65) + "}",
            "{\"removed\":[\"qa" + "-abcdefgh".repeat(21) + "\"]}",
            "{\"tck\":" + "[".repeat(16) + "]".repeat(16) + "}",
            "{\"tck\":1,\"tck\":2}",
            "{\"tck\":1e999}",
            "{\"tck\":\"\\ud800\"}"
        }) {
            Reply refused = write("PUT", url, changed.toString(), Map.of(CHANGES, value));
            assertThat(refused.status()).as(value + " " + refused).isEqualTo(400);
            assertThat(refused.code()).as(value).isEqualTo("bad_document");
        }
        ObjectNode other = changed.deepCopy();
        other.put("id", "tck-other");
        assertThat(write("PUT", url, other.toString(), Map.of(CHANGES, "{")).status())
                .as("an id that is not the key beside a header that is not valid")
                .isEqualTo(422);
        assertThat(load().header("ETag")).as("the stored form").isEqualTo(loaded.header("ETag"));
        assertThat(write("PUT", url, loaded.text(), Map.of(CHANGES, "{\"tck\":1}"))
                        .status())
                .as("a member the header does not know")
                .isEqualTo(200);
        ArrayNode removed = languages(63).add("qa" + "-abcdefgh".repeat(20) + "-abcdefg");
        String most = "{\"removed\":" + removed + ",\"tck\":" + "[".repeat(15) + "]".repeat(15) + "}";
        Reply taken = write("PUT", url, loaded.text(), Map.of(CHANGES, most));
        assertThat(taken.status()).as("a header at its limits " + taken).isEqualTo(200);
        assertThat(taken.json().path("removedLocales")).containsExactlyInAnyOrderElementsOf(removed);
    }

    /** This many language codes that no form declares: xaa, xab and so on. */
    private static ArrayNode languages(int count) {
        ArrayNode codes = TckFixtures.JSON.createArrayNode();
        for (int at = 0; at < count; at++) {
            codes.add("x" + (char) ('a' + at / 26) + (char) ('a' + at % 26));
        }
        return codes;
    }

    @Test
    @Order(1713)
    default void theTranslationsAreReadInTheShapeTheyAreSavedIn() {
        String url = translationsOf(form());
        puttingBack(loaded -> {
            Reply before = loadCatalog();
            String first = before.header("ETag").orElseThrow();
            assertThat(members(before.json())).containsExactly("catalog");

            ObjectNode wrapping = TckFixtures.JSON.createObjectNode();
            wrapping.set("catalog", texts(before, "One"));
            Reply wrapped = write("PUT", url, wrapping.toString(), Map.of("If-Match", first));
            assertThat(wrapped.status()).as(wrapped.toString()).isEqualTo(200);
            assertThat(members(wrapped.json())).containsExactly("catalog", "savedAt");
            String etag = wrapped.header("ETag").orElseThrow();
            Reply read = loadCatalog();
            assertThat(read.json().path("catalog"))
                    .as("the catalogue read back")
                    .isEqualTo(wrapped.json().path("catalog"));
            assertThat(title(read)).isEqualTo("One");
            assertThat(read.header("ETag")).hasValue(etag);
            Reply again = http().get(url, HostTarget.Who.PERSON, Map.of("If-None-Match", etag));
            assertThat(again.status()).as(again.toString()).isEqualTo(304);

            String definition = loaded.header("ETag").orElseThrow();
            for (String value : new String[] {first, definition, "W/" + etag, etag.replace("\"", ""), ""}) {
                Reply refused = write("PUT", url, texts(before, "Lost").toString(), Map.of("If-Match", value));
                assertThat(refused.status()).as(value + " " + refused).isEqualTo(409);
                assertThat(refused.code()).as(value).isEqualTo("form.outdated");
                assertThat(refused.header("ETag")).as(value).hasValue(etag);
            }
            Reply bare = write("PUT", url, texts(before, "Two").toString(), Map.of());
            assertThat(bare.status())
                    .as("the bare catalogue, no If-Match: " + bare)
                    .isEqualTo(200);
            Reply star = write("PUT", url, texts(before, "Three").toString(), Map.of("If-Match", "*"));
            assertThat(star.status()).as("If-Match: * " + star).isEqualTo(200);
            assertThat(title(loadCatalog())).isEqualTo("Three");
        });
    }

    /** The catalogue of a read, with this title for the language {@code qaa}. */
    private static ObjectNode texts(Reply read, String title) {
        ObjectNode catalog = (ObjectNode) read.json().path("catalog");
        catalog.putObject("qaa").putObject("form").put("title", title);
        return catalog;
    }

    private static String title(Reply read) {
        return read.json()
                .path("catalog")
                .path("qaa")
                .path("form")
                .path("title")
                .asString();
    }

    @Test
    @Order(1714)
    default void whatIsNotACatalogueIs422WithAPointerToEachProblem() {
        Reply before = loadCatalog();
        JsonNode two = refuseCatalog("{\"catalog\":{\"qaa\":{\"form\":{\"a/b\":7},\"tck-kind\":{}}}}");
        expectProblems(
                two,
                Map.of(
                        "/qaa/form/a~1b",
                        "A translation is text.",
                        "/qaa/tck-kind",
                        "A kind is form, components, chrome, journeys, pdf or texts."));
        JsonNode shapes = refuseCatalog("{\"not a locale\":{},\"qaa\":7,\"qab\":{\"components\":7},"
                + "\"qac\":{\"components\":{\"a\":7,\"constructor\":{}}},\"qad\":{\"form\":7}}");
        expectProblems(
                shapes,
                Map.of(
                        "/not a locale",
                        "A top-level key is not a locale code (a language and optional subtags).",
                        "/qaa",
                        "A locale holds an object of kinds.",
                        "/qab/components",
                        "A kind holds an object of owner ids.",
                        "/qac/components/a",
                        "An owner holds an object of property keys.",
                        "/qac/components/constructor",
                        "This name cannot be a key of a catalog.",
                        "/qad/form",
                        "A branch of the catalog is an object of keys."));
        refuseCatalog("{\"catalog\":{\"qaa\":{\"form\":{\"title\":\"x\"}}},\"other\":1}");
        String longKey = "A key is at most 190 characters.";
        refuseForm(
                nested(13),
                "/qaa/form" + "/k".repeat(13),
                "A catalog nests at most 12 levels below the form or an owner.");
        refuseForm(texts(0).put("k".repeat(191), "x"), "/qaa/form/" + "k".repeat(191), longKey);
        refuseForm(texts(0).put(EMOJI.repeat(96), "x"), "/qaa/form/" + EMOJI.repeat(96), longKey);
        refuseForm(
                texts(0).put("t", "x".repeat(16385)),
                "/qaa/form/t",
                "A translation is at most 16384 bytes of UTF-8 text.");
        ObjectNode many = TckFixtures.JSON.createObjectNode();
        many.putObject("qaa").set("form", texts(10001));
        Map<String, String> bodies = Map.of(
                "[]",
                "A catalog is an object of locale codes.",
                spoken(65).toString(),
                "A catalog holds at most 64 locales.",
                many.toString(),
                "A catalog holds at most 10000 texts.");
        for (Map.Entry<String, String> body : bodies.entrySet()) {
            JsonNode whole = refuseCatalog(body.getKey());
            assertThat(whole.path(0).path("message").asString()).isEqualTo(body.getValue());
            assertThat(whole.size()).as(whole.toString()).isEqualTo(1);
            assertThat(whole.path(0).has("field")).as(whole.toString()).isFalse();
        }
        assertThat(loadCatalog().header("ETag")).as("the stored catalogue").isEqualTo(before.header("ETag"));

        puttingBack(loaded -> {
            ObjectNode most = spoken(63);
            ObjectNode own = most.putObject("qaa");
            own.set("form", nested(12).put("k".repeat(190), "x".repeat(16384)).put(EMOJI.repeat(95), "x"));
            own.putObject("components").set("name", texts(10000 - 63 - 3));
            Reply saved = write("PUT", translationsOf(form()), most.toString(), Map.of());
            assertThat(saved.status()).as("a catalogue at its limits").isEqualTo(200);
            JsonNode stored = loadCatalog().json().path("catalog");
            assertThat(members(stored)).isEqualTo(members(most));
            assertThat(stored.path("qaa").path("form")).isEqualTo(own.path("form"));
        });
    }

    /** The errors are exactly these, each a field and its sentence. */
    private static void expectProblems(JsonNode errors, Map<String, String> sentences) {
        Map<String, String> found = new TreeMap<>();
        errors.forEach(error ->
                found.put(error.path("field").asString(), error.path("message").asString()));
        assertThat(errors.size()).as(errors.toString()).isEqualTo(sentences.size());
        assertThat(found).containsExactlyEntriesOf(new TreeMap<>(sentences));
    }

    private void refuseForm(ObjectNode texts, String field, String sentence) {
        ObjectNode catalog = TckFixtures.JSON.createObjectNode();
        catalog.putObject("qaa").set("form", texts);
        JsonNode errors = refuseCatalog(catalog.toString());
        assertThat(errors.size()).as(errors.toString()).isEqualTo(1);
        assertThat(errors.path(0).path("field").asString()).isEqualTo(field);
        assertThat(errors.path(0).path("message").asString()).isEqualTo(sentence);
    }

    /** One text below this many levels of objects. */
    private static ObjectNode nested(int levels) {
        ObjectNode tree = texts(0).put("t", "x");
        for (int level = 0; level < levels; level++) {
            ObjectNode above = texts(0);
            above.set("k", tree);
            tree = above;
        }
        return tree;
    }

    /** An object of this many texts. */
    private static ObjectNode texts(int count) {
        ObjectNode texts = TckFixtures.JSON.createObjectNode();
        for (int at = 0; at < count; at++) {
            texts.put("t" + at, "x");
        }
        return texts;
    }

    /** A catalogue of this many languages, each with one text. */
    private static ObjectNode spoken(int count) {
        ObjectNode catalog = TckFixtures.JSON.createObjectNode();
        languages(count)
                .forEach(code ->
                        catalog.putObject(code.asString()).putObject("form").put("t", "x"));
        return catalog;
    }

    private JsonNode refuseCatalog(String body) {
        Reply refused = write("PUT", translationsOf(form()), body, Map.of());
        String sent = body.substring(0, Math.min(100, body.length()));
        assertThat(refused.status()).as(sent + " " + refused).isEqualTo(422);
        assertThat(codes(refused)).as(sent).containsExactly("catalog.invalid");
        return refused.json().path("errors");
    }
}
