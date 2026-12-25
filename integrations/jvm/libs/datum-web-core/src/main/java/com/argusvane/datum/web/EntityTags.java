package com.argusvane.datum.web;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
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
 * <p>{@code If-None-Match} is compared weakly, as RFC 9110 says for a read: a weak marker ({@code W/}) and the quotes
 * are taken off. {@code If-Match} guards a write, so it is read by the RFC's grammar and compared strongly
 * ({@link #preconditionHolds}).
 */
public final class EntityTags {

    /** RFC 9110 {@code entity-tag}: the weak marker, then the opaque tag with its quotes. */
    private static final Pattern TAG = Pattern.compile("(W/)?(\"[\\x21\\x23-\\x7E\\x80-\\x{10FFFF}]*+\")");

    private EntityTags() {}

    /** The hash as an entity tag: in quotes. */
    public static String of(String hash) {
        return "\"" + hash + "\"";
    }

    /** A tag's opaque value, and whether it is the wildcard: only a bare {@code *}; a quoted one is an ordinary tag. */
    private record Tag(String value, boolean wildcard) {}

    /** The tags an {@code If-None-Match} lists, in order; empty for a missing or blank header. A comma inside quotes belongs to the tag. */
    private static List<Tag> tagsOf(String header) {
        List<Tag> tags = new ArrayList<>();
        if (header == null) {
            return tags;
        }
        int at = 0;
        int length = header.length();
        while (at < length) {
            while (at < length && (header.charAt(at) == ',' || Character.isWhitespace(header.charAt(at)))) {
                at++;
            }
            if (at >= length) {
                break;
            }
            if (header.startsWith("W/", at)) {
                at += 2;
            }
            StringBuilder tag = new StringBuilder();
            boolean quoted = at < length && header.charAt(at) == '"';
            if (quoted) {
                at++;
                while (at < length && header.charAt(at) != '"') {
                    tag.append(header.charAt(at++));
                }
                at++;
                // Anything between the closing quote and the next comma is not part of the tag.
                while (at < length && header.charAt(at) != ',') {
                    at++;
                }
            } else {
                while (at < length && header.charAt(at) != ',') {
                    tag.append(header.charAt(at++));
                }
            }
            String opaque = tag.toString().strip();
            if (!opaque.isEmpty()) {
                tags.add(new Tag(opaque, !quoted && opaque.equals("*")));
            }
        }
        return tags;
    }

    /** Whether an {@code If-None-Match} header lists {@code value} or is {@code *}: the client's copy is current. */
    public static boolean matchesAny(String header, String value) {
        for (Tag tag : tagsOf(header)) {
            if (tag.wildcard() || tag.value().equals(value)) {
                return true;
            }
        }
        return false;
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
        byte[] expected = of(current).getBytes(StandardCharsets.UTF_8);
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
            boolean strong = tag.group(1) == null;
            holds |= strong & MessageDigest.isEqual(expected, tag.group(2).getBytes(StandardCharsets.UTF_8));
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
