package com.argusvane.datum.timestamp.spring;

import com.argusvane.datum.timestamp.web.TsaFlood;
import java.time.Clock;
import java.util.Comparator;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Counts flood events in memory, in fixed windows as the FastAPI host counts them: an identifier's first event of a
 * kind opens its window, and when the window ends all of them are forgotten together. Bounded: the counts are kept in
 * three tables (failed keys, per-client counts, everything else, which is the open per-address count), each holding at
 * most {@link #MAX_KEYS} identifiers. A full table drops its ended windows first and then only the one that ends
 * soonest; it is never cleared, and traffic that fills the open table cannot touch the failed-key or client counters
 * (the lockout would otherwise be a thing an attacker could reset by rotating addresses). An attacker who rotates
 * addresses inside the failed-key table can still push out the oldest entries there; that is the price of a heap
 * that never grows. Per process only; a cluster needs a shared {@link TsaFlood}.
 *
 * <p>The development default of the binding (framework-first): the library keeps the {@link TsaFlood}
 * contract, and the binding supplies this counter when the application defines none, with the WARN that it counts
 * per instance. Rate limiting is the framework's job; an application that needs one limit across instances supplies a shared TsaFlood bean.
 */
public final class InMemoryTsaFlood implements TsaFlood {

    /** Most identifiers remembered at once. */
    static final int MAX_KEYS = 50_000;

    /** One identifier's events of a kind: how many, and when (epoch milliseconds) they are forgotten. */
    private record Window(int count, long ends) {}

    private final Clock clock;
    private final Map<String, Window> failedKeys = new ConcurrentHashMap<>();
    private final Map<String, Window> clientCounts = new ConcurrentHashMap<>();
    private final Map<String, Window> openCounts = new ConcurrentHashMap<>();

    public InMemoryTsaFlood(Clock clock) {
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    @Override
    public boolean isAllowed(String event, int limit, long windowSeconds, String identifier) {
        Window held = tableOf(event).get(key(event, identifier));
        return (held == null || held.ends() <= clock.millis() ? 0 : held.count()) < limit;
    }

    @Override
    public void register(String event, long windowSeconds, String identifier) {
        acquire(event, Integer.MAX_VALUE, windowSeconds, identifier);
    }

    @Override
    public boolean acquire(String event, int limit, long windowSeconds, String identifier) {
        if (limit <= 0) {
            return false;
        }
        Map<String, Window> table = tableOf(event);
        String key = key(event, identifier);
        if (table.size() >= MAX_KEYS && !table.containsKey(key)) {
            // One thread makes room at a time; the others find it made.
            synchronized (table) {
                if (table.size() >= MAX_KEYS) {
                    makeRoom(table);
                }
            }
        }
        long now = clock.millis();
        boolean[] counted = new boolean[1];
        table.compute(key, (k, held) -> {
            if (held != null && held.ends() > now) {
                counted[0] = held.count() < limit;
                return counted[0] ? new Window(held.count() + 1, held.ends()) : held;
            }
            counted[0] = true;
            return new Window(1, now + windowSeconds * 1000);
        });
        return counted[0];
    }

    @Override
    public long retryAfter(String event, long windowSeconds, String identifier) {
        Window held = tableOf(event).get(key(event, identifier));
        // At least 1: the window may have ended since the event was refused.
        return held == null ? 1 : Math.max(1, (held.ends() - clock.millis() + 999) / 1000);
    }

    private Map<String, Window> tableOf(String event) {
        if (event.startsWith(TsaFlood.KEY_EVENT)) {
            return failedKeys;
        }
        return event.startsWith(TsaFlood.CLIENT_EVENT) ? clientCounts : openCounts;
    }

    /** Drops the ended windows, and if the table is still full, the single one that ends first. */
    private void makeRoom(Map<String, Window> table) {
        long now = clock.millis();
        table.values().removeIf(window -> window.ends() <= now);
        if (table.size() >= MAX_KEYS) {
            table.entrySet().stream()
                    .min(Comparator.comparingLong(entry -> entry.getValue().ends()))
                    .ifPresent(soonest -> table.remove(soonest.getKey()));
        }
    }

    private static String key(String event, String identifier) {
        return event + '|' + (identifier == null ? "" : identifier);
    }
}
