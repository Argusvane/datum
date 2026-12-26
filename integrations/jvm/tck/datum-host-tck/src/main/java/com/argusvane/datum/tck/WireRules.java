package com.argusvane.datum.tck;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import tools.jackson.databind.JsonNode;

/**
 * The rules every reply meets before a contract sees it, the Node kit's {@code wireProblems}
 * (packages/conformance-suite, {@code src/host-check/http.ts}) rule for rule:
 *
 * <ul>
 *   <li>any 5xx but a typed 503 (a Datum error body whose code is one of {@link #TYPED_503_CODES}) is a failure;</li>
 *   <li>on a JSON route (under the API or WebAuthn path; a PDF route and the certificate route answer a file when they succeed) the body is JSON,
 *       except the empty 204 and 304, the 404, 405 and 413 a router or proxy may answer in its own format, and the 401
 *       and 403 of the application's own security;</li>
 *   <li>a Datum error (4xx or 5xx with an {@code errors} list) names at least one error, each entry holds {@code field},
 *       {@code code} and {@code message} only, as text that is not blank, and it is {@code Cache-Control: no-store}; so
 *       is the success of a write under the API or WebAuthn path.</li>
 * </ul>
 */
final class WireRules {

    /** The codes a typed 503 may carry, the Node kit's list. */
    static final Set<String> TYPED_503_CODES = Set.of(
            "server.unavailable",
            "server.busy",
            "validator_unavailable",
            "pdf_unavailable",
            "keys_unavailable",
            "signing.not_set_up",
            "data_source.unavailable",
            "timestamp.unavailable",
            "timestamp.key",
            "wasm.execution_error",
            "outcome_too_large",
            "definition.tooDeep");

    private static final Set<Integer> NON_JSON_TOLERATED = Set.of(401, 403, 404, 405, 413);

    private static final Set<String> ERROR_MEMBERS = Set.of("field", "code", "message");

    static final Set<String> WRITES = Set.of("POST", "PUT", "PATCH", "DELETE");

    private WireRules() {}

    /** What {@code reply} breaks, or an empty list. */
    static List<String> problems(HostTarget target, String method, URI uri, Reply reply) {
        List<String> problems = new ArrayList<>();
        JsonNode body = json(reply);
        JsonNode errors = body == null ? null : body.get("errors");
        if (reply.status() >= 500) {
            String code =
                    body == null ? "" : body.path("errors").path(0).path("code").asString();
            if (reply.status() != 503 || !TYPED_503_CODES.contains(code)) {
                problems.add("a server error that is not a typed 503");
            }
        }
        String base = URI.create(target.baseUrl()).getRawPath();
        String path = uri.getRawPath();
        String api = base + target.apiPath();
        boolean datumRoute = under(path, api) || under(path, base + target.webAuthnPath());
        boolean file = (under(path, api + "/pdf") || path.equals(api + "/server/certificate")) && reply.status() < 400;
        boolean emptyOk = (reply.status() == 204 || reply.status() == 304) && reply.body().length == 0;
        if (datumRoute
                && !file
                && !emptyOk
                && !method.equalsIgnoreCase("HEAD")
                && !NON_JSON_TOLERATED.contains(reply.status())
                && body == null) {
            problems.add("the body is not JSON");
        }
        boolean refused = reply.status() >= 400 && errors != null && errors.isArray();
        if (refused) {
            problems.addAll(errorListProblems(errors));
        }
        boolean written = datumRoute && reply.status() < 300 && WRITES.contains(method.toUpperCase(Locale.ROOT));
        if ((written || refused) && !directives(reply).contains("no-store")) {
            problems.add((written ? "a write's reply" : "an error") + " is not Cache-Control: no-store");
        }
        return problems;
    }

    /** The {@code Cache-Control} directives of a reply, lower case, in order. */
    static List<String> directives(Reply reply) {
        List<String> out = new ArrayList<>();
        for (String part : reply.header("Cache-Control").orElse("").split(",")) {
            if (!part.isBlank()) {
                out.add(part.strip().toLowerCase(Locale.ROOT));
            }
        }
        return out;
    }

    private static List<String> errorListProblems(JsonNode errors) {
        if (errors.isEmpty()) {
            return List.of("the errors list is empty");
        }
        List<String> problems = new ArrayList<>();
        int index = 0;
        for (JsonNode entry : errors) {
            String at = "errors[" + index++ + "]";
            if (!entry.has("code")) {
                problems.add(at + " has no code");
                continue;
            }
            for (Map.Entry<String, JsonNode> member : entry.properties()) {
                if (!ERROR_MEMBERS.contains(member.getKey())) {
                    problems.add(at + " has the member " + member.getKey());
                } else if (!member.getValue().isString()
                        || member.getValue().asString().isBlank()) {
                    problems.add(at + "." + member.getKey() + " is " + member.getValue()
                            + ", not text (it is left out when there is none)");
                }
            }
        }
        return problems;
    }

    private static boolean under(String path, String prefix) {
        return !prefix.isEmpty() && (path.equals(prefix) || path.startsWith(prefix + "/"));
    }

    private static JsonNode json(Reply reply) {
        try {
            return reply.body().length == 0 ? null : TckFixtures.JSON.readTree(reply.body());
        } catch (RuntimeException e) {
            return null;
        }
    }
}
