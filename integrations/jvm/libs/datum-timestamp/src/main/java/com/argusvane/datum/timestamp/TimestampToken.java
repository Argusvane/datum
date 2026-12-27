package com.argusvane.datum.timestamp;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.operator.DefaultAlgorithmNameFinder;

/**
 * An RFC 3161 TimeStampToken, read: what it vouches for, when, and by whom; like the PDF kernel's
 * {@code parseTimestampToken}, it takes a whole TimeStampResp too.
 *
 * <pre>
 * TimeStampToken ::= ContentInfo { id-signedData, SignedData {
 *   version, digestAlgorithms,
 *   encapContentInfo { id-ct-TSTInfo, [0] OCTET STRING TSTInfo },
 *   certificates [0] IMPLICIT OPTIONAL, crls [1] IMPLICIT OPTIONAL,
 *   signerInfos SET OF SignerInfo } }
 * TSTInfo ::= SEQUENCE { version, policy, messageImprint, serialNumber,
 *   genTime, accuracy OPTIONAL, ordering DEFAULT FALSE, nonce OPTIONAL,
 *   tsa [0] GeneralName OPTIONAL, extensions [1] OPTIONAL }
 * </pre>
 *
 * <p>Reads the imprint (algorithm and hash), the serial number, genTime, the policy, the certificates the token
 * carries and its one SignerInfo. Every element has to be in its place and none left over, each signed attribute
 * comes once with one value, and each certificate carried has to read ({@link CertificateFields}); anything else is no
 * token. {@link #check} says whether the token vouches for given bytes and whether its signature holds: the messageDigest
 * attribute is the digest of the TSTInfo, and the signed attributes, taken as the bytes they are, verify with the key
 * of the certificate the SignerInfo names (by issuer and serial number, or by key identifier). The signature
 * algorithm must be one listed here ({@link #SIGNATURES}: RSA PKCS#1 v1.5 or ECDSA over SHA-256, SHA-384 or SHA-512),
 * fit that key and name the SignerInfo's own digest: a token that says it is signed in any other way is never verified,
 * whatever its bytes would verify with.
 * {@link #verifyOver} checks the token as a whole, as verifying a PDF relies on it: also its content type, that
 * its signingCertificate(V2) attribute names the certificate that signed it, and genTime within that
 * certificate's validity. Whether that certificate is to be trusted is not judged here: the caller decides by
 * fingerprint or trust anchor, as {@code openssl ts -verify} does with a trust anchor.
 *
 * <p>The FastAPI host reads a token by the same rules ({@code datum_core.timestamp}), and both are held to
 * {@code integrations/shared/fixtures/timestamp-tokens.json}: damaged tokens, each with the problem it is.
 *
 * <p>Read with the module's DER reader, not Bouncy Castle's {@code TimeStampToken}: Bouncy Castle refuses at
 * construction a token without a signingCertificate attribute (this reader reads it and reports {@code binding}), and
 * re-encodes signed attributes it parsed (a TSA that did not sort them as DER asks would no longer verify). The signed
 * attributes are verified as the bytes they are, re-tagged as a SET.
 */
public final class TimestampToken {

    private static final String OID_SIGNED_DATA = "1.2.840.113549.1.7.2";
    private static final String OID_TST_INFO = "1.2.840.113549.1.9.16.1.4";
    private static final String OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";
    private static final String OID_CONTENT_TYPE = "1.2.840.113549.1.9.3";
    private static final String OID_SIGNING_CERTIFICATE = "1.2.840.113549.1.9.16.2.12";
    private static final String OID_SIGNING_CERTIFICATE_V2 = "1.2.840.113549.1.9.16.2.47";

    private static final String OID_SIGNING_TIME = "1.2.840.113549.1.9.5";

    private record Digest(String name, String jca, String signature) {}

