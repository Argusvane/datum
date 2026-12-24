package com.argusvane.datum.timestamp.web;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.OpenApiDocuments;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestContextManager;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Spring MVC and WebFlux publish the same OpenAPI document, from the applications of the two contract tests. */
class OpenApiStacksTest {

    @Test
    void bothStacksPublishTheSameDocument() throws Exception {
        assertThat(OpenApiDocuments.differences(document(new MvcOpenTest()), document(new FluxOpenTest())))
                .isEmpty();
    }

    private static JsonNode document(OpenContract stack) throws Exception {
        new TestContextManager(stack.getClass()).prepareTestInstance(stack);
        return new JsonMapper().readTree(stack.get("/v3/api-docs/datum-tsa").body());
    }
}
