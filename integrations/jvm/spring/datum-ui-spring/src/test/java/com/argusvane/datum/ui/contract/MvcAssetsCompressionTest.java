package com.argusvane.datum.ui.contract;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.ui.UiTestApp;
import com.argusvane.datum.web.assets.DatumAssets;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.zip.GZIPInputStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/** The bundle files on a real Tomcat that compresses ({@code server.compression.enabled}). */
@SpringBootTest(
        classes = UiTestApp.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "spring.main.web-application-type=servlet",
            "server.compression.enabled=true",
            "datum.web.assets.enabled=true"
        })
class MvcAssetsCompressionTest {

    private static final HttpClient CLIENT = HttpClient.newHttpClient();

    @LocalServerPort
    int port;

    @Autowired
    DatumAssets assets;

    private HttpResponse<byte[]> form(String... headers) throws IOException, InterruptedException {
        URI uri = URI.create("http://localhost:" + port + assets.assetUrl("datum-form.js"));
        HttpRequest.Builder request = HttpRequest.newBuilder(uri);
        if (headers.length > 0) {
            request.headers(headers);
        }
        return CLIENT.send(request.build(), BodyHandlers.ofByteArray());
    }

    @Test
    void aBundleFileIsCompressedUnderAWeakTagOfTheSameHash() throws Exception {
        HttpResponse<byte[]> plain = form();
        String strong = "\""
                + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(plain.body())) + "\"";
        assertThat(plain.headers().firstValue("Content-Encoding")).isEmpty();
        assertThat(plain.headers().firstValue("ETag")).hasValue(strong);
        assertThat(form("Accept-Encoding", "identity").headers().firstValue("ETag"))
                .hasValue(strong);

        HttpResponse<byte[]> compressed = form("Accept-Encoding", "gzip, deflate, br");
        assertThat(compressed.headers().firstValue("Content-Encoding")).hasValue("gzip");
        assertThat(compressed.headers().firstValue("ETag")).hasValue("W/" + strong);
        assertThat(new GZIPInputStream(new ByteArrayInputStream(compressed.body())).readAllBytes())
                .isEqualTo(plain.body());
    }

    @Test
    void eitherFormOfTheTagEarnsA304() throws Exception {
        String strong = form().headers().firstValue("ETag").orElseThrow();
        for (String tag : new String[] {strong, "W/" + strong}) {
            assertThat(form("If-None-Match", tag).statusCode()).as(tag).isEqualTo(304);
            assertThat(form("If-None-Match", tag, "Accept-Encoding", "gzip").statusCode())
                    .as(tag + " with gzip")
                    .isEqualTo(304);
        }
    }
}
