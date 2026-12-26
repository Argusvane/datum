package com.argusvane.datum.submissions.receiver;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.web.error.ErrorDetails;
import com.argusvane.datum.web.error.ErrorItem;
import java.util.List;

/**
 * A pre-check's refusal: its code and the words it chose, whatever the status {@link PreCheckStatuses} gives it. The words
 * are the application's, so they are an entry of the answer and no sentence of the host's takes their place.
 */
final class PreCheckRefusedException extends DatumException implements ErrorDetails {

    private static final long serialVersionUID = 1L;

    PreCheckRefusedException(String code, int status, String message) {
        super(code, status, message);
    }

    @Override
    public List<ErrorItem> errorItems() {
        return List.of(ErrorItem.of(code(), getMessage()));
    }
}
