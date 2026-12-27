package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * The inspect route ({@code POST /inspect}, off unless {@code datum.web.api.endpoints.inspect=true}). The body is an
 * {@code op} and one of {@code definition} or {@code form}, and nothing else. The answer is the sandbox program's as it
 * gave it, its own refusal included, in a 200. The route is an author's: switch it on in a test deployment, or restrict
 * it. How it reads its body is {@link ConventionsContract}'s. Every question goes out as {@link HostTarget.Who#PERSON}, since a host may keep the
 * route for its form authors.
 */
public interface InspectContract extends HostContract {

    private Reply inspect(String body) {
        return inspect("application/json", body);
    }

    private Reply inspect(String contentType, String body) {
        return http().send(
                        "POST",
                        target().api("/inspect"),
                        contentType,
                        body.getBytes(StandardCharsets.UTF_8),
                        HostTarget.Who.PERSON,
                        Map.of());
    }

    /** {@code {op, definition}} with the fixture form's definition. */
    private static ObjectNode posted(String op) {
        ObjectNode body = TckFixtures.JSON.createObjectNode().put("op", op);
        body.set("definition", TckFixtures.form());
        return body;
    }

    @Test
    @Order(1161)
    default void everyOpAnswersForAPostedDefinition() {
        for (String op : List.of("public", "check", "inspect", "test")) {
            Reply reply = inspect(posted(op).toString());
            assertThat(reply.status()).as(op + " " + reply).isEqualTo(200);
            assertThat(reply.json().path("ok").asBoolean()).as(op + " " + reply).isTrue();
            assertThat(reply.json().path("op").asString()).isEqualTo(op);
            if (op.equals("public")) {
                assertThat(reply.text()).doesNotContain(TckFixtures.SECRET_MARKER);
            }
        }
    }

    @Test
    @Order(1162)
    default void aFormTheHostServesIsAskedAboutByItsKey() {
        Reply served = inspect("{\"op\":\"inspect\",\"form\":\"" + TckFixtures.FORM + "\"}");
        assertThat(served.status()).as(served.toString()).isEqualTo(200);
        assertThat(served.json().path("ok").asBoolean()).as(served.toString()).isTrue();
        // The host's own copy, server rules included: the public one has no such rule.
        assertThat(served.json().path("rules"))
                .as(served.toString())
                .anyMatch(rule -> rule.path("run").asString("").equals("server-secret"));
        inspect("{\"op\":\"check\",\"form\":\"datum-tck-no-such-form\"}")
                .assertRefused(404, "form.notFound", "an unknown form");
    }

    @Test
    @Order(1163)
    default void aBodyThatIsNotOneQuestionIsRefused() {
        ObjectNode noOp = posted("check");
        noOp.remove("op");
        ObjectNode withTests = posted("test");
        withTests.putArray("tests");
        Map<String, String> bodies = new LinkedHashMap<>();
        bodies.put("a list", "[]");
        bodies.put("no op", noOp.toString());
        bodies.put("an op that is a number", posted("check").put("op", 5).toString());
        bodies.put("an op that is none of the four", posted("format").toString());
        bodies.put("no subject", "{\"op\":\"check\"}");
        bodies.put(
                "a definition and a form",
                posted("check").put("form", TckFixtures.FORM).toString());
        bodies.put("a definition that is text", "{\"op\":\"check\",\"definition\":\"x\"}");
        bodies.put("another member", withTests.toString());
        bodies.forEach((what, body) -> inspect(body).assertRefused(400, "bad_document", what));
    }

    /** The program refused the question and said why: that is its answer, not a run that failed. */
    @Test
    @Order(1164)
    default void theProgramsOwnRefusalIsRelayedInA200() {
        Reply reply = inspect("{\"op\":\"inspect\",\"definition\":{}}");
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.json().path("ok").asBoolean(true)).as(reply.toString()).isFalse();
        assertThat(reply.json().path("error").path("code").asString())
                .as(reply.toString())
                .isEqualTo("invalid_request");
    }

    @Test
    @Order(1165)
    default void aDefinitionTooDeepTheWrongTypeAndAHugeBodyAreRefused() {
        inspect(tooDeep().toString()).assertRefused(422, "definition.tooDeep", "a definition nested too deep");
        inspect("text/plain", "{}").assertRefused(415, "unsupported_media_type", "text/plain");
        inspect("{\"op\":\"check\",\"definition\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}")
                .assertRefused(413, "bad_document", "a huge body");
    }

    /** A definition whose components nest past the kernel's 32 levels. */
    private static ObjectNode tooDeep() {
        ObjectNode component =
                TckFixtures.JSON.createObjectNode().put("id", "leaf").put("type", "text");
        component.putObject("configuration");
        for (int level = 0; level < 40; level++) {
            ObjectNode outer =
                    TckFixtures.JSON.createObjectNode().put("id", "c" + level).put("type", "container");
            outer.putObject("configuration");
            outer.putObject("children").putArray("content").add(component);
            component = outer;
        }
        ObjectNode body = posted("check");
        ((ObjectNode) body.get("definition").get("root").get("children"))
                .putArray("content")
                .add(component);
        return body;
    }
}
