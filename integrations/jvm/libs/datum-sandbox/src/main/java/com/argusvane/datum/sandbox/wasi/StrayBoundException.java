package com.argusvane.datum.sandbox.wasi;

/**
 * A run refused because stopped runs that have not ended fill their bound ({@link EngineSettings#maxStrays()}): no run
 * starts until they end. It says nothing about the guest the run asked for.
 */
public class StrayBoundException extends GuestUnavailableException {

    private static final long serialVersionUID = 1L;

    public StrayBoundException(String message) {
        super(message);
    }
}
