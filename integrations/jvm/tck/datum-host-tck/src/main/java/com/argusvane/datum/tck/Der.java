package com.argusvane.datum.tck;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;

/**
 * Just enough DER for the timestamp contract, so the kit needs no ASN.1 library: it writes an RFC 3161
 * {@code TimeStampReq} and reads the {@code PKIStatus} of a {@code TimeStampResp}.
 */
public final class Der {

    /** {@code AlgorithmIdentifier} of SHA-256 (2.16.840.1.101.3.4.2.1) with NULL parameters. */
    private static final byte[] SHA256 = {
        0x30, 0x0d, 0x06, 0x09, 0x60, (byte) 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00
    };

    /** {@code PKIFailureInfo}'s bits (RFC 3161, 2.4.2) the contract looks for. */
    public static final int BAD_DATA_FORMAT = 5;

    public static final int UNACCEPTED_POLICY = 15;

    /** The DER of the policy 2.999.404 (the arc reserved for examples), which no server issues under. */
    static final byte[] NO_SUCH_POLICY = {0x06, 0x04, (byte) 0x88, 0x37, (byte) 0x83, 0x14};

    /** {@code Accuracy ::= SEQUENCE { seconds INTEGER }} of one second, as a TSTInfo carries it. */
    static final byte[] ONE_SECOND_ACCURACY = {0x30, 0x03, 0x02, 0x01, 0x01};

    private Der() {}

    /** One element: its tag, and its content bytes. */
    public record Element(int tag, byte[] content) {

        /** The elements inside a constructed element (a SEQUENCE). */
        public List<Element> children() {
            List<Element> out = new ArrayList<>();
            int at = 0;
            while (at < content.length) {
                Read read = read(content, at);
                out.add(read.element());
                at = read.next();
            }
            return out;
        }

        public BigInteger integer() {
            if (tag != 0x02) {
                throw new IllegalArgumentException("not an INTEGER: tag " + tag);
            }
            return new BigInteger(content);
        }
    }

    private record Read(Element element, int next) {}

    /** The outermost element of {@code der}. */
    public static Element parse(byte[] der) {
        Read read = read(der, 0);
        if (read.next() != der.length) {
            throw new IllegalArgumentException("bytes after the outermost element");
        }
        return read.element();
    }

    private static Read read(byte[] in, int at) {
        int tag = in[at] & 0xff;
        int length = in[at + 1] & 0xff;
        int start = at + 2;
        if (length > 0x80) {
            int count = length & 0x7f;
            length = 0;
            for (int i = 0; i < count; i++) {
                length = (length << 8) | (in[start + i] & 0xff);
            }
            start += count;
        } else if (length == 0x80) {
            throw new IllegalArgumentException("indefinite length is not DER");
        }
        byte[] content = java.util.Arrays.copyOfRange(in, start, start + length);
        return new Read(new Element(tag, content), start + length);
    }

    private static byte[] tlv(int tag, byte[]... parts) {
        ByteArrayOutputStream content = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            content.writeBytes(part);
        }
        byte[] body = content.toByteArray();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(tag);
        if (body.length < 0x80) {
            out.write(body.length);
        } else {
            byte[] length = BigInteger.valueOf(body.length).toByteArray();
            int skip = length[0] == 0 ? 1 : 0;
            out.write(0x80 | (length.length - skip));
            out.write(length, skip, length.length - skip);
        }
        out.writeBytes(body);
        return out.toByteArray();
    }

    /**
     * A version 1 {@code TimeStampReq} over a SHA-256 digest, with a nonce and {@code certReq} TRUE (what
     * {@code openssl ts -query -sha256 -cert} sends).
     */
    public static byte[] timeStampRequest(byte[] sha256, BigInteger nonce) {
        return timeStampRequest(sha256, nonce, new byte[0]);
    }

    /** The same query for a token under {@code reqPolicy}, the DER of an OBJECT IDENTIFIER (empty: none named). */
    static byte[] timeStampRequest(byte[] sha256, BigInteger nonce, byte[] reqPolicy) {
        return tlv(
                0x30,
                tlv(0x02, BigInteger.ONE.toByteArray()),
                messageImprint(sha256),
                reqPolicy,
                tlv(0x02, nonce.toByteArray()),
                tlv(0x01, new byte[] {(byte) 0xff}));
    }

    /** The {@code MessageImprint} of a SHA-256 digest, as the request sends it and the token's TSTInfo repeats it. */
    private static byte[] messageImprint(byte[] sha256) {
        return tlv(0x30, SHA256, tlv(0x04, sha256));
    }

    /**
     * The policy a token over this digest was issued under, as the DER of its OBJECT IDENTIFIER: TSTInfo is version,
     * policy, messageImprint, so it is the identifier that ends where the imprint begins. Null when the reply holds no such
     * token.
     */
    static byte[] tokenPolicy(byte[] timeStampResp, byte[] sha256) {
        int end = indexOf(timeStampResp, messageImprint(sha256));
        for (int at = end - 3; at >= 0 && end - at <= 128; at--) {
            if (timeStampResp[at] == 0x06 && timeStampResp[at + 1] == end - at - 2) {
                return java.util.Arrays.copyOfRange(timeStampResp, at, end);
            }
        }
        return null;
    }

    /** Whether a rejection's {@code PKIStatusInfo} names this {@code PKIFailureInfo} bit (bit 0 is the BIT STRING's first). */
    static boolean failureNames(byte[] timeStampResp, int bit) {
        for (Element part : parse(timeStampResp).children().get(0).children()) {
            // The content's first byte counts the unused bits of the last one.
            if (part.tag() == 0x03 && part.content().length > 1 + bit / 8) {
                return (part.content()[1 + bit / 8] >> (7 - bit % 8) & 1) == 1;
            }
        }
        return false;
    }

    /** The {@code PKIStatus} of a {@code TimeStampResp} (0 granted, 1 granted with modifications, 2 rejection, ...). */
    public static int pkiStatus(byte[] timeStampResp) {
        Element response = parse(timeStampResp);
        Element statusInfo = response.children().get(0);
        return statusInfo.children().get(0).integer().intValueExact();
    }

    /** Whether {@code needle} occurs in {@code haystack}. */
    public static boolean contains(byte[] haystack, byte[] needle) {
        return indexOf(haystack, needle) >= 0;
    }

    private static int indexOf(byte[] haystack, byte[] needle) {
        outer:
        for (int i = 0; i + needle.length <= haystack.length; i++) {
            for (int j = 0; j < needle.length; j++) {
                if (haystack[i + j] != needle[j]) {
                    continue outer;
                }
            }
            return i;
        }
        return -1;
    }
}
