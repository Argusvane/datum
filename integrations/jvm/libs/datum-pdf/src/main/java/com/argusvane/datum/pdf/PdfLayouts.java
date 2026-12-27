package com.argusvane.datum.pdf;

import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * What a definition's {@code pdf} block declares of its layouts, read the same way wherever the service asks: which
 * ids it declares, which are templates, a layout's own {@code signature} block and the layout the program is
 * likeliest to print. Nothing here runs the program; a layout the definition does not declare reads as absent.
 */
final class PdfLayouts {

    private PdfLayouts() {}

    /** The layout the program is likeliest to print when none is asked for: the declared default, else the first. */
    static String guess(ObjectNode definition) {
        JsonNode pdf = definition.path("pdf");
        JsonNode chosen = pdf.get("defaultLayoutId");
        if (chosen != null && chosen.isString() && !chosen.stringValue().isEmpty()) {
            return chosen.stringValue();
        }
        for (JsonNode layout :
                pdf.path("layouts").isArray() ? pdf.path("layouts").values() : List.<JsonNode>of()) {
            JsonNode id = layout.get("id");
            if (id != null && id.isString() && !id.stringValue().isEmpty()) {
                return id.stringValue();
            }
        }
        return PdfService.DEFAULT_LAYOUT;
    }

    /**
     * A layout's own {@code signature} block, read where the program reads it: on the layout when the key is there,
     * whatever its value, else, for a generated layout, on its root's {@code configuration}, where the builder writes it.
     */
    static ObjectNode signature(ObjectNode definition, String layout) {
        JsonNode layouts = definition.path("pdf").path("layouts");
        for (JsonNode candidate : layouts.isArray() ? layouts.values() : List.<JsonNode>of()) {
            JsonNode id = candidate.get("id");
            if (id != null && id.isString() && id.stringValue().equals(layout)) {
                JsonNode signature = candidate.get("signature");
                if (signature == null && candidate.path("kind").asString("").equals("generated")) {
                    signature = candidate.path("root").path("configuration").get("signature");
                }
                return signature != null && signature.isObject() ? (ObjectNode) signature : null;
            }
        }
        return null;
    }

    /** Whether the definition declares a layout by this id. */
    static boolean declares(ObjectNode definition, String id) {
        JsonNode layouts = definition.path("pdf").path("layouts");
        for (JsonNode layout : layouts.isArray() ? layouts.values() : List.<JsonNode>of()) {
            JsonNode candidate = layout.get("id");
            if (candidate != null
                    && candidate.isString()
                    && candidate.stringValue().equals(id)) {
                return true;
            }
        }
        return false;
    }

    /** Whether the definition's layout by this id is a template layout ({@code kind: "template"}). */
    static boolean isTemplate(ObjectNode definition, String id) {
        JsonNode layouts = definition.path("pdf").path("layouts");
        for (JsonNode layout : layouts.isArray() ? layouts.values() : List.<JsonNode>of()) {
            JsonNode candidate = layout.get("id");
            if (candidate != null
                    && candidate.isString()
                    && candidate.stringValue().equals(id)) {
                return layout.path("kind").isString()
                        && layout.path("kind").stringValue().equals("template");
            }
        }
        return false;
    }
}
