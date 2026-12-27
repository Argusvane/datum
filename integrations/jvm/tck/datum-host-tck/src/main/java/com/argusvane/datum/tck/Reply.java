package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpHeaders;
import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Optional;
import tools.jackson.databind.JsonNode;

/** One answer of the host under test, as it came over the wire. */
public record Reply(int status, HttpHeaders headers, byte[] body) {

    /** The body as UTF-8 text. */
    public String text() {
        return new String(body, StandardCharsets.UTF_8);
    }

    /** The body as Latin-1 text (a PDF, a DER file), byte for character. */
    public String bytesAsText() {
        return new String(body, StandardCharsets.ISO_8859_1);
    }

    /** The body as JSON; an {@link AssertionError} naming the status and text when it is not. */
    public JsonNode json() {
        try {
            return TckFixtures.JSON.readTree(body);
        } catch (RuntimeException e) {
            throw new AssertionError("Not JSON (" + status + "): " + text(), e);
        }
    }

    /** The first value of a header. */
    public Optional<String> header(String name) {
        return headers.firstValue(name);
    }

    /**
     * How far the host's clock is ahead of the kit's, by this reply's {@code Date}; zero where it sends none. Asked as the
     * reply arrives ({@code now}), it is never more than the clocks differ, and up to a second or two less: a {@code Date}
     * is whole seconds, and some hosts write the same one for a second.
     */
    Duration clockAhead(Instant now) {
        try {
            return header("Date")
                    .map(date -> Duration.between(now, ZonedDateTime.parse(date, DateTimeFormatter.RFC_1123_DATE_TIME)))
                    .orElse(Duration.ZERO);
        } catch (DateTimeException notADate) {
            return Duration.ZERO;
        }
    }

    /** The media type of the body without parameters, lower case ({@code application/json}), or "". */
    public String mediaType() {
        String type = header("Content-Type").orElse("");
        int semicolon = type.indexOf(';');
        return (semicolon < 0 ? type : type.substring(0, semicolon)).strip().toLowerCase(java.util.Locale.ROOT);
    }

    /** The code of the first error of a Datum error body ({@code {errors: [{code, message}]}}). */
    public String code() {
        return json().path("errors").path(0).path("code").asString();
    }

    /** Asserts a Datum refusal: this status with this code. */
    void assertRefused(int expected, String code, String what) {
        assertThat(status).as(what + ": " + this).isEqualTo(expected);
        assertThat(code()).as(what + ": " + this).isEqualTo(code);
    }

    /** Asserts what a host that verifies passkeys answers a signature on a form that takes none: 422 {@code signature.invalid}. */
    void assertSignatureRefused(String what) {
        assertRefused(422, "signature.invalid", what);
    }

    /** Asserts what a route that serves {@code GET} and not {@code HEAD} answers a {@code HEAD}: 405, with {@code Allow}. */
    void assertHeadRefused(String what) {
        assertThat(status).as("HEAD " + what + ": " + this).isEqualTo(405);
        assertThat(header("Allow").orElse("").split(",\\s*"))
                .as("HEAD " + what + ": Allow")
                .contains("GET")
                .doesNotContain("HEAD");
    }

    /** Asserts what a route that serves {@code HEAD} answers it: 200 with the media type and caching of its {@code GET}. */
    void assertHeadOf(Reply served, String what) {
        assertThat(status).as("HEAD " + what + ": " + this).isEqualTo(200);
        assertThat(mediaType()).as("HEAD " + what + ": the media type").isEqualTo(served.mediaType());
        assertThat(header("Cache-Control"))
                .as("HEAD " + what + ": Cache-Control")
                .isEqualTo(served.header("Cache-Control"));
    }

    /** For assertion messages: the status and the start of the body. */
    @Override
    public String toString() {
        String text = mediaType().startsWith("text/") || mediaType().endsWith("json")
                ? text()
                : "<" + body.length + " bytes>";
        return status + " " + (text.length() > 600 ? text.substring(0, 600) + "..." : text);
    }
}
