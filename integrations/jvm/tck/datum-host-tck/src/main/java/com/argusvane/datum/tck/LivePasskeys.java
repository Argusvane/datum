package com.argusvane.datum.tck;

import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The passkeys each running {@link PasskeysContract} case registered and has not removed, by the test instance that runs it:
 * an interface has no field of its own to keep them in.
 */
final class LivePasskeys {

    private static final Map<PasskeysContract, Set<String>> OF = Collections.synchronizedMap(new WeakHashMap<>());

    private LivePasskeys() {}

    /** The credential ids of this instance's, to add to and take from. */
    static Set<String> of(PasskeysContract contract) {
        return OF.computeIfAbsent(contract, unused -> ConcurrentHashMap.newKeySet());
    }
}
