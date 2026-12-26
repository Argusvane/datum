package com.argusvane.datum.pdf;

import java.util.Objects;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * A seal plan: what to prepare and with which key, and whether that key is a throwaway {@link TestSeal} one. The
 * signature to prepare (settings and certificates) and the key, or none; whether to timestamp; the commitment
 * {@code complete} must repeat; why the render must fail ({@code refuse}), or why it goes out unsealed ({@code warn}).
 *
 * @param noTimestamp why the seal asks no timestamp, or null when it asks one
 * @param unavailable whether {@code refuse} is a server that has no key (503), rather than a seal that cannot be made
 */
record SealPlan(
        ObjectNode spec,
        PdfSigner signer,
        boolean timestamp,
        SealNote noTimestamp,
        JsonNode commitment,
        String refuse,
        boolean unavailable,
        String warn,
        boolean test) {

    static final SealPlan NONE = new SealPlan(null, null, false, null, null, null, false, null, false);

    static SealPlan refuse(String why) {
        return new SealPlan(null, null, false, null, null, why, false, null, false);
    }

    static SealPlan noKey() {
        return new SealPlan(null, null, false, null, null, PdfUnavailableException.NO_KEY, true, null, false);
    }

    static SealPlan warn(String why) {
        return new SealPlan(null, null, false, null, null, null, false, why, false);
    }

    /** Whether two plans differ in anything but their keys (the JSON compared as values). */
    boolean differs(SealPlan other) {
        return !Objects.equals(spec, other.spec)
                || timestamp != other.timestamp
                || !Objects.equals(commitment, other.commitment)
                || !Objects.equals(refuse, other.refuse)
                || unavailable != other.unavailable
                || !Objects.equals(warn, other.warn)
                || test != other.test;
    }
}