    /** Digest algorithms by OID: the name, the JCA digest and the JCA signature prefix. */
    private static final Map<String, Digest> DIGESTS = Map.of(
            "2.16.840.1.101.3.4.2.1", new Digest("sha256", "SHA-256", "SHA256"),
            "2.16.840.1.101.3.4.2.2", new Digest("sha384", "SHA-384", "SHA384"),
            "2.16.840.1.101.3.4.2.3", new Digest("sha512", "SHA-512", "SHA512"),
            // Only to name a certificate in an old signingCertificate attribute.
            "1.3.14.3.2.26", new Digest("sha1", "SHA-1", null));

    private static final String OID_RSASSA_PSS = "1.2.840.113549.1.1.10";

    /** A signature algorithm: the JCA key it is for, and the digest it names; {@code null} when the SignerInfo's decides. */
    private record SignatureAlgorithm(String key, String digest) {}

    /** The SignerInfo signature algorithms {@link #verifies} checks. A key type's identifier names no signature. */
    private static final Map<String, SignatureAlgorithm> SIGNATURES = Map.of(
            "1.2.840.113549.1.1.1", new SignatureAlgorithm("RSA", null),
            "1.2.840.113549.1.1.11", new SignatureAlgorithm("RSA", "2.16.840.1.101.3.4.2.1"),
            "1.2.840.113549.1.1.12", new SignatureAlgorithm("RSA", "2.16.840.1.101.3.4.2.2"),
            "1.2.840.113549.1.1.13", new SignatureAlgorithm("RSA", "2.16.840.1.101.3.4.2.3"),
            "1.2.840.10045.4.3.2", new SignatureAlgorithm("EC", "2.16.840.1.101.3.4.2.1"),
            "1.2.840.10045.4.3.3", new SignatureAlgorithm("EC", "2.16.840.1.101.3.4.2.2"),
            "1.2.840.10045.4.3.4", new SignatureAlgorithm("EC", "2.16.840.1.101.3.4.2.3"));

    /** The curves the JDK's ECDSA verifies over. */
    private static final List<String> CURVES = List.of("secp256r1", "secp384r1", "secp521r1");

    /** A GeneralName's {@code directoryName}. */
    private static final int DIRECTORY_NAME = 0xa4;

    private static final Pattern GENERALIZED_TIME =
            Pattern.compile("(\\d{4})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(?:\\.(\\d+))?Z");

    /** What does not hold of a token, as {@link #verifyOver} reports it. */
    public enum Problem {
        /** The imprint is not the data's digest. */
        IMPRINT,
        /**
         * The certificate it names is not at hand or does not verify the signature, or it is signed in a way not
         * checked here.
         */
        SIGNATURE,
        /** The signingCertificate(V2) attribute does not name the certificate that signed it. */
        BINDING,
        /** genTime falls outside the signing certificate's validity. */
        TIME;

        /** The verify report's code: {@code imprint}, {@code signature}, {@code binding} or {@code time}. */
        public String code() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    /**
     * The token checked against the bytes it should vouch for.
     *
     * @param covers whether the imprint is theirs
     * @param signature whether the signature holds; {@code null} when there is no certificate at hand to check it with,
     *     or the token is signed in a way not checked here
     * @param signer the signer's certificate, or {@code null}
     */
    public record Check(boolean covers, Boolean signature, X509Certificate signer) {}

    /**
     * The token checked as a whole.
     *
     * @param covers whether the imprint is the data's
     * @param signer the certificate that signed it, when the signature holds
     * @param problem what does not hold, or {@code null} when everything holds
     */
    public record Verification(boolean covers, X509Certificate signer, Problem problem) {}

    /** The first ESSCertID(v2): the digest's name ({@code null} for one not read here), the hash, and whose it says it is. */
    private record EssCertificate(String algorithm, byte[] hash, List<byte[]> issuers, BigInteger serial) {}

    /** Who the SignerInfo says signed: an issuer and a serial number, or a key identifier. */
    private record SignerId(byte[] issuer, BigInteger serial, byte[] keyIdentifier) {

