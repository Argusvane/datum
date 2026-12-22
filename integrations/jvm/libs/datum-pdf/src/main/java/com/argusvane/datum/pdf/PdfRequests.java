package com.argusvane.datum.pdf;

import com.argusvane.datum.core.assets.HostBindings;
import com.argusvane.datum.sandbox.protocol.DefinitionDepth;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * How {@link PdfService} makes a request ready before it is run: the abi and the op stamped over whatever the
 * request said, the application's {@link PdfRequestCustomizer}s over the members the op lets them touch, then the
 * host's defaults (fonts, env, the caller's render options, the form's PDF theme). The order is the contract: a
 * customizer cannot change the abi or the op, and one that drops the fonts or the env still sends a valid request.
 * A submission's {@code document} request is assembled here from its definition and answers.
 */
final class PdfRequests {

    private static final DateTimeFormatter CREATED_AT =
            DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss'.000Z'").withZone(ZoneOffset.UTC);

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    private final PdfFonts fonts;
    private final PdfFonts.Pack defaultPack;
    private final List<PdfRequestCustomizer> customizers;
    private final HostBindings bindings;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    PdfRequests(
            PdfFonts fonts,
            PdfFonts.Pack defaultPack,
            List<PdfRequestCustomizer> customizers,
            HostBindings bindings,
            Clock clock) {
        this.fonts = fonts;
        this.defaultPack = defaultPack;
        this.customizers = customizers;
        this.bindings = bindings;
        this.clock = clock;
    }

    /** Sets the ABI and the op, over whatever the request said. */
    static void stamp(ObjectNode request, String op) {
        request.put("abi", PdfService.ABI);
        request.put("op", op);
    }

    /**
     * The {@code document} request for some answers (PDF ABI {@code document} op).
     *
     * @throws PdfException {@code layout.notFound} when the layout is not the definition's
     */
    ObjectNode submissionRequest(
            ObjectNode definition, ObjectNode values, String locale, String layoutId, PdfOptions options) {
        // The answers are held to the depth the submission routes hold a submitted document to: no dry run read
        // them, and an application may hand its own to renderSubmission, fillSubmission or signSubmission.
        DefinitionDepth.assertDocumentDepth(values, "values");
        JsonNode root = definition.get("root");
        if (root == null || !root.isObject()) {
            throw new PdfException(
                    "definition.invalid", 422, "The definition has no root component to print.", null, null, null);
        }
        ObjectNode request = NODES.objectNode();
        request.set("form", root.deepCopy());
        if (definition.path("pdf").isObject()) {
            request.set("pdf", definition.get("pdf").deepCopy());
        }
        request.set("values", values == null ? NODES.objectNode() : values.deepCopy());
        request.put("locale", locale == null || locale.isBlank() ? "en" : locale);
        // DEFAULT_LAYOUT names no layout unless the form has one by that id: the program then chooses, by the
        // layouts' conditions and the default, on a form with layouts as on one without (where it derives one).
        boolean chosen = layoutId == null
                || layoutId.isEmpty()
                || (layoutId.equals(PdfService.DEFAULT_LAYOUT) && !PdfLayouts.declares(definition, layoutId));
        if (!chosen) {
            if (!PdfLayouts.declares(definition, layoutId)) {
                throw PdfException.layoutNotFound();
            }
            request.put("layoutId", layoutId);
        }
        // The definition's own map goes with its root, beside the host catalog: the program resolves a
        // text from the catalog first, then the map, as the browser does.
        JsonNode formTranslations = definition.get("translations");
        if (formTranslations != null && formTranslations.isObject() && !formTranslations.isEmpty()) {
            request.set("formTranslations", formTranslations.deepCopy());
        }
        // The engine type each plugin or design-system type is printed as.
        JsonNode kinds = definition.get("kinds");
        if (kinds != null && kinds.isObject() && !kinds.isEmpty()) {
            request.set("kinds", kinds.deepCopy());
        }
        if (options.translations() != null
                && options.translations().isObject()
                && !options.translations().isEmpty()) {
            request.set("translations", options.translations().deepCopy());
        }
        if (options.optionSnapshot() != null && !options.optionSnapshot().isEmpty()) {
            request.set("optionSnapshot", options.optionSnapshot().deepCopy());
        }
        // The server's host context, the one the answers were judged under, so a layout's condition and a
        // field's visibility that read host. print as the verdict saw them. Set before the customizers, which may
        // adjust it.
        if (options.hostContext() != null) {
            request.set("hostContext", options.hostContext().deepCopy());
        }
        ObjectNode env = request.putObject("env");
        env.put("createdAt", CREATED_AT.format(options.createdAt() != null ? options.createdAt() : clock.instant()));
        env.put(
                "documentId",
                options.documentId() != null && !options.documentId().isEmpty() ? options.documentId() : randomId());
        env.put("producer", PdfService.PRODUCER);
        return request;
    }

