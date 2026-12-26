package com.argusvane.datum.timestamp.web;

import com.argusvane.datum.core.DatumConfigurationException;
import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * {@code datum.tsa.*}: the RFC 3161 timestamp server, as one framework-free value with its defaults and checks (integrations/jvm/README.md "Libraries and bindings"). Spring's {@code DatumTsaProperties} and a Quarkus
 * config mapping would both map onto it, so the path is normalised and the request cap checked in one place.
 *
 * @param enabled             turn the server on; off, a host has no timestamp endpoints at all (404)
 * @param path                where it answers; {@code /certificate} and {@code /certificates} hang below it
 * @param access              who may ask for a token
 * @param policy              the policy object identifier tokens name; null for the Datum default
 * @param accuracy            the accuracy tokens state (whole milliseconds, 0 to 60 s; zero states none)
 * @param maxRequestBytes     the largest request body read: 1 byte to 1 MiB (a TimeStampReq is a few hundred bytes)
 * @param floodLimit          tokens per window per client (or per address for open requests); 0 turns the limit off
 * @param floodWindow         the window both flood limits count over ({@code floodLimit} and {@code failedKeys})
 * @param signer              the signing key options: a self-signed development certificate or none
 * @param clientStore         where the client keys live
 * @param clients             client keys' SHA-256 for the properties store, each optionally as {@code label=hash}
 * @param retiredCertificates PEM locations of certificates the server signed with before, for {@code /certificates}
 * @param sessionCookies      cookie names that make a request a browser session's: such a request is refused (403). The
 *                            default is {@code ["*"]}, which refuses a request that carries any cookie; a list of names
 *                            refuses only those (case-insensitive), and {@code "*"} among them means any; empty refuses none
 * @param allowMemoryStores   acknowledge single-instance use of the in-memory serial allocator and log
 * @param acceptedPolicies    further policy object identifiers a request may ask for ({@code datum.tsa.accepted-policies});
 *                            the issuing policy is always accepted, so empty is the default
 * @param failedKeys          wrong client keys one address may present within the flood window; past them every request
 *                            from it is 429 until the window ends ({@code datum.tsa.flood.failed-keys}; 0 to 10,000,
 *                            and 0 turns the lock-out off)
 */