        boolean names(CertificateFields certificate) {
            return keyIdentifier != null
                    ? Arrays.equals(keyIdentifier, certificate.keyIdentifier())
                    : serial.equals(certificate.serial()) && Arrays.equals(issuer, certificate.issuer());
        }
    }

    /** What the SignerInfo holds. */
    private record Signer(
            SignerId id,
            CertificateFields.Algorithm digest,
            CertificateFields.Algorithm algorithm,
            byte[] value,
            byte[] signedAttributes,
            byte[] messageDigest,
            String contentType,
            EssCertificate certificate) {}

    /** What the TSTInfo holds. */
    private record Info(
            String policy,
            String imprint,
            byte[] hash,
            BigInteger serial,
            Instant genTime,
            String text,
            byte[] nonce) {}

    private final byte[] der;
    private final byte[] tstInfo;
    private final Info info;
    private final Signer signer;
    private final List<CertificateFields> carried;

    private TimestampToken(byte[] der, byte[] tstInfo, Info info, Signer signer, List<CertificateFields> carried) {
        this.der = der;
        this.tstInfo = tstInfo;
        this.info = info;
        this.signer = signer;
        this.carried = List.copyOf(carried);
    }

    /**
     * Reads the token out of a granted TimeStampResp.
     *
     * @throws IllegalArgumentException when the reply is not granted or holds no readable token
     */
    public static TimestampToken fromResponse(byte[] response) {
        if (!TimestampClient.granted(response)) {
            throw new IllegalArgumentException("The reply does not grant a timestamp.");
        }
        Der.Node root = Der.readAll(response);
        List<Der.Node> parts = Der.children(response, root);
        if (parts.size() < 2) {
            throw new IllegalArgumentException("The reply carries no token.");
        }
        return parseToken(Der.raw(response, parts.get(1)));
    }

    /** Whether a granted TimeStampResp carries a token, readable or not. */
    static boolean isIn(byte[] response) {
        try {
            return Der.children(response, Der.readAll(response)).size() > 1;
        } catch (RuntimeException e) {
            return false;
        }
    }

    /**
     * Reads a TimeStampToken, or the token out of a whole TimeStampResp (told apart as the PDF kernel tells them
     * apart: a reply's first field is its PKIStatusInfo SEQUENCE, a token's is its content type).
     *
     * @throws IllegalArgumentException when it is neither, or a reply that grants nothing
     */
    public static TimestampToken parse(byte[] der) {
        Der.Node root = Der.readAll(der);
        List<Der.Node> top = root.tag() == Der.SEQUENCE ? Der.children(der, root) : List.of();
        if (!top.isEmpty() && top.get(0).tag() == Der.SEQUENCE) {
            return fromResponse(der);
        }
        return parseToken(der);
    }

