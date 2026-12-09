package com.argusvane.datum.submissions.service;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;

/**
 * The submit attempts this process is judging, by form key, version and submission key. Deliveries of one key and one
 * digest run side by side, with no lock: they are one submission, and the handler is handed the key it can be
 * idempotent on. A delivery of the key with another digest waits until those are done, so it asks the idempotency store
 * after them: refused ({@code submission.keyConflict}) when one was accepted, judged as a first delivery when none was.
 * The lock is held only to count, never across a run or a handler.
 */
final class InFlightAttempts {

    private record Key(String formKey, String version, String submissionKey) {}

    /** The deliveries of one attempt in flight: the digest they carry and how many there are. */
    private static final class Flight {
        final String digest;
        int count;

        Flight(String digest) {
            this.digest = digest;
        }
    }

    /** One delivery counted in flight; closing it lets a delivery of another digest go on. */
    interface Held extends AutoCloseable {
        @Override
        void close();
    }

    private final ReentrantLock lock = new ReentrantLock();
    private final Condition changed = lock.newCondition();
    private final Map<Key, Flight> flights = new HashMap<>();

    /**
     * Counts a delivery in flight for its attempt, once no delivery of the attempt with another digest is.
     *
     * @throws InterruptedException when the thread is interrupted while it waits (nothing is counted)
     */
    Held hold(String formKey, String version, String submissionKey, String digest) throws InterruptedException {
        Key key = new Key(formKey, version, submissionKey);
        Flight flight;
        lock.lockInterruptibly();
        try {
            flight = flights.get(key);
            while (flight != null && !flight.digest.equals(digest)) {
                changed.await();
                flight = flights.get(key);
            }
            if (flight == null) {
                flight = new Flight(digest);
                flights.put(key, flight);
            }
            flight.count++;
        } finally {
            lock.unlock();
        }
        Flight mine = flight;
        return () -> {
            lock.lock();
            try {
                mine.count--;
                if (mine.count == 0) {
                    flights.remove(key);
                    changed.signalAll();
                }
            } finally {
                lock.unlock();
            }
        };
    }
}
