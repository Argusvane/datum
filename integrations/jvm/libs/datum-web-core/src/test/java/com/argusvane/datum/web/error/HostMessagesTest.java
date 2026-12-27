package com.argusvane.datum.web.error;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.web.openapi.DatumEndpointCatalog;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/** The host's sentences: the table the site shows, and one for every 400, 404, 409, 501 and 503 a route answers, but the passkey
 * routes' own refusals. */
class HostMessagesTest {

    /** A row of "What a host says with a code": status, code, sentence. No other table of the page has these columns. */
    private static final Pattern ROW = Pattern.compile("^\\| (\\d{3}) \\| `([^`]+)` \\| (.+) \\|$", Pattern.MULTILINE);

    @Test
    void theTableIsTheOneOnTheCodesPage() throws IOException {
        Path page = Path.of("../../../../site/docs/codes.md").toAbsolutePath().normalize();
        Matcher row = ROW.matcher(Files.readString(page, StandardCharsets.UTF_8));
        Map<String, String> shown = new TreeMap<>();
        while (row.find()) {
            shown.put(row.group(1) + " " + row.group(2), row.group(3));
        }
        assertThat(HostMessages.all()).isNotEmpty().containsExactlyInAnyOrderEntriesOf(shown);
    }

    @Test
    void everyRefusalARouteAnswersHasASentence() {
        for (DatumEndpointCatalog.Endpoint endpoint : DatumEndpointCatalog.endpoints()) {
            for (int status : new int[] {400, 404, 409, 501, 503}) {
                endpoint.status(status)
                        .ifPresent(answer -> assertThat(answer.codes())
                                .as(endpoint.operationId() + " " + status)
                                .filteredOn(code -> status == 404 || !code.startsWith("passkey."))
                                .allSatisfy(code -> assertThat(HostMessages.of(status, code))
                                        .as(code)
                                        .isNotNull()));
            }
        }
    }

    @Test
    void aPairThatIsNotInTheTableHasNone() {
        assertThat(HostMessages.of(422, "definition.refused")).isNull();
        assertThat(HostMessages.of(500, "internal")).isNull();
    }
}
