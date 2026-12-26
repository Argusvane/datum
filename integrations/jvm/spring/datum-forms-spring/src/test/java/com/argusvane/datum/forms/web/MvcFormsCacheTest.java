package com.argusvane.datum.forms.web;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

/**
 * {@code datum.forms.cache.definition}: the public copy takes it, on the answer and on its 304; the author's copy is
 * {@code no-store} and the translations are {@code no-cache} whatever it is.
 */
@SpringBootTest(
        classes = FormsMvcTestApp.class,
        properties = {
            "datum.web.api.endpoints.definition=true",
            "datum.forms.cache.definition=private, max-age=30",
            "spring.main.web-application-type=servlet"
        })
@AutoConfigureMockMvc
class MvcFormsCacheTest {

    @Autowired
    MockMvc mvc;

    private Reply get(String route, String... headers) {
        return MvcTransport.get(mvc, "/api/forms/endpoint/" + route, headers);
    }

    private static String cacheControl(Reply reply) {
        return reply.headers().getFirst("Cache-Control");
    }

    @Test
    void thePublicCopyTakesTheHeaderAndTheAuthorsCopyIsNeverStored() {
        Reply publicCopy = get("definition");
        assertThat(cacheControl(publicCopy)).isEqualTo("private, max-age=30");
        Reply notModified =
                get("definition", "If-None-Match", publicCopy.headers().getFirst("ETag"));
        assertThat(notModified.status()).isEqualTo(304);
        assertThat(cacheControl(notModified)).isEqualTo("private, max-age=30");
        assertThat(cacheControl(get("definition?public=false"))).isEqualTo("no-store");
    }

    @Test
    void theTranslationsAreAskedForAgainEachTime() {
        Reply catalog = get("translations");
        assertThat(cacheControl(catalog)).isEqualTo("no-cache");
        Reply notModified =
                get("translations", "If-None-Match", catalog.headers().getFirst("ETag"));
        assertThat(notModified.status()).isEqualTo(304);
        assertThat(cacheControl(notModified)).isEqualTo("no-cache");
    }
}
