package com.argusvane.datum.pdf.verify;

import java.security.cert.CertificateParsingException;
import java.security.cert.X509Certificate;
import java.util.List;

/**
 * Whether a certificate's own extensions let its key sign documents. A certificate serves only the purposes its extended
 * key usage names (RFC 5280 section 4.2.1.12), and its key usage says whether the key may sign data (RFC 5280 section
 * 4.2.1.3).
 *
 * <ul>
 *   <li>An extended key usage, when there is one, names documentSigning (RFC 9336) or emailProtection. A web server's
 *       (serverAuth), a timestamp authority's (timeStamping) and anyExtendedKeyUsage alone do not serve.</li>
 *   <li>A key usage, when there is one, carries digitalSignature or nonRepudiation (contentCommitment).</li>
 * </ul>
 */
final class DocumentSignerRules {

    /** id-kp-documentSigning (RFC 9336) and id-kp-emailProtection. */
    static final List<String> PURPOSES = List.of("1.3.6.1.5.5.7.3.36", "1.3.6.1.5.5.7.3.4");

    private static final int DIGITAL_SIGNATURE = 0;
    private static final int NON_REPUDIATION = 1;

    private DocumentSignerRules() {}

    /** Whether the certificate may sign documents; an extended key usage that cannot be read is a refusal. */
    static boolean maySignDocuments(X509Certificate certificate) {
        List<String> purposes;
        try {
            purposes = certificate.getExtendedKeyUsage();
        } catch (CertificateParsingException e) {
            return false;
        }
        if (purposes != null && purposes.stream().noneMatch(PURPOSES::contains)) {
            return false;
        }
        boolean[] usage = certificate.getKeyUsage();
        return usage == null || usage[DIGITAL_SIGNATURE] || usage[NON_REPUDIATION];
    }
}
