package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Story two's browser half: {@code host.json} names the versioned assets base, the API base, the CSRF names and the
 * bindings, the form's bundles
 * are served immutable under the build id with their SHA-256 as the {@code ETag}, the page glue is served, and the builder's files stay away unless the
 * builder is on ({@link HostTarget#builderEnabled()}), by no other spelling either. Moved here from the Spring ui and
 * webflux-pdf examples and datum-ui's asset contract.
 */
public interface AssetsContract extends HostContract {

    private JsonNode host() {
        Reply host = http().get(target().assetsPath() + "/host.json");
        assertThat(host.status()).as(host.toString()).isEqualTo(200);
        assertThat(host.mediaType()).endsWith("json");
        assertThat(WireRules.directives(host)).contains("no-cache");
        return host.json();
    }

    private String assetsBase() {
        return host().path("assetsBase").asString();
    }

    @Test
    @Order(1301)
    default void hostJsonNamesTheBuildTheAssetsAndTheApi() {
        JsonNode host = host();
        String route = target().assetsPath() + "/host.json";
        http().head(route).assertHeadOf(http().get(route), "host.json");
        String buildId = host.path("buildId").asString();
        assertThat(buildId).isNotBlank();
        assertThat(host.path("assetsBase").asString()).endsWith("/" + buildId);
        leadsTo(host.path("apiBase"), target().apiPath());
        if (this instanceof PasskeysContract || target().capabilities().contains(Capability.PASSKEYS)) {
            leadsTo(host.path("paths").path("webauthn"), target().webAuthnPath());
        }
        if (this instanceof TsaContract || target().capabilities().contains(Capability.TSA)) {
            leadsTo(host.path("paths").path("tsa"), target().tsaPath());
        }
        for (String name : new String[] {"headerName", "cookieName", "metaName"}) {
            assertThat(host.path("csrf").path(name).asString())
                    .as("csrf." + name + ": " + host)
                    .isNotBlank();
        }
        JsonNode bindings = host.path("bindings");
        List<String> ids = new ArrayList<>();
        for (JsonNode entry : bindings.path("catalog")) {
            ids.add(entry.path("id").asString());
            assertThat(entry.path("id").asString()).as(bindings.toString()).isNotEmpty();
            assertThat(entry.path("label").asString()).as(bindings.toString()).isNotEmpty();
        }
        assertThat(ids)
                .as(bindings.toString())
                .contains(bindings.path("default").asString());
        assertThat(bindings.path("routes").isObject()).as(bindings.toString()).isTrue();
        for (JsonNode routed : bindings.path("routes")) {
            assertThat(ids).as(bindings.toString()).contains(routed.asString());
        }
    }

    /** {@code base} (a path, or a URL) leads to {@code path}: a context path or a proxy's prefix may come before it. */
    private static void leadsTo(JsonNode base, String path) {
        assertThat(base.asString().replaceFirst("/$", "")).endsWith(path);
    }

    @Test
    @Order(1302)
    default void theFormsBundlesAreServedImmutableUnderTheBuildId() {
        String base = assetsBase();
        Reply form = http().get(base + "/datum-form.js");
        assertThat(form.status()).as(form.toString()).isEqualTo(200);
        assertThat(form.mediaType()).isEqualTo("text/javascript");
        assertThat(WireRules.directives(form)).contains("immutable").anySatisfy(directive -> {
            assertThat(directive).startsWith("max-age=");
            assertThat(Long.parseLong(directive.substring("max-age=".length())))
                    .as("a day or more")
                    .isGreaterThanOrEqualTo(86_400);
        });
        assertThat(form.body()).isNotEmpty();
        http().head(base + "/datum-form.js").assertHeadOf(form, "datum-form.js");
        assertThat(http().get(base + "/datum-wasm.js").status()).isEqualTo(200);
    }

    @Test
    @Order(1303)
    default void theGlueIsServed() {
        Reply glue = http().get(target().assetsPath() + "/datum-host.js");
        assertThat(glue.status()).as(glue.toString()).isEqualTo(200);
        assertThat(glue.mediaType()).isEqualTo("text/javascript");
        assertThat(WireRules.directives(glue)).contains("no-cache");
        assertThat(glue.text()).contains("DatumHost").contains("If-Match");
        http().head(target().assetsPath() + "/datum-host.js").assertHeadOf(glue, "datum-host.js");
    }

    @Test
    @Order(1304)
    default void theBuildersFilesFollowTheSwitch() {
        String base = assetsBase();
        assertThat(http().get(base + "/datum-builder.js").status()).isEqualTo(target().builderEnabled() ? 200 : 404);
        if (!target().builderEnabled()) {
            for (String spelling : new String[] {
                "DATUM-BUILDER.JS", "datum-builder-not-in-the-list.js", "builder-fonts/geist-variable.woff2"
            }) {
                assertThat(http().get(base + "/" + spelling).status())
                        .as(spelling)
                        .isEqualTo(404);
            }
            for (String spelling : new String[] {"sub/../datum-builder.js", "datum-builder.js%2e"}) {
                assertThat(http().get(base + "/" + spelling).status())
                        .as(spelling)
                        .isIn(400, 404);
            }
        }
    }

    @Test
    @Order(1305)
    default void aWrongBuildIdAndAPathOutOfTheAssetsAreNotFound() {
        assertThat(http().get(target().assetsPath() + "/nope/datum-form.js").status())
                .isEqualTo(404);
        String base = assetsBase();
        assertThat(http().get(base + "/datum-tck-no-such-file.js").status()).isEqualTo(404);
        // Over the wire a server may refuse a dot segment itself (400) before Datum sees it; either way nothing is
        // served.
        for (String path : new String[] {"/../manifest.json", "/%2e%2e/manifest.json", "/sub/../../manifest.json"}) {
            assertThat(http().get(base + path).status()).as(path).isIn(400, 404);
        }
    }

    @Test
    @Order(1306)
    default void aBundlesETagIsItsSha256AndEarnsA304() {
        String url = assetsBase() + "/datum-form.js";
        Reply form = http().get(url, HostTarget.Who.VISITOR, Map.of("Accept-Encoding", "identity"));
        assertThat(form.status()).as(form.toString()).isEqualTo(200);
        String etag = TckFixtures.sha256Tag(form.body());
        assertThat(form.header("ETag")).hasValue(etag);
        Reply again =
                http().get(url, HostTarget.Who.VISITOR, Map.of("Accept-Encoding", "identity", "If-None-Match", etag));
        assertThat(again.status()).as(again.toString()).isEqualTo(304);
        assertThat(again.header("ETag")).hasValue(etag);
        assertThat(again.body()).isEmpty();
        // A server may compress only under a weak tag, so either form is right for a request that accepts gzip.
        Reply gzip = http().get(url, HostTarget.Who.VISITOR, Map.of("Accept-Encoding", "gzip"));
        assertThat(gzip.status()).as(gzip.toString()).isEqualTo(200);
        String tag = gzip.header("ETag").orElse("");
        assertThat(tag).isIn(etag, "W/" + etag);
        Reply unchanged =
                http().get(url, HostTarget.Who.VISITOR, Map.of("Accept-Encoding", "gzip", "If-None-Match", tag));
        assertThat(unchanged.status()).as(unchanged.toString()).isEqualTo(304);
    }
}
