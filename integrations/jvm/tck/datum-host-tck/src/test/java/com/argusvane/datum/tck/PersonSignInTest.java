package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The inspect, dry-run, conventions and host-context contracts, and the hardening contract's dry run, send the person's
 * headers where the target has them, and none where it has not, as the Node kit does (its runner.test.ts,
 * host-context.test.ts and hardening-runtime-down.test.ts). The host here is a JDK server that answers the routes as a
 * Datum host does, and those of {@link #strict} with 401 to whoever is not signed in.
 */
class PersonSignInTest {

    private static final String PERSON = "Bearer ada";
    private static final int TESTS = 16;
    private static final String DRY_RUN = "/api/submissions/test";
    private static final Set<String> EVERY_ROUTE =
            Set.of("/api/inspect", "/api/submissions", "/api/submissions/validate", DRY_RUN);

    private record Seen(String method, String path, String person, String csrf) {}

    private final List<Seen> seen = new CopyOnWriteArrayList<>();
    /** The routes that ask for a sign-in. */
    private Set<String> strict = Set.of();

    private HttpServer server;

    @BeforeEach
    void host() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", this::answer);
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private void answer(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        String person = exchange.getRequestHeaders().getFirst("Authorization");
        byte[] body = exchange.getRequestBody().readAllBytes();
        String path = exchange.getRequestURI().getPath();
        seen.add(new Seen(method, path, person, exchange.getRequestHeaders().getFirst("X-XSRF-TOKEN")));
        if (method.equals("GET")) {
            // Each persona's own token.
            exchange.getResponseHeaders()
                    .add("Set-Cookie", "XSRF-TOKEN=" + (person == null ? "visitor" : "person") + "; Path=/");
            reply(exchange, 200, "{}");
        } else if (strict.contains(path) && !PERSON.equals(person)) {
            exchange.getResponseHeaders().add("WWW-Authenticate", "Bearer");
            refuse(exchange, 401, "unauthorized");
        } else if (!String.valueOf(exchange.getRequestHeaders().getFirst("Content-Type"))
                .toLowerCase(java.util.Locale.ROOT)
                .matches("application/json(; charset=\"utf-8\"; foo=bar)?")) {
            refuse(exchange, 415, "unsupported_media_type");
        } else if (body.length > 1024 * 1024) {
            refuse(exchange, 413, "bad_document");
        } else {
            JsonNode asked = read(body);
            if (asked == null) {
                refuse(exchange, 400, "bad_document");
            } else if (path.equals("/api/inspect")) {
                inspect(exchange, asked);
            } else if (submission(asked).path("name").asString("").equals(TckFixtures.LOOP)) {
                refuse(exchange, 503, "wasm.execution_error");
            } else if (asked.at("/document/versionContext/form/id")
                    .asString("")
                    .equals(TckFixtures.HOST_CONTEXT_FORM)) {
                hostContext(exchange, path, asked);
            } else if (path.equals("/api/submissions")) {
                accepted(exchange, asked);
            } else {
                dryRun(exchange, asked);
            }
        }
    }

    /** The body's object, or null. The contract marks each body with one fault in it, so none of them has to be found here. */
    private static JsonNode read(byte[] body) {
        try {
            JsonNode json = TckFixtures.JSON.readTree(body);
            boolean marked = new String(body, StandardCharsets.UTF_8).contains(ConventionsContract.ECHO);
            return json.isObject() && !marked ? json : null;
        } catch (JacksonException e) {
            return null;
        }
    }

    private static JsonNode submission(JsonNode asked) {
        return asked.at("/document/submission/values");
    }

    private static void accepted(HttpExchange exchange, JsonNode asked) throws IOException {
        ObjectNode receipt = TckFixtures.JSON.createObjectNode();
        receipt.put("status", "accepted").put("id", "r1");
        receipt.put("digest", sha256(TckFixtures.canonicalJson(asked.path("document"))));
        reply(exchange, 200, receipt.toString());
    }

    /** The host context fixture, judged under the role the test header gives, whoever is signed in. */
    private static void hostContext(HttpExchange exchange, String path, JsonNode asked) throws IOException {
        String role = exchange.getRequestHeaders().getFirst(TckFixtures.TEST_ROLE_HEADER);
        String errors = "admin".equals(role) ? "[{\"field\":\"admin_note\",\"code\":\"required\"}]" : "[]";
        if (path.equals("/api/submissions/validate")) {
            reply(exchange, 200, "{\"accepted\":" + errors.equals("[]") + ",\"errors\":" + errors + "}");
        } else if (!errors.equals("[]")) {
            reply(exchange, 422, "{\"errors\":" + errors + "}");
        } else if (path.equals(DRY_RUN)) {
            ObjectNode report = TckFixtures.JSON.createObjectNode().put("outcome", "accepted");
            report.putObject("values").set("name", submission(asked).path("name"));
            ArrayNode skipped = report.putArray("visibilitySkipped");
            if (role == null) {
                skipped.add("admin_note");
            }
            reply(exchange, 200, report.toString());
        } else {
            accepted(exchange, asked);
        }
    }

    private static void inspect(HttpExchange exchange, JsonNode asked) throws IOException {
        String op = asked.path("op").asString("");
        JsonNode definition = asked.path("definition");
        JsonNode form = asked.path("form");
        if (!List.of("public", "check", "inspect", "test").contains(op)
                || !asked.path("op").isString()
                || asked.size() != 2
                || !(definition.isObject() || form.isString())) {
            refuse(exchange, 400, "bad_document");
        } else if (form.isString() && !form.asString().equals(TckFixtures.FORM)) {
            refuse(exchange, 404, "form.notFound");
        } else if (definition.toString().contains("\"c39\"")) {
            refuse(exchange, 422, "definition.tooDeep");
        } else if (definition.isObject() && definition.isEmpty()) {
            reply(exchange, 200, "{\"ok\":false,\"error\":{\"code\":\"invalid_request\"}}");
        } else {
            reply(exchange, 200, "{\"ok\":true,\"op\":\"" + op + "\",\"rules\":[{\"run\":\"server-secret\"}]}");
        }
    }

    private static void dryRun(HttpExchange exchange, JsonNode asked) throws IOException {
        JsonNode document = asked.path("document");
        JsonNode form = document.path("versionContext").path("form");
        if (asked.size() != 1 || !document.isObject()) {
            refuse(exchange, 400, "bad_document");
        } else if (document.has("signatures")) {
            refuse(exchange, 503, "signing.not_set_up");
        } else if (!form.has("version")) {
            refuse(exchange, 400, "bad_document");
        } else if (!form.path("id").asString("").equals(TckFixtures.FORM)) {
            refuse(exchange, 404, "form.notFound");
        } else if (!form.path("version").asString("").equals(TckFixtures.VERSION)) {
            refuse(exchange, 409, "form.outdated");
        } else {
            reply(exchange, 200, report(document).toString());
        }
    }

    private static ObjectNode report(JsonNode document) {
        JsonNode sent = document.path("submission").path("values");
        boolean journey = document.path("submission").has("journey");
        boolean refused = journey || sent.path("name").asString("").isEmpty();
        ObjectNode report = TckFixtures.JSON.createObjectNode();
        report.put("outcome", refused ? "rejected" : "accepted");
        report.put("stage", journey ? "journey" : refused ? "sandbox" : null);
        ArrayNode errors = report.putArray("errors");
        if (refused) {
            errors.addObject()
                    .put("field", journey ? null : "name")
                    .put("code", journey ? "journey.unknown" : "required")
                    .putNull("message")
                    .put("severity", "error")
                    .putNull("stage")
                    .putNull("source");
        }
        report.set("sent", sent);
        if (refused) {
            report.putNull("values");
        } else {
            report.set(
                    "values",
                    TckFixtures.golden().path("controls").path("CTL-01").path("values"));
        }
        report.putArray("clientDerived");
        report.putArray("clockDependent");
        ArrayNode serverRules = report.putArray("serverRules");
        report.putArray("visibilitySkipped");
        if (journey) {
            report.putNull("document").putNull("digest").putArray("logs");
            return report.putNull("sandbox").putNull("signature");
        }
        serverRules.add("secret");
        String text = TckFixtures.canonicalJson(document);
        report.put("document", text).put("digest", sha256(text)).putArray("logs");
        ObjectNode sandbox = report.putObject("sandbox").put("elapsedMs", 0.1);
        sandbox.putArray("rules");
        sandbox.putNull("unknownFields").putNull("logLevel");
        return report.putNull("signature");
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void refuse(HttpExchange exchange, int status, String code) throws IOException {
        String message = WireRules.HOST_MESSAGES.getOrDefault(status + " " + code, "Refused.");
        reply(exchange, status, "{\"errors\":[{\"code\":\"" + code + "\",\"message\":\"" + message + "\"}]}");
    }

    private static void reply(HttpExchange exchange, int status, String json) throws IOException {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.getResponseHeaders().add("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
    }

    private HostTarget target(String capabilities, String... more) {
        Properties properties = new Properties();
        properties.setProperty(
                "datum.tck.base-url", "http://127.0.0.1:" + server.getAddress().getPort());
        properties.setProperty("datum.tck.capabilities", capabilities);
        for (int i = 0; i < more.length; i += 2) {
            properties.setProperty(more[i], more[i + 1]);
        }
        return HostTck.target(properties);
    }

    private HostTck.Outcome run(StringWriter out, String... more) {
        return HostTck.run(target("submissions-test,inspect,conventions", more), new PrintWriter(out));
    }

    @Test
    void aHostThatAsksForASignInIsCheckedAsThePerson() {
        strict = EVERY_ROUTE;
        StringWriter out = new StringWriter();
        HostTck.Outcome outcome = run(
                out,
                "datum.tck.person.header.Authorization",
                PERSON,
                "datum.tck.csrf",
                "cookie:XSRF-TOKEN:X-XSRF-TOKEN");
        assertThat(outcome.failed()).as(out.toString()).isZero();
        assertThat(outcome.succeeded()).as(out.toString()).isEqualTo(TESTS);
        assertThat(seen).filteredOn(request -> request.method().equals("POST")).allSatisfy(request -> {
            assertThat(request.person()).isEqualTo(PERSON);
            assertThat(request.csrf()).isEqualTo("person");
        });
    }

    @Test
    void aRunThatNamesNoPersonSendsNoPersonsHeader() {
        StringWriter out = new StringWriter();
        HostTck.Outcome outcome = run(out);
        assertThat(outcome.failed()).as(out.toString()).isZero();
        assertThat(outcome.succeeded()).as(out.toString()).isEqualTo(TESTS);
        assertThat(seen)
                .isNotEmpty()
                .allSatisfy(request -> assertThat(request.person()).isNull());
        strict = EVERY_ROUTE;
        assertThat(run(new StringWriter()).failed()).isEqualTo(TESTS);
    }

    @Test
    void theHostContextTestsAreThePersons() {
        strict = EVERY_ROUTE;
        StringWriter out = new StringWriter();
        HostTck.Outcome outcome = HostTck.run(
                target(
                        "host-context",
                        "datum.tck.person.header.Authorization",
                        PERSON,
                        "datum.tck.csrf",
                        "cookie:XSRF-TOKEN:X-XSRF-TOKEN"),
                new PrintWriter(out));
        assertThat(outcome.failed()).as(out.toString()).isZero();
        assertThat(outcome.succeeded()).as(out.toString()).isEqualTo(4);
        assertThat(seen).filteredOn(request -> request.method().equals("POST")).allSatisfy(request -> {
            assertThat(request.person()).isEqualTo(PERSON);
            assertThat(request.csrf()).isEqualTo("person");
        });
    }

    @Test
    void theHostContextTestsAreAVisitorsWhereTheTargetNamesNoPerson() {
        StringWriter out = new StringWriter();
        HostTck.Outcome outcome = HostTck.run(target("host-context"), new PrintWriter(out));
        assertThat(outcome.failed()).as(out.toString()).isZero();
        assertThat(seen)
                .isNotEmpty()
                .allSatisfy(request -> assertThat(request.person()).isNull());
        strict = Set.of(DRY_RUN);
        assertThat(HostTck.run(target("host-context"), new PrintWriter(new StringWriter()))
                        .failed())
                .isEqualTo(2);
    }

    @Test
    void theHardeningContractSignsInForTheDryRunAlone() {
        strict = Set.of(DRY_RUN);
        HostTarget person = target("hardening,submissions-test", "datum.tck.person.header.Authorization", PERSON);
        HardeningContract contract = () -> person;
        contract.aLoopingValidatorIsA503OnAJourneyCheckNotAVerdict();
        contract.aLoopingValidatorIsA503OnADryRunNotAReport();
        assertThat(seen)
                .hasSize(3)
                .allSatisfy(request -> assertThat(request.person())
                        .as(request.path())
                        .isEqualTo(request.path().equals(DRY_RUN) ? PERSON : null));

        seen.clear();
        HostTarget nobody = target("hardening,submissions-test");
        HardeningContract unnamed = () -> nobody;
        assertThatThrownBy(unnamed::aLoopingValidatorIsA503OnADryRunNotAReport).isInstanceOf(AssertionError.class);
        assertThat(seen)
                .hasSize(1)
                .allSatisfy(request -> assertThat(request.person()).isNull());
    }
}
