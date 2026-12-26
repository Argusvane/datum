package com.argusvane.datum.web;

import java.util.List;
import java.util.function.Function;
import org.jspecify.annotations.Nullable;

/**
 * The two conditional headers of a read, each with its lines joined with commas (RFC 9110 section 5.3), so both web
 * stacks read a repeated header alike; null when the request has none. {@link EntityTags} judges them.
 *
 * @param ifMatch     {@code If-Match}: the copy the caller insists on
 * @param ifNoneMatch {@code If-None-Match}: the copies the caller holds
 */
public record Preconditions(
        @Nullable String ifMatch, @Nullable String ifNoneMatch) {

    /** A read with no condition. */
    public static final Preconditions NONE = new Preconditions(null, null);

    /** The conditions of a request, given the lines of each of its headers by name. */
    public static Preconditions of(Function<String, List<String>> headerLines) {
        return new Preconditions(joined(headerLines.apply("If-Match")), joined(headerLines.apply("If-None-Match")));
    }

    private static @Nullable String joined(List<String> lines) {
        return lines.isEmpty() ? null : String.join(",", lines);
    }
}
