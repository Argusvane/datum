package com.argusvane.datum.ui.builder;

import com.argusvane.datum.forms.translation.TranslationCatalog;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The builder's LocaleChanges since the page's baseline: which locales were removed and which were renamed, sent
 * with a save in the {@code X-Datum-Locale-Changes} header as JSON {@code {removed: string[], renamed: [{from, to}]}}.
 * The save moves the host catalog's top-level locale keys with them, so a renamed language keeps its translations (the header of endpoint catalog
 * {@code saveForm}; BLD-06 sends hostile values of it).
 *
 * @param removed the locale codes the author removed
 * @param renamed the moves, {@code from} to {@code to}
 */
public record LocaleChanges(List<String> removed, List<Rename> renamed) {

    /** The request header the builder sends them in. */
    public static final String HEADER = "X-Datum-Locale-Changes";

    /** The longest header read, in bytes of UTF-8. */
    static final int MAX_BYTES = 8192;

    /** The deepest nesting the header may carry; Datum's limit for this header (deeper is not valid). */
    static final int MAX_DEPTH = 16;

    /** The most locales one header may name: a catalog holds no more. */
    static final int MAX_CHANGES = TranslationCatalog.MAX_LOCALES;

    /** The header's reader: one JSON value and nothing after it. The nesting limit is a stream constraint. */
    private static final JsonMapper JSON = JsonMapper.builder(JsonFactory.builder()
                    .streamReadConstraints(StreamReadConstraints.builder()
                            .maxNestingDepth(MAX_DEPTH)
                            .build())
                    .build())
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    /** One rename. */
    public record Rename(String from, String to) {}

    public LocaleChanges {
        removed = List.copyOf(removed);
        renamed = List.copyOf(renamed);
    }

    /** No change at all. */
    public static LocaleChanges none() {
        return new LocaleChanges(List.of(), List.of());
    }

    /** Whether the catalog has anything to move: the changes are applied only then. */
    public boolean isEmpty() {
        return removed.isEmpty() && renamed.isEmpty();
    }

    /**
     * Reads the header: absent or blank is no change; anything else is a JSON object {@code {removed?: [code, ...],
     * renamed?: [{from, to}, ...]}} whose other members are ignored. It is not valid (empty) when it is over
     * {@link #MAX_BYTES}, nested deeper than {@link #MAX_DEPTH}, or of another shape (a {@code null} list included), when
     * a code is not a locale code, and when the changes contradict themselves: a code named twice among the removed and
     * the renamed-from, a rename onto itself, two renames onto one code, or more than {@link #MAX_CHANGES} changes.
     *
     * @return the changes, {@link #none()} for a blank header, or empty when the header is not valid
     */
    public static Optional<LocaleChanges> read(String header) {
        if (header == null || header.isBlank()) {
            return Optional.of(none());
        }
        if (header.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            return Optional.empty();
        }
        JsonNode sent;
        try {
            sent = JSON.readTree(header);
        } catch (JacksonException e) {
            return Optional.empty();
        }
        if (!sent.isObject() || !isListOrAbsent(sent.get("removed")) || !isListOrAbsent(sent.get("renamed"))) {
            return Optional.empty();
        }
        Set<String> sources = new HashSet<>();
        Set<String> targets = new HashSet<>();
        List<String> removed = new ArrayList<>();
        for (JsonNode one : sent.path("removed")) {
            String code = localeOf(one);
            if (code == null || !sources.add(code)) {
                return Optional.empty();
            }
            removed.add(code);
        }
        List<Rename> renamed = new ArrayList<>();
        for (JsonNode one : sent.path("renamed")) {
            String from = localeOf(one.get("from"));
            String to = localeOf(one.get("to"));
            if (from == null || to == null || from.equals(to) || !sources.add(from) || !targets.add(to)) {
                return Optional.empty();
            }
            renamed.add(new Rename(from, to));
        }
        if (removed.size() + renamed.size() > MAX_CHANGES) {
            return Optional.empty();
        }
        return Optional.of(new LocaleChanges(removed, renamed));
    }

    private static boolean isListOrAbsent(JsonNode node) {
        return node == null || node.isArray();
    }

    private static String localeOf(JsonNode node) {
        return node != null && node.isString() && TranslationCatalog.isLocale(node.stringValue())
                ? node.stringValue()
                : null;
    }

    /**
     * The catalog with these changes applied (the catalog's top-level keys are the locales). The removed
     * locales go first; then each renamed locale's tree moves to its new code. A move onto a locale the catalog already
     * holds merges the two, the moved text winning; every renamed-from key is taken out, and the result is normalized.
     */
    public ObjectNode applyTo(ObjectNode catalog) {
        ObjectNode out = TranslationCatalog.dropLocales(catalog, Set.copyOf(removed));
        Map<String, ObjectNode> moved = new LinkedHashMap<>();
        for (Rename move : renamed) {
            JsonNode tree = out.get(move.from());
            if (tree != null && tree.isObject()) {
                ObjectNode earlier = moved.get(move.to());
                moved.put(
                        move.to(),
                        earlier == null
                                ? (ObjectNode) tree
                                : TranslationCatalog.mergeTrees(earlier, (ObjectNode) tree));
            }
        }
        if (moved.isEmpty()) {
            return TranslationCatalog.normalize(out);
        }
        for (Rename move : renamed) {
            out.remove(move.from());
        }
        moved.forEach((to, tree) -> {
            JsonNode existing = out.get(to);
            out.set(
                    to,
                    existing != null && existing.isObject()
                            ? TranslationCatalog.mergeTrees((ObjectNode) existing, tree)
                            : tree);
        });
        return TranslationCatalog.normalize(out);
    }
}
