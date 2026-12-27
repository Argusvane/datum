package com.argusvane.datum.ui.builder;

import com.argusvane.datum.forms.FormOutdatedException;
import com.argusvane.datum.web.EntityTags;
import com.argusvane.datum.web.error.ErrorDetails;
import com.argusvane.datum.web.error.ErrorItem;
import java.util.List;
import java.util.Map;

/**
 * 409 {@code form.outdated} for a builder write that builds on a version that is no longer current: another
 * author's save, another tab's (BLD-02; named {@code form.outdated} as the forms module names every 409 of a form).
 * Nothing is stored.
 *
 * <p>The answer says what is current, so the page can offer to reload: the {@code ETag} header names the current
 * definition's hash (or the catalog's, for a translations save). Its message is the host's sentence for the code; this
 * exception's own, which names the current version, goes to the log.
 */
public class BuilderOutdatedException extends FormOutdatedException implements ErrorDetails {

    private static final long serialVersionUID = 1L;

    private final String message;

    private BuilderOutdatedException(String current, String message) {
        super(current);
        this.message = message;
    }

    /** The definition moved on, to this version. */
    public static BuilderOutdatedException definition(String currentSha256, String version) {
        String shown = version == null ? "" : version;
        return new BuilderOutdatedException(
                currentSha256, "The form was changed since this page loaded: it is now version " + shown + ".");
    }

    /** The translations moved on. */
    public static BuilderOutdatedException catalog(String currentEtag) {
        return new BuilderOutdatedException(currentEtag, "The translations were changed since this page loaded.");
    }

    @Override
    public String getMessage() {
        return message;
    }

    @Override
    public List<ErrorItem> errorItems() {
        return List.of();
    }

    @Override
    public Map<String, String> responseHeaders() {
        return currentSha256() == null ? Map.of() : Map.of("ETag", EntityTags.of(currentSha256()));
    }
}
