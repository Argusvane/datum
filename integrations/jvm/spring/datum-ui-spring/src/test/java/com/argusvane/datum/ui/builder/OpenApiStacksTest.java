package com.argusvane.datum.ui.builder;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.OpenApiDocuments;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestContextManager;
import tools.jackson.databind.JsonNode;

/** Spring MVC and WebFlux publish the same OpenAPI document, from the applications of the two contract tests. */
class OpenApiStacksTest {

    @Test
    void bothStacksPublishTheSameDocument() throws Exception {
        assertThat(OpenApiDocuments.differences(document(new MvcBuilderTest()), document(new FluxBuilderTest())))
                .isEmpty();
    }

    private static JsonNode document(BuilderWebContract stack) throws Exception {
        new TestContextManager(stack.getClass()).prepareTestInstance(stack);
        return stack.send("GET", "/v3/api-docs/datum-ui", null).json();
    }
}
