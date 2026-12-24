package com.argusvane.datum.sandbox.runtime;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.events.SandboxRunInterruptedEvent;
import com.argusvane.datum.sandbox.protocol.Program;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.SandboxException;
import com.argusvane.datum.sandbox.runtime.DatumSandbox.RunObserver;
import com.argusvane.datum.sandbox.wasi.Budget;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import com.argusvane.datum.sandbox.wasi.StrayBoundException;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The engine behind {@link DatumSandbox}'s own pool, which every run of either program goes through: refused once the
 * sandbox stops taking runs, counted while in flight, cancelled at shutdown, and given a backstop past its own budget
 * for a runtime that does not enforce it (cancelled, waited for {@code stopGrace}, then counted as stuck). As many
 * stuck runs as there are slots refuse every new run: the slots' bound on live guests holds. A run stopped by a limit
 * publishes {@link SandboxRunInterruptedEvent}; the {@link RunObserver} sees every run, and a watcher that throws is
 * logged and ignored.
 */
final class GuardedRunner implements ProgramRunner {

    /** The sandbox's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(DatumSandbox.class);

    private static final AtomicInteger POOLS = new AtomicInteger();

    /** A tracked run's phases: not started, in the delegate, done, cancelled before it started, abandoned while in it. */
    private static final int NEW = 0;

    private static final int RUNNING = 1;
    private static final int ENDED = 2;
    private static final int DROPPED = 3;
    private static final int STUCK = 4;

    /** The delegate as the protocol runs it ({@link ProgramRunner#on}), or null when there is no delegate. */
    private final @Nullable ProgramRunner engineRunner;

    private final DatumEventPublisher events;
    /** The engine's id, for the backstop's log line. */
    private final String engineId;
    /** As many stuck runs as there are slots refuse new runs: the slots' bound on live guests holds. */
    private final int stuckLimit;

    private final ThreadFactory threads;
    /** The pool of the start in force: a stop, or a start that fails, shuts it down, and the next start makes another. */
    private volatile ThreadPoolExecutor pool;

    private final Set<Future<RunOutput>> inFlight = ConcurrentHashMap.newKeySet();
    /** Runs cancelled (past the backstop, at a stop, or for an interrupted caller) whose threads have not ended yet. */
    private final AtomicInteger stuck = new AtomicInteger();
    /**
     * The proof runs of this thread get the startup budget: a proof runs on the starting (or rechecking) thread and
     * the sandbox service calls this runner on that same thread, so the widening reaches exactly those runs
     * and never a request's.
     */
    private final ThreadLocal<Integer> proofSeconds = new ThreadLocal<>();

    private volatile Duration backstop = Duration.ofSeconds(DatumSandbox.BACKSTOP_SECONDS);
    private volatile Duration stopGrace = DatumSandbox.STOP_GRACE;
    private volatile @Nullable RunObserver observer;
    private volatile boolean accepting;

