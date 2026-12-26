package com.argusvane.datum.ui.builder;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/** The locale-changes header, read strictly, and applied to a catalog. */
class LocaleChangesTest {

    @Test
    void aBlankHeaderIsNoChange() {
        assertThat(LocaleChanges.read(null)).contains(LocaleChanges.none());
        assertThat(LocaleChanges.read("  ")).contains(LocaleChanges.none());
    }

    @Test
    void theChangesAreRead() {
        LocaleChanges changes = LocaleChanges.read(
                        "{\"removed\":[\"de\"],\"renamed\":[{\"from\":\"fr\",\"to\":\"fr-CA\"}]}")
                .orElseThrow();
        assertThat(changes.removed()).containsExactly("de");
        assertThat(changes.renamed()).containsExactly(new LocaleChanges.Rename("fr", "fr-CA"));
    }

    @Test
    void aMissingListIsEmptyAndAnotherMemberIsIgnored() {
        assertThat(LocaleChanges.read("{}").orElseThrow().isEmpty()).isTrue();
        assertThat(LocaleChanges.read("{\"removed\":[\"de\"],\"extra\":1}")
                        .orElseThrow()
                        .removed())
                .containsExactly("de");
    }

    @Test
    void whatIsNotValidIsRefused() {
        for (String header : List.of(
                "{",
                "1",
                "true",
                "null",
                "[\"de\"]",
                "{\"removed\":\"de\"}",
                "{\"removed\":[1]}",
                "{\"removed\":[true]}",
                "{\"removed\":[1.5]}",
                "{\"renamed\":[{\"from\":true,\"to\":\"fr\"}]}",
                "{\"removed\":[null]}",
                "{\"removed\":[\"not a locale\"]}",
                "{\"renamed\":[{\"from\":\"fr\",\"to\":3}]}",
                "{\"renamed\":[{\"from\":\"fr\"}]}",
                "{\"renamed\":\"fr\"}",
                "{\"removed\":null}",
                "{\"renamed\":null}",
                "{\"removed\":[\"fr\",\"fr\"]}",
                "{\"removed\":[\"fr\"],\"renamed\":[{\"from\":\"fr\",\"to\":\"de\"}]}",
                "{\"renamed\":[{\"from\":\"fr\",\"to\":\"fr\"}]}",
                "{\"renamed\":[{\"from\":\"fr\",\"to\":\"de\"},{\"from\":\"en\",\"to\":\"de\"}]}",
                "{} {}",
                "{\"x\":1,\"x\":2}",
                "{\"x\":1e999}",
                "{\"x\":\"\\ud800\"}",
                "{\"removed\":" + "[".repeat(16) + "]".repeat(16) + "}")) {
            assertThat(LocaleChanges.read(header)).as(header).isEmpty();
        }
    }

    @Test
    void aHeaderOverTheLimitsIsRefused() {
        String padded = "{\"removed\":[\"de\"],\"pad\":\"%s\"}";
        int room = LocaleChanges.MAX_BYTES - padded.formatted("").length();
        assertThat(LocaleChanges.read(padded.formatted("x".repeat(room)))).isPresent();
        assertThat(LocaleChanges.read(padded.formatted("x".repeat(room + 1)))).isEmpty();
        assertThat(LocaleChanges.read(padded.formatted("é".repeat(room / 2 + 1))))
                .as("bytes, not characters")
                .isEmpty();

        assertThat(LocaleChanges.read("{\"x\":" + "[".repeat(15) + "1" + "]".repeat(15) + "}"))
                .as("16 levels")
                .isPresent();

        assertThat(LocaleChanges.read(removing(LocaleChanges.MAX_CHANGES))).isPresent();
        assertThat(LocaleChanges.read(removing(LocaleChanges.MAX_CHANGES + 1))).isEmpty();
    }

    private static String removing(int count) {
        return IntStream.range(0, count)
                .mapToObj(at -> "\"xx-" + at + "\"")
                .collect(Collectors.joining(",", "{\"removed\":[", "]}"));
    }

    @Test
    void aSwapOfTwoCodesIsTwoRenames() {
        assertThat(LocaleChanges.read("{\"renamed\":[{\"from\":\"fr\",\"to\":\"en\"},{\"from\":\"en\",\"to\":\"fr\"}]}")
                        .orElseThrow()
                        .renamed())
                .hasSize(2);
    }

    @Test
    void removedGoFirstThenRenamesMoveWithTheMovedTextWinning() {
        // The catalog's top-level keys are the locales; a move onto a locale that exists merges, moved text winning.
        ObjectNode catalog = BuilderApiTest.cat("""
            {"en": {"form": {"title": "A"}},
             "fr": {"form": {"title": "A-fr", "description": "D-fr"}},
             "fr-CA": {"form": {"title": "old", "messages": {"required": "kept"}}},
             "de": {"form": {"title": "A-de"}}}
            """);
        LocaleChanges changes = new LocaleChanges(List.of("de"), List.of(new LocaleChanges.Rename("fr", "fr-CA")));
        assertThat(changes.applyTo(catalog)).isEqualTo(BuilderApiTest.cat("""
            {"en": {"form": {"title": "A"}},
             "fr-CA": {"form": {"title": "A-fr", "description": "D-fr", "messages": {"required": "kept"}}}}
            """));
    }

    @Test
    void aRenameChainReadsTheCatalogAsItWas() {
        ObjectNode catalog = BuilderApiTest.cat(
                "{\"aa\": {\"form\": {\"title\": \"from a\"}}, \"bb\": {\"form\": {\"title\": \"from b\"}}}");
        LocaleChanges changes = new LocaleChanges(
                List.of(), List.of(new LocaleChanges.Rename("aa", "bb"), new LocaleChanges.Rename("bb", "cc")));
        assertThat(changes.applyTo(catalog))
                .isEqualTo(BuilderApiTest.cat(
                        "{\"bb\": {\"form\": {\"title\": \"from a\"}}, \"cc\": {\"form\": {\"title\": \"from b\"}}}"));
    }
}
