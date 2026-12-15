package com.argusvane.datum.pdf;

import com.argusvane.datum.core.contracts.pdf.PdfSigningHandoff;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.Signature;
import java.security.cert.X509Certificate;
import java.util.List;

/**
 * What the host checks on either side of the server's key, so the key signs only what this server delivers and
 * {@code complete} is handed only a value it may embed: the sandboxed program's signing handoff is never signed on
 * its word, and a signer's value is verified with its own certificate before it goes back to the program.
 */
final class SigningChecks {

    private SigningChecks() {}

    /**
     * The handoff is over the prepared bytes, checked before the server's key signs anything ({@code complete}
     * re-derives it all from the bytes, but only after the key has made a value, so the key would otherwise sign what
     * the sandboxed program handed out): the byte range is {@code [0, a, b, c]} with {@code a < b} and {@code b + c} the
     * file's length (one gap, reaching the end, as {@code complete} requires); {@code digest} is the SHA-256 over
     * those ranges; {@code toBeSignedDigest} is the SHA-256 of {@code toBeSigned}; and {@code toBeSigned} is a DER
     * SET of attributes holding exactly one {@code messageDigest} whose one value is that digest. So a program answer
     * shaped otherwise (a bug reachable from answer values or a template) cannot make the key sign attributes of
     * anything but the file this server delivers.
     */
    static void requireHandoffOver(byte[] prepared, PdfSigningHandoff signing, byte[] toBeSigned) {
        List<Long> range = signing.byteRange();
        if (range == null || range.size() != 4 || range.stream().anyMatch(n -> n == null || n < 0)) {
            throw PdfException.signature("The PDF program's signing handoff has no byte range of four offsets.");
        }
        long a = range.get(1);
        long b = range.get(2);
        long c = range.get(3);
        if (range.get(0) != 0 || a >= b || b + c != prepared.length) {
            throw PdfException.signature(
                    "The PDF program's byte range does not cover the prepared file but for one gap.");
        }
        MessageDigest sha256 = sha256Digest();
        sha256.update(prepared, 0, (int) a);
        sha256.update(prepared, (int) b, (int) c);
        byte[] digest = sha256.digest();
        byte[] said = Base64Strict.decode(signing.digest());
        if (said == null || !MessageDigest.isEqual(digest, said)) {
            throw PdfException.signature("The PDF program's digest is not the digest of the prepared file.");
        }
        byte[] toBeSignedDigest = Base64Strict.decode(signing.toBeSignedDigest());
        if (toBeSignedDigest == null || !MessageDigest.isEqual(sha256Digest().digest(toBeSigned), toBeSignedDigest)) {
            throw PdfException.signature(
                    "The PDF program's toBeSignedDigest is not the digest of what it handed out to sign.");
        }
        byte[] inAttributes = Der.messageDigest(toBeSigned);
        if (inAttributes == null || !MessageDigest.isEqual(digest, inAttributes)) {
            throw PdfException.signature(
                    "The signed attributes the PDF program handed out are not over the prepared file.");
        }
    }

    /**
     * The value a signer handed back is one {@code complete} may embed, checked before it is (a stricter host check:
     * an ECDSA signer must hand over
     * DER, never P1363, or complete refuses): an ECDSA value is a DER {@code SEQUENCE} of two {@code INTEGER}s, and
     * every value verifies over {@code toBeSigned} with the leaf certificate's key.
     */
    static void requireUsableValue(byte[] value, byte[] toBeSigned, String algorithm, X509Certificate leaf) {
        if (value == null || value.length == 0) {
            throw PdfException.signature("The server's key gave no signature value.");
        }
        String jca;
        if ("RSASSA-PKCS1-v1_5-SHA256".equals(algorithm)) {
            jca = "SHA256withRSA";
        } else if ("ECDSA-P256-SHA256".equals(algorithm) || "ECDSA-P384-SHA256".equals(algorithm)) {
            if (!Der.isEcdsaSignature(value)) {
                throw PdfException.signature(
                        "The server's key gave an ECDSA value that is not DER (a P1363 r||s value?): the signer must "
                                + "use SHA256withECDSA.");
            }
            jca = "SHA256withECDSA";
        } else {
            throw PdfException.signature(
                    "The PDF asks for a signature algorithm this server does not make: " + algorithm + ".");
        }
        try {
            Signature verifier = Signature.getInstance(jca);
            verifier.initVerify(leaf.getPublicKey());
            verifier.update(toBeSigned);
            if (!verifier.verify(value)) {
                throw PdfException.signature("The server's signature value does not verify with its own certificate.");
            }
        } catch (GeneralSecurityException e) {
            throw PdfException.signature("The server's signature value does not verify with its own certificate.", e);
        }
    }

    private static MessageDigest sha256Digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required of every Java platform", e);
        }
    }
}
