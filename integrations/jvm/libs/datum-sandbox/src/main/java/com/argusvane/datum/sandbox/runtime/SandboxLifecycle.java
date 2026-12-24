package com.argusvane.datum.sandbox.runtime;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.diagnostics.DirectoryCaptureSink;
import com.argusvane.datum.sandbox.diagnostics.FailedRunCapture;
import com.argusvane.datum.sandbox.diagnostics.Guarded;
import com.argusvane.datum.sandbox.events.SandboxReadyEvent;
import com.argusvane.datum.sandbox.protocol.PdfKernel;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.protocol.Sandbox;
import com.argusvane.datum.sandbox.protocol.SandboxService;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import com.argusvane.datum.sandbox.wasi.GuestRuntime;
import java.time.Duration;
import java.util.function.Consumer;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * {@link DatumSandbox}'s state and the moves between its states: start (the settings report, the bytecode refusal, the
 * capture, the proof), recheck, stop, and what health reads ({@link #status()}). Holds what the last proof that passed
 * put in place (the programs, the sandbox service, the PDF program) and why the runtime is not UP when it is not. Every
 * move holds one lock; the reads take the volatile state as it is.
 */
final class SandboxLifecycle {

    /** The sandbox's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(DatumSandbox.class);

    private final SandboxSettings settings;
    private final ProgramStore store;
    private final ProgramProof proof;
    private final GuardedRunner runner;
    private final @Nullable FailedRunCapture capture;
    private final SandboxReports reports;
    private final Consumer<String> reportLog;
    private final EngineInfo engine;
    /** Whether the PDF program can run on this engine. */
    private final boolean pdfRunnable;

    private final RunSlots validationSlots;
    private final RunSlots pdfSlots;
    /** The engine, for its stray runs on health; null when there is none. */
    private final @Nullable GuestRuntime delegate;

    private final DatumEventPublisher events;
    private final Object lock = new Object();

    /** Set by {@link #close()}, under the lock: no start after it. */
    private boolean closed;

    private volatile boolean running;
    private volatile SandboxStatus.State state = SandboxStatus.State.STARTING;
    private volatile String reason = "The Datum runtime has not started yet.";
    private volatile Sandbox sandbox;
    private volatile PdfKernel pdf;
    private volatile ProgramStore.Programs programs;
    private volatile String pdfUnavailable;
    private volatile long warmUpMillis;

    SandboxLifecycle(
            SandboxSettings settings,
            ProgramStore store,
            ProgramProof proof,
            GuardedRunner runner,
            @Nullable FailedRunCapture capture,
            SandboxReports reports,
            Consumer<String> reportLog,
            EngineInfo engine,
            boolean pdfRunnable,
            RunSlots validationSlots,
            RunSlots pdfSlots,
            @Nullable GuestRuntime delegate,
            DatumEventPublisher events) {
        this.settings = settings;
        this.store = store;
        this.proof = proof;
        this.runner = runner;
        this.capture = capture;
        this.reports = reports;
        this.reportLog = reportLog;
        this.engine = engine;
        this.pdfRunnable = pdfRunnable;
        this.validationSlots = validationSlots;
        this.pdfSlots = pdfSlots;
        this.delegate = delegate;
        this.events = events;
    }

    // ---------------------------------------------------------------------------------------------- moves

    /** {@link DatumSandbox#start()}. */
    void start() {
        synchronized (lock) {
            if (closed) {
                throw new IllegalStateException(
                        "The Datum runtime cannot start: it was closed. Build a new DatumSandbox, or call stop() instead of "
                                + "close() on one you mean to start again.");
            }
            if (running) {
                return;
            }
            // The programs are read once per start: the report names exactly what the proof then proves.
            ProgramStore.Programs preloaded = null;
            RuntimeException unread = null;
            if (settings.diagnostics().report()) {
                try {
                    preloaded = store.load();
                } catch (RuntimeException e) {
                    unread = e;
                }
                logReport(preloaded, unread);
            }
            refuseBytecodeUnlessAllowed();
            startCapture();
            runner.accepting(true);
            running = true;
            try {
                prove(preloaded, unread, null);
            } catch (RuntimeException e) {
                markDown(e);
                if (settings.lifecycle().failFast()) {
                    runner.accepting(false);
                    running = false;
                    runner.shutdownNow();
                    stopCapture(settings.lifecycle().shutdownGrace());
                    throw new IllegalStateException(
                            "The Datum runtime cannot start: " + reason
                                    + " Set datum.runtime.fail-fast=false to start without it (health DOWN, every run answers 503).",
                            e);
                }
                LOG.error("The Datum runtime is DOWN: {} Every run answers 503 until a recheck passes.", reason, e);
            }
        }
    }

    /**
     * The first step of a start: an engine that reports {@link EngineInfo#BYTECODE} (Endive with no native code for the
     * platform or no usable runner, or an application's runtime that says so) does not start unless {@link SandboxSettings.Engine#allowBytecode()},
     * before anything is proved or run. Not softened by {@code failFast}: fail-fast is for a proof that a recheck can pass
     * later, and the platform does not change between rechecks, so a fail-fast=false runtime would only sit DOWN; refusing
     * here means the default never serves on bytecode. The runtime is left DOWN, not running and refusing every run, for a host
     * that catches the refusal. Its reason is a fixed sentence of the id: the engine's notes (a passed-over runner's
     * exception text, which can name a native library's path) stay out of the refusal's health reason, though they go into
     * the exception, which the host prints at start, and reach health details as they always have.
     *
     * @throws EngineBytecodeException naming {@value DatumSandbox#ALLOW_BYTECODE}, the engine's reason and the two fixes
     */
    private void refuseBytecodeUnlessAllowed() {
        if (!engine.isBytecode() || settings.engine().allowBytecode()) {
            return;
        }
        EngineBytecodeException refused = new EngineBytecodeException(DatumSandbox.ALLOW_BYTECODE, engine);
        runner.accepting(false);
        reason = "The " + engine.id() + " engine runs the programs as JVM bytecode here, and "
                + DatumSandbox.ALLOW_BYTECODE + " is false.";
        state = SandboxStatus.State.DOWN;
        runner.shutdownNow();
        throw refused;
    }

    /**
     * The startup report of the programs the start read (the ones it then proves), logged once; a report that cannot be made
     * is a WARN, never a refused start.
     */
    private void logReport(ProgramStore.@Nullable Programs loaded, @Nullable RuntimeException unread) {
        try {
            String why = unread == null
                    ? null
                    : unread.getMessage() == null ? unread.getClass().getSimpleName() : unread.getMessage();
            reportLog.accept(reports.report(loaded, why).toString());
        } catch (Throwable e) {
            Guarded.rethrowFatal(e);
            LOG.warn(
                    "Datum sandbox: the settings report could not be made ({}).",
                    e.getClass().getName());
        }
    }

    /**
     * Opens the failed-run capture: its sink's checks (the directory's) and its writer. A refusal leaves the sandbox DOWN and
     * refusing runs, as the bytecode refusal does, with a fixed reason: the directory's path stays in the start log.
     */
    private void startCapture() {
        if (capture == null) {
            return;
        }
        try {
            capture.start();
        } catch (RuntimeException e) {
            runner.accepting(false);
            reason = "The failed-run capture could not start (" + DirectoryCaptureSink.PROPERTY
                    + "; the start log says why).";
            state = SandboxStatus.State.DOWN;
            runner.shutdownNow();
            throw e;
        }
    }

    private void stopCapture(Duration within) {
        if (capture != null) {
            capture.stop(within);
        }
    }

    /** {@link DatumSandbox#stop()}. */
    void stop() {
        synchronized (lock) {
            if (!running) {
                return;
            }
            Duration grace = settings.lifecycle().shutdownGrace();
            long deadline = System.nanoTime() + Math.max(0, grace.toNanos());
            runner.accepting(false);
            state = SandboxStatus.State.STOPPED;
            reason = "The Datum runtime has shut down.";
            runner.awaitInFlight(grace);
            int cancelled = runner.cancelInFlight();
            if (cancelled > 0) {
                LOG.warn(
                        "Datum runtime: {} run(s) still in flight after the {} s shutdown grace were cancelled.",
                        cancelled,
                        settings.lifecycle().shutdownGrace().toSeconds());
            }
            runner.shutdown();
            stopCapture(Duration.ofNanos(Math.max(0, deadline - System.nanoTime())));
            running = false;
        }
    }

    /** The end of it: a stop, and no start after it. */
    void close() {
        synchronized (lock) {
            stop();
            closed = true;
            runner.shutdownNow();
        }
    }

    /** {@link DatumSandbox#recheck()}. */
    SandboxStatus recheck() {
        synchronized (lock) {
            if (!running) {
                return status();
            }
            try {
                prove(null, null, programs);
            } catch (RuntimeException e) {
                if (state == SandboxStatus.State.UP && SandboxService.nothingJudged(e)) {
                    LOG.warn(
                            "Datum runtime recheck not made: {} The runtime stays UP on its last proof.",
                            e.getMessage());
                    SandboxStatus now = status();
                    return new SandboxStatus(
                            now.state(),
                            "Not rechecked: " + e.getMessage()
                                    + " The runtime stays UP on its last proof; recheck again when the load has passed.",
                            now.engine(),
                            now.pdfRunnable(),
                            now.sandboxAbi(),
                            now.pdfAbi(),
                            now.pdfUnavailable(),
                            now.validationSlots(),
                            now.validationSlotsFree(),
                            now.pdfSlots(),
                            now.pdfSlotsFree(),
                            now.inFlight(),
                            now.warmUpMillis(),
                            now.stuckRuns(),
                            now.strayRuns(),
                            now.sandboxForm(),
                            now.pdfForm(),
                            now.capture());
                }
                markDown(e);
                LOG.error("Datum runtime recheck failed: {}", reason, e);
            }
            return status();
        }
    }

    /**
     * A proof, and what it proved put in place, with the startup budget for every run on this thread until the ready
     * event's listeners have returned.
     */
    private void prove(
            ProgramStore.@Nullable Programs preloaded,
            @Nullable RuntimeException unread,
            ProgramStore.@Nullable Programs before) {
        runner.proving(
                (int) settings.lifecycle().startupBudget().toSeconds(),
                () -> up(proof.prove(preloaded, unread, before)));
    }

    /** A proof passed: what it proved is put in place, the runtime is UP, and {@link SandboxReadyEvent} is published. */
    private void up(ProgramProof.Proved proved) {
        ProgramStore.Programs loaded = proved.loaded();
        PdfKernel pdfProgram = proved.pdf();
        String pdfReason = proved.pdfReason();
        long millis = proved.warmUpMillis();
        programs = loaded;
        sandbox = proved.sandbox();
        pdf = pdfProgram;
        pdfUnavailable = pdfProgram == null ? pdfReason : null;
        warmUpMillis = millis;
        reason = null;
        state = SandboxStatus.State.UP;
        if (pdfProgram == null) {
            // The engine's notes go to the log (an operator's), never into the reason a read answers.
            LOG.warn(
                    "Datum: the PDF program is unavailable: {}{}",
                    pdfReason,
                    engine.notes().isEmpty() || loaded.pdfUnavailable() != null
                            ? ""
                            : " " + Guarded.scrub(engine.notes()));
        }
        LOG.info(
                "Datum runtime UP: engine {} {} ({}), sandbox ABI {} ({}), PDF ABI {}, {} warm-up run(s) in {} ms.",
                engine.id(),
                engine.version(),
                engine.mode(),
                loaded.sandboxAbi(),
                loaded.sandboxSource(),
                pdfProgram == null ? "unavailable" : loaded.pdfAbi(),
                settings.lifecycle().warmUpRuns(),
                millis);
        // Through the host's guarded default a listener that throws is logged and the runtime stays UP; an
        // application's own publisher that throws here fails the start (or, without fail-fast, leaves the runtime
        // DOWN).
        events.publish(new SandboxReadyEvent(
                engine, loaded.sandboxAbi(), pdfProgram == null ? null : loaded.pdfAbi(), millis));
    }

    private void markDown(RuntimeException e) {
        String message = e.getMessage();
        reason = message == null || message.isBlank() ? e.getClass().getSimpleName() : message;
        state = SandboxStatus.State.DOWN;
    }

    // ---------------------------------------------------------------------------------------------- reads

    /** Whether a start ran and a stop has not. */
    boolean isRunning() {
        return running;
    }

    /** {@link DatumSandbox#sandboxOrNull()}. */
    @Nullable
    Sandbox sandboxOrNull() {
        return state == SandboxStatus.State.UP ? sandbox : null;
    }

    /** {@link DatumSandbox#sandboxUnavailable()}. */
    ProgramUnavailableException sandboxUnavailable() {
        String why = reason;
        return new ProgramUnavailableException("Submissions cannot be checked right now: "
                + (why == null ? "the Datum runtime is between two states; try again." : why));
    }

    /** {@link DatumSandbox#pdfProgram()}. */
    PdfKernel pdfProgram() {
        if (state != SandboxStatus.State.UP) {
            throw new ProgramUnavailableException("PDFs cannot be made right now: " + reason);
        }
        PdfKernel program = pdf;
        if (program == null) {
            throw new ProgramUnavailableException("PDFs cannot be made on this server: " + pdfUnavailable);
        }
        return program;
    }

    /** The programs the last proof that passed proved, or null. */
    ProgramStore.@Nullable Programs programs() {
        return programs;
    }

    /** {@link DatumSandbox#status()}. */
    SandboxStatus status() {
        ProgramStore.Programs loaded = programs;
        boolean up = state == SandboxStatus.State.UP;
        return new SandboxStatus(
                state,
                up ? null : reason,
                engine,
                pdfRunnable,
                up && loaded != null ? loaded.sandboxAbi() : null,
                up && loaded != null && pdf != null ? loaded.pdfAbi() : null,
                pdf == null ? (pdfUnavailable != null ? pdfUnavailable : (up ? null : reason)) : null,
                validationSlots.size(),
                validationSlots.available(),
                pdfSlots.size(),
                pdfSlots.available(),
                runner.inFlight(),
                warmUpMillis,
                runner.stuck(),
                DatumSandbox.strayRunsOf(delegate),
                up && loaded != null ? loaded.sandbox().form() : null,
                up && loaded != null && pdf != null ? loaded.pdf().form() : null,
                capture == null ? null : capture.counts());
    }
}
