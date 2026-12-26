package com.argusvane.datum.timestamp.spring;

import com.argusvane.datum.core.DatumConfigurationException;
import com.argusvane.datum.timestamp.web.TsaSettings;
import com.argusvane.datum.timestamp.web.TsaSettings.Access;
import com.argusvane.datum.timestamp.web.TsaSettings.ClientStore;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.util.unit.DataSize;

/**
 * {@code datum.tsa.*}: the RFC 3161 timestamp server. Off by default: a host that does not set {@code enabled=true} has
 * no timestamp endpoints at all (404), and none of this module's beans besides the library.
 *
 * <p>The Spring binding of {@link TsaSettings}: {@link #toSettings()} is what the library reads, and
 * {@code access} and {@code client-store} bind the library's enums.
 *
 * @param enabled Turn the server on.
 * @param path Where it answers; {@code /certificate} and {@code /certificates} hang below it.
 * @param access Who may ask for a token: clients (a registered client key, the default) or open (anyone; flood limits
 *     still apply per address).
 * @param policy The policy object identifier tokens name; empty for the Datum default.
 * @param acceptedPolicies Further policy object identifiers (dotted) a request may ask for with reqPolicy; a token
 *     then names the policy asked for. The issuing policy ({@code policy}) is always accepted, so empty accepts that
 *     one only. Any other asked-for policy is refused with unacceptedPolicy.
 * @param accuracy The accuracy tokens state (whole milliseconds, 0 to 60 s; zero states none).
 * @param maxRequestSize The largest request body read; a TimeStampReq is a few hundred bytes.
 * @param flood {@code datum.tsa.flood.*}
 * @param signer {@code datum.tsa.signer.*}
 * @param clientStore Where the client keys live.
 * @param clients Client keys' SHA-256 (lowercase hex) for the properties store, each optionally as
 *     {@code label=hash}; make a key with {@code TsaClientKeys.generate()} and keep only
 *     {@code TsaClientKeys.hash(key)}.
 * @param retiredCertificates PEM files (a Spring resource each) of certificates the server signed with before, for
 *     {@code /certificates}.
 * @param sessionCookies Cookie names that make a request a browser session's: such a request is refused (403). The
 *     default {@code *} refuses a request that carries any cookie; a list of names refuses only those
 *     (case-insensitive), and {@code *} among them means any.
 * @param allowMemoryStores Acknowledge single-instance use of the in-memory serial allocator and log. Without a
 *     DataSource and the {@code V300__datum_timestamp.sql} migration, or an application {@code TsaSerialAllocator}
 *     bean, the start is refused unless this is true.
 */
@ConfigurationProperties("datum.tsa")
public record DatumTsaProperties(
        @DefaultValue("false") boolean enabled,
        @DefaultValue("/tsa") String path,
        @DefaultValue("clients") Access access,
        String policy,
        List<String> acceptedPolicies,
        @DefaultValue("1s") Duration accuracy,
        @DefaultValue("16KB") DataSize maxRequestSize,
        @DefaultValue Flood flood,
        @DefaultValue Signer signer,
        @DefaultValue("properties") ClientStore clientStore,
        List<String> clients,
        List<String> retiredCertificates,
        List<String> sessionCookies,
        @DefaultValue("false") boolean allowMemoryStores) {

    public DatumTsaProperties {
        path = TsaSettings.normalise(path);
        policy = policy == null || policy.isBlank() ? null : policy.strip();
        acceptedPolicies = acceptedPolicies == null ? List.of() : List.copyOf(acceptedPolicies);
        // A TimeStampReq is a few hundred bytes; none would refuse every request, and a megabyte is far more than
        // any request needs, so a bigger value is a mistake that would let each unauthenticated request buffer it.
        if (maxRequestSize == null
                || maxRequestSize.toBytes() < 1
                || maxRequestSize.toBytes() > TsaSettings.MAX_REQUEST_BYTES) {
            throw new DatumConfigurationException(
                    "datum.tsa.max-request-size",
                    "datum.tsa.max-request-size must be between 1B and 1MB, not " + maxRequestSize + ".");
        }
        clients = clients == null ? List.of() : List.copyOf(clients);
        retiredCertificates = retiredCertificates == null ? List.of() : List.copyOf(retiredCertificates);
        // Unset refuses any cookie; an empty list refuses none.
        sessionCookies = sessionCookies == null ? List.of("*") : List.copyOf(sessionCookies);
    }

    /** These properties as the library's settings. */
    public TsaSettings toSettings() {
        return new TsaSettings(
                enabled,
                path,
                access,
                policy,
                accuracy,
                maxRequestSize.toBytes(),
                flood.limit(),
                flood.window(),
                new TsaSettings.Signer(signer.selfSigned()),
                clientStore,
                clients,
                retiredCertificates,
                sessionCookies,
                allowMemoryStores,
                acceptedPolicies,
                flood.failedKeys());
    }

    /**
     * Requests allowed per window, per client (or per address for open requests).
     *
     * @param limit Tokens per window; 0 turns the limit off.
     * @param window The span both limits count over: tokens per client (or per address for open requests), and wrong
     *     keys per address.
     * @param failedKeys Wrong client keys one address may present per window; past them every request from it is 429
     *     until the window ends, whatever key it carries. From 0, which turns the lock-out off, to 10000;
     *     outside that the start stops naming this property.
     */
    public record Flood(
            @DefaultValue("1000") int limit,
            @DefaultValue("1h") Duration window,
            @DefaultValue("10") int failedKeys) {}

    /**
     * The signing key: a Spring Boot SSL bundle, or a self-signed development certificate.
     *
     * @param sslBundle The name of the SSL bundle ({@code spring.ssl.bundle.jks.<name>} or {@code .pem.<name>})
     *     whose key store holds the server's timestamp signing key and its chain; the bundle's {@code key.alias}
     *     and {@code key.password} pick and unlock the key.
     * @param selfSigned Make a throw-away self-signed certificate at start (development only; tokens verify
     *     against no one).
     */
    public record Signer(
            String sslBundle, @DefaultValue("false") boolean selfSigned) {

        public Signer {
            sslBundle = sslBundle == null || sslBundle.isBlank() ? null : sslBundle.strip();
        }
    }
}