    /**
     * @param engineRunner the engine as the protocol runs it, or null when there is none (every run is then refused)
     * @param stuckLimit the slots of both programs together
     */
    GuardedRunner(@Nullable ProgramRunner engineRunner, DatumEventPublisher events, String engineId, int stuckLimit) {
        this.engineRunner = engineRunner;
        this.events = events;
        this.engineId = engineId;
        this.stuckLimit = stuckLimit;
        int id = POOLS.incrementAndGet();
        AtomicInteger started = new AtomicInteger();
        this.threads = runnable -> {
            Thread thread = new Thread(runnable, "datum-sandbox-" + id + "-" + started.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        this.pool = newPool();
    }

    /**
     * One platform thread per run in flight, none kept idle long: the slots bound how many sandbox runs (validations and the
     * inspect ops alike; SandboxService) and PDF runs there are, so the pool needs no bound of its own.
     */
    private ThreadPoolExecutor newPool() {
        return new ThreadPoolExecutor(0, Integer.MAX_VALUE, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), threads);
    }

    // ---------------------------------------------------------------------------------------------- what the sandbox
    // sets

    /**
     * Whether new runs start; off, a run answers {@link Termination#INTERRUPTED} (503). Turned on after a shutdown, it
     * makes the new start's pool first. Only {@link SandboxLifecycle} calls it, under its lock.
     */
    void accepting(boolean value) {
        if (value && pool.isShutdown()) {
            pool = newPool();
        }
        this.accepting = value;
    }

    /** Sets the run watcher (null removes it). */
    void observer(@Nullable RunObserver value) {
        this.observer = value;
    }

    /** The backstop past a run's budget and the wait after its cancel (tests shorten both). */
    void timeouts(Duration backstopPastBudget, Duration cancelWait) {
        this.backstop = Objects.requireNonNull(backstopPastBudget, "backstopPastBudget");
        this.stopGrace = Objects.requireNonNull(cancelWait, "cancelWait");
    }

    /** A proof on this thread, its runs given at least {@code seconds} each (the startup budget). */
    void proving(int seconds, Runnable proof) {
        proofSeconds.set(seconds);
        try {
            proof.run();
        } finally {
            proofSeconds.remove();
        }
    }

    /** Tells the observer of a busy refusal; one that throws is logged and the refusal stays busy. */
    void refused(Program.Kind kind) {
        RunObserver watcher = observer;
        if (watcher == null) {
            return;
        }
        try {
            watcher.refused(kind);
        } catch (RuntimeException e) {
            LOG.warn("A run observer failed: {}", e.toString());
        }
    }

    /** The runs in flight now. */
    int inFlight() {
        return inFlight.size();
    }

    /** The runs cancelled (past the backstop, at a stop, or for an interrupted caller) whose threads are still going. */
    int stuck() {
        return stuck.get();
    }

    // ---------------------------------------------------------------------------------------------- shutdown

    /** Waits up to {@code grace} for the runs in flight to end; returns early when interrupted. */
    void awaitInFlight(Duration grace) {
        long deadline = System.nanoTime() + Math.max(0, grace.toNanos());
        while (!inFlight.isEmpty()) {
            long left = deadline - System.nanoTime();
            if (left <= 0) {
                return;
            }
            Future<RunOutput> run = inFlight.stream().findFirst().orElse(null);
            if (run == null) {
                return;
            }
            try {
                run.get(left, TimeUnit.NANOSECONDS);
            } catch (TimeoutException e) {
                return;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            } catch (ExecutionException | CancellationException e) {
                // Done one way or another; its caller removes it.
            }
            inFlight.remove(run);
        }
    }

    /** Cancels every run in flight (their callers answer 503); returns how many were cancelled. */
    int cancelInFlight() {
        int cancelled = 0;
        for (Future<RunOutput> run : List.copyOf(inFlight)) {
            if (run.cancel(true)) {
                cancelled++;
            }
        }
        return cancelled;
    }

    /** Shuts the pool down at once. */
    void shutdownNow() {
        pool.shutdownNow();
    }

    /** Shuts the pool down and waits up to 5 s for its threads. */
    void shutdown() {
        pool.shutdownNow();
        try {
            pool.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    // ---------------------------------------------------------------------------------------------- one run

    @Override
    public RunOutput run(Program program, String runScript, List<String> argv, byte[] stdin, Budget budget) {
        Integer proof = proofSeconds.get();
        if (proof != null && proof > budget.seconds()) {
            budget = new Budget(proof, budget.memoryBytes(), budget.stdoutCap(), budget.stderrCap());
        }
        RunObserver watcher = observer;
        if (watcher == null) {
            return guardedRun(program, runScript, argv, stdin, budget);
        }
        long entered = System.nanoTime();
        String outcome = "error";
        try {
            RunOutput output = guardedRun(program, runScript, argv, stdin, budget);
            outcome = output == null ? "none" : output.termination().name().toLowerCase(Locale.ROOT);
            return output;
        } catch (SandboxException e) {
            outcome = e.reason().name().toLowerCase(Locale.ROOT);
            throw e;
        } finally {
            try {
                watcher.ran(program.kind(), outcome, Duration.ofNanos(System.nanoTime() - entered));
            } catch (RuntimeException e) {
                LOG.warn("A run observer failed: {}", e.toString());
            }
        }
    }

    private RunOutput guardedRun(Program program, String runScript, List<String> argv, byte[] stdin, Budget budget) {
        ProgramRunner runner = engineRunner;
        // Read before the check: a run that a stop overtakes here holds the pool that stop shut down, which refuses it,
        // and never slips into the pool of the start after it.
        ThreadPoolExecutor current = pool;
        if (!accepting || runner == null) {
            return interrupted();
        }
        if (stuck.get() >= stuckLimit) {
            // A fault of the runtime (it did not stop its guests), so 503 server.unavailable, not the retryable
            // server.busy of slot exhaustion.
            throw ProgramRunner.unavailable(
                    new StrayBoundException("Every run slot's guest is still going after its cancel (" + stuck.get()
                            + " stuck run(s)); no new run starts until they end."));
        }
        Tracked task = new Tracked(() -> runner.run(program, runScript, argv, stdin, budget), program.kind());
        // In flight before the pool thread can start it: a stop() that lands between the submit and the
        // registration would otherwise see no run to wait for and cancel this one with no grace at all
        // (the CI runners, two cores and loaded, hit exactly that window).
        FutureTask<RunOutput> run = new FutureTask<>(task);
        inFlight.add(run);
        try {
            current.execute(run);
        } catch (RejectedExecutionException e) {
            inFlight.remove(run);
            return interrupted();
        }
        long started = System.nanoTime();
        try {
            RunOutput output =
                    run.get(TimeUnit.SECONDS.toNanos(budget.seconds()) + backstop.toNanos(), TimeUnit.NANOSECONDS);
            if (output != null) {
                reportStopped(program, output.termination(), started);
            }
            return output;
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof RuntimeException runtime) {
                throw runtime;
            }
            if (cause instanceof Error error) {
                throw error;
            }
            throw new ProgramUnavailableException("The runtime failed: " + cause, cause);
        } catch (CancellationException e) {
            // Cancelled at shutdown: nothing was judged. The caller holds its slot until the guest ends or counts as
            // stuck, so a start after the stop never runs more guests than there are slots.
            task.abandon(stopGrace);
            return interrupted();
        } catch (InterruptedException e) {
            run.cancel(true);
            // The caller was interrupted: no wait, but a guest that goes on still counts.
            task.abandon(Duration.ZERO);
            Thread.currentThread().interrupt();
            return interrupted();
        } catch (TimeoutException e) {
            run.cancel(true);
            // The caller's slot is released when this returns: wait for the guest to end first, as Endive does
            // for its own stopped runs, and count it as stuck if it does not.
            boolean ended = task.abandon(stopGrace);
            LOG.error(
                    "Datum runtime: a {} run was still going {} past its {} s budget and was cancelled{}; the runtime "
                            + "({}) does not enforce its budget.",
                    program.kind().fileName(),
                    backstop,
                    budget.seconds(),
                    ended
                            ? ""
                            : " but its thread has not ended (" + stuck.get() + " stuck of " + stuckLimit + " allowed)",
                    engineId);
            // It passed its budget either way, so its caller gets the budget answer (503 wasm.execution_error), not
            // server.unavailable: STUCK when its thread is still going (counted above; the trace and the metrics
            // say
            // "stuck"), BUDGET when it ended within the wait. Neither is the guest's own stop: no stdout is kept.
            return new RunOutput(ended ? Termination.BUDGET : Termination.STUCK, -1, null, null, null);
        } finally {
            inFlight.remove(run);
        }
    }

    private static RunOutput interrupted() {
        return new RunOutput(Termination.INTERRUPTED, -1, null, null, null);
    }

    /**
     * One run on the pool, knowing whether its thread is still in the delegate. A cancel stops a task that
     * has not started; one already in the delegate ends only when the runtime lets it, which is what
     * {@link #abandon} waits for and counts.
     */
    private final class Tracked implements Callable<RunOutput> {

        private final Callable<RunOutput> work;
        private final AtomicInteger phase = new AtomicInteger(NEW);
        private final CountDownLatch ended = new CountDownLatch(1);

        private final Program.Kind kind;
        private final long submitted = System.nanoTime();

        Tracked(Callable<RunOutput> work, Program.Kind kind) {
            this.work = work;
            this.kind = kind;
        }

        @Override
        public RunOutput call() throws Exception {
            if (!phase.compareAndSet(NEW, RUNNING)) {
                ended.countDown();
                return interrupted();
            }
            RunObserver watcher = observer;
            if (watcher != null) {
                try {
                    watcher.started(kind, Duration.ofNanos(System.nanoTime() - submitted));
                } catch (RuntimeException e) {
                    LOG.warn("A run observer failed: {}", e.toString());
                }
            }
            try {
                return work.call();
            } finally {
                if (!phase.compareAndSet(RUNNING, ENDED)) {
                    // Counted as stuck by its abandoning caller: it has ended now.
                    phase.set(ENDED);
                    int left = stuck.decrementAndGet();
                    LOG.warn(
                            "Datum runtime: a cancelled run counted as stuck has ended after all ({} still stuck).",
                            left);
                }
                ended.countDown();
            }
        }

        /**
         * After a cancel: waits up to {@code wait} for the run's thread to leave the delegate.
         *
         * @return true when it never started or has ended; false when it is still going (counted as stuck)
         */
        boolean abandon(Duration wait) {
            if (phase.compareAndSet(NEW, DROPPED)) {
                return true;
            }
            if (!wait.isZero() && !wait.isNegative()) {
                try {
                    if (ended.await(wait.toNanos(), TimeUnit.NANOSECONDS)) {
                        return true;
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            stuck.incrementAndGet();
            if (phase.compareAndSet(RUNNING, STUCK)) {
                return false;
            }
            // It ended between the wait and the mark.
            stuck.decrementAndGet();
            return true;
        }
    }

    private void reportStopped(Program program, Termination termination, long started) {
        String reasonWord = switch (termination) {
            case BUDGET -> "budget";
            case MEMORY -> "memory";
            case TRAP -> "trap";
            case OUTPUT_CAP -> "output-cap";
            default -> null;
        };
        if (reasonWord == null) {
            return;
        }
        String which = program.kind() == Program.Kind.PDF ? "pdf" : "sandbox";
        // Through the host's guarded default a listener's failure is logged and the run's own answer goes
        // on; an application's own publisher is used as given, so its failure replaces the run's answer (a budget,
        // memory or trap refusal) with its own exception: it owns that failure.
        events.publish(
                new SandboxRunInterruptedEvent(which, reasonWord, Duration.ofNanos(System.nanoTime() - started)));
    }
}
