package com.argusvane.datum.pdf;

/** What a PDF's seal lacks, and why: the fixed words of the reply's {@code X-Datum-Seal-Note}. */
public enum SealNote {
    /** Signed with a throwaway {@link TestSeal} certificate, which is never timestamped. */
    TIMESTAMP_TEST_SEAL("timestamp.testSeal"),
    /** Neither the preset nor the layout asks for a timestamp. */
    TIMESTAMP_OFF("timestamp.off"),
    /** A timestamp is asked for and the host has no timestamp source. */
    TIMESTAMP_NOT_SET_UP("timestamp.notSetUp"),
    /** The timestamp source gave no token: it did not answer, refused, or granted without sending one. */
    TIMESTAMP_UNAVAILABLE("timestamp.unavailable"),
    /** The source's token does not hold: over other data, not verified, or signed in a way this host does not check. */
    TIMESTAMP_UNUSABLE("timestamp.unusable"),
    /** Not signed, though the printed layout or the preset asks for a signature. */
    SEAL_MISSING("seal.missing");

    private final String code;

    SealNote(String code) {
        this.code = code;
    }

    /** The word on the wire. */
    public String code() {
        return code;
    }
}
