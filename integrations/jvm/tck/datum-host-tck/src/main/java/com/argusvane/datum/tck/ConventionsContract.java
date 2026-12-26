package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * The reading rules every JSON write route shares: the content types it takes, what is strict JSON, the body limit and
 * the order those are judged in. The routes are those of the capabilities the target names or whose contracts the test
 * class implements too, so one test holds the submission, check, dry-run, inspect, PDF and builder routes alike. Every
 * body is refused as it is read, so nothing is judged by the kernel, stored or counted against a form; the address
 * limit counts each one that is read.
 */
public interface ConventionsContract extends HostContract {

    /** A text no reply may carry: a refusal never echoes the body. */
    String ECHO = "ZZECHOZZ";

    /**
     * A JSON write route, who may call it, and a good body for it.
     *
     * @param good the body, whose member {@code marked} (an answer, or a definition's label) is {@link #ECHO}
     */
    record WriteRoute(String path, HostTarget.Who who, String good, String marked) {

        /**
         * The good body with one fault in it each, by name: a host that reads JSON less strictly answers something else
         * than the 400. A submission document is also refused past 64 levels (400 bad_document), so on those routes the
         * nested arrays hold the refusal but not that it comes from the 256 levels of the reader.
         */
        Map<String, byte[]> notStrictJson() {
            String member = "\"" + marked + "\":\"" + ECHO + "\"";
            Map<String, byte[]> bodies = new LinkedHashMap<>();
            bodies.put("an empty body", new byte[0]);
            bodies.put("a truncated body", bytes(good.substring(0, good.length() - 1)));
            bodies.put("a second value after the first", bytes(good + " {}"));
            bodies.put("a repeated member", bytes(good.replace(member, member + "," + member)));
            bodies.put("the number 1e999", bytes(good.replace(member, member + ",\"n\":1e999")));
            bodies.put("a lone surrogate", bytes(good.replace(ECHO, ECHO + "\\ud800")));
            bodies.put(
                    "300 nested arrays",
                    bytes(good.replace(member, member + ",\"n\":" + "[".repeat(300) + "]".repeat(300))));
            bodies.put("a NUL in a member's name", bytes(good.replace(member, member + ",\"n\\u0000\":1")));
            bodies.put("a NUL byte in a text", bytes(good.replace(ECHO, ECHO + "\0")));
            int at = good.indexOf(ECHO) + ECHO.length();
            ByteArrayOutputStream notUtf8 = new ByteArrayOutputStream();
            notUtf8.writeBytes(bytes(good.substring(0, at)));
            notUtf8.write(0xff);
            notUtf8.writeBytes(bytes(good.substring(at)));
            bodies.put("a byte that is not UTF-8", notUtf8.toByteArray());
            bodies.put("a byte order mark", bytes("\ufeff" + good));
            return bodies;
        }
    }

    /** The JSON write routes this run covers. */
    private List<WriteRoute> routes() {
        List<WriteRoute> routes = new ArrayList<>();
        ObjectNode values = TckFixtures.validValues();
        values.put("name", ECHO);
        ObjectNode document = TckFixtures.envelope(TckFixtures.VERSION, values);
        String wrapped = TckFixtures.wrapped(document);
        if (has(Capability.SUBMISSIONS, SubmissionsContract.class)) {
            routes.add(new WriteRoute("/submissions", HostTarget.Who.VISITOR, wrapped, "name"));
            ObjectNode check = TckFixtures.JSON.createObjectNode();
            check.set("document", document);
            check.put("scope", "journey");
            routes.add(new WriteRoute("/submissions/validate", HostTarget.Who.VISITOR, check.toString(), "name"));
        }
        if (has(Capability.SUBMISSIONS_TEST, SubmissionsDryRunContract.class)) {
            routes.add(new WriteRoute("/submissions/test", HostTarget.Who.VISITOR, wrapped, "name"));
        }
        if (has(Capability.INSPECT, InspectContract.class)) {
            ObjectNode definition = TckFixtures.form();
            ((ObjectNode) definition.path("root").path("configuration")).put("label", ECHO);
            ObjectNode question = TckFixtures.JSON.createObjectNode();
            question.put("op", "inspect");
            question.set("definition", definition);
            routes.add(new WriteRoute("/inspect", HostTarget.Who.VISITOR, question.toString(), "label"));
        }
        if (has(Capability.PDF, PdfContract.class)) {
            routes.add(new WriteRoute("/pdf", HostTarget.Who.VISITOR, wrapped, "name"));
        }
        if (has(Capability.BUILDER, BuilderContract.class) && target().buildForm() != null) {
            // No definition, so a host that reads a faulty one stores no form.
            routes.add(new WriteRoute("/forms", HostTarget.Who.PERSON, "{\"label\":\"" + ECHO + "\"}", "label"));
        }
        Assumptions.assumeFalse(
                routes.isEmpty(),
                "the run names no capability with a JSON write route (submissions, submissions-test, inspect, pdf, or "
                        + "builder with build-form)");
        return routes;
    }

