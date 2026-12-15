package com.argusvane.datum.pdf;

import java.util.Objects;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * A seal plan: what to prepare and with which key, and whether that key is a throwaway {@link TestSeal} one. The
 * signature to prepare (settings and certificates) and the key, or none; whether to timestamp; the commitment
 * {@code complete} must repeat; why the render must fail ({@code refuse}), or why it goes out unsealed ({@code warn}).
 */
record SealPlan(
        ObjectNode spec,
        PdfSigner signer,
        boolean timestamp,
        JsonNode commitment,
        String refuse,
        String warn,
        boolean test) {

    static final SealPlan NONE = new SealPlan(null, null, false, null, null, null, false);

    static SealPlan refuse(String why) {
        return new SealPlan(null, null, false, null, why, null, false);
    }

    static SealPlan warn(String why) {
        return new SealPlan(null, null, false, null, null, why, false);
    }

    /** Whether two plans differ in anything but their keys (the JSON compared as values). */
    boolean differs(SealPlan other) {
        return !Objects.equals(spec, other.spec)
                || timestamp != other.timestamp
                || !Objects.equals(commitment, other.commitment)
                || !Objects.equals(refuse, other.refuse)
                || !Objects.equals(warn, other.warn)
                || test != other.test;
    }
}
