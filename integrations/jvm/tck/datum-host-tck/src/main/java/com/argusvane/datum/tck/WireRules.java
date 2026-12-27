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
 *   <li>any 5xx but a read-only repository's 501 {@code forms.readOnly} and a typed 503 (a Datum error body whose code
 *       is one of {@link #TYPED_503_CODES}) is a failure;</li>
 *   <li>on a JSON route (under the API or WebAuthn path; a PDF route and the certificate route answer a file when they succeed) the body is JSON,
 *       except the empty 204 and 304, the 404, 405 and 413 a router or proxy may answer in its own format, and the 401
 *       and 403 of the application's own security;</li>
 *   <li>a Datum error (4xx or 5xx with an {@code errors} list) names at least one error, each entry holds {@code field},
 *       {@code code} and {@code message} only, as text that is not blank, and it is {@code Cache-Control: no-store}; so
 *       is the success of a write under the API or WebAuthn path;</li>
 *   <li>an entry whose status and code have a sentence ({@link #HOST_MESSAGES}) carries exactly that one as its
 *       {@code message}.</li>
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

    /**
     * The one sentence an entry carries for its status and code, the same on every host: the table of site/docs/codes.md
     * ("What a host says with a code") and the Node kit's {@code HOST_MESSAGES}. {@code 403 access.denied} is not here:
     * an application's own security or hook may word that one.
     */
    static final Map<String, String> HOST_MESSAGES = Map.ofEntries(
            Map.entry("400 layout.notTemplate", "The layout to fill is not a template layout."),
            Map.entry("400 pdf.notAPdf", "The file is not a PDF."),
            Map.entry("400 pdf.unreadable", "The PDF cannot be read for verification."),
            Map.entry("404 form.notFound", "There is no such form."),
            Map.entry("404 layout.notFound", "The form has no such PDF layout."),
            Map.entry("404 data_source.notFound", "There is no such data source."),
            Map.entry("404 certificate.notFound", "This server has no PDF signing certificate."),
            Map.entry("404 signing.off", "This form is not signed."),
            Map.entry("404 passkey.notFound", "There is no such passkey."),
            Map.entry(
                    "409 form.exists",
                    "A form with this id exists already: open it to change it, or give this one another id."),
            Map.entry("413 bad_document", "The body is larger than the limit."),
            Map.entry("415 unsupported_media_type", "The Content-Type is not supported."),
            Map.entry("429 flood", "Too many requests. Try again later."),
            Map.entry("503 server.busy", "The site is busy checking other submissions. Try again in a moment."),
            Map.entry("503 server.unavailable", "Submissions cannot be checked right now. Try again later."),
            Map.entry("503 validator_unavailable", "Submissions cannot be checked right now. Try again later."),
            Map.entry("503 data_source.unavailable", "The data source is not available right now."),
            Map.entry("503 signing.not_set_up", "Passkeys are not set up on this site."),
            Map.entry("503 wasm.execution_error", "The form could not be processed: the run did not finish."),
            Map.entry("503 outcome_too_large", "The form could not be processed: its result is too large."),
            Map.entry("503 definition.tooDeep", "The form could not be processed: it is nested too deep."));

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
            boolean readOnly = reply.status() == 501 && code.equals("forms.readOnly");
            if (!readOnly && (reply.status() != 503 || !TYPED_503_CODES.contains(code))) {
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
            problems.addAll(errorListProblems(reply.status(), errors));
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

    private static List<String> errorListProblems(int status, JsonNode errors) {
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
            String named = status + " " + entry.path("code").asString("");
            String sentence = HOST_MESSAGES.get(named);
            if (sentence != null && !sentence.equals(entry.path("message").asString(""))) {
                problems.add(at + ".message is " + entry.get("message") + ", not \"" + sentence
                        + "\", what every host says with " + named);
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
