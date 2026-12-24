package com.argusvane.datum.sandbox.endive;

import com.argusvane.datum.sandbox.tck.PdfRenderContract;
import com.argusvane.datum.sandbox.wasi.GuestRuntime;
import org.junit.jupiter.api.AfterAll;

/** The parity renders on Endive from the program's text, which a run loads when the program is not compiled: {@link PdfRenderIT}'s other form. */
class PdfRenderOnTheTextIT implements PdfRenderContract {

    private static final EndiveGuestRuntime RUNTIME = new EndiveGuestRuntime();

    @AfterAll
    static void stop() {
        RUNTIME.close();
    }

    @Override
    public GuestRuntime runtime() {
        return RUNTIME;
    }

    @Override
    public boolean compiled() {
        return false;
    }
}
