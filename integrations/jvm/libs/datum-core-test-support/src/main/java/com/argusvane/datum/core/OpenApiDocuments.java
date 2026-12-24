package com.argusvane.datum.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import tools.jackson.databind.JsonNode;

/**
 * Compares the OpenAPI documents a binding publishes on Spring MVC and on WebFlux (datum-core-test-support, never
 * published). springdoc also reads a Spring MVC method's signature (its {@code @PathVariable}, {@code @RequestParam}
 * and return type) and has nothing of the kind on WebFlux, so whatever a description leaves to the signature is
 * missing from the WebFlux document.
 */
public final class OpenApiDocuments {

    private OpenApiDocuments() {}

    /**
     * What the two documents say differently, one line per place. Two things may differ: {@code servers} (the address the
     * test asked), and {@code required: false}, the default, which springdoc writes for Spring MVC only.
     */
    public static List<String> differences(JsonNode mvc, JsonNode webflux) {
        List<String> found = new ArrayList<>();
        if (mvc.path("paths").isEmpty() || webflux.path("paths").isEmpty()) {
            found.add("a document without paths: there is nothing to compare");
        }
        Map<String, String> onMvc = values(mvc);
        Map<String, String> onWebFlux = values(webflux);
        Map<String, String> all = new TreeMap<>(onMvc);
        all.putAll(onWebFlux);
        for (String at : all.keySet()) {
            String left = onMvc.getOrDefault(at, "nothing");
            String right = onWebFlux.getOrDefault(at, "nothing");
            if (!left.equals(right)) {
                found.add(at + ": mvc has " + left + ", webflux has " + right);
            }
        }
        return found;
    }

    private static Map<String, String> values(JsonNode document) {
        Map<String, String> values = new TreeMap<>();
        document.properties().forEach(member -> {
            if (!member.getKey().equals("servers")) {
                collect("/" + member.getKey(), member.getValue(), values);
            }
        });
        return values;
    }

    private static void collect(String at, JsonNode node, Map<String, String> values) {
        if (node.isEmpty() || node.isValueNode()) {
            if (!(at.endsWith("/required") && node.isBoolean() && !node.booleanValue())) {
                values.put(at, node.toString());
            }
        } else if (node.isArray()) {
            for (int i = 0; i < node.size(); i++) {
                collect(at + "/" + i, node.get(i), values);
            }
        } else {
            node.properties().forEach(member -> collect(at + "/" + member.getKey(), member.getValue(), values));
        }
    }
}
