package com.argusvane.datum.timestamp;

import com.argusvane.datum.core.DatumException;

/**
 * No timestamp came from a named timestamp server: it did not
 * answer, answered with another HTTP status, did not grant a timestamp, or granted a token that does not hold over the
 * data sent. The message says, in plain English for a log, which server was asked and what went wrong, and ends with a
 * full stop; it never carries the client key, nor any user-info of the server's URL.
 */
public class TimestampClientException extends DatumException {

    private static final long serialVersionUID = 1L;

    /** The wire code a JSON error body would carry. */
    public static final String CODE = "timestamp.unavailable";

    private final int status;
    private final boolean tokenUnusable;

    /**
     * @param status the HTTP status the server answered with, or 0 when it did not answer
     * @param message what went wrong
     */
    public TimestampClientException(int status, String message) {
        this(status, message, false);
    }

    private TimestampClientException(int status, String message, boolean tokenUnusable) {
        super(CODE, 503, message);
        this.status = status;
        this.tokenUnusable = tokenUnusable;
    }

    /** The server granted a token (HTTP 200) that does not hold over the data sent. */
    public static TimestampClientException unusable(String message) {
        return new TimestampClientException(200, message, true);
    }

    public TimestampClientException(int status, String message, Throwable cause) {
        super(CODE, 503, message, cause);
        this.status = status;
        this.tokenUnusable = false;
    }

    /**
     * The HTTP status the server answered with (200 for a reply that granted nothing or a token that does not hold), or 0
     * when it did not answer.
     */
    public int status() {
        return status;
    }

    /** Whether a token came and does not hold ({@link #unusable}), rather than no token at all. */
    public boolean tokenUnusable() {
        return tokenUnusable;
    }
}
