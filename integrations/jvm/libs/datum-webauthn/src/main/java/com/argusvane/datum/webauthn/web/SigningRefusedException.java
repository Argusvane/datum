package com.argusvane.datum.webauthn.web;

import com.argusvane.datum.core.DatumException;

/**
 * A passkey endpoint's own refusal, with the endpoint catalog's code and words ({@code signing.off} 404,
 * {@code signing.not_set_up} 503, {@code signing.sign_in}, {@code signing.context} and {@code signing.register_off}
 * 403, {@code passkey.notFound} 404, {@code passkey.revoked} 409, {@code passkey.check} and {@code passkey.counter}
 * 422). A code with a sentence of its own ({@code HostMessages}) is answered with that.
 */
public class SigningRefusedException extends DatumException {

    private static final long serialVersionUID = 1L;

    public SigningRefusedException(String code, int status, String message) {
        super(code, status, message);
    }
}
