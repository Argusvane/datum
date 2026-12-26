package com.argusvane.datum.web;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * HTTP entity tags (RFC 9110 section 8.8.3) for the two places a Datum facade reads or writes one: the
 * {@code ETag} of a definition or catalog (the hash in quotes) and the {@code If-None-Match} / {@code If-Match}
 * request headers, which are lists.
 *
 * <p>Spring's {@code checkNotModified} is not used: it answers 412 for a failed {@code If-Match}, where the wire
 * says 409 with the current {@code ETag}, so the facades (framework-free) decide.
 *
 * <p>Both headers are read by the RFC's grammar. {@code If-None-Match} is compared weakly, as RFC 9110 says for a read
 * ({@link #matchesAny}); {@code If-Match} is compared strongly ({@link #preconditionHolds}).
 */
public final class EntityTags {

    /** RFC 9110 {@code entity-tag}: the weak marker, then the opaque tag with its quotes. */
    private static final Pattern TAG = Pattern.compile("(W/)?(\"[\\x21\\x23-\\x7E\\x80-\\x{10FFFF}]*+\")");

    private EntityTags() {}

    /** The hash as an entity tag: in quotes. */
    public static String of(String hash) {
        return "\"" + hash + "\"";
    }

    /**
     * Whether an {@code If-None-Match} header says the client's copy is current: it is {@code *}, or a list
     * ({@code #entity-tag}, RFC 9110 section 13.1.2) with a tag, weak or strong, of {@code value}. Any value outside the
     * grammar names no copy, a hash without its quotes included.
     *
     * @param header the header's lines joined with commas, or null when the request has none
     */
    public static boolean matchesAny(String header, String value) {
        if (header == null) {
            return false;
        }
        return header.strip().equals("*") || lists(header, value, true);
    }

    /** Whether an {@code If-Match} asks for a check: no header and {@code *} (over what exists) ask for none. */
    public static boolean isConditional(String header) {
        return header != null && !header.strip().equals("*");
    }

    /**
     * Whether an {@code If-Match} precondition holds for the current value: no header at all, {@code *}, or a list
     * ({@code #entity-tag}, RFC 9110 section 13.1.1) with a strong tag equal to it. A header that is there and says
     * anything else does not hold: an empty one, a weak tag, a hash without its quotes, any value outside the grammar.
     * Compared in constant time, as the hashes guard a write.
     *
     * @param header the header's lines joined with commas, or null when the request has none
     */
    public static boolean preconditionHolds(String header, String current) {
        if (!isConditional(header)) {
            return true;
        }
        return lists(header, current, false);
    }

    /** Whether a header is a list of entity tags and one of them, a weak one only with {@code weak}, is of {@code value}. */
    private static boolean lists(String header, String value, boolean weak) {
        byte[] expected = of(value).getBytes(StandardCharsets.UTF_8);
        boolean holds = false;
        Matcher tag = TAG.matcher(header);
        int at = 0;
        int end = header.length();
        while (true) {
            while (at < end && (isBlank(header.charAt(at)) || header.charAt(at) == ',')) {
                at++;
            }
            if (at == end) {
                return holds;
            }
            if (!tag.region(at, end).lookingAt()) {
                return false;
            }
            // No short circuit: how many tags matched is not a timing signal worth leaking, and the list is short.
            boolean counts = weak || tag.group(1) == null;
            holds |= counts & MessageDigest.isEqual(expected, tag.group(2).getBytes(StandardCharsets.UTF_8));
            at = tag.end();
            while (at < end && isBlank(header.charAt(at))) {
                at++;
            }
            if (at < end && header.charAt(at) != ',') {
                return false;
            }
        }
    }

    private static boolean isBlank(char c) {
        return c == ' ' || c == '\t';
    }
}
