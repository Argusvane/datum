package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.junit.platform.engine.discovery.DiscoverySelectors.selectClass;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.math.BigInteger;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.platform.launcher.LauncherDiscoveryRequest;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;
import org.junit.platform.launcher.listeners.SummaryGeneratingListener;
import org.junit.platform.launcher.listeners.TestExecutionSummary;

/** The kit's own parts, without a host: the DER it writes and reads, the target it reads from properties, its fixtures. */
class KitTest {

    @Test
    void aTimeStampRequestIsTheDerOpensslWrites() {
        byte[] digest = new byte[32];
        for (int i = 0; i < digest.length; i++) {
            digest[i] = (byte) i;
        }
        byte[] query = Der.timeStampRequest(digest, BigInteger.valueOf(0x0102030405L));
        Der.Element request = Der.parse(query);
        assertThat(request.tag()).isEqualTo(0x30);
        assertThat(request.children()).hasSize(4);
        assertThat(request.children().get(0).integer()).isEqualTo(BigInteger.ONE);
        Der.Element imprint = request.children().get(1);
        assertThat(imprint.children().get(1).content()).isEqualTo(digest);
        assertThat(imprint.children().get(0).children().get(0).content())
                .as("the SHA-256 OID")
                .containsExactly(0x60, 0x86 - 256, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01);
        assertThat(request.children().get(2).integer()).isEqualTo(BigInteger.valueOf(0x0102030405L));
        assertThat(request.children().get(3).tag()).as("certReq").isEqualTo(0x01);
        assertThat(Der.contains(query, digest)).isTrue();
        assertThat(Der.contains(query, new byte[] {9, 9, 9})).isFalse();
    }

