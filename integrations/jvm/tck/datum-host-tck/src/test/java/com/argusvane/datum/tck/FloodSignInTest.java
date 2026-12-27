package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * The flood contract sends the person's headers with a question and the dry run, and with nothing else, as the Node kit
 * does (its runner.test.ts). The host here is a JDK server that keeps those two routes for a person, and counts
 * the rest of what the contract asks as a Datum host does.
 */
class FloodSignInTest {

    private static final Set<String> AUTHORS = Set.of("/api/inspect", "/api/submissions/test");
    private static final int FORM_LIMIT = 30;
    private static final int ADDRESS_LIMIT = 300;

    private record Seen(String path, boolean signedIn) {}

    private final List<Seen> seen = new CopyOnWriteArrayList<>();
    private final Map<String, Integer> asked = new HashMap<>();
    private int addressed;
    private long windowEnds;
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

    /** The JDK server's default executor answers one request at a time, on its own thread. */
    private void answer(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        String type = exchange.getRequestHeaders().getFirst("Content-Type");
        String person = exchange.getRequestHeaders().getFirst("Authorization");
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        seen.add(new Seen(path, person != null));
        if (exchange.getRequestMethod().equals("GET")) {
            reply(exchange, 200, "{}");
        } else if (AUTHORS.contains(path) && !"Bearer ada".equals(person)) {
            exchange.getResponseHeaders().add("WWW-Authenticate", "Bearer");
            refuse(exchange, 401, "unauthorized");
        } else if (!(path.equals("/api/pdf/verify") ? "application/pdf" : "application/json").equals(type)) {
            refuse(exchange, 415, "unsupported_media_type");
        } else if (overAddressLimit()) {
            refuse(exchange, 429, "flood");
        } else if (body.equals("{")) {
            refuse(exchange, 400, "bad_document");
        } else if (asked.merge(AUTHORS.contains(path) ? "questions" : path, 1, Integer::sum) > FORM_LIMIT) {
            refuse(exchange, 429, "flood");
        } else {
            refuse(exchange, 400, "bad_document");
        }
    }

    /** Counts a request by its address, in a window that ends a second after its first refusal. */
    private boolean overAddressLimit() {
        if (windowEnds != 0 && System.nanoTime() >= windowEnds) {
            windowEnds = 0;
            addressed = 0;
        }
        addressed++;
        if (addressed > ADDRESS_LIMIT && windowEnds == 0) {
            windowEnds = System.nanoTime() + 1_000_000_000L;
        }
        return addressed > ADDRESS_LIMIT;
    }

    private static void refuse(HttpExchange exchange, int status, String code) throws IOException {
        if (status == 429) {
            exchange.getResponseHeaders().add("Retry-After", "1");
        }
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

    @Test
    void onlyTheQuestionsAndTheDryRunCarryThePersonsHeaders() {
        Properties properties = new Properties();
        properties.setProperty(
                "datum.tck.base-url", "http://127.0.0.1:" + server.getAddress().getPort());
        properties.setProperty("datum.tck.capabilities", "flood");
        properties.setProperty("datum.tck.person.header.Authorization", "Bearer ada");
        StringWriter out = new StringWriter();
        HostTck.Outcome outcome = HostTck.run(HostTck.target(properties), new PrintWriter(out));
        assertThat(outcome.failed()).as(out.toString()).isZero();
        assertThat(outcome.succeeded()).as(out.toString()).isEqualTo(4);
        assertThat(seen).extracting(Seen::path).contains("/api/submissions", "/api/pdf", "/api/pdf/verify");
        assertThat(seen).extracting(Seen::path).containsAll(AUTHORS);
        assertThat(seen)
                .allSatisfy(request ->
                        assertThat(request.signedIn()).as(request.path()).isEqualTo(AUTHORS.contains(request.path())));
    }
}