    /** A {@code document} request made ready: abi and op, the customizers, then the host's defaults. */
    ObjectNode prepareDocument(ObjectNode request, PdfOptions options) {
        ObjectNode copy = Objects.requireNonNull(request, "request").deepCopy();
        if (!copy.path("fonts").isArray()) {
            copy.set("fonts", fontsFor(options));
        }
        if (!copy.path("env").isObject()) {
            copy.set("env", defaultEnv(options));
        }
        mergeOptions(copy, options);
        foldTheme(copy, options);
        stamp(copy, "document");
        customize(copy, "document", options);
        defaults(copy, "document", options);
        return copy;
    }

    /**
     * The host rung of the PDF ladder: the theme object of the form's binding's PDF theme, when the request names no
     * theme of its own. Nothing is written into the layout, and a request that carries a theme keeps it.
     */
    void foldTheme(ObjectNode request, PdfOptions options) {
        if (bindings == null || options.formKey() == null || request.has("theme")) {
            return;
        }
        JsonNode theme = bindings.pdfTheme(options.formKey());
        if (theme != null) {
            request.set("theme", theme.deepCopy());
        }
    }

    /** The id of the PDF theme a form's binding suggests, or null. */
    String pdfThemeId(String formKey) {
        return bindings == null ? null : bindings.pdfThemeId(formKey);
    }

    /** The customizers, in order, over the members the op lets them touch; abi and op are set again after. */
    void customize(ObjectNode request, String op, PdfOptions options) {
        if (customizers.isEmpty() || !PdfRequestDraft.customizable(op)) {
            return;
        }
        for (PdfRequestCustomizer customizer : customizers) {
            PdfRequestDraft draft = new PdfRequestDraft(op, options.formKey(), request);
            customizer.customize(draft);
            draft.applyTo(request);
        }
        stamp(request, op);
    }

    /**
     * What the renderer adds when the request has none (fonts and env, only when it has none),
     * after the customizers, so a customizer that drops them still sends a valid request.
     */
    void defaults(ObjectNode request, String op, PdfOptions options) {
        Set<String> members = PdfRequestDraft.MEMBERS.getOrDefault(op, Set.of());
        if (members.contains("fonts") && !request.path("fonts").isArray()) {
            request.set("fonts", fontsFor(options));
        }
        if (members.contains("env") && !request.path("env").isObject()) {
            request.set("env", defaultEnv(options));
        }
    }

    /** {@code options}: the request's own, with the caller's compact, tagged and pdfa over them. */
    static void mergeOptions(ObjectNode request, PdfOptions options) {
        if (!options.hasRenderOptions()) {
            return;
        }
        ObjectNode merged =
                request.path("options").isObject() ? (ObjectNode) request.get("options") : request.putObject("options");
        if (options.compact() != null) {
            merged.put("compact", options.compact());
        }
        if (options.tagged() != null) {
            merged.put("tagged", options.tagged());
        }
        if (options.pdfa() != null) {
            merged.set("pdfa", options.pdfa().deepCopy());
        }
    }

    /** The default env: now, at whole seconds with ".000", and 16 random bytes in hex as the document id. */
    ObjectNode defaultEnv(PdfOptions options) {
        ObjectNode env = NODES.objectNode();
        env.put("createdAt", CREATED_AT.format(options.createdAt() != null ? options.createdAt() : clock.instant()));
        env.put(
                "documentId",
                options.documentId() != null && !options.documentId().isEmpty() ? options.documentId() : randomId());
        return env;
    }

    /** The font files of the caller's pack, else of the host's ({@code datum.pdf.fonts}). */
    ArrayNode fontsFor(PdfOptions options) {
        return fonts.pack(options.fonts() != null ? options.fonts() : defaultPack);
    }

    private String randomId() {
        byte[] bytes = new byte[16];
        random.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }
}