    private static List<String> problems(String method, String path, int status, String cacheControl, String body) {
        Map<String, List<String>> headers =
                cacheControl == null ? Map.of() : Map.of("Cache-Control", List.of(cacheControl));
        return WireRules.problems(
                HostTarget.of("http://host/app"),
                method,
                java.net.URI.create("http://host/app" + path),
                new Reply(
                        status,
                        java.net.http.HttpHeaders.of(headers, (name, value) -> true),
                        body.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    @Test
    void aReplySaysHowFarTheHostsClockIsAhead() {
        Instant now = Instant.parse("2026-12-27T10:00:00.250Z");
        assertThat(dated(Map.of("Date", List.of("Sun, 27 Dec 2026 10:00:05 GMT")))
                        .clockAhead(now))
                .isEqualTo(Duration.ofMillis(4750));
        assertThat(dated(Map.of("Date", List.of("Sun, 27 Dec 2026 09:59:00 GMT")))
                        .clockAhead(now))
                .isEqualTo(Duration.ofMillis(-60_250));
        assertThat(dated(Map.of("Date", List.of("soon"))).clockAhead(now)).isZero();
        assertThat(dated(Map.of()).clockAhead(now)).isZero();
    }

    private static Reply dated(Map<String, List<String>> headers) {
        return new Reply(200, java.net.http.HttpHeaders.of(headers, (name, value) -> true), new byte[0]);
    }

    @Test
    void everyReplyMeetsTheWireRules() {
        String busy =
                "{\"errors\":[{\"code\":\"server.busy\",\"message\":\"The site is busy right now. Try again in a moment.\"}]}";
        assertThat(problems("POST", "/api/submissions", 503, "no-store", busy)).isEmpty();
        assertThat(problems("POST", "/api/submissions", 200, "private, No-Store", "{}"))
                .isEmpty();
        assertThat(problems("GET", "/api/forms/a/definition", 404, null, "<html>"))
                .isEmpty();
        assertThat(problems("GET", "/", 200, null, "<html>")).isEmpty();
        assertThat(problems("POST", "/api/pdf", 200, "no-store", "%PDF-")).isEmpty();

        // The one 501 of the wire: a form repository that cannot save.
        String readOnly = "{\"errors\":[{\"code\":\"forms.readOnly\",\"message\":\""
                + WireRules.HOST_MESSAGES.get("501 forms.readOnly") + "\"}]}";
        assertThat(problems("POST", "/api/forms", 501, "no-store", readOnly)).isEmpty();
        assertThat(problems("POST", "/api/forms", 501, "no-store", "{\"errors\":[{\"code\":\"a\"}]}"))
                .containsExactly("a server error that is not a typed 503");
        assertThat(problems("POST", "/api/forms", 500, "no-store", readOnly))
                .containsExactly("a server error that is not a typed 503");

        assertThat(problems("POST", "/api/submissions", 500, "no-store", busy))
                .containsExactly("a server error that is not a typed 503");
        assertThat(problems("POST", "/api/submissions", 200, "no-store", "<html>"))
                .containsExactly("the body is not JSON");
        assertThat(problems("POST", "/api/submissions", 200, null, "{}"))
                .containsExactly("a write's reply is not Cache-Control: no-store");
        assertThat(problems("GET", "/datum/assets/x", 404, null, "{\"errors\":[{\"code\":\"not_found\"}]}"))
                .containsExactly("an error is not Cache-Control: no-store");
        assertThat(problems("GET", "/api/x", 400, "no-store", "{\"errors\":[]}"))
                .containsExactly("the errors list is empty");
        assertThat(problems(
                        "GET",
                        "/api/x",
                        400,
                        "no-store",
                        "{\"errors\":[{\"message\":\"x\"},{\"code\":\"a\",\"field\":null,\"rule\":\"r\"}]}"))
                .containsExactly(
                        "errors[0] has no code",
                        "errors[1].field is null, not text (it is left out when there is none)",
                        "errors[1] has the member rule");

        String asked = "{\"errors\":[{\"code\":\"form.notFound\",\"message\":\"There is no form a.\"}]}";
        assertThat(problems("GET", "/api/forms/a/definition", 404, "no-store", asked))
                .containsExactly(
                        "errors[0].message is \"There is no form a.\", not \"There is no such form.\", what every host says with 404 form.notFound");
        assertThat(problems(
                        "GET",
                        "/api/x",
                        403,
                        "no-store",
                        "{\"errors\":[{\"code\":\"access.denied\",\"message\":\"Ask the office.\"}]}"))
                .as("an application words its own refusals")
                .isEmpty();
    }

    @Test
    void theCanonicalTextSortsMembersAndWritesNumbersPlainly() {
        assertThat(TckFixtures.canonicalJson(TckFixtures.JSON.readTree(
                        "{ \"b\": [1.50, 10, 0, true, null], \"a\": {\"z\":\"\u00e9\\n\"} }")))
                .isEqualTo("{\"a\":{\"z\":\"\u00e9\\n\"},\"b\":[1.5,10,0,true,null]}");
    }

    @Test
    void aLongElementAndAPkiStatusAreRead() {
        // A TimeStampResp of a rejection: SEQUENCE { SEQUENCE { INTEGER 2 } }.
        assertThat(Der.pkiStatus(new byte[] {0x30, 0x05, 0x30, 0x03, 0x02, 0x01, 0x02}))
                .isEqualTo(2);
        byte[] big = new byte[300];
        byte[] der = new byte[304];
        der[0] = 0x04;
        der[1] = (byte) 0x82;
        der[2] = 0x01;
        der[3] = 0x2c;
        System.arraycopy(big, 0, der, 4, 300);
        assertThat(Der.parse(der).content()).hasSize(300);
        assertThatThrownBy(() -> Der.parse(new byte[] {0x30, (byte) 0x80, 0, 0}))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aRejectionNamesItsFailureAndATokenItsPolicy() {
        // TimeStampResp { PKIStatusInfo { 2, failInfo badDataFormat } }: bit 5 of a BIT STRING with two unused bits.
        byte[] rejection = {0x30, 0x09, 0x30, 0x07, 0x02, 0x01, 0x02, 0x03, 0x02, 0x02, 0x04};
        assertThat(Der.failureNames(rejection, Der.BAD_DATA_FORMAT)).isTrue();
        assertThat(Der.failureNames(rejection, Der.UNACCEPTED_POLICY)).isFalse();
        assertThat(Der.failureNames(new byte[] {0x30, 0x05, 0x30, 0x03, 0x02, 0x01, 0x02}, Der.BAD_DATA_FORMAT))
                .isFalse();

        byte[] digest = new byte[32];
        byte[] query = Der.timeStampRequest(digest, BigInteger.TEN, Der.NO_SUCH_POLICY);
        assertThat(Der.parse(query).children().get(2).tag()).as("reqPolicy").isEqualTo(0x06);
        assertThat(Der.tokenPolicy(query, digest))
                .as("a request's policy follows its imprint")
                .isNull();
        // TSTInfo's order: version, policy, messageImprint.
        byte[] imprint = Arrays.copyOfRange(query, 5, 5 + 2 + query[6]);
        byte[] info = new byte[3 + Der.NO_SUCH_POLICY.length + imprint.length];
        info[0] = 0x02;
        info[1] = 0x01;
        info[2] = 0x01;
        System.arraycopy(Der.NO_SUCH_POLICY, 0, info, 3, Der.NO_SUCH_POLICY.length);
        System.arraycopy(imprint, 0, info, 3 + Der.NO_SUCH_POLICY.length, imprint.length);
        assertThat(Der.tokenPolicy(info, digest)).isEqualTo(Der.NO_SUCH_POLICY);
    }

    @Test
    void aTargetIsReadFromProperties() {
        Properties properties = new Properties();
        properties.setProperty("datum.tck.base-url", "https://forms.example/app/");
        properties.setProperty("datum.tck.capabilities", "submissions, submissions-test,FLOOD");
        properties.setProperty("datum.tck.api-path", "/v1");
        properties.setProperty("datum.tck.builder-enabled", "true");
        properties.setProperty("datum.tck.build-form", "intake");
        properties.setProperty("datum.tck.pdf-layouts", "true");
        properties.setProperty("datum.tck.pdf-seal", "true");
        properties.setProperty("datum.tck.tsa-client-key", "dtsa_x");
        properties.setProperty("datum.tck.webauthn-origin", "https://id.example");
        properties.setProperty("datum.tck.passkey-owners", "true");
        properties.setProperty("datum.tck.signing-window", "600");
        properties.setProperty("datum.tck.other-signing-form", "petition");
        properties.setProperty("datum.tck.revoke-path", "/host-check/revoke");
        properties.setProperty("datum.tck.passkey-flood", "true");
        properties.setProperty("datum.tck.header.X-Tenant", "a");
        properties.setProperty("datum.tck.person.header.Authorization", "Bearer p");
        HostTarget target = HostTck.target(properties);
        assertThat(target.baseUrl()).isEqualTo("https://forms.example/app");
        assertThat(target.api("/submissions")).isEqualTo("https://forms.example/app/v1/submissions");
        assertThat(target.assetsPath()).isEqualTo("/datum/assets");
        assertThat(target.capabilities())
                .containsExactlyInAnyOrder(Capability.SUBMISSIONS, Capability.SUBMISSIONS_TEST, Capability.FLOOD);
        assertThat(target.builderEnabled()).isTrue();
        assertThat(target.buildForm()).isEqualTo("intake");
        assertThat(target.pdfLayouts()).isTrue();
        assertThat(target.pdfSeal()).isTrue();
        assertThat(target.toBuilder().build().pdfSeal()).isTrue();
        assertThat(HostTarget.of("http://localhost").pdfSeal()).isFalse();
        assertThat(target.tsaClientKey()).isEqualTo("dtsa_x");
        assertThat(target.toBuilder().build().tsaClientKey()).isEqualTo("dtsa_x");
        assertThat(HostTarget.of("http://localhost").tsaClientKey()).isNull();
        for (HostTarget copy : List.of(target, target.toBuilder().build())) {
            assertThat(copy.webAuthnOrigin()).isEqualTo("https://id.example");
            assertThat(copy.passkeyOwners()).isTrue();
            assertThat(copy.signingWindow()).isEqualTo(600);
            assertThat(copy.otherSigningForm()).isEqualTo("petition");
            assertThat(copy.revokePath()).isEqualTo("/host-check/revoke");
            assertThat(copy.passkeyFlood()).isTrue();
        }
        HostTarget plain = HostTarget.of("http://localhost:8080/app/");
        assertThat(plain.webAuthnOrigin()).isEqualTo("http://localhost:8080");
        Map.of(
                        "https://forms.example:443", "https://forms.example",
                        "HTTPS://Forms.Example/app", "https://forms.example",
                        "http://forms.example:80", "http://forms.example",
                        "http://forms.example:443", "http://forms.example:443",
                        "https://[::1]:8443/", "https://[::1]:8443",
                        "http://forms_app:8080", "http://forms_app:8080")
                .forEach((url, origin) ->
                        assertThat(HostTarget.of(url).webAuthnOrigin()).as(url).isEqualTo(origin));
        assertThat(plain.passkeyOwners()).isFalse();
        assertThat(plain.signingWindow()).isZero();
        assertThat(plain.otherSigningForm()).isNull();
        assertThat(plain.revokePath()).isNull();
        assertThat(plain.passkeyFlood()).isFalse();
        properties.setProperty("datum.tck.signing-window", "10m");
        assertThatThrownBy(() -> HostTck.target(properties)).hasMessageContaining("signing-window takes seconds > 0");
        properties.setProperty("datum.tck.signing-window", "600");
        properties.setProperty("datum.tck.revoke-path", "revoke");
        assertThatThrownBy(() -> HostTck.target(properties)).hasMessageContaining("revoke-path must start with");
        properties.remove("datum.tck.revoke-path");
        assertThat(target.headers()).containsEntry("X-Tenant", "a");
        HttpRequest.Builder request = HttpRequest.newBuilder(java.net.URI.create("https://forms.example/"));
        target.decorator().decorate(request, "GET", HostTarget.Who.PERSON);
        assertThat(request.build().headers().firstValue("Authorization")).hasValue("Bearer p");
        HttpRequest.Builder visitor = HttpRequest.newBuilder(java.net.URI.create("https://forms.example/"));
        target.decorator().decorate(visitor, "GET", HostTarget.Who.VISITOR);
        assertThat(visitor.build().headers().map()).isEmpty();
        assertThatThrownBy(() -> HostTck.target(new Properties())).hasMessageContaining("base-url");
        assertThat(Capability.of("runtime-down")).isEqualTo(Capability.RUNTIME_DOWN);
        assertThat(Capability.SUBMISSIONS_TEST.key()).isEqualTo("submissions-test");
    }

    @Test
    void theFixturesAreTheSuitesControlVectors() {
        assertThat(TckFixtures.form().path("id").asString()).isEqualTo(TckFixtures.FORM);
        assertThat(TckFixtures.form().path("version").asString()).isEqualTo(TckFixtures.VERSION);
        assertThat(TckFixtures.goldenErrors("CTL-02")).containsExactly("required@name");
        assertThat(TckFixtures.golden()
                        .path("controls")
                        .path("CTL-01")
                        .path("accepted")
                        .asBoolean())
                .isTrue();
        assertThat(TckFixtures.envelope("CTL-04")
                        .path("submission")
                        .path("values")
                        .path("code")
                        .asString())
                .isEqualTo("abc");
        assertThat(TckFixtures.wrapped(TckFixtures.envelope("CTL-01")))
                .startsWith("{\"document\":{\"versionContext\":");
        assertThat(new String(TckFixtures.formBytes(), java.nio.charset.StandardCharsets.UTF_8))
                .contains(TckFixtures.SECRET_MARKER);
    }

    // A contract-shaped probe: the names sort alphabetically against their @Order, so JUnit's default (and an
    // alphabetical) order would run them differently. Nested classes are not picked up by surefire on their own.
    static final List<String> SEEN = Collections.synchronizedList(new ArrayList<>());

    interface OrderProbe extends HostContract {
        @Test
        @Order(1)
        default void zulu() {
            SEEN.add("zulu");
        }

        @Test
        @Order(2)
        default void alpha() {
            SEEN.add("alpha");
        }

        @Test
        @Order(Order.DEFAULT + 9000)
        default void bravoLast() {
            SEEN.add("bravoLast");
        }
    }

    static class UnannotatedRun implements OrderProbe {
        @Test
        void ownTestWithoutOrder() {
            SEEN.add("own");
        }

        @Override
        public HostTarget target() {
            return HostTarget.builder("http://127.0.0.1:9").build();
        }
    }

    @TestMethodOrder(MethodOrderer.MethodName.class)
    static class AlphabeticalRun implements OrderProbe {
        @Override
        public HostTarget target() {
            return HostTarget.builder("http://127.0.0.1:9").build();
        }
    }

    interface AbortingProbe extends HostContract {
        @Test
        default void needsAKey() {
            assumeTrue(false, "no key");
        }
    }

    static class AbortingRun implements AbortingProbe {
        @Override
        public HostTarget target() {
            return HostTarget.builder("http://127.0.0.1:9").build();
        }
    }

    private static TestExecutionSummary launch(Class<?> type) {
        LauncherDiscoveryRequest request = LauncherDiscoveryRequestBuilder.request()
                .selectors(selectClass(type))
                .enableImplicitConfigurationParameters(false)
                .build();
        SummaryGeneratingListener listener = new SummaryGeneratingListener();
        LauncherFactory.create().execute(request, listener);
        return listener.getSummary();
    }

    @Test
    void aContractClassRunsByOrderWithoutAnAnnotationOfItsOwnAndFloodComesAfterItsOwnTests() {
        SEEN.clear();
        TestExecutionSummary summary = launch(UnannotatedRun.class);
        assertThat(summary.getTotalFailureCount()).isZero();
        assertThat(SEEN).containsExactly("zulu", "alpha", "own", "bravoLast");
    }

    /** FLD-02 runs right after FLD-01, then FLD-03 and FLD-04, the numbers the Node kit's catalog gives them. */
    @Test
    void theAddressLimitCaseRunsRightAfterThePerFormFloodCase() throws Exception {
        Order perForm = FloodContract.class
                .getMethod("askingTooOftenIs429WithRetryAfter")
                .getAnnotation(Order.class);
        Order address = FloodContract.class
                .getMethod("aBodyThatDoesNotParseIsCountedBeforeTheParse")
                .getAnnotation(Order.class);
        Order pdf = FloodContract.class
                .getMethod("thePdfRoutesCountAnAddressBeforeTheyReadABody")
                .getAnnotation(Order.class);
        Order inspect = FloodContract.class
                .getMethod("theInspectRouteCountsAnAddressBeforeItReadsABody")
                .getAnnotation(Order.class);
        assertThat(perForm.value()).isEqualTo(1073741823 + 9000);
        assertThat(inspect.value()).isEqualTo(1073741823 + 9003);
        assertThat(pdf.value()).isEqualTo(1073741823 + 9002);
        assertThat(address.value()).isEqualTo(1073741823 + 9001).isEqualTo(Order.DEFAULT + 9001);
    }

    @Test
    void aContractClassThatNamesAnotherOrdererIsRefusedBeforeItsFirstTest() {
        SEEN.clear();
        TestExecutionSummary summary = launch(AlphabeticalRun.class);
        assertThat(SEEN).isEmpty();
        assertThat(summary.getTotalFailureCount()).isEqualTo(1);
        assertThat(summary.getFailures().get(0).getException()).hasMessageContaining("MethodOrderer.OrderAnnotation");
    }

    @Test
    void theExitCodeIsTwoWhenANamedCapabilityAssertedNothing() {
        TestExecutionSummary aborted = launch(AbortingRun.class);
        SEEN.clear();
        TestExecutionSummary passed = launch(UnannotatedRun.class);
        assertThat(new HostTck.Outcome(Map.of(Capability.BUILDER, aborted)).exitCode())
                .isEqualTo(2);
        assertThat(new HostTck.Outcome(Map.of(Capability.BUILDER, aborted, Capability.FORMS, passed)).unexercised())
                .containsExactly(Capability.BUILDER);
        assertThat(new HostTck.Outcome(Map.of(Capability.FORMS, passed)).exitCode())
                .isZero();
        assertThat(new HostTck.Outcome(Map.of()).exitCode()).isEqualTo(2);
        assertThat(new HostTck.Outcome(Map.of(Capability.FORMS, launch(AlphabeticalRun.class))).exitCode())
                .isEqualTo(1);
    }

    @Test
    void theBuilderContractWithoutABuildFormIsAUsageErrorAndNeverTouchesTheHost() {
        // Port 9 (discard) on loopback: a request would fail, not abort, so exit 2 proves nothing was sent.
        HostTarget target = HostTarget.builder("http://127.0.0.1:9")
                .capabilities(EnumSet.of(Capability.BUILDER))
                .build();
        StringWriter out = new StringWriter();
        HostTck.Outcome outcome = HostTck.run(target, new PrintWriter(out));
        assertThat(outcome.failed()).isZero();
        assertThat(outcome.exitCode()).as(out.toString()).isEqualTo(2);
        assertThat(out.toString()).contains("builder asserted nothing");
    }

    @Test
    void theHardeningResourcesAreInTheJar() {
        String rules = TckFixtures.hardeningRules();
        assertThat(rules)
                .startsWith("({")
                .contains(TckFixtures.LOOP)
                .contains(TckFixtures.MEMORY)
                .contains(TckFixtures.HUGE)
                .contains(TckFixtures.STRAY);
        for (String trigger :
                new String[] {TckFixtures.LOOP, TckFixtures.MEMORY, TckFixtures.HUGE, TckFixtures.STRAY}) {
            assertThat(trigger.length())
                    .as("fits the fixture's name (maxLength 40)")
                    .isLessThanOrEqualTo(40);
        }
        assertThat(getClass().getClassLoader().getResource(TckFixtures.STALE_PROGRAM))
                .isNotNull();
        assertThat(Capability.of("hardening")).isEqualTo(Capability.HARDENING);
    }

    @Test
    void theHostContextFixtureIsInTheJarWithTheFieldsTheContractReads() {
        tools.jackson.databind.JsonNode form = TckFixtures.hostContextForm();
        assertThat(form.path("id").asString()).isEqualTo(TckFixtures.HOST_CONTEXT_FORM);
        assertThat(form.path("version").asString()).isEqualTo("1");
        tools.jackson.databind.JsonNode content = form.at("/root/children/content");
        assertThat(content.get(0).path("id").asString()).isEqualTo("name");
        assertThat(content.get(1).path("id").asString()).isEqualTo("admin_note");
        assertThat(content.get(1).at("/rules/visibleWhen").asString()).isEqualTo("host.role = \"admin\"");
        assertThat(Capability.of("host-context")).isEqualTo(Capability.HOST_CONTEXT);
    }

    @Test
    void thePdfLayoutsFixtureIsInTheJarWithTheLayoutsTheContractNames() throws Exception {
        try (java.io.InputStream in =
                getClass().getClassLoader().getResourceAsStream(TckFixtures.PDF_LAYOUTS_FORM_RESOURCE)) {
            assertThat(in).as(TckFixtures.PDF_LAYOUTS_FORM_RESOURCE).isNotNull();
            tools.jackson.databind.JsonNode form = TckFixtures.JSON.readTree(in.readAllBytes());
            assertThat(form.path("id").asString()).isEqualTo(TckFixtures.PDF_LAYOUTS_FORM);
            assertThat(form.path("version").asString()).isEqualTo(TckFixtures.VERSION);
            List<String> layouts = new ArrayList<>();
            form.at("/pdf/layouts")
                    .forEach(layout -> layouts.add(layout.path("id").asString()));
            assertThat(layouts)
                    .containsExactly(
                            TckFixtures.LAYOUT_GENERATED,
                            TckFixtures.LAYOUT_TEMPLATE,
                            TckFixtures.LAYOUT_BROKEN,
                            TckFixtures.LAYOUT_UNMAPPED,
                            TckFixtures.LAYOUT_SIGNATURE,
                            TckFixtures.LAYOUT_SIGNATURE_REQUIRED);
        }
    }

    @Test
    void theFixtureWhoseAnswersChooseASignedLayoutIsInTheJar() {
        tools.jackson.databind.JsonNode form =
                TckFixtures.JSON.readTree(TckFixtures.resource(TckFixtures.PDF_CHOSEN_LAYOUTS_FORM_RESOURCE));
        assertThat(form.path("id").asString()).isEqualTo(TckFixtures.PDF_CHOSEN_LAYOUTS_FORM);
        assertThat(form.path("version").asString()).isEqualTo(TckFixtures.VERSION);
        assertThat(form.at("/pdf/defaultLayoutId").asString()).isEqualTo(TckFixtures.LAYOUT_GENERATED);
        List<String> layouts = new ArrayList<>();
        form.at("/pdf/layouts").forEach(layout -> layouts.add(layout.path("id").asString()));
        assertThat(layouts)
                .containsExactly(
                        TckFixtures.LAYOUT_GENERATED,
                        TckFixtures.LAYOUT_SIGNATURE_REQUIRED,
                        TckFixtures.LAYOUT_SIGNATURE_OWN,
                        TckFixtures.LAYOUT_SIGNATURE_LOOSE,
                        TckFixtures.LAYOUT_SIGNATURE_ROOT);
    }

    @Test
    void theSignedPdfsAreInTheJar() {
        assertThat(TckFixtures.SIGNED_PDF_RESOURCES).containsOnlyKeys("SHA-256", "SHA-384", "SHA-512");
        List<String> names = new ArrayList<>(TckFixtures.SIGNED_PDF_RESOURCES.values());
        names.add(TckFixtures.SIGNED_DETAILS_PDF_RESOURCE);
        names.add(TckFixtures.SIGNED_NO_CHANGES_PDF_RESOURCE);
        names.add(TckFixtures.SIGNED_TIMESTAMPED_PDF_RESOURCE);
        names.forEach(name -> assertThat(TckFixtures.resource(name))
                .as(name)
                .startsWith("%PDF-1.7\n".getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
        assertThat(TckFixtures.resource(TckFixtures.SIGNED_DETAILS_COUNTERSIGNATURE_RESOURCE))
                .as("an update that signs the detailed file again")
                .containsSequence("/T (Clerk)".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
    }

    @Test
    void theKitsPdfThemeIsInTheJarWithTheColourThePerRouteTestLooksFor() throws Exception {
        try (java.io.InputStream in = getClass().getClassLoader().getResourceAsStream(TckFixtures.PDF_THEME)) {
            assertThat(in).as(TckFixtures.PDF_THEME).isNotNull();
            tools.jackson.databind.JsonNode theme = TckFixtures.JSON.readTree(in.readAllBytes());
            assertThat(theme.path("id").asString()).isEqualTo(TckFixtures.PDF_THEME_ID);
            assertThat(theme.path("target").asString()).isEqualTo("pdf");
            assertThat(theme.at("/pdf/colors/text").asString()).isEqualTo(TckFixtures.PDF_THEME_TEXT);
        }
    }

    /** A one-page PDF whose content stream (Flate, as the PDF program writes it) sets this fill colour. */
    private static byte[] pdfFilling(String fill) {
        java.util.zip.Deflater deflater = new java.util.zip.Deflater();
        deflater.setInput(("BT /F1 12 Tf " + fill + " rg 72 720 Td (x) Tj ET")
                .getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
        deflater.finish();
        byte[] buffer = new byte[256];
        int n = deflater.deflate(buffer);
        deflater.end();
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        out.writeBytes("%PDF-1.7\n4 0 obj\n<< /Length "
                .concat(String.valueOf(n))
                .concat(" /Filter /FlateDecode >>\nstream\n")
                .getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
        out.write(buffer, 0, n);
        out.writeBytes("\nendstream\nendobj\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
        return out.toByteArray();
    }

    @Test
    void thePdfReaderSeesAFillColourInsideACompressedContentStream() {
        assertThat(PdfColours.setsFillColour(pdfFilling("0.0706 0.2039 0.3373"), TckFixtures.PDF_THEME_TEXT))
                .isTrue();
        assertThat(PdfColours.setsFillColour(pdfFilling("0.0667 0.0667 0.0667"), TckFixtures.PDF_THEME_TEXT))
                .as("datum-pdf's own text colour is not the kit's")
                .isFalse();
        assertThat(PdfColours.fillColours(pdfFilling(".5 0 1")))
                .singleElement()
                .satisfies(colour -> assertThat(colour).containsExactly(0.5, 0.0, 1.0));
        assertThat(PdfColours.showsText(pdfFilling("0 0 0"), "x")).isTrue();
        assertThat(PdfColours.showsText(pdfFilling("0 0 0"), "72 720 Td")).isFalse();
    }
}