    /**
     * Reads a bare TimeStampToken (a CMS ContentInfo).
     *
     * @throws IllegalArgumentException when it is not one
     */
    public static TimestampToken parseToken(byte[] der) {
        der = der.clone();
        Der.require(der);
        List<Der.Node> contentInfo = new Der.Fields(der, Der.readAll(der), Der.SEQUENCE).rest();
        if (contentInfo.size() != 2
                || !Der.readOid(der, contentInfo.get(0)).equals(OID_SIGNED_DATA)
                || contentInfo.get(1).tag() != 0xa0) {
            throw new IllegalArgumentException("Not a CMS SignedData.");
        }
        Der.Fields signedData =
                new Der.Fields(der, Der.only(der, contentInfo.get(1), 0xa0, Der.SEQUENCE), Der.SEQUENCE);
        Der.number(der, signedData.take(Der.INTEGER));
        for (Der.Node algorithm : new Der.Fields(der, signedData.take(Der.SET), Der.SET).rest()) {
            CertificateFields.Algorithm.read(der, algorithm);
        }
        Der.Fields encapsulated = signedData.sequence();
        if (!Der.readOid(der, encapsulated.take(Der.OID)).equals(OID_TST_INFO)) {
            throw new IllegalArgumentException("The SignedData holds no TSTInfo.");
        }
        byte[] tstInfo = Der.contents(der, Der.only(der, encapsulated.take(0xa0), 0xa0, Der.OCTET_STRING));
        encapsulated.end();
        Der.Node certificates = signedData.optional(0xa0);
        // The revocation lists, which nothing here reads.
        signedData.optional(0xa1);
        Der.Node signerInfo = Der.only(der, signedData.take(Der.SET), Der.SET, Der.SEQUENCE);
        signedData.end();
        List<CertificateFields> carried = new ArrayList<>();
        for (Der.Node certificate :
                certificates == null ? List.<Der.Node>of() : new Der.Fields(der, certificates, 0xa0).rest()) {
            if (certificate.tag() == Der.SEQUENCE) {
                carried.add(CertificateFields.read(Der.raw(der, certificate)));
            } else if (certificate.tag() < 0xa0 || certificate.tag() > 0xa3) {
                // CertificateChoices has four more kinds, [0] to [3]: none signs a token.
                throw new IllegalArgumentException("Not a certificate.");
            }
        }
        return new TimestampToken(der, tstInfo, info(tstInfo), signer(der, signerInfo), carried);
    }

    private static Signer signer(byte[] der, Der.Node signerInfo) {
        Der.Fields fields = new Der.Fields(der, signerInfo, Der.SEQUENCE);
        Der.number(der, fields.take(Der.INTEGER));
        Der.Node keyIdentifier = fields.optional(0x80);
        SignerId id;
        if (keyIdentifier != null) {
            id = new SignerId(null, null, Der.contents(der, keyIdentifier));
        } else {
            Der.Fields named = fields.sequence();
            id = new SignerId(Der.raw(der, named.take(Der.SEQUENCE)), Der.number(der, named.take(Der.INTEGER)), null);
            named.end();
        }
        CertificateFields.Algorithm digest = CertificateFields.Algorithm.read(der, fields.take(Der.SEQUENCE));
        Der.Node attributes = fields.take(0xa0);
        CertificateFields.Algorithm algorithm = CertificateFields.Algorithm.read(der, fields.take(Der.SEQUENCE));
        byte[] value = Der.contents(der, fields.take(Der.OCTET_STRING));
        // The unsigned attributes, which nothing covers.
        fields.optional(0xa1);
        fields.end();

        Map<String, Der.Node> values = new HashMap<>();
        for (Der.Node attribute : Der.several(der, attributes, 0xa0, Der.SEQUENCE)) {
            Der.Fields parts = new Der.Fields(der, attribute, Der.SEQUENCE);
            String type = Der.readOid(der, parts.take(Der.OID));
            Der.Fields set = new Der.Fields(der, parts.take(Der.SET), Der.SET);
            parts.end();
            Der.Node only = set.any();
            set.end();
            if (only == null || values.put(type, only) != null) {
                throw new IllegalArgumentException("A signed attribute holds one value and comes once.");
            }
        }
        Der.Node contentType = values.get(OID_CONTENT_TYPE);
        Der.Node messageDigest = values.get(OID_MESSAGE_DIGEST);
        if (messageDigest != null && messageDigest.tag() != Der.OCTET_STRING) {
            throw new IllegalArgumentException("A messageDigest is an OCTET STRING.");
        }
        if (values.containsKey(OID_SIGNING_TIME)) {
            CertificateFields.time(der, values.get(OID_SIGNING_TIME));
        }
        EssCertificate v2 = essCertId(der, values.get(OID_SIGNING_CERTIFICATE_V2), true);
        EssCertificate v1 = essCertId(der, values.get(OID_SIGNING_CERTIFICATE), false);
        // Signed as a SET OF: the [0] IMPLICIT tag is replaced by SET's.
        byte[] signedAttributes = Der.raw(der, attributes);
        signedAttributes[0] = (byte) Der.SET;
        return new Signer(
                id,
                digest,
                algorithm,
                value,
                signedAttributes,
                messageDigest == null ? null : Der.contents(der, messageDigest),
                contentType == null ? null : Der.readOid(der, contentType),
                v2 == null ? v1 : v2);
    }

