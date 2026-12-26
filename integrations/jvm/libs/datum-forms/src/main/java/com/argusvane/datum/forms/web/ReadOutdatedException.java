package com.argusvane.datum.forms.web;

import com.argusvane.datum.forms.FormOutdatedException;
import com.argusvane.datum.web.EntityTags;
import com.argusvane.datum.web.error.ErrorDetails;
import com.argusvane.datum.web.error.ErrorItem;
import java.util.List;
import java.util.Map;

/** 409 {@code form.outdated} for a read whose {@code If-Match} names no current copy, with the {@code ETag} that is current. */
final class ReadOutdatedException extends FormOutdatedException implements ErrorDetails {

    private static final long serialVersionUID = 1L;

    ReadOutdatedException(String current) {
        super(current);
    }

    @Override
    public List<ErrorItem> errorItems() {
        return List.of(new ErrorItem(null, code(), getMessage()));
    }

    @Override
    public Map<String, String> responseHeaders() {
        return Map.of("ETag", EntityTags.of(currentSha256()));
    }
}
