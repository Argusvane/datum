package com.argusvane.datum.web.error;

import java.util.Map;
import org.jspecify.annotations.Nullable;

/**
 * The one sentence a refusal carries for its status and code, the same on every host: the table of site/docs/codes.md
 * ("What a host says with a code"), which the FastAPI host's {@code http/messages.py} holds too. A sentence is fixed
 * text, so nothing a caller sent is ever in it. A code that is not here has the words of the place that refuses: the
 * form's own, a hook's, the kernel's for an author.
 */
public final class HostMessages {

    private static final String CANNOT_BE_CHECKED = "Submissions cannot be checked right now. Try again later.";

    private static final Map<String, String> SENTENCES = Map.ofEntries(
            Map.entry("400 layout.notTemplate", "The layout to fill is not a template layout."),
            Map.entry("400 pdf.notAPdf", "The file is not a PDF."),
            Map.entry("400 pdf.unreadable", "The PDF cannot be read for verification."),
            Map.entry("403 access.denied", "You may not do this."),
            Map.entry("404 form.notFound", "There is no such form."),
            Map.entry("404 layout.notFound", "The form has no such PDF layout."),
            Map.entry("404 data_source.notFound", "There is no such data source."),
            Map.entry("404 certificate.notFound", "This server has no PDF signing certificate."),
            Map.entry("404 signing.off", "This form is not signed."),
            Map.entry("404 passkey.notFound", "There is no such passkey."),
            Map.entry(
                    "409 form.exists",
                    "A form with this id exists already: open it to change it, or give this one another id."),
            Map.entry("413 bad_document", "The body is larger than the limit."),
            Map.entry("415 unsupported_media_type", "The Content-Type is not supported."),
            Map.entry("429 flood", "Too many requests. Try again later."),
            Map.entry("503 server.busy", "The site is busy checking other submissions. Try again in a moment."),
            Map.entry("503 server.unavailable", CANNOT_BE_CHECKED),
            Map.entry("503 validator_unavailable", CANNOT_BE_CHECKED),
            Map.entry("503 data_source.unavailable", "The data source is not available right now."),
            Map.entry("503 signing.not_set_up", "Passkeys are not set up on this site."),
            Map.entry("503 wasm.execution_error", "The form could not be processed: the run did not finish."),
            Map.entry("503 outcome_too_large", "The form could not be processed: its result is too large."),
            Map.entry("503 definition.tooDeep", "The form could not be processed: it is nested too deep."));

    private HostMessages() {}

    /** The sentence for a status and a code, or null for a pair that has none. */
    public static @Nullable String of(int status, String code) {
        return SENTENCES.get(status + " " + code);
    }

    /** The whole table, by {@code "<status> <code>"}. */
    static Map<String, String> all() {
        return SENTENCES;
    }
}
