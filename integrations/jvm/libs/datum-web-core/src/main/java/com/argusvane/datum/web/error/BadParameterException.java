package com.argusvane.datum.web.error;

import java.util.List;

/** A path or query parameter that is not valid: 400 {@code bad_request}, with {@code field} naming the parameter. */
public class BadParameterException extends BadRequestException implements ErrorDetails {

    private static final long serialVersionUID = 1L;

    private final String parameter;

    /**
     * @param parameter the parameter's name, never its value
     * @param message   what is wrong with it, for the log: the answer has the host's sentence
     */
    public BadParameterException(String parameter, String message) {
        super("bad_request", message);
        this.parameter = parameter;
    }

    @Override
    public List<ErrorItem> errorItems() {
        return List.of(new ErrorItem(parameter, code(), null));
    }
}
