package com.argusvane.datum.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class OpenApiDocumentsTest {

    private static final String DOCUMENT = """
            {"servers":[{"url":"http://localhost%s"}],"paths":{"/x/{id}":{"get":{"parameters":[%s]}}}}""";

    private static List<String> differences(String mvc, String webflux) {
        JsonMapper json = new JsonMapper();
        return OpenApiDocuments.differences(json.readTree(mvc), json.readTree(webflux));
    }

    @Test
    void theServerAndAWrittenDefaultAreNoDifference() {
        assertThat(differences(
                        DOCUMENT.formatted("", "{\"name\":\"id\",\"required\":false}"),
                        DOCUMENT.formatted(":8080", "{\"name\":\"id\"}")))
                .isEmpty();
    }

    @Test
    void aParameterOneStackLacksIsADifference() {
        assertThat(differences(
                        DOCUMENT.formatted("", "{\"name\":\"id\",\"required\":true}"), DOCUMENT.formatted("", "")))
                .contains("/paths//x/{id}/get/parameters/0/name: mvc has \"id\", webflux has nothing");
    }

    @Test
    void documentsWithoutPathsAreRefused() {
        assertThat(differences("{}", "{}")).hasSize(1);
    }
}
