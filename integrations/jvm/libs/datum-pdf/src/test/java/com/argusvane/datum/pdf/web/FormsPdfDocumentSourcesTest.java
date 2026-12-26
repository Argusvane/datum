package com.argusvane.datum.pdf.web;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.core.contracts.sandbox.OptionItem;
import com.argusvane.datum.forms.DataSourceNotFoundException;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.datasource.DataSourceProvider;
import com.argusvane.datum.forms.datasource.DataSourceRequest;
import com.argusvane.datum.forms.translation.InMemoryTranslationCatalogStore;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** The option lists a submission's PDF request carries: by component id, as the PDF program reads them. */
class FormsPdfDocumentSourcesTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final ObjectNode DEFINITION = (ObjectNode) JSON.readTree("""
            {"id":"survey","root":{"id":"form","type":"form","configuration":{},"children":{"content":[
              {"id":"country","type":"select","configuration":{"data":{"sourceId":"countries"}}},
              {"id":"grid","type":"dataGrid","configuration":{},"collection":{},"children":{"content":[
                {"id":"origin","type":"select","configuration":{"dataKey":"from","data":{"sourceId":"countries"}}}]}},
              {"id":"town","type":"select","configuration":{"data":{"sourceId":"towns"}}},
              {"id":"name","type":"text","configuration":{}}
            ]}}}
            """);

    private static final DataSourceProvider COUNTRIES = new DataSourceProvider() {
        @Override
        public boolean exists(String id) {
            return "countries".equals(id);
        }

        @Override
        public List<OptionItem> items(DataSourceRequest request) {
            return List.of(new OptionItem(
                    "ca", JsonNodeFactory.instance.stringNode("Canada (" + request.locale() + ")"), null, null, null));
        }
    };

    private static ObjectNode snapshot(DataSourceProvider provider) {
        return new FormsPdfDocumentSources(
                        new InMemoryTranslationCatalogStore(),
                        new DataSourceOptions(provider, Duration.ofSeconds(2), null))
                .optionSnapshot("survey", DEFINITION, JSON.createObjectNode(), "fr", null);
    }

    @Test
    void eachDataSourcedComponentIsGivenItsSourcesItemsUnderItsOwnId() {
        assertThat(snapshot(COUNTRIES)).isEqualTo(JSON.readTree("""
                {"country":[{"value":"ca","label":"Canada (fr)"}],"origin":[{"value":"ca","label":"Canada (fr)"}]}
                """));
    }

    @Test
    void aSourceThatFailsIsLeftOutWhateverItsProviderThrows() {
        for (RuntimeException failure : List.of(
                new IllegalStateException("the directory is down"),
                new DatumException("access.denied", 403, "Not for you."),
                new DataSourceNotFoundException("towns"))) {
            DataSourceProvider townsFail = new DataSourceProvider() {
                @Override
                public boolean exists(String id) {
                    return true;
                }

                @Override
                public List<OptionItem> items(DataSourceRequest request) {
                    String id = request.sourceId();
                    if ("towns".equals(id)) {
                        throw failure;
                    }
                    return COUNTRIES.items(request);
                }
            };
            assertThat(snapshot(townsFail)).as(failure.toString()).isEqualTo(snapshot(COUNTRIES));
        }
    }

    @Test
    void aFormWhoseSourcesGiveNothingSendsNoSnapshot() {
        assertThat(snapshot(null)).isNull();
    }
}
