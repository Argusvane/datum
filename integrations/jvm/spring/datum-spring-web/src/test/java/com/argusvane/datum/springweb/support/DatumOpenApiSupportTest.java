package com.argusvane.datum.springweb.support;

import static org.assertj.core.api.Assertions.assertThat;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.PathItem;
import io.swagger.v3.oas.models.Paths;
import java.util.List;
import org.junit.jupiter.api.Test;

/** A group's paths moved from the base they are annotated under to the configured one. */
class DatumOpenApiSupportTest {

    @Test
    void movesTheAnnotatedBaseAndLeavesAPathThatOnlyStartsLikeIt() {
        OpenAPI openApi = new OpenAPI().paths(new Paths());
        for (String path : List.of("/api", "/api/forms/{key}", "/apiary", "/tsa")) {
            openApi.getPaths().addPathItem(path, new PathItem());
        }
        DatumOpenApiSupport.rebase(openApi, "/api", "/v1/datum");
        assertThat(openApi.getPaths().keySet())
                .containsExactlyInAnyOrder("/v1/datum", "/v1/datum/forms/{key}", "/apiary", "/tsa");
    }

    @Test
    void readsADocumentWithNoPaths() {
        OpenAPI openApi = new OpenAPI();
        DatumOpenApiSupport.rebase(openApi, "/api", "/v1");
        assertThat(openApi.getPaths()).isNull();
    }
}