    private boolean has(Capability capability, Class<?> contract) {
        return contract.isInstance(this) || target().capabilities().contains(capability);
    }

    private Reply send(WriteRoute route, String contentType, byte[] body) {
        return http().send("POST", target().api(route.path()), contentType, body, route.who(), Map.of());
    }

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static void refused(Reply reply, int status, String code, String what) {
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(status);
        assertThat(reply.code()).as(what).isEqualTo(code);
    }

    @Test
    @Order(1171)
    default void onlyApplicationJsonInUtf8IsRead() {
        for (WriteRoute route : routes()) {
            Reply read = send(route, "APPLICATION/JSON; Charset=\"UTF-8\"; foo=bar", bytes("{"));
            refused(read, 400, "bad_document", route.path() + ": letter case and parameters");
            for (String contentType :
                    new String[] {"application/json; charset=iso-8859-1", "application/problem+json", "text/plain", null
                    }) {
                Reply refused = send(route, contentType, bytes("{}"));
                refused(refused, 415, "unsupported_media_type", route.path() + " as " + contentType);
            }
        }
    }

    @Test
    @Order(1172)
    default void aBodyThatIsNotStrictJsonIs400AndIsNeverEchoed() {
        for (WriteRoute route : routes()) {
            route.notStrictJson().forEach((what, body) -> {
                Reply reply = send(route, "application/json", body);
                refused(reply, 400, "bad_document", route.path() + ": " + what);
                assertThat(reply.text()).as(route.path() + ": " + what).doesNotContain(ECHO);
            });
        }
    }

    @Test
    @Order(1173)
    default void aBodyThatIsNotAnObjectIs400() {
        for (WriteRoute route : routes()) {
            for (String body : new String[] {"null", "[]"}) {
                Reply reply = send(route, "application/json", bytes(body));
                String what = route.path() + ": the body " + body;
                if (route.path().equals("/forms")) {
                    // The builder's body is the definition itself, so its shape is a finding of the definition.
                    refused(reply, 422, "definition.notRecord", what);
                } else {
                    refused(reply, 400, "bad_document", what);
                }
            }
        }
    }

    /** At the default limit of 1 MiB ({@code datum.web.api.max-body-size}, {@code datum.builder.max-definition-size}). */
    @Test
    @Order(1174)
    default void theLimitIsJudgedAfterTheContentTypeAndBeforeTheParse() {
        int limit = 1024 * 1024;
        byte[] over = bytes("{" + " ".repeat(limit + 15));
        byte[] atTheLimit = bytes("{" + " ".repeat(limit - 1));
        for (WriteRoute route : routes()) {
            refused(
                    send(route, "application/json", over),
                    413,
                    "bad_document",
                    route.path() + ": a body over the limit");
            Reply chunked = http().postChunked(target().api(route.path()), "application/json", over, route.who());
            refused(chunked, 413, "bad_document", route.path() + ": a body over the limit, chunked");
            Reply wrongType = send(route, "text/plain", over);
            assertThat(wrongType.status())
                    .as(route.path() + ": the wrong type, over the limit: " + wrongType)
                    .isEqualTo(415);
            refused(
                    send(route, "application/json", atTheLimit),
                    400,
                    "bad_document",
                    route.path() + ": a body at the limit");
        }
    }

    @Test
    @Order(1175)
    default void theAuthorsCopyIsNeverStored() {
        String form = target().buildForm();
        Assumptions.assumeTrue(
                target().builderEnabled() && form != null, "the author's copy needs builder-enabled and build-form");
        Reply reply = http().get(
                        target().api("/forms/" + form + "/definition?public=false"), HostTarget.Who.PERSON, Map.of());
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(WireRules.directives(reply)).contains("no-store");
    }
}
