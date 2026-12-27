package com.argusvane.datum.examples.passkeys;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.springweb.mvc.DatumRequestMatchers;
import com.argusvane.datum.webauthn.PasskeySettings;
import com.argusvane.datum.webauthn.spring.DatumWebAuthnProperties;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.mock.web.MockHttpServletRequest;

/**
 * An application's own {@link PasskeySettings} bean moves the passkey routes, and the {@link DatumRequestMatchers} this
 * application's Spring Security chain is built with follow them (end to end through the real passkey binding
 * and Spring Security's own matchers): {@code passkeys()} and {@code all()} name the base the binding mapped, not
 * {@code datum.webauthn.path}, so a rule on {@code datum.passkeys()} meets the routes rather than {@code anyRequest()}.
 * The wire shows only that the routes moved: this example permits both its passkey rule and {@code anyRequest()}, and a
 * single {@code defaultAccessDeniedHandlerFor} is Spring Security's handler for every request, so no answer here tells a
 * matched route from a missed one; the matcher assertions are the proof (they fail with the bindings' base ignored).
 */
@Tag("real-runtime")
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"datum.webauthn.origins=http://localhost", "datum.webauthn.path=/api/webauthn"})
class MovedPasskeyRoutesIT {

    /** The properties' settings with the routes under /keys, as a tenant store might choose. */
    @TestConfiguration(proxyBeanMethods = false)
    static class MovedRoutes {

        @Bean
        PasskeySettings applicationPasskeySettings(DatumWebAuthnProperties properties) {
            return properties.toSettings().toBuilder().path("/keys").build();
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    DatumRequestMatchers datum;

    private final HttpClient client =
            HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();

    private HttpResponse<String> send(String method, String path, String body, String user) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("Accept", "application/json");
        if (body != null) {
            // The cookie recipe takes any token that is in the cookie and in the header.
            request.header("Cookie", "XSRF-TOKEN=t").header("X-XSRF-TOKEN", "t");
        }
        if (user != null) {
            byte[] credentials = (user + ":" + user).getBytes(StandardCharsets.UTF_8);
            request.header("Authorization", "Basic " + Base64.getEncoder().encodeToString(credentials));
        }
        if (body != null) {
            request.header("Content-Type", "application/json");
        }
        request.method(
                method,
                body == null
                        ? HttpRequest.BodyPublishers.noBody()
                        : HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    @Test
    void theMatchersFollowTheBeansBaseNotTheProperty() {
        assertThat(datum.passkeys().matches(new MockHttpServletRequest("POST", "/keys/challenge")))
                .isTrue();
        assertThat(datum.all().matches(new MockHttpServletRequest("POST", "/keys/register")))
                .isTrue();
        assertThat(datum.passkeys().matches(new MockHttpServletRequest("POST", "/api/webauthn/challenge")))
                .as("the property is not where the routes are")
                .isFalse();
    }

    @Test
    void theRoutesAreMappedUnderTheBeansBase() throws Exception {
        assertThat(send("GET", "/keys/passkeys?form=petition", null, null).statusCode())
                .as("the routes are mapped under the bean's base")
                .isEqualTo(200);
        assertThat(send("GET", "/api/webauthn/passkeys?form=petition", null, null)
                        .statusCode())
                .as("and not under the property's")
                .isEqualTo(404);
    }

    /**
     * Who may do what is Spring Security's: nobody dry-runs here (the chain refuses in Datum's JSON, 401 for a
     * visitor and 403 {@code access.denied} for a signed-in person), and nobody may use a form's Test context to make a
     * passkey (Datum's own rule, {@code signing.context}, since {@code datum.webauthn.test-roles} names no role).
     */
    @Test
    void nobodyDryRunsOrUsesTheTestContextHere() throws Exception {
        HttpResponse<String> dryRun = send("POST", "/api/submissions/test", "{}", "ada");
        assertThat(dryRun.statusCode()).as(dryRun.body()).isEqualTo(403);
        assertThat(dryRun.body()).contains("\"access.denied\"");
        HttpResponse<String> visitor = send("POST", "/api/submissions/test", "{}", null);
        assertThat(visitor.statusCode()).as(visitor.body()).isEqualTo(401);
        assertThat(visitor.body()).contains("\"unauthorized\"");
        HttpResponse<String> testContext =
                send("POST", "/keys/challenge", "{\"form\":\"petition\",\"context\":\"test\"}", "ada");
        assertThat(testContext.statusCode()).as(testContext.body()).isEqualTo(403);
        assertThat(testContext.body()).contains("\"signing.context\"");
    }
}