    private static Info info(byte[] tstInfo) {
        Der.require(tstInfo);
        Der.Fields fields = new Der.Fields(tstInfo, Der.readAll(tstInfo), Der.SEQUENCE);
        Der.number(tstInfo, fields.take(Der.INTEGER));
        String policy = Der.readOid(tstInfo, fields.take(Der.OID));
        Der.Fields imprint = fields.sequence();
        CertificateFields.Algorithm algorithm = CertificateFields.Algorithm.read(tstInfo, imprint.take(Der.SEQUENCE));
        byte[] hash = Der.contents(tstInfo, imprint.take(Der.OCTET_STRING));
        imprint.end();
        BigInteger serial = Der.number(tstInfo, fields.take(Der.INTEGER));
        String time = new String(Der.contents(tstInfo, fields.take(Der.GENERALIZED_TIME)), StandardCharsets.ISO_8859_1);
        Der.Node accuracy = fields.optional(Der.SEQUENCE);
        Der.Node ordering = fields.optional(Der.BOOLEAN);
        Der.Node nonce = fields.optional(Der.INTEGER);
        Der.Node tsa = fields.optional(0xa0);
        // The extensions, which nothing here reads.
        fields.optional(0xa1);
        fields.end();
        if (accuracy != null) {
            Der.Fields stated = new Der.Fields(tstInfo, accuracy, Der.SEQUENCE);
            for (int tag : new int[] {Der.INTEGER, 0x80, 0x81}) {
                Der.Node part = stated.optional(tag);
                if (part != null) {
                    Der.number(tstInfo, part);
                }
            }
            stated.end();
        }
        if (ordering != null) {
            Der.readBoolean(tstInfo, ordering);
        }
        if (nonce != null) {
            Der.number(tstInfo, nonce);
        }
        if (tsa != null) {
            Der.Fields names = new Der.Fields(tstInfo, tsa, 0xa0);
            Der.Node name = names.any();
            names.end();
            if (name == null) {
                throw new IllegalArgumentException("A TSTInfo whose authority has no name.");
            }
            if (name.tag() == DIRECTORY_NAME) {
                Der.only(tstInfo, name, DIRECTORY_NAME, Der.SEQUENCE);
            }
        }
        Matcher m = GENERALIZED_TIME.matcher(time);
        if (!m.matches()) {
            throw new IllegalArgumentException("A genTime that is not a UTC GeneralizedTime.");
        }
        String fraction = m.group(7) == null ? "" : m.group(7);
        // To the microsecond: a genTime a moment after the certificate's end is after it.
        int micros = Integer.parseInt((fraction + "000000").substring(0, 6));
        return new Info(
                policy,
                algorithm.oid(),
                hash,
                serial,
                CertificateFields.instant(Integer.parseInt(m.group(1)), m, micros * 1000),
                String.format(
                        "%s-%s-%sT%s:%s:%s%sZ",
                        m.group(1),
                        m.group(2),
                        m.group(3),
                        m.group(4),
                        m.group(5),
                        m.group(6),
                        fraction.isEmpty() ? "" : "." + fraction),
                nonce == null ? null : Der.raw(tstInfo, nonce));
    }

