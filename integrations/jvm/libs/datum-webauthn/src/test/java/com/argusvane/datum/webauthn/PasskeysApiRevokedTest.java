package com.argusvane.datum.webauthn;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.tck.SoftwareAuthenticator;
import com.argusvane.datum.web.json.DatumJsonMapper;
import com.argusvane.datum.webauthn.signing.FormSigning;
import com.argusvane.datum.webauthn.web.PasskeysApi;
import com.argusvane.datum.webauthn.web.PasskeysRequest;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;

/**
 * A passkey the application revoked and kept (the {@code PasskeyRepository}'s own revoke, which no route does): 409
 * {@code passkey.revoked} on both check routes, before the challenge is looked at.
 */
class PasskeysApiRevokedTest {

    @Test
    void theCheckRoutesRefuseARevokedPasskeyWhateverTheTokenIs() {
        Passkeys site = new Passkeys();
        PasskeySubject ada = new PasskeySubject("7", "ada", "Ada");
        PasskeyRecord passkey = site.register(new SoftwareAuthenticator(), "Phone", ada);
        PasskeysApi api = new PasskeysApi(
                site.settings,
                new PasskeysApi.Options(true, ""),
                site.ceremony,
                site.challenges,
                site.repository,
                site.uses,
                site.verifier,
                key -> FormSigning.OFF,
                principal -> ada,
                null,
                DatumJsonMapper.create(65536),
                event -> {},
                site.clock);
        PasskeysRequest request = new PasskeysRequest("application/json", Map.of(), null, () -> "ada");
        byte[] check = "{\"token\":\"never-issued\",\"assertion\":{}}".getBytes(StandardCharsets.UTF_8);
        assertRefused(() -> api.check(passkey.credentialId(), check, request), "passkey.challenge");

        site.repository.revoke(passkey.id(), "the application", site.clock.instant());

        assertRefused(() -> api.checkChallenge(passkey.credentialId(), request), "passkey.revoked");
        assertRefused(() -> api.check(passkey.credentialId(), check, request), "passkey.revoked");
        // A body of another shape is still refused first.
        byte[] bare = "{}".getBytes(StandardCharsets.UTF_8);
        assertRefused(() -> api.check(passkey.credentialId(), bare, request), "passkey.bad_request");
    }

    private static void assertRefused(ThrowingCallable call, String code) {
        assertThatThrownBy(call).hasFieldOrPropertyWithValue("code", code);
    }
}
