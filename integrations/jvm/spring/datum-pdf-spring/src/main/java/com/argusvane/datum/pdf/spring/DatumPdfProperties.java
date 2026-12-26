package com.argusvane.datum.pdf.spring;

import com.argusvane.datum.pdf.config.PdfSettings;
import com.argusvane.datum.springweb.config.SpringResources;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.core.io.Resource;

/**
 * {@code datum.pdf.*}: what {@code PdfService} is built from (this class only
 * holds the settings and maps them onto {@link PdfSettings}, so every host reads one set of names
 * and the checks are the library's).
 *
 * <pre>
 * datum.pdf.enabled=true
 * datum.pdf.fonts=default                     # default (Sans + Bold) | standard (five faces) | all (seven)
 * datum.pdf.signing.ssl-bundle=pdf-signer    # a Spring Boot SSL bundle (spring.ssl.bundle.jks.pdf-signer.* or .pem.*)
 * datum.pdf.signing.retired-certificates=    # PEM resource: certificates the server signed with before
 * datum.pdf.signing.trust-anchors=           # PEM resource: TSAs, and signers that may sign documents, chaining to these are "trusted"
 * datum.pdf.signing.tsa.url=                 # a timestamp server; empty: the in-process authority when active
 * datum.pdf.signing.tsa.timeout=10s
 * datum.pdf.signing.tsa.policy=            # the reqPolicy OID every request asks for (unset: none)
 * datum.pdf.signing.tsa.ssl-bundle=       # the TLS trust and client key for the timestamp server (spring.ssl.bundle.*)
 * datum.pdf.signing.tsa.bearer-token=        # or basic-user + basic-password
 * datum.pdf.seal.enabled=false
 * datum.pdf.seal.layouts=                    # empty: every layout
 * datum.pdf.seal.certify=noChanges           # noChanges | formFill | annotate | none (DocMDP P=1|2|3)
 * datum.pdf.seal.timestamp=true
 * datum.pdf.seal.reason= / location= / visible=
 * datum.pdf.seal.posted-answers=false         # true: the preset seals the PDFs of POST /pdf and /pdf/fill with the server's key
 * </pre>
 *
 * @param enabled Whether the PDF capability is on.
 * @param fonts The fonts a request carries unless the caller asks for another pack: default, standard or all.
 * @param signing {@code datum.pdf.signing.*}
 * @param seal {@code datum.pdf.seal.*}
 */
@ConfigurationProperties(prefix = "datum.pdf")
public record DatumPdfProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("default") String fonts,
        @DefaultValue Signing signing,
        @DefaultValue Seal seal) {

    /** These properties as the library's settings; a test holds the defaults equal. */
    public PdfSettings toSettings() {
        Tsa tsa = signing.tsa();
        return new PdfSettings(
                enabled,
                fonts,
                new PdfSettings.Signing(
                        SpringResources.handle(signing.retiredCertificates()),
                        SpringResources.handle(signing.trustAnchors()),
                        new PdfSettings.Tsa(
                                tsa.url(),
                                tsa.timeout(),
                                tsa.bearerToken(),
                                tsa.basicUser(),
                                tsa.basicPassword(),
                                tsa.policy())),
                new PdfSettings.Seal(
                        seal.enabled(),
                        seal.layouts(),
                        seal.certify(),
                        seal.timestamp(),
                        seal.reason(),
                        seal.location(),
                        seal.visible(),
                        seal.postedAnswers()));
    }

    /**
     * {@code datum.pdf.signing.*}: the server's key and what verification trusts.
     *
     * @param sslBundle The name of the Spring Boot SSL bundle ({@code spring.ssl.bundle.jks.<name>} or
     *     {@code .pem.<name>}) whose key store holds the server's PDF signing key and its chain; the bundle's
     *     {@code key.alias} and {@code key.password} pick and unlock the key. Boot reads, types, unlocks and can
     *     reload the store.
     * @param retiredCertificates PEM: certificates the server signed with before a rotation ("site_retired" when
     *     verified).
     * @param trustAnchors PEM: trust anchors for signers and timestamp authorities ("trusted" when verified).
     * @param tsa {@code datum.pdf.signing.tsa.*}
     */
    public record Signing(
            String sslBundle,
            Resource retiredCertificates,
            Resource trustAnchors,
            @DefaultValue Tsa tsa) {

        public Signing {
            sslBundle = sslBundle == null || sslBundle.isBlank() ? null : sslBundle.strip();
        }
    }

    /**
     * {@code datum.pdf.signing.tsa.*}: a named timestamp server for seals.
     *
     * @param url The timestamp server's URL; empty uses the in-process authority when it is active.
     * @param timeout How long a whole request may take.
     * @param sslBundle The Spring Boot SSL bundle ({@code spring.ssl.bundle.*}) for the TLS connection to the
     *     timestamp server: its trust store checks the server, its key store (when it has one) presents a client
     *     certificate. Unset: the JDK's trust.
     * @param bearerToken A bearer token sent to the named timestamp server in the Authorization header; empty for
     *     none. Never logged.
     * @param basicUser The user name for HTTP Basic authentication to the named timestamp server; empty for none.
     * @param basicPassword The password for HTTP Basic authentication to the named timestamp server. Never
     *     logged.
     * @param policy The {@code reqPolicy} object identifier (dotted) every request to the timestamp server
     *     carries, for a server that issues under several policies. Unset asks for none, and the server uses its
     *     own. Read only with {@code url}; the in-process authority issues under one policy
     *     ({@code datum.tsa.policy}).
     */
    public record Tsa(
            String url,
            @DefaultValue("10s") Duration timeout,
            String sslBundle,
            String bearerToken,
            String basicUser,
            String basicPassword,
            String policy) {

        public Tsa {
            sslBundle = sslBundle == null || sslBundle.isBlank() ? null : sslBundle.strip();
            policy = policy == null || policy.isBlank() ? null : policy.strip();
        }

        /** Names no credential: the token, the password and a URL with user-info are among the values. */
        @Override
        public String toString() {
            return "Tsa[timeout=" + timeout + ", sslBundle=" + sslBundle + ", policy=" + policy + "]";
        }
    }

    /**
     * {@code datum.pdf.seal.*}: the seal every issued PDF gets.
     *
     * @param enabled Whether issued PDFs are sealed with the server's key. Without a key, every PDF it would seal
     *     answers 503 server.unavailable.
     * @param layouts The layouts sealed; empty for every layout.
     * @param certify The certification: noChanges, formFill, annotate or none (DocMDP P=1, 2, 3, or an approval
     *     signature).
     * @param timestamp Whether to ask a timestamp server for a token over the seal, when one is available.
     * @param reason The signature's reason.
     * @param location The signature's location.
     * @param visible False for an invisible signature.
     * @param postedAnswers Whether the preset's seal on the PDFs of posted, unstored answers ({@code POST /pdf},
     *     {@code /pdf/fill}) is made with the server's key. Off: a throwaway test certificate makes it.
     *     {@code POST /pdf/sign} always seals with the server's key, whatever this says.
     */
    public record Seal(
            @DefaultValue("false") boolean enabled,
            List<String> layouts,
            @DefaultValue("noChanges") String certify,
            @DefaultValue("true") boolean timestamp,
            String reason,
            String location,
            Boolean visible,
            @DefaultValue("false") boolean postedAnswers) {

        public Seal {
            layouts = layouts == null ? List.of() : List.copyOf(layouts);
        }
    }
}
