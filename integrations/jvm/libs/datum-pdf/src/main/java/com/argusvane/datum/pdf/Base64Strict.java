package com.argusvane.datum.pdf;

import java.util.Base64;
import tools.jackson.databind.JsonNode;

/** Base64 of a JSON string by the JDK's basic decoder (the standard alphabet, no line breaks): null for anything else. */
final class Base64Strict {

    private Base64Strict() {}

    static byte[] decode(JsonNode node) {
        return node != null && node.isString() ? decode(node.stringValue()) : null;
    }

    static byte[] decode(String text) {
        if (text == null) {
            return null;
        }
        try {
            return Base64.getDecoder().decode(text);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
