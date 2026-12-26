package com.argusvane.datum.submissions.receiver;

import com.argusvane.datum.forms.FormNotFoundException;

/**
 * The document names no form this host has: 404 {@code form.notFound}. The id comes from the posted body, so the
 * exception does not hold it: {@link #key()} is empty.
 */
public class UnknownFormException extends FormNotFoundException {

    private static final long serialVersionUID = 1L;

    public UnknownFormException() {
        super("");
    }

    @Override
    public String getMessage() {
        return "The document names no form this host has.";
    }
}