    /**
     * The name of what the token says it is signed with when that is not checked here: an algorithm, one with
     * parameters it does not have, or one that names another digest than the SignerInfo. {@code null} when it is.
     */
    private String unlistedAlgorithm() {
        String oid = signer.algorithm().oid();
        SignatureAlgorithm listed = SIGNATURES.get(oid);
        if (listed == null) {
            return oid.equals(OID_RSASSA_PSS) ? "RSASSA-PSS" : algorithmName(oid);
        }
        String digest = signer.digest().oid();
        if (sha2(digest) == null) {
            return algorithmName(digest);
        }
        if (!signer.algorithm().plain() || !signer.digest().plain()) {
            return algorithmName(oid) + " with parameters";
        }
        return listed.digest() == null || listed.digest().equals(digest)
                ? null
                : algorithmName(oid) + " with a " + algorithmName(digest) + " digest";
    }

    /** A digest something is judged by: SHA-256, SHA-384 or SHA-512, never SHA-1; {@code null} for any other. */
    private static Digest sha2(String oid) {
        Digest digest = DIGESTS.get(oid);
        return digest == null || digest.signature() == null ? null : digest;
    }

    /** An algorithm's usual name, or its object identifier. */
    private static String algorithmName(String oid) {
        return new DefaultAlgorithmNameFinder().getAlgorithmName(new ASN1ObjectIdentifier(oid));
    }

    /**
     * The first ESSCertID(v2) of a signingCertificate(V2) attribute value, or {@code null} without one; the others and
     * the policies only have to be ones.
     */
    private static EssCertificate essCertId(byte[] der, Der.Node value, boolean v2) {
        if (value == null) {
            return null;
        }
        Der.Fields fields = new Der.Fields(der, value, Der.SEQUENCE);
        Der.Node certificates = fields.take(Der.SEQUENCE);
        fields.optional(Der.SEQUENCE);
        fields.end();
        EssCertificate first = null;
        for (Der.Node certificate : Der.several(der, certificates, Der.SEQUENCE, Der.SEQUENCE)) {
            Der.Fields parts = new Der.Fields(der, certificate, Der.SEQUENCE);
            Der.Node named = v2 ? parts.optional(Der.SEQUENCE) : null;
            byte[] hash = Der.contents(der, parts.take(Der.OCTET_STRING));
            Der.Node issuerSerial = parts.optional(Der.SEQUENCE);
            parts.end();
            String algorithm = v2 ? "sha256" : "sha1";
            if (named != null) {
                Digest digest =
                        DIGESTS.get(CertificateFields.Algorithm.read(der, named).oid());
                algorithm = digest == null ? null : digest.name();
            }
            List<byte[]> issuers = new ArrayList<>();
            BigInteger serial = null;
            if (issuerSerial != null) {
                Der.Fields pair = new Der.Fields(der, issuerSerial, Der.SEQUENCE);
                for (Der.Node name : pair.sequence().rest()) {
                    if (name.tag() == DIRECTORY_NAME) {
                        issuers.add(Der.raw(der, Der.only(der, name, DIRECTORY_NAME, Der.SEQUENCE)));
                    }
                }
                serial = Der.number(der, pair.take(Der.INTEGER));
                pair.end();
            }
            if (first == null) {
                first = new EssCertificate(algorithm, hash, List.copyOf(issuers), serial);
            }
        }
        return first;
    }

    /** The TSTInfo as signed (the eContent's octets). */
    byte[] tstInfo() {
        return tstInfo.clone();
    }

    /** The TimeStampToken (a ContentInfo), DER. */
    public byte[] der() {
        return der.clone();
    }

    /**
     * The imprint's digest: {@code sha256}, {@code sha384}, {@code sha512} or {@code sha1}, or the object identifier of
     * another one, which covers nothing.
     */
    public String algorithm() {
        Digest digest = DIGESTS.get(info.imprint());
        return digest == null ? info.imprint() : digest.name();
    }

    /** The imprint, raw. */
    public byte[] hash() {
        return info.hash().clone();
    }

