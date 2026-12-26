package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

/**
 * The authoring question {@code POST /inspect}: the program's answer about a posted definition, as it gave it. The route
 * is an author's: switch it on in a test deployment, or restrict it. How it reads its body is
 * {@link ConventionsContract}'s.
 */
public interface InspectContract extends HostContract {

    @Test
    @Order(1161)
    default void theProgramsAnswerAboutADefinitionIsServedAsItIs() {
        ObjectNode question = TckFixtures.JSON.createObjectNode();
        question.put("op", "inspect");
        question.set("definition", TckFixtures.form());
        Reply reply = http().postJson(target().api("/inspect"), question.toString());
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.json().path("ok").asBoolean(false))
                .as(reply.toString())
                .isTrue();
    }
}
