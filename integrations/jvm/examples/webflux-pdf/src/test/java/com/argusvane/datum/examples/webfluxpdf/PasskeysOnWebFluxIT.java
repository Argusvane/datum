package com.argusvane.datum.examples.webfluxpdf;

import com.argusvane.datum.starter.test.DatumTck;
import com.argusvane.datum.tck.HostTarget;
import com.argusvane.datum.tck.PasskeysContract;
import com.argusvane.datum.tck.TckFixtures;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/**
 * The passkeys on the reactive stack, with the REAL runtime: this application with the passkey module beside it, held to the
 * host test kit's passkeys contract, as the passkeys example holds the servlet stack to it. The signing form has the other
 * settings here: user verification is preferred, a browser without passkeys passes ({@code unavailable=accept}), and the
 * signature covers the submission in a wrapper. The dry run is on, and the author may use it (SecurityConfiguration), so the
 * contract's dry-run case runs here. A challenge holds ten seconds, and the contract's last cases spend the throttle's
 * limits, 110 requests for a form and the default 600 for an address: a run stays under both until then, in one window. The
 * passkeys are in memory, which is for a test alone.
 */
@Tag("real-runtime")
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            // No key store file: nothing here prints or seals a PDF.
            "datum.pdf.signing.ssl-bundle=",
            "spring.ssl.bundle.jks.pdf-signer.keystore.location=",
            "spring.ssl.bundle.jks.pdf-signer.keystore.password=",
            "spring.ssl.bundle.jks.pdf-signer.keystore.type=",
            "datum.pdf.seal.enabled=false",
            "datum.web.throttle.limit=110",
            "datum.web.throttle.window=10m",
            "datum.web.api.endpoints.test=true",
            "datum.forms.locations=" + DatumTck.FIXTURE_FORM_B_LOCATION,
            "datum.webauthn.enabled=true",
            "datum.webauthn.allow-memory-stores=true",
            "datum.webauthn.rp-id=localhost",
            // The software authenticator is an http://localhost origin; the test server's own origin carries its port.
            "datum.webauthn.origins=http://localhost",
            "datum.webauthn.window=300s",
            // The shortest a challenge may hold: the contract waits for one to expire.
            "datum.webauthn.challenge-ttl=10s",
            "datum.webauthn.secret=an-example-secret-that-is-at-least-32-bytes-long",
            "datum.webauthn.forms.datum-security-suite-b.mode=required",
            "datum.webauthn.forms.datum-security-suite-b.scope=submission",
            "datum.webauthn.forms.datum-security-suite-b.placement=wrapper",
            "datum.webauthn.forms.datum-security-suite-b.unavailable=accept"
        })
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class PasskeysOnWebFluxIT implements PasskeysContract {

    @LocalServerPort
    int port;

    @Override
    public HostTarget target() {
        return DatumTck.localBuilder(port)
                .signingForm(TckFixtures.FORM_B)
                .webAuthnOrigin("http://localhost")
                .passkeyOwners(true)
                .signingWindow(300)
                .passkeyFlood(true)
                .decorator((request, method, who) -> {
                    String user = switch (who) {
                        case PERSON -> "author";
                        case OTHER_PERSON -> "viewer";
                        case VISITOR -> null;
                    };
                    if (user != null) {
                        byte[] credentials = (user + ":" + user).getBytes(StandardCharsets.UTF_8);
                        request.header(
                                "Authorization", "Basic " + Base64.getEncoder().encodeToString(credentials));
                    }
                })
                .build();
    }
}
