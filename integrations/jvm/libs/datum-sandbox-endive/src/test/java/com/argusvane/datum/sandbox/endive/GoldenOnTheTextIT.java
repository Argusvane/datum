package com.argusvane.datum.sandbox.endive;

import com.argusvane.datum.sandbox.tck.GoldenVerdictsContract;
import com.argusvane.datum.sandbox.wasi.GuestRuntime;
import org.junit.jupiter.api.AfterAll;

/** The golden verdicts on Endive from the program's text, which a run loads when the program is not compiled: {@link GoldenIT}'s other form. */
class GoldenOnTheTextIT implements GoldenVerdictsContract {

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
