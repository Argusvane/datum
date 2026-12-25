package com.argusvane.datum.webauthn.spring;

import com.argusvane.datum.webauthn.PasskeySettings;
import com.argusvane.datum.webauthn.PasskeySettings.Passkeys;
import com.argusvane.datum.webauthn.WebAuthnSettings;
import java.time.Duration;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code datum.webauthn.*}: passkey registration and passkey-signed submissions (the site's signing settings
 * and each form's). Off by default: a host
 * that does not set {@code enabled=true} has no passkey endpoints at all (404) and none of this module's beans.
 *
 * <p>Nothing is derived from the request's Host header: the relying-party id and the origins a client may write
 * are configured, or passkeys are not set up (the endpoints answer 503 {@code signing.not_set_up}, health is
 * DOWN). The form defaults ({@code mode}, {@code scope}, {@code placement}, {@code statement}, {@code verify},
 * {@code user-verification}, {@code unavailable}) apply to every form; {@code forms.<key>} overrides them per
 * form. An application that keeps signing settings elsewhere supplies its own {@code FormSigningSource} bean.
 *
 * <p>Unknown members are refused ({@code ignoreUnknownFields = false}) and so is a word outside a setting's set
 * ({@link PropertiesFormSigningSource}): a form key with a dot must be written {@code forms[my.form].mode}, because
 * {@code forms.my.form.mode} would be read as a form {@code my} with a member {@code form}, and a form that was
 * meant to require a signature would silently sign nothing.
 *
 * <p>The Spring binding of {@link PasskeySettings}: {@link #toSettings()} is what the library reads,
 * and {@code passkeys} binds the library's enum.
 *
 * @param enabled Turn passkeys on.
 * @param rpId The relying-party id: the registrable domain passkeys are bound to ({@code example.org}); empty means
 *     not set up.
 * @param rpName The name the browser shows for the site; empty means the rp-id.
 * @param origins The origins a client may write, exactly: scheme, host and port, no path
 *     ({@code https://forms.example.org}).
 * @param anonymous Let visitors who are not signed in make passkeys and sign.
 * @param registerAtSubmit Let people register a passkey when they submit a form (the Test context still may).
 * @param window How long a signature may take to arrive (whole seconds, at least one).
 * @param challengeTtl How long a registration challenge holds: 10 seconds to an hour (the start fails outside that),
 *     300 s by default (five minutes by default). It bounds the page's whole ceremony, from the challenge to the
 *     register call.
 * @param path The base path of the endpoints; {@code /challenge}, {@code /register} and {@code /passkeys} hang below
 *     it.
 * @param passkeys Passkeys sign for every form (site) or only the one they were made on (form).
 * @param secret The HMAC key of registration challenges: at least 32 bytes, the same on every instance. Empty: one is
 *     made at start.
 * @param labelPath The answer (value path) that names a visitor's passkey, told to the page.
 * @param testRoles The roles that may make a passkey in a form's Test context, read from the Spring Security
 *     authentication ({@code FORM_ADMIN} matches {@code ROLE_FORM_ADMIN}). Empty, the default: nobody may. Who may
 *     reach the passkey routes at all is the application's security (DatumRequestMatchers.passkeys()).
 * @param keepYears Years signed submissions are kept at least, whatever retention says (0: retention decides). For
 *     the application's retention job.
 * @param mode The form default: whether a form's submissions are signed with a passkey: off, optional or required.
 * @param scope The form default: what a signature covers: envelope, submission or values.
 * @param placement The form default: where signatures land: embedded or wrapper (what the page is told; the verifier
 *     reads both).
 * @param userVerification The form default: the user verification a signature asks for: required or preferred.
 * @param statement The form default: the statement the signer sees and signs; empty for none.
 * @param verify The form default: whether a signature that cannot be verified refuses the submission (an invalid one
 *     always does).
 * @param unavailable The form default: refuse or accept a required form's submission from a browser without passkeys.
 * @param forms Per-form overrides of the defaults above, by form key.
 * @param allowMemoryStores Acknowledge single-instance use: the passkey, replay-guard and challenge stores may live
 *     in this process's memory. Without it the application refuses to start unless a SQL store is configured (a
 *     replay guard in memory is one per process: a second instance accepts the same signed document again).
 * @param residentKey The residentKey requirement a registration asks the authenticator for: required (the default: a
 *     passkey the browser can offer without being told which), preferred or discouraged. Anything else stops the
 *     start.
 * @param challengeSkew How far ahead of this server's clock a registration challenge's issue time may be, for a
 *     challenge made on another server whose clock runs ahead. From 0 to 5 minutes.
 * @param signedAtSkew How far apart the two signing times a signature carries (the result's and the assertion's) may
 *     be. From 0 to 10 minutes.
 * @param anonymousGrace How long an anonymous passkey that signed nothing is kept before the purge removes it. From 1
 *     hour to 30 days.
 */
@ConfigurationProperties(prefix = "datum.webauthn", ignoreUnknownFields = false)
public record DatumWebAuthnProperties(
        @DefaultValue("false") boolean enabled,
        @DefaultValue("") String rpId,
        @DefaultValue("") String rpName,
        List<String> origins,
        @DefaultValue("false") boolean anonymous,
        @DefaultValue("true") boolean registerAtSubmit,
        @DefaultValue("600s") Duration window,
        @DefaultValue("300s") Duration challengeTtl,
        @DefaultValue("/api/webauthn") String path,
        @DefaultValue("site") Passkeys passkeys,
        @DefaultValue("") String secret,
        @DefaultValue("") String labelPath,
        List<String> testRoles,
        @DefaultValue("0") int keepYears,
        @DefaultValue("off") String mode,
        @DefaultValue("envelope") String scope,
        @DefaultValue("embedded") String placement,
        @DefaultValue("preferred") String userVerification,
        @DefaultValue("") String statement,
        @DefaultValue("true") boolean verify,
        @DefaultValue("refuse") String unavailable,
        Map<String, FormSettings> forms,
        @DefaultValue("false") boolean allowMemoryStores,
        String residentKey,
        Duration challengeSkew,
        Duration signedAtSkew,
        Duration anonymousGrace) {

    public DatumWebAuthnProperties {
        rpId = rpId == null ? "" : rpId.strip();
        rpName = rpName == null ? "" : rpName.strip();
        origins = origins == null ? List.of() : List.copyOf(origins);
        path = PasskeySettings.normalisePath(path);
        passkeys = passkeys == null ? Passkeys.SITE : passkeys;
        secret = secret == null ? "" : secret;
        labelPath = labelPath == null ? "" : labelPath.strip();
        testRoles = testRoles == null ? List.of() : List.copyOf(testRoles);
        // Unset is the library's own default, as in the settings' constructor.
        residentKey = residentKey == null ? WebAuthnSettings.DEFAULT_RESIDENT_KEY : residentKey;
        challengeSkew = challengeSkew == null ? WebAuthnSettings.DEFAULT_CHALLENGE_SKEW : challengeSkew;
        signedAtSkew = signedAtSkew == null ? WebAuthnSettings.DEFAULT_SIGNED_AT_SKEW : signedAtSkew;
        anonymousGrace = anonymousGrace == null ? WebAuthnSettings.DEFAULT_ANONYMOUS_GRACE : anonymousGrace;
        forms = forms == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(forms));
    }

    /** These properties as the library's settings. */
    public PasskeySettings toSettings() {
        Map<String, PasskeySettings.FormSettings> perForm = new LinkedHashMap<>();
        forms.forEach((key, form) -> perForm.put(
                key,
                form == null
                        ? null
                        : new PasskeySettings.FormSettings(
                                form.mode(),
                                form.scope(),
                                form.placement(),
                                form.userVerification(),
                                form.statement(),
                                form.verify(),
                                form.unavailable())));
        return new PasskeySettings(
                enabled,
                rpId,
                rpName,
                origins,
                anonymous,
                registerAtSubmit,
                window,
                challengeTtl,
                path,
                passkeys,
                secret,
                labelPath,
                keepYears,
                new PasskeySettings.FormSettings(
                        mode, scope, placement, userVerification, statement, verify, unavailable),
                perForm,
                allowMemoryStores,
                residentKey,
                challengeSkew,
                signedAtSkew,
                anonymousGrace);
    }

    /** Names the site only: the secret is among the values. */
    @Override
    public String toString() {
        return "DatumWebAuthnProperties[enabled=" + enabled + ", rpId=" + rpId + ", path=" + path + "]";
    }

    /**
     * One form's overrides: a field left unset keeps the default.
     *
     * @param mode This form's signing mode: off, optional or required; unset keeps the default.
     * @param scope What a signature covers: envelope, submission or values; unset keeps the default.
     * @param placement Where signatures land: embedded or wrapper; unset keeps the default.
     * @param userVerification The user verification a signature asks for: required or preferred; unset keeps the
     *     default.
     * @param statement The statement the signer sees and signs; unset keeps the default.
     * @param verify Whether a signature that cannot be verified refuses the submission; unset keeps the default.
     * @param unavailable Refuse or accept a required form's submission from a browser without passkeys; unset
     *     keeps the default.
     */
    public record FormSettings(
            String mode,
            String scope,
            String placement,
            String userVerification,
            String statement,
            Boolean verify,
            String unavailable) {}
}
