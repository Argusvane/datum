package com.argusvane.datum.timestamp;

import java.io.ByteArrayInputStream;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What judging a token needs from a certificate, read from the certificate's own bytes: the issuer and the serial
 * number, or the key identifier, a signer is named by, and the validity.
 *
 * <p>A certificate reads when it is DER in the structure RFC 5280 gives it (the two signature algorithms the same, names
 * of text, both times whole, the key and the extensions a path is judged by as they are defined, each extension once)
 * and the JDK reads it. An x500UniqueIdentifier in a name is bits, and a subject may be empty when a critical
 * subjectAltName names it. A BOOLEAN of another value than {@code FF} is taken. The FastAPI host's reader
 * ({@code datum_core.timestamp._der.read_certificate}) refuses the same certificates, so both hosts say the same of a
 * token or a signature that carries one.
 *
 * @param certificate the certificate
 * @param der its bytes
 * @param issuer the issuer, as encoded
 * @param serial the serial number
 * @param keyIdentifier the subject key identifier, or {@code null}
 * @param notBefore when it starts to be valid
 * @param notAfter when it stops being valid
 */
record CertificateFields(
        X509Certificate certificate,
        byte[] der,
        byte[] issuer,
        BigInteger serial,
        byte[] keyIdentifier,
        Instant notBefore,
        Instant notAfter) {

    private static final String KEY_IDENTIFIER = "2.5.29.14";
    private static final String KEY_USAGE = "2.5.29.15";
    private static final String SUBJECT_ALT_NAME = "2.5.29.17";
    private static final String BASIC_CONSTRAINTS = "2.5.29.19";
    private static final String INHIBIT_ANY_POLICY = "2.5.29.54";

    /** What each element has to be of an extension that is a list. */
    private enum Element {
        GENERAL_NAME,
        /** A choice by its context tag. */
        CHOICE,
        SEQUENCE,
        /** A SEQUENCE that starts with an object identifier. */
        POLICY,
        /** A SEQUENCE of two object identifiers. */
        MAPPING,
        OID
    }

    private static final Map<String, Element> LISTS = Map.ofEntries(
            // The subject's and the issuer's other names.
            Map.entry(SUBJECT_ALT_NAME, Element.GENERAL_NAME),
            Map.entry("2.5.29.18", Element.GENERAL_NAME),
            // Where revocation lists are.
            Map.entry("2.5.29.31", Element.SEQUENCE),
            Map.entry("2.5.29.46", Element.SEQUENCE),
            // The policies, their mappings and constraints.
            Map.entry("2.5.29.32", Element.POLICY),
            Map.entry("2.5.29.33", Element.MAPPING),
            Map.entry("2.5.29.36", Element.CHOICE),
            // The extended key usage.
            Map.entry("2.5.29.37", Element.OID));

    private static final String NAME_CONSTRAINTS = "2.5.29.30";

    /** The extensions of a revocation list, which no certificate has. */
    private static final Set<String> CRL_EXTENSIONS =
            Set.of("2.5.29.20", "2.5.29.21", "2.5.29.24", "2.5.29.27", "2.5.29.28", "2.5.29.29");

    /** The tags of a GeneralName. */
    private static final Set<Integer> GENERAL_NAMES = Set.of(0xa0, 0x81, 0x82, 0xa3, 0xa4, 0xa5, 0x86, 0x87, 0x88);

    /** The octets of an address, and of one with its mask. */
    private static final Set<Integer> IP_ADDRESSES = Set.of(4, 8, 16, 32);

    private static final String RSA = "1.2.840.113549.1.1.1";
    private static final String EC = "1.2.840.10045.2.1";
    private static final String DIFFIE_HELLMAN = "1.2.840.113549.1.3.1";

    /** The curves a key is read on, each with the length of a point written {@code 04}, x, y. */
    private static final Map<String, Integer> CURVES = Map.of(
            "1.2.840.10045.3.1.7", 65,
            "1.3.132.0.33", 57,
            "1.3.132.0.34", 97,
            "1.3.132.0.35", 133,
            "1.3.132.0.10", 65,
            "1.3.36.3.3.2.8.1.1.7", 65,
            "1.3.36.3.3.2.8.1.1.11", 97,
            "1.3.36.3.3.2.8.1.1.13", 129);

    private static final int UNIVERSAL_STRING = 0x1c;

    /** The one name part that is a BIT STRING (X.520): x500UniqueIdentifier. */
    private static final String UNIQUE_IDENTIFIER = "2.5.4.45";

    /** The string types a name part has, but for a UniversalString, with the encoding its octets must hold. */
    private static final Map<Integer, Charset> TEXTS = Map.of(
            0x0c, StandardCharsets.UTF_8,
            0x12, StandardCharsets.US_ASCII,
            0x13, StandardCharsets.US_ASCII,
            // A TeletexString: whatever its octets are.
            0x14, StandardCharsets.ISO_8859_1,
            0x16, StandardCharsets.US_ASCII,
            0x1a, StandardCharsets.US_ASCII,
            0x1e, StandardCharsets.UTF_16BE);

    private static final Pattern UTC_TIME = Pattern.compile("(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})Z");
    private static final Pattern GENERALIZED_TIME =
            Pattern.compile("(\\d{4})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})Z");

    /**
     * Reads a certificate.
     *
     * @throws IllegalArgumentException when the bytes are not one
     */
    static CertificateFields read(byte[] der) {
        Der.require(der);
        Der.Fields outer = new Der.Fields(der, Der.readAll(der), Der.SEQUENCE);
        Der.Fields tbs = outer.sequence();
        Der.Node algorithm = outer.take(Der.SEQUENCE);
        requireBits(der, outer.take(Der.BIT_STRING));
        outer.end();
        Der.Node explicit = tbs.optional(0xa0);
        long version = explicit == null ? 0 : Der.readSmallInteger(der, Der.only(der, explicit, 0xa0, Der.INTEGER));
        Der.Node serial = tbs.take(Der.INTEGER);
        if (!Arrays.equals(Der.raw(der, tbs.take(Der.SEQUENCE)), Der.raw(der, algorithm))) {
            throw refused("two signature algorithms");
        }
        Algorithm.read(der, algorithm);
        Der.Node issuer = tbs.take(Der.SEQUENCE);
        requireName(der, issuer);
        if (issuer.start() == issuer.end()) {
            throw refused("an issuer without a name");
        }
        Der.Fields validity = tbs.sequence();
        Instant notBefore = time(der, validity.any());
        Instant notAfter = time(der, validity.any());
        validity.end();
        Der.Node subject = tbs.take(Der.SEQUENCE);
        requireName(der, subject);
        requireKey(der, tbs.sequence());
        // The unique identifiers, which nothing here reads.
        tbs.optional(0x81);
        tbs.optional(0x82);
        Der.Node extensions = tbs.optional(0xa3);
        tbs.end();
        // Version 1 is the default, and only version 3 (written 2) has extensions.
        if (version > 2 || (extensions != null && version != 2)) {
            throw refused("a version without those fields");
        }
        Extensions read = extensions == null
                ? new Extensions(null, false)
                : extensions(der, Der.only(der, extensions, 0xa3, Der.SEQUENCE));
        if (subject.start() == subject.end() && !read.namesSubject()) {
            throw refused("a subject without a name");
        }
        return new CertificateFields(
                certificate(der),
                der,
                Der.raw(der, issuer),
                Der.shortest(der, serial),
                read.keyIdentifier(),
                notBefore,
                notAfter);
    }

    /**
     * A SubjectPublicKeyInfo that reads: an RSA key as its two numbers, an elliptic curve key as an uncompressed point of
     * its curve's length. A key of another kind is taken as it is, but for a Diffie-Hellman one, which signs nothing.
     */
    private static void requireKey(byte[] der, Der.Fields key) {
        Der.Fields algorithm = key.sequence();
        String kind = Der.readOid(der, algorithm.take(Der.OID));
        Der.Node parameters = algorithm.any();
        algorithm.end();
        byte[] bits = requireBits(der, key.take(Der.BIT_STRING));
        key.end();
        boolean reads = switch (kind) {
            case RSA -> {
                Der.Fields numbers = new Der.Fields(bits, whole(bits, Der.SEQUENCE), Der.SEQUENCE);
                Der.shortest(bits, numbers.take(Der.INTEGER));
                Der.shortest(bits, numbers.take(Der.INTEGER));
                numbers.end();
                yield parameters != null && parameters.tag() == Der.NULL && parameters.start() == parameters.end();
            }
            case EC ->
                parameters != null
                        && bits[0] == 0x04
                        && Integer.valueOf(bits.length).equals(CURVES.get(Der.readOid(der, parameters)));
            case DIFFIE_HELLMAN -> false;
            default -> true;
        };
        if (!reads) {
            throw refused("a key that is not one");
        }
    }

    private static X509Certificate certificate(byte[] der) {
        try {
            return (X509Certificate)
                    CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(der));
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("Not a certificate.", e);
        }
    }

    /**
     * What is kept of the extensions.
     *
     * @param keyIdentifier the subject key identifier, or {@code null}
     * @param namesSubject whether there is a critical subjectAltName, which names a subject that is empty (RFC 5280
     *     4.1.2.6)
     */
    private record Extensions(byte[] keyIdentifier, boolean namesSubject) {}

    /** Reads the extensions; the ones defined here are checked. */
    private static Extensions extensions(byte[] der, Der.Node extensions) {
        byte[] found = null;
        boolean namesSubject = false;
        Set<String> seen = new HashSet<>();
        for (Der.Node extension : Der.several(der, extensions, Der.SEQUENCE, Der.SEQUENCE)) {
            Der.Fields fields = new Der.Fields(der, extension, Der.SEQUENCE);
            String kind = Der.readOid(der, fields.take(Der.OID));
            Der.Node critical = fields.optional(Der.BOOLEAN);
            byte[] value = Der.contents(der, fields.take(Der.OCTET_STRING));
            fields.end();
            if (!seen.add(kind) || CRL_EXTENSIONS.contains(kind)) {
                throw refused("an extension written twice, or one no certificate has");
            }
            if (critical != null && Der.readBoolean(der, critical) && kind.equals(SUBJECT_ALT_NAME)) {
                namesSubject = true;
            }
            switch (kind) {
                case KEY_IDENTIFIER -> found = Der.contents(value, whole(value, Der.OCTET_STRING));
                case KEY_USAGE -> requireBitString(Der.contents(value, whole(value, Der.BIT_STRING)));
                case NAME_CONSTRAINTS -> requireNameConstraints(value);
                case INHIBIT_ANY_POLICY -> Der.number(value, whole(value, Der.INTEGER));
                case BASIC_CONSTRAINTS -> {
                    Der.Fields constraints = new Der.Fields(value, whole(value, Der.SEQUENCE), Der.SEQUENCE);
                    Der.Node authority = constraints.optional(Der.BOOLEAN);
                    Der.Node path = constraints.optional(Der.INTEGER);
                    constraints.end();
                    if (authority != null) {
                        Der.readBoolean(value, authority);
                    }
                    if (path != null && Der.number(value, path).signum() < 0) {
                        throw refused("basic constraints that are not");
                    }
                }
                default -> {
                    if (LISTS.containsKey(kind)) {
                        requireList(value, LISTS.get(kind));
                    }
                }
            }
        }
        return new Extensions(found, namesSubject);
    }

    private static void requireList(byte[] value, Element element) {
        List<Der.Node> found = new Der.Fields(value, whole(value, Der.SEQUENCE), Der.SEQUENCE).rest();
        if (found.isEmpty()) {
            throw refused("an extension that lists nothing");
        }
        for (Der.Node node : found) {
            switch (element) {
                case GENERAL_NAME -> requireGeneralName(value, node);
                case CHOICE -> {
                    if (node.tag() < 0x80) {
                        throw refused("an extension that is not what its type says");
                    }
                }
                case SEQUENCE -> new Der.Fields(value, node, Der.SEQUENCE);
                case POLICY -> Der.readOid(value, new Der.Fields(value, node, Der.SEQUENCE).take(Der.OID));
                case MAPPING -> {
                    Der.Fields policies = new Der.Fields(value, node, Der.SEQUENCE);
                    Der.readOid(value, policies.take(Der.OID));
                    Der.readOid(value, policies.take(Der.OID));
                    policies.end();
                }
                case OID -> Der.readOid(value, node);
            }
        }
    }

    private static void requireGeneralName(byte[] value, Der.Node name) {
        if (name == null || !GENERAL_NAMES.contains(name.tag())) {
            throw refused("a general name that is not one");
        }
        boolean reads = true;
        switch (name.tag()) {
            case 0xa0 -> {
                // An otherName: a type and its value.
                Der.Fields other = new Der.Fields(value, name, 0xa0);
                Der.readOid(value, other.take(Der.OID));
                other.take(0xa0);
                other.end();
            }
            case 0xa4 -> requireName(value, Der.only(value, name, 0xa4, Der.SEQUENCE));
            case 0xa5 -> {
                // An ediPartyName: who assigned it, maybe, and the party.
                Der.Fields party = new Der.Fields(value, name, 0xa5);
                party.optional(0xa0);
                party.take(0xa1);
                party.end();
            }
            case 0x87 -> reads = IP_ADDRESSES.contains(name.end() - name.start());
            // A registeredID: an object identifier under another tag.
            case 0x88 -> {
                byte[] oid = Der.tlv(Der.OID, Der.contents(value, name));
                Der.readOid(oid, Der.readAll(oid));
            }
            default -> {}
        }
        if (!reads) {
            throw refused("a general name that is not one");
        }
    }

    /** NameConstraints: what is permitted and what is excluded, each a list of SEQUENCEs that start with a name. */
    private static void requireNameConstraints(byte[] value) {
        Der.Fields fields = new Der.Fields(value, whole(value, Der.SEQUENCE), Der.SEQUENCE);
        for (int tag : new int[] {0xa0, 0xa1}) {
            Der.Node subtrees = fields.optional(tag);
            for (Der.Node subtree :
                    subtrees == null ? List.<Der.Node>of() : Der.several(value, subtrees, tag, Der.SEQUENCE)) {
                requireGeneralName(value, new Der.Fields(value, subtree, Der.SEQUENCE).any());
            }
        }
        fields.end();
    }

    /** The one element an extension's value is, or a key. */
    private static Der.Node whole(byte[] value, int tag) {
        Der.require(value);
        Der.Node node = Der.readAll(value);
        if (node.tag() != tag) {
            throw refused("a value that is not what its type says");
        }
        return node;
    }

    /** A BIT STRING that holds whole octets: a signature, a key. */
    private static byte[] requireBits(byte[] der, Der.Node node) {
        if (node.end() - node.start() < 2 || der[node.start()] != 0) {
            throw refused("a bit string that is not whole octets");
        }
        return Arrays.copyOfRange(der, node.start() + 1, node.end());
    }

    /** The contents of a BIT STRING: how many bits of the last octet are unused, then the octets. */
    private static void requireBitString(byte[] contents) {
        if (contents.length == 0 || (contents[0] & 0xff) > 7 || (contents.length == 1 && contents[0] != 0)) {
            throw refused("a bit string that is not one");
        }
    }

    /** A Name that reads: a SEQUENCE, maybe empty, of SETs of a type and a text, or the bits of a unique identifier. */
    private static void requireName(byte[] der, Der.Node name) {
        for (Der.Node rdn : new Der.Fields(der, name, Der.SEQUENCE).rest()) {
            for (Der.Node attribute : Der.several(der, rdn, Der.SET, Der.SEQUENCE)) {
                Der.Fields fields = new Der.Fields(der, attribute, Der.SEQUENCE);
                String kind = Der.readOid(der, fields.take(Der.OID));
                Der.Node value = fields.any();
                fields.end();
                if (kind.equals(UNIQUE_IDENTIFIER) && value != null && value.tag() == Der.BIT_STRING) {
                    requireBitString(Der.contents(der, value));
                    continue;
                }
                if (value == null || !isText(value.tag(), Der.contents(der, value))) {
                    throw refused("a name part that is no text");
                }
            }
        }
    }

    /** Whether the octets are text, well formed in the encoding of the string type. */
    private static boolean isText(int tag, byte[] octets) {
        if (tag == UNIVERSAL_STRING) {
            // Not the JDK's UTF-32BE decoder, which takes the halves of a surrogate pair for characters.
            return octets.length % 4 == 0
                    && DistinguishedNames.codePoints(octets).allMatch(DistinguishedNames::isCharacter);
        }
        Charset encoding = TEXTS.get(tag);
        if (encoding == null) {
            return false;
        }
        try {
            encoding.newDecoder().decode(ByteBuffer.wrap(octets));
            return true;
        } catch (CharacterCodingException e) {
            return false;
        }
    }

    /** A Time of RFC 5280: UTCTime or GeneralizedTime, whole seconds and {@code Z}. */
    static Instant time(byte[] der, Der.Node node) {
        int tag = node == null ? 0 : node.tag();
        if (tag != Der.UTC_TIME && tag != Der.GENERALIZED_TIME) {
            throw refused("no time");
        }
        Matcher match = (tag == Der.UTC_TIME ? UTC_TIME : GENERALIZED_TIME)
                .matcher(new String(Der.contents(der, node), StandardCharsets.ISO_8859_1));
        if (!match.matches()) {
            throw refused("no time");
        }
        int year = Integer.parseInt(match.group(1));
        return instant(tag == Der.UTC_TIME ? year + (year < 50 ? 2000 : 1900) : year, match, 0);
    }

    /** The instant a time's fields say; a year 0, a month 13 or a second 60 is no time. */
    static Instant instant(int year, Matcher fields, int nanos) {
        List<Integer> rest = java.util.stream.IntStream.rangeClosed(2, 6)
                .mapToObj(i -> Integer.parseInt(fields.group(i)))
                .toList();
        if (year < 1) {
            throw refused("no time");
        }
        try {
            return LocalDateTime.of(year, rest.get(0), rest.get(1), rest.get(2), rest.get(3), rest.get(4), nanos)
                    .toInstant(ZoneOffset.UTC);
        } catch (DateTimeException e) {
            throw refused("no time");
        }
    }

    private static IllegalArgumentException refused(String why) {
        return new IllegalArgumentException("A certificate that does not read: " + why + ".");
    }

    /**
     * An AlgorithmIdentifier.
     *
     * @param oid the algorithm
     * @param plain whether its parameters are what a digest or a signature read here has: none, or NULL
     */
    record Algorithm(String oid, boolean plain) {

        static Algorithm read(byte[] der, Der.Node node) {
            Der.Fields fields = new Der.Fields(der, node, Der.SEQUENCE);
            String oid = Der.readOid(der, fields.take(Der.OID));
            Der.Node parameters = fields.any();
            fields.end();
            return new Algorithm(
                    oid,
                    parameters == null || (parameters.tag() == Der.NULL && parameters.start() == parameters.end()));
        }
    }
}