    /** The serial number, lowercase hex, leading zero bytes dropped ({@code 00} for zero). */
    public String serial() {
        byte[] bytes = info.serial().toByteArray();
        int skip = bytes.length > 1 && bytes[0] == 0 ? 1 : 0;
        return HexFormat.of().formatHex(bytes, skip, bytes.length);
    }

    /** genTime, whole seconds. */
    public Instant genTime() {
        return info.genTime().truncatedTo(ChronoUnit.SECONDS);
    }

    /** genTime in ISO 8601 (UTC), fractions as the token states them. */
    public String genTimeText() {
        return info.text();
    }

    /** The policy, dotted. */
    public String policy() {
        return info.policy();
    }

    /** The certificates the token carries. */
    public List<X509Certificate> certificates() {
        return carried.stream().map(CertificateFields::certificate).toList();
    }

    /** The nonce INTEGER as the token writes it (DER, whole), or {@code null} when it has none. */
    public byte[] nonce() {
        return info.nonce() == null ? null : info.nonce().clone();
    }

    /** The token wrapped as a granted TimeStampResp, as openssl ts reads it. */
    public byte[] response() {
        return Der.sequence(Der.sequence(Der.integer(0)), der);
    }

    /** Whether the imprint is the SHA-256, SHA-384 or SHA-512 of these bytes; one over another digest never is. */
    public boolean covers(byte[] data) {
        Digest digest = sha2(info.imprint());
        return digest != null && MessageDigest.isEqual(info.hash(), digest(digest.jca(), data));
    }

    /**
     * The certificate that signed the token: the one the SignerInfo names, looked for among the token's own certificates
     * and then the ones given, when the signature verifies with its key; {@code null} otherwise.
     *
     * @param candidates more certificates to look in: the host's own timestamp server's
     */
    public X509Certificate signer(List<X509Certificate> candidates) {
        CertificateFields named = named(candidates);
        return named != null && signedBy(named) ? named.certificate() : null;
    }

    /** The certificate the SignerInfo names, or {@code null} when it is not at hand. */
    private CertificateFields named(List<X509Certificate> candidates) {
        for (CertificateFields certificate : carried) {
            if (signer.id().names(certificate)) {
                return certificate;
            }
        }
        for (X509Certificate candidate : candidates) {
            try {
                CertificateFields certificate = CertificateFields.read(candidate.getEncoded());
                if (signer.id().names(certificate)) {
                    return certificate;
                }
            } catch (CertificateEncodingException | IllegalArgumentException e) {
                // One the host knows and cannot read helps no one find a signer.
            }
        }
        return null;
    }

    private boolean signedBy(CertificateFields certificate) {
        Digest digest = sha2(signer.digest().oid());
        return digest != null
                && unlistedAlgorithm() == null
                && MessageDigest.isEqual(signer.messageDigest(), digest(digest.jca(), tstInfo))
                && verifies(certificate.certificate().getPublicKey(), digest);
    }

    /**
     * The token checked against the bytes it should vouch for.
     *
     * @param data the bytes
     * @param candidates more certificates its signer may be
     */
    public Check check(byte[] data, List<X509Certificate> candidates) {
        X509Certificate certificate = signer(candidates);
        boolean checkable = unlistedAlgorithm() == null && (!carried.isEmpty() || !candidates.isEmpty());
        return new Check(
                covers(data), certificate != null ? Boolean.TRUE : (checkable ? Boolean.FALSE : null), certificate);
    }