public record TsaSettings(
        boolean enabled,
        String path,
        Access access,
        String policy,
        Duration accuracy,
        long maxRequestBytes,
        int floodLimit,
        Duration floodWindow,
        Signer signer,
        ClientStore clientStore,
        List<String> clients,
        List<String> retiredCertificates,
        List<String> sessionCookies,
        boolean allowMemoryStores,
        List<String> acceptedPolicies,
        int failedKeys) {

    /** Wrong keys per address per window unless the host sets its own. */
    public static final int DEFAULT_FAILED_KEYS = 10;

    /** The most {@code datum.tsa.flood.failed-keys} may be. */
    public static final int MAX_FAILED_KEYS = 10_000;

    private static final Logger LOG = LoggerFactory.getLogger("datum.tsa");

    /** Who may ask for a token. */
    public enum Access {
        /** Only clients with a key (the default: an open timestamp server signs for anyone). */
        CLIENTS,
        /** Anyone; flood limits still apply per address. */
        OPEN
    }

    /** Where the client keys are kept. */
    public enum ClientStore {
        /** {@code datum.tsa.clients}: SHA-256 hashes in configuration. */
        PROPERTIES,
        /** The {@code datum_tsa_client} table (needs a DataSource). */
        JDBC
    }

    /** The largest {@code max-request-size} accepted: one mebibyte. */
    public static final long MAX_REQUEST_BYTES = 1_048_576L;

    public static final String DEFAULT_PATH = "/tsa";

    /**
     * The signing key options the library reads. The key itself comes from the host (Spring: an SSL bundle).
     *
     * @param selfSigned make a throw-away self-signed certificate at start (development only)
     */
    public record Signer(boolean selfSigned) {

        public static Signer defaults() {
            return new Signer(false);
        }
    }

    /** @throws IllegalArgumentException for a request cap outside 1 byte to 1 MiB (the start fails, naming the property) */
    public TsaSettings {
        path = normalise(path);
        access = access == null ? Access.CLIENTS : access;
        policy = policy == null || policy.isBlank() ? null : policy.strip();
        if (maxRequestBytes < 1 || maxRequestBytes > MAX_REQUEST_BYTES) {
            throw new DatumConfigurationException(
                    "datum.tsa.max-request-size",
                    "datum.tsa.max-request-size must be between 1B and 1MB, not " + maxRequestBytes + "B.");
        }
        if (floodLimit < 0) {
            throw new DatumConfigurationException(
                    "datum.tsa.flood.limit", "datum.tsa.flood.limit must be 0 (off) or more, not " + floodLimit + ".");
        }
        if (floodWindow == null || floodWindow.compareTo(Duration.ofSeconds(1)) < 0) {
            throw new DatumConfigurationException(
                    "datum.tsa.flood.window", "datum.tsa.flood.window must be at least 1s, not " + floodWindow + ".");
        }
        signer = signer == null ? Signer.defaults() : signer;
        clientStore = clientStore == null ? ClientStore.PROPERTIES : clientStore;
        clients = clients == null ? List.of() : List.copyOf(clients);
        retiredCertificates = retiredCertificates == null ? List.of() : List.copyOf(retiredCertificates);
        sessionCookies = sessionCookies == null ? List.of() : List.copyOf(sessionCookies);
        acceptedPolicies = acceptedPolicies == null ? List.of() : List.copyOf(acceptedPolicies);
        if (failedKeys < 0 || failedKeys > MAX_FAILED_KEYS) {
            throw new DatumConfigurationException(
                    "datum.tsa.flood.failed-keys",
                    "datum.tsa.flood.failed-keys must be from 0 (off) to " + MAX_FAILED_KEYS + ", not " + failedKeys
                            + ".");
        }
    }

    /** What a host that set nothing runs with: off, clients only, 16 KiB, 1000 an hour. */
    public static TsaSettings defaults() {
        return new TsaSettings(
                false,
                DEFAULT_PATH,
                Access.CLIENTS,
                null,
                Duration.ofSeconds(1),
                16 * 1024,
                1000,
                Duration.ofHours(1),
                Signer.defaults(),
                ClientStore.PROPERTIES,
                List.of(),
                List.of(),
                List.of("*"),
                false,
                List.of(),
                DEFAULT_FAILED_KEYS);
    }

    /** One leading slash, no trailing slash; blank (or just {@code /}) is {@code /tsa}. */
    public static String normalise(String path) {
        if (path == null || path.isBlank()) {
            return DEFAULT_PATH;
        }
        String trimmed = path.strip();
        if (!trimmed.startsWith("/")) {
            trimmed = "/" + trimmed;
        }
        while (trimmed.length() > 1 && trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed.equals("/") ? DEFAULT_PATH : trimmed;
    }

    /**
     * The multi-process policy for the serial store a second instance must share (the same rule as
     * {@code PasskeySettings.acknowledgeMemoryStore} in datum-webauthn): refused unless
     * {@code datum.tsa.allow-memory-stores=true} acknowledges single-instance use, then a WARN.
     *
     * @param store       the store, as the message names it ({@code serial allocator (datum_tsa_log)})
     * @param consequence what a second instance or a restart would get wrong
     * @throws DatumConfigurationException without the acknowledgement, naming the fix
     */
    public void acknowledgeMemoryStore(String store, String consequence) {
        if (!allowMemoryStores) {
            throw new DatumConfigurationException(
                    "datum.tsa",
                    "datum.tsa has no SQL store for its " + store + ", and the in-memory one is refused because "
                            + consequence + ". Add one DataSource and run "
                            + "META-INF/datum/db/migration/<dialect>/V300__datum_timestamp.sql, define your own TsaSerialAllocator bean, or set "
                            + "datum.tsa.allow-memory-stores=true to acknowledge a single instance.",
                    "Give the application a DataSource (datum.jdbc.initialize-schema makes the tables in an embedded database; "
                            + "V300__datum_timestamp.sql elsewhere), define your own TsaSerialAllocator bean, or set datum.tsa.allow-memory-stores=true "
                            + "to run a single instance on memory.");
        }
        LOG.warn(
                "datum.tsa keeps its {} in memory (datum.tsa.allow-memory-stores=true): {}. Single-instance use only.",
                store,
                consequence);
    }

    /** A builder that starts from these settings: what is not set on it is kept. */
    public Builder toBuilder() {
        return new Builder();
    }

    /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
    public final class Builder {

        private boolean enabled = TsaSettings.this.enabled;
        private String path = TsaSettings.this.path;
        private Access access = TsaSettings.this.access;
        private String policy = TsaSettings.this.policy;
        private Duration accuracy = TsaSettings.this.accuracy;
        private long maxRequestBytes = TsaSettings.this.maxRequestBytes;
        private int floodLimit = TsaSettings.this.floodLimit;
        private Duration floodWindow = TsaSettings.this.floodWindow;
        private Signer signer = TsaSettings.this.signer;
        private ClientStore clientStore = TsaSettings.this.clientStore;
        private List<String> clients = TsaSettings.this.clients;
        private List<String> retiredCertificates = TsaSettings.this.retiredCertificates;
        private List<String> sessionCookies = TsaSettings.this.sessionCookies;
        private boolean allowMemoryStores = TsaSettings.this.allowMemoryStores;
        private List<String> acceptedPolicies = TsaSettings.this.acceptedPolicies;
        private int failedKeys = TsaSettings.this.failedKeys;

        private Builder() {}

        public Builder enabled(boolean value) {
            this.enabled = value;
            return this;
        }

        public Builder path(String value) {
            this.path = value;
            return this;
        }

        public Builder access(Access value) {
            this.access = value;
            return this;
        }

        public Builder policy(String value) {
            this.policy = value;
            return this;
        }

        public Builder accuracy(Duration value) {
            this.accuracy = value;
            return this;
        }

        public Builder maxRequestBytes(long value) {
            this.maxRequestBytes = value;
            return this;
        }

        public Builder floodLimit(int value) {
            this.floodLimit = value;
            return this;
        }

        public Builder floodWindow(Duration value) {
            this.floodWindow = value;
            return this;
        }

        public Builder signer(Signer value) {
            this.signer = value;
            return this;
        }

        public Builder clientStore(ClientStore value) {
            this.clientStore = value;
            return this;
        }

        public Builder clients(List<String> value) {
            this.clients = value;
            return this;
        }

        public Builder retiredCertificates(List<String> value) {
            this.retiredCertificates = value;
            return this;
        }

        public Builder sessionCookies(List<String> value) {
            this.sessionCookies = value;
            return this;
        }

        public Builder allowMemoryStores(boolean value) {
            this.allowMemoryStores = value;
            return this;
        }

        public Builder acceptedPolicies(List<String> value) {
            this.acceptedPolicies = value;
            return this;
        }

        public Builder failedKeys(int value) {
            this.failedKeys = value;
            return this;
        }

        public TsaSettings build() {
            return new TsaSettings(
                    enabled,
                    path,
                    access,
                    policy,
                    accuracy,
                    maxRequestBytes,
                    floodLimit,
                    floodWindow,
                    signer,
                    clientStore,
                    clients,
                    retiredCertificates,
                    sessionCookies,
                    allowMemoryStores,
                    acceptedPolicies,
                    failedKeys);
        }
    }
}
