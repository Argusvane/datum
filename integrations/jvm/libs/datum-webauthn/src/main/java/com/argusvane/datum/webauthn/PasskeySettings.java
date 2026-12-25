package com.argusvane.datum.webauthn;

import com.argusvane.datum.core.DatumConfigurationException;
import com.argusvane.datum.webauthn.registration.PasskeyChallenges;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * {@code datum.webauthn.*}: passkey registration and passkey-signed submissions (the site's signing settings
 * and each form's), as one framework-free value
 * with the checks a host's start runs.
 * Spring's {@code DatumWebAuthnProperties} and a Quarkus config mapping would also map onto it.
 *
 * <p>Named {@code PasskeySettings} because {@link WebAuthnSettings} already names the ceremony's narrower record
 * (relying party, origins, window, anonymous, per form), which {@link #webAuthnSettings} derives from this one.
 *
 * @param enabled           turn passkeys on
 * @param rpId              the relying-party id: the registrable domain passkeys are bound to; empty means not set up
 * @param rpName            the name the browser shows for the site; empty means the application's name, else the rp-id
 * @param origins           the origins a client may write, exactly: scheme, host and port, no path
 * @param anonymous         let visitors who are not signed in make passkeys and sign
 * @param registerAtSubmit  let people register a passkey when they submit a form
 * @param window            how long a signature may take to arrive (whole seconds, at least one)
 * @param challengeTtl      how long a registration challenge holds: 10 seconds to an hour
 * @param path              the base path of the endpoints, one leading slash, no trailing slash
 * @param passkeys          passkeys sign for every form or only the one they were made on
 * @param secret            the HMAC key of registration challenges, at least 32 bytes; empty: one is made at start
 * @param labelPath         the answer (value path) that names a visitor's passkey, told to the page
 * @param keepYears         years signed submissions are kept at least (0: retention decides)
 * @param siteSigning       the form defaults ({@code mode}, {@code scope}, ...); every member set
 * @param forms             per-form overrides of the defaults, by form key; a member left null keeps the default
 * @param allowMemoryStores acknowledge single-instance use of the in-memory stores
 * @param residentKey       {@code datum.webauthn.resident-key}: required (default), preferred or discouraged
 * @param challengeSkew     {@code datum.webauthn.challenge-skew}: how far ahead of the server's clock a challenge's issue time may be (60 s)
 * @param signedAtSkew      {@code datum.webauthn.signed-at-skew}: how far apart a signature's two signing times may be (60 s)
 * @param anonymousGrace    {@code datum.webauthn.anonymous-grace}: how long an unused anonymous passkey is kept (24 h)
 */
public record PasskeySettings(
        boolean enabled,
        String rpId,
        String rpName,
        List<String> origins,
        boolean anonymous,
        boolean registerAtSubmit,
        Duration window,
        Duration challengeTtl,
        String path,
        Passkeys passkeys,
        String secret,
        String labelPath,
        int keepYears,
        FormSettings siteSigning,
        Map<String, FormSettings> forms,
        boolean allowMemoryStores,
        String residentKey,
        Duration challengeSkew,
        Duration signedAtSkew,
        Duration anonymousGrace) {

    private static final Logger LOG = LoggerFactory.getLogger("datum.webauthn");

    /** Where passkeys sign: every form, or only the form they were made at. */
    public enum Passkeys {
        SITE,
        FORM
    }

    /** {@code /api/webauthn}. */
    public static final String DEFAULT_PATH = "/api/webauthn";

    /**
     * One form's signing settings: at the site level every member is set, per form a member left null keeps the
     * site's value.
     */
    public record FormSettings(
            @Nullable String mode,
            @Nullable String scope,
            @Nullable String placement,
            @Nullable String userVerification,
            @Nullable String statement,
            @Nullable Boolean verify,
            @Nullable String unavailable) {

        /** The site defaults: off, envelope, embedded, preferred, no statement, verify, refuse. */
        public static FormSettings siteDefaults() {
            return new FormSettings("off", "envelope", "embedded", "preferred", "", true, "refuse");
        }

        /** No override at all. */
        public static FormSettings none() {
            return new FormSettings(null, null, null, null, null, null, null);
        }

        /** A builder that starts from these settings: what is not set on it is kept. */
        public Builder toBuilder() {
            return new Builder();
        }

        /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
        public final class Builder {

            private @Nullable String mode = FormSettings.this.mode;
            private @Nullable String scope = FormSettings.this.scope;
            private @Nullable String placement = FormSettings.this.placement;
            private @Nullable String userVerification = FormSettings.this.userVerification;
            private @Nullable String statement = FormSettings.this.statement;
            private @Nullable Boolean verify = FormSettings.this.verify;
            private @Nullable String unavailable = FormSettings.this.unavailable;

            private Builder() {}

            public Builder mode(@Nullable String value) {
                this.mode = value;
                return this;
            }

            public Builder scope(@Nullable String value) {
                this.scope = value;
                return this;
            }

            public Builder placement(@Nullable String value) {
                this.placement = value;
                return this;
            }

            public Builder userVerification(@Nullable String value) {
                this.userVerification = value;
                return this;
            }

            public Builder statement(@Nullable String value) {
                this.statement = value;
                return this;
            }

            public Builder verify(@Nullable Boolean value) {
                this.verify = value;
                return this;
            }

            public Builder unavailable(@Nullable String value) {
                this.unavailable = value;
                return this;
            }

            public FormSettings build() {
                return new FormSettings(mode, scope, placement, userVerification, statement, verify, unavailable);
            }
        }
    }

    public PasskeySettings {
        rpId = rpId == null ? "" : rpId;
        rpName = rpName == null ? "" : rpName;
        origins = origins == null ? List.of() : List.copyOf(origins);
        window = window == null ? WebAuthnSettings.WINDOW : window;
        // 0 means "retention decides", so a negative typo must not quietly become it: the evidence floor would vanish.
        if (keepYears < 0 || keepYears > 100) {
            throw new DatumConfigurationException(
                    "datum.webauthn.keep-years",
                    "datum.webauthn.keep-years must be between 0 and 100, not " + keepYears + ".");
        }
        challengeTtl = challengeTtl == null ? PasskeyChallenges.LIFETIME : challengeTtl;
        path = normalisePath(path);
        passkeys = passkeys == null ? Passkeys.SITE : passkeys;
        secret = secret == null ? "" : secret;
        labelPath = labelPath == null ? "" : labelPath;
        siteSigning = siteSigning == null ? FormSettings.siteDefaults() : siteSigning;
        forms = forms == null ? Map.of() : java.util.Collections.unmodifiableMap(new LinkedHashMap<>(forms));
        residentKey = residentKey == null ? WebAuthnSettings.DEFAULT_RESIDENT_KEY : residentKey;
        challengeSkew = challengeSkew == null ? WebAuthnSettings.DEFAULT_CHALLENGE_SKEW : challengeSkew;
        signedAtSkew = signedAtSkew == null ? WebAuthnSettings.DEFAULT_SIGNED_AT_SKEW : signedAtSkew;
        anonymousGrace = anonymousGrace == null ? WebAuthnSettings.DEFAULT_ANONYMOUS_GRACE : anonymousGrace;
    }

    /** What a host that set nothing runs with: passkeys off and not set up. */
    public static PasskeySettings defaults() {
        return new PasskeySettings(
                false,
                "",
                "",
                List.of(),
                false,
                true,
                WebAuthnSettings.WINDOW,
                PasskeyChallenges.LIFETIME,
                DEFAULT_PATH,
                Passkeys.SITE,
                "",
                "",
                0,
                FormSettings.siteDefaults(),
                Map.of(),
                false,
                WebAuthnSettings.DEFAULT_RESIDENT_KEY,
                WebAuthnSettings.DEFAULT_CHALLENGE_SKEW,
                WebAuthnSettings.DEFAULT_SIGNED_AT_SKEW,
                WebAuthnSettings.DEFAULT_ANONYMOUS_GRACE);
    }

    /**
     * {@code datum.webauthn.path}: one leading slash, no trailing slash.
     *
     * @throws IllegalArgumentException for an empty path
     */
    public static String normalisePath(String path) {
        String clean = path == null ? "" : path.strip();
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        if (clean.isEmpty()) {
            throw new DatumConfigurationException("datum.webauthn.path", "datum.webauthn.path must not be empty.");
        }
        return clean.startsWith("/") ? clean : "/" + clean;
    }

    /**
     * The ceremony's settings, after the start checks of the relying-party id and the origins (a value the browser
     * would reject fails the start, naming the property). Not set up (no rp-id or origins) is not a failure: a WARN
     * says so, and the endpoints answer 503 {@code signing.not_set_up}.
     *
     * @param applicationName the name the relying party falls back to when {@code rp-name} is empty
     */
    public WebAuthnSettings webAuthnSettings(String applicationName) {
        OriginChecks.validate(rpId, origins);
        String name = rpName.isEmpty() ? (applicationName == null ? "" : applicationName) : rpName;
        WebAuthnSettings settings = new WebAuthnSettings(
                rpId,
                name.isEmpty() ? rpId : name,
                origins,
                window,
                anonymous,
                passkeys == Passkeys.FORM,
                residentKey,
                challengeSkew,
                signedAtSkew,
                anonymousGrace);
        if (!settings.ready()) {
            LOG.warn(
                    "Passkeys are not set up: set datum.webauthn.rp-id and datum.webauthn.origins. Until then the passkey endpoints answer "
                            + "503 signing.not_set_up, a required form cannot be signed, and datum-webauthn health is DOWN.");
        }
        return settings;
    }

    /**
     * The challenges' HMAC key: the configured secret (at least 32 bytes), or one made now with a WARN that a
     * challenge then verifies only on the instance that issued it.
     *
     * @throws IllegalStateException for a secret shorter than 32 bytes
     */
    public byte[] secretBytes() {
        if (secret.isBlank()) {
            byte[] made = new byte[48];
            new SecureRandom().nextBytes(made);
            LOG.warn(
                    "datum.webauthn.secret is not set, so this process made one: a registration challenge can be verified only by the "
                            + "instance that issued it, and none survives a restart. Set datum.webauthn.secret (32 bytes or more, the same on every "
                            + "instance) from your secret store.");
            return made;
        }
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        if (bytes.length < 32) {
            throw new DatumConfigurationException(
                    "datum.webauthn.secret",
                    "datum.webauthn.secret must be at least 32 bytes (it is " + bytes.length + ").");
        }
        return bytes;
    }

    /**
     * {@code datum.webauthn.challenge-ttl}, checked.
     *
     * @throws IllegalStateException outside 10 seconds to an hour
     */
    public Duration checkedChallengeTtl() {
        if (challengeTtl.compareTo(PasskeyChallenges.MIN_LIFETIME) < 0
                || challengeTtl.compareTo(PasskeyChallenges.MAX_LIFETIME) > 0) {
            throw new DatumConfigurationException(
                    "datum.webauthn.challenge-ttl",
                    "datum.webauthn.challenge-ttl must be between " + PasskeyChallenges.MIN_LIFETIME.toSeconds()
                            + " seconds and " + PasskeyChallenges.MAX_LIFETIME.toMinutes() + " minutes (it is "
                            + challengeTtl + ").");
        }
        return challengeTtl;
    }

    /**
     * The multi-process policy for a store a second instance must share: refused unless
     * {@code datum.webauthn.allow-memory-stores=true} acknowledges single-instance use, then a WARN.
     *
     * @param store       the store, as the message names it ({@code replay guard (datum_passkey_use)})
     * @param consequence what a second instance or a restart would get wrong
     * @throws DatumConfigurationException without the acknowledgement, naming the fix
     */
    public void acknowledgeMemoryStore(String store, String consequence) {
        if (!allowMemoryStores) {
            throw new DatumConfigurationException(
                    "datum.webauthn",
                    "datum.webauthn has no SQL store for its " + store + ", and the in-memory one is refused because "
                            + consequence + ". Add one DataSource and run "
                            + "META-INF/datum/db/migration/<dialect>/V400__datum_webauthn.sql, define your own bean, or set "
                            + "datum.webauthn.allow-memory-stores=true to acknowledge a single instance.",
                    "Give the application a DataSource (datum.jdbc.initialize-schema makes the tables in an embedded database; "
                            + "V400__datum_webauthn.sql elsewhere), define your own store beans, or set datum.webauthn.allow-memory-stores=true "
                            + "to run a single instance on memory.");
        }
        LOG.warn(
                "datum.webauthn keeps its {} in memory (datum.webauthn.allow-memory-stores=true): {}. Single-instance use only.",
                store,
                consequence);
    }

    /** The settings with the secret masked. */
    @Override
    public String toString() {
        return "PasskeySettings[enabled=" + enabled + ", rpId=" + rpId + ", rpName=" + rpName + ", origins=" + origins
                + ", anonymous=" + anonymous + ", registerAtSubmit=" + registerAtSubmit + ", window=" + window
                + ", challengeTtl=" + challengeTtl + ", path=" + path + ", passkeys=" + passkeys + ", secret="
                + (secret == null || secret.isEmpty() ? secret : "***") + ", labelPath=" + labelPath + ", keepYears="
                + keepYears + ", siteSigning=" + siteSigning + ", forms=" + forms + ", allowMemoryStores="
                + allowMemoryStores + ", residentKey=" + residentKey + ", challengeSkew=" + challengeSkew
                + ", signedAtSkew=" + signedAtSkew + ", anonymousGrace=" + anonymousGrace + "]";
    }

    /** A builder that starts from these settings: what is not set on it is kept. */
    public Builder toBuilder() {
        return new Builder();
    }

    /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
    public final class Builder {

        private boolean enabled = PasskeySettings.this.enabled;
        private String rpId = PasskeySettings.this.rpId;
        private String rpName = PasskeySettings.this.rpName;
        private List<String> origins = PasskeySettings.this.origins;
        private boolean anonymous = PasskeySettings.this.anonymous;
        private boolean registerAtSubmit = PasskeySettings.this.registerAtSubmit;
        private Duration window = PasskeySettings.this.window;
        private Duration challengeTtl = PasskeySettings.this.challengeTtl;
        private String path = PasskeySettings.this.path;
        private Passkeys passkeys = PasskeySettings.this.passkeys;
        private String secret = PasskeySettings.this.secret;
        private String labelPath = PasskeySettings.this.labelPath;
        private int keepYears = PasskeySettings.this.keepYears;
        private FormSettings siteSigning = PasskeySettings.this.siteSigning;
        private Map<String, FormSettings> forms = PasskeySettings.this.forms;
        private boolean allowMemoryStores = PasskeySettings.this.allowMemoryStores;
        private String residentKey = PasskeySettings.this.residentKey;
        private Duration challengeSkew = PasskeySettings.this.challengeSkew;
        private Duration signedAtSkew = PasskeySettings.this.signedAtSkew;
        private Duration anonymousGrace = PasskeySettings.this.anonymousGrace;

        private Builder() {}

        public Builder enabled(boolean value) {
            this.enabled = value;
            return this;
        }

        public Builder rpId(String value) {
            this.rpId = value;
            return this;
        }

        public Builder rpName(String value) {
            this.rpName = value;
            return this;
        }

        public Builder origins(List<String> value) {
            this.origins = value;
            return this;
        }

        public Builder anonymous(boolean value) {
            this.anonymous = value;
            return this;
        }

        public Builder registerAtSubmit(boolean value) {
            this.registerAtSubmit = value;
            return this;
        }

        public Builder window(Duration value) {
            this.window = value;
            return this;
        }

        public Builder challengeTtl(Duration value) {
            this.challengeTtl = value;
            return this;
        }

        public Builder path(String value) {
            this.path = value;
            return this;
        }

        public Builder passkeys(Passkeys value) {
            this.passkeys = value;
            return this;
        }

        public Builder secret(String value) {
            this.secret = value;
            return this;
        }

        public Builder labelPath(String value) {
            this.labelPath = value;
            return this;
        }

        public Builder keepYears(int value) {
            this.keepYears = value;
            return this;
        }

        public Builder siteSigning(FormSettings value) {
            this.siteSigning = value;
            return this;
        }

        public Builder forms(Map<String, FormSettings> value) {
            this.forms = value;
            return this;
        }

        public Builder allowMemoryStores(boolean value) {
            this.allowMemoryStores = value;
            return this;
        }

        public Builder residentKey(String value) {
            this.residentKey = value;
            return this;
        }

        public Builder challengeSkew(Duration value) {
            this.challengeSkew = value;
            return this;
        }

        public Builder signedAtSkew(Duration value) {
            this.signedAtSkew = value;
            return this;
        }

        public Builder anonymousGrace(Duration value) {
            this.anonymousGrace = value;
            return this;
        }

        public PasskeySettings build() {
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
                    siteSigning,
                    forms,
                    allowMemoryStores,
                    residentKey,
                    challengeSkew,
                    signedAtSkew,
                    anonymousGrace);
        }
    }
}