    /**
     * The token checked as a whole, as verifying a PDF relies on it: its imprint is the digest of the data; it is
     * a CMS SignedData over a TSTInfo (the contentType attribute says so); its messageDigest is the TSTInfo's
     * digest; the signed attributes verify with the key of the certificate it names, among those it carries and the
     * candidates; its signingCertificate(V2) names that certificate (RFC 3161 section 2.4.1 requires one); and genTime falls
     * within that certificate's validity. Who the signer is, and whether to trust it, is for the caller.
     *
     * @param data the bytes the token should vouch for (a signature value)
     * @param candidates more certificates its signer may be
     */
    public Verification verifyOver(byte[] data, List<X509Certificate> candidates) {
        boolean covers = covers(data);
        CertificateFields named = OID_TST_INFO.equals(signer.contentType()) ? named(candidates) : null;
        CertificateFields signedBy = named != null && signedBy(named) ? named : null;
        Problem problem;
        if (!covers) {
            problem = Problem.IMPRINT;
        } else if (signedBy == null) {
            problem = Problem.SIGNATURE;
        } else if (!names(signedBy)) {
            problem = Problem.BINDING;
        } else if (info.genTime().isBefore(signedBy.notBefore())
                || info.genTime().isAfter(signedBy.notAfter())) {
            problem = Problem.TIME;
        } else {
            problem = null;
        }
        return new Verification(covers, signedBy == null ? null : signedBy.certificate(), problem);
    }

    /**
     * What the token is signed with when that is not checked here, for a message: an algorithm, or an elliptic curve the JDK
     * does not verify over. {@code null} when it is signed in a way that is checked, so a signature no certificate verifies
     * does not hold.
     */
    String uncheckedAlgorithm() {
        String unlisted = unlistedAlgorithm();
        if (unlisted != null) {
            return unlisted;
        }
        CertificateFields named = named(List.of());
        return named != null && onAnotherCurve(named.certificate().getPublicKey())
                ? "ECDSA on a curve other than P-256, P-384 and P-521"
                : null;
    }

    private static boolean onAnotherCurve(PublicKey publicKey) {
        if (!(publicKey instanceof ECPublicKey key)) {
            return false;
        }
        try {
            for (String curve : CURVES) {
                AlgorithmParameters parameters = AlgorithmParameters.getInstance("EC");
                parameters.init(new ECGenParameterSpec(curve));
                if (parameters
                        .getParameterSpec(ECParameterSpec.class)
                        .getCurve()
                        .equals(key.getParams().getCurve())) {
                    return false;
                }
            }
            return true;
        } catch (GeneralSecurityException e) {
            return false;
        }
    }

    /**
     * Whether the token's signingCertificate(V2) attribute names a certificate: by the hash of its bytes, and by its
     * issuer and serial number when it says them.
     */
    public boolean names(X509Certificate certificate) {
        try {
            return names(CertificateFields.read(certificate.getEncoded()));
        } catch (CertificateEncodingException | IllegalArgumentException e) {
            return false;
        }
    }

    private boolean names(CertificateFields certificate) {
        EssCertificate named = signer.certificate();
        if (named == null || named.algorithm() == null) {
            return false;
        }
        String jca = DIGESTS.values().stream()
                .filter(d -> d.name().equals(named.algorithm()))
                .findFirst()
                .orElseThrow()
                .jca();
        return MessageDigest.isEqual(named.hash(), digest(jca, certificate.der()))
                && (named.serial() == null
                        || (named.serial().equals(certificate.serial())
                                && named.issuers().stream()
                                        .anyMatch(issuer -> Arrays.equals(issuer, certificate.issuer()))));
    }

    private boolean verifies(PublicKey key, Digest digest) {
        SignatureAlgorithm listed = SIGNATURES.get(signer.algorithm().oid());
        if (!listed.key().equals(key.getAlgorithm()) || onAnotherCurve(key)) {
            return false;
        }
        try {
            Signature verifier =
                    Signature.getInstance(digest.signature() + (listed.key().equals("EC") ? "withECDSA" : "withRSA"));
            verifier.initVerify(key);
            verifier.update(signer.signedAttributes());
            return verifier.verify(signer.value());
        } catch (GeneralSecurityException | RuntimeException e) {
            return false;
        }
    }

    private static byte[] digest(String algorithm, byte[] data) {
        try {
            return MessageDigest.getInstance(algorithm).digest(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(algorithm + " is required of every Java platform", e);
        }
    }
}
