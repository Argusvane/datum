package com.argusvane.datum.forms.web;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.OpenApiDocuments;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestContextManager;
import tools.jackson.databind.JsonNode;

/** Spring MVC and WebFlux publish the same OpenAPI document, from the applications of the two contract tests. */
class OpenApiStacksTest {

    @Test
    void bothStacksPublishTheSameDocument() throws Exception {
        assertThat(OpenApiDocuments.differences(
                        document(new MvcFormsDefaultTest()), document(new FluxFormsDefaultTest())))
                .isEmpty();
    }

    private static JsonNode document(FormsWebContract stack) throws Exception {
        new TestContextManager(stack.getClass()).prepareTestInstance(stack);
        return stack.get("/v3/api-docs/datum-forms").json();
    }
}
