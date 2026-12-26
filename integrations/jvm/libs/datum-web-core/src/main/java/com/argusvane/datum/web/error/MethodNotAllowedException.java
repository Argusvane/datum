package com.argusvane.datum.web.error;

import com.argusvane.datum.core.DatumException;
import java.util.List;
import java.util.Map;

/** 405 {@code method_not_allowed}, with {@code Allow}, for a method the framework would serve and the wire does not. */
public final class MethodNotAllowedException extends DatumException implements ErrorDetails {

    /** The wire code. */
    public static final String CODE = "method_not_allowed";

    private static final long serialVersionUID = 1L;

    private final String allow;

    private MethodNotAllowedException(String allow) {
        super(CODE, 405, "Method not allowed");
        this.allow = allow;
    }

    /** The refusal that names the methods the path serves. */
    public static MethodNotAllowedException allowing(List<String> methods) {
        return new MethodNotAllowedException(String.join(", ", methods));
    }

    @Override
    public List<ErrorItem> errorItems() {
        return List.of(new ErrorItem(null, CODE, null));
    }

    @Override
    public Map<String, String> responseHeaders() {
        return Map.of("Allow", allow);
    }
}
