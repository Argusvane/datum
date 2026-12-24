package com.argusvane.datum.sandbox.runtime;

import com.argusvane.datum.core.DatumConfigurationException;
import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.core.observation.DatumObservations;
import com.argusvane.datum.sandbox.diagnostics.CaptureSettings;
import com.argusvane.datum.sandbox.diagnostics.DirectoryCaptureSink;
import com.argusvane.datum.sandbox.diagnostics.FailedRunCapture;
import com.argusvane.datum.sandbox.diagnostics.RunCaptureSink;
import com.argusvane.datum.sandbox.diagnostics.RunTrace;
import com.argusvane.datum.sandbox.diagnostics.SandboxReport;
import com.argusvane.datum.sandbox.diagnostics.SettingsReport;
import com.argusvane.datum.sandbox.events.SandboxReadyEvent;
import com.argusvane.datum.sandbox.events.SandboxRunInterruptedEvent;
import com.argusvane.datum.sandbox.observation.GuestRunObservations;
import com.argusvane.datum.sandbox.protocol.AbiProbe;
import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.PdfKernel;
import com.argusvane.datum.sandbox.protocol.PdfKernelDecorator;
import com.argusvane.datum.sandbox.protocol.Program;
import com.argusvane.datum.sandbox.protocol.ProgramCompiler;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.RunLog;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.protocol.Sandbox;
import com.argusvane.datum.sandbox.protocol.SandboxDecorator;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import com.argusvane.datum.sandbox.wasi.EngineSettings;
import com.argusvane.datum.sandbox.wasi.GuestRuntime;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The programs' runtime as the application runs it: one {@link GuestRuntime} (the engine a binding selected, Endive
 * by default, or the application's own), the two programs, their slots, the ABI gate, the warm-up and the shutdown.
 * What the engine is and its mode are its {@link EngineInfo}, read through {@link GuestRuntime#engineInfo()}, never by
 * reflection on the runtime's class; whether the PDF program can run on it is this runtime's decision from that mode
 * ({@link ProgramRunner#canRunPdf(EngineInfo)}: not on bytecode). Every run goes to the engine through the protocol's
 * {@link ProgramRunner#on(GuestRuntime)}, which builds the guest run and answers a run that cannot start as 503.
 *
 * <p>Start ({@link #start()}): first, an engine that runs the programs as JVM bytecode ({@link EngineInfo#isBytecode()})
 * stops the start with {@code EngineBytecodeException} unless {@code datum.runtime.allow-bytecode} is true, whatever
 * {@code datum.runtime.fail-fast} says; then the programs are read ({@link ProgramStore}) and compiled once for every run to load ({@link ProgramCompiler}; a
 * runtime that cannot compile runs their text, and the status says so); the sandbox program is proved for
 * {@code SandboxAbi.MIN} and the PDF program for {@code PdfAbi.MIN} (the ABI gates), so
 * a stale program file is refused before any submission is judged by it; the runtime
 * is warmed up with {@code datum.runtime.warm-up-runs} smoke runs, each of which must give the expected verdict
 * (an engine warns about its own platform facts itself: Endive about the Panama runner's native access); then
 * {@link SandboxReadyEvent}. A failure stops the context when {@code datum.runtime.fail-fast} (the
 * default); otherwise the runtime is DOWN with the reason, health says so and every run answers 503
 * {@code server.unavailable} until {@link #recheck()} passes. The PDF program is not needed for submissions: a
 * missing one, or one the engine cannot run here ({@link ProgramRunner#canRunPdf(EngineInfo)} false: Endive's bytecode fallback),
 * leaves the PDF path unavailable with a WARN; a present
 * PDF program that does not answer for the floor is a stale asset and fails like the sandbox program.
 *
 * <p>Runs: every run of either program goes through this runtime's own thread pool and is counted in flight.
 * Validation takes a validation slot ({@code SandboxService}); PDF runs take a {@link #pdfSlots()} slot
 * (datum-pdf). A slot not free within the wait refuses the run with 503 {@code server.busy}. A run stopped by a
 * limit publishes {@link SandboxRunInterruptedEvent}. A run still going {@link #BACKSTOP_SECONDS} past its own
 * budget (a runtime that does not enforce it) is cancelled and waited for up to {@link #STOP_GRACE}; its caller is
 * answered as a budget stop (503 {@code wasm.execution_error}, {@link Termination#BUDGET}, or {@link Termination#STUCK}
 * when its thread still does not end). A stuck one counts as stuck, and while there are as many stuck runs as validation and PDF slots
 * together every new run is refused with 503 {@code server.unavailable}: a runtime that could not stop its
 * guests is a fault, not a queue to wait in ({@code server.busy} is for slot exhaustion within the wait). The
 * slots keep bounding the guests alive even when their callers have been answered; {@link #stuckRuns()} and the
 * runtime's own {@code strayRuns()} are on health and the {@code datum} endpoint.
 *
 * <p>Stop ({@link #stop()}): no new run starts (it answers 503 {@code server.unavailable}), runs in flight get
 * {@code datum.runtime.shutdown-grace} to finish, the rest are cancelled (their requests answer 503, and one
 * whose thread does not end within {@link #STOP_GRACE} counts as stuck too), the pool is shut down (waited for up to 5 s), and the failed-run capture drains in what is left of the same grace, then drops
 * the rest (counted): one deadline, so a stop never takes longer than the grace plus the pool's 5 s. The pool belongs to
 * a start: the next one makes its own, reads the programs again and proves them. {@link #close()} is final.
 *
 * <p>Diagnostics ({@code datum.runtime.diagnostics.*}): at start, before anything is proved, the
 * effective-settings report ({@link #report()}) goes to the logger {@value SandboxReport#LOGGER} at INFO; the failed-run capture
 * is opened (a capture directory the JVM's user alone cannot hold refuses the start, whatever fail-fast says); then every run
 * the protocol judges is traced ({@link RunTrace}, {@code off} by default) and, when it failed, captured
 * ({@link FailedRunCapture}): the run's facts and its slot wait are taken while it holds its slot, the trace and the capture
 * are made on the same thread once the slot is released ({@link RunSlots#afterRelease}), so a slow trace sink holds no slot.
 * With the trace off and the capture off nothing in the run path is measured, formatted or allocated for them. {@link #explain()} is what the sandbox actually runs with: the settings, with the inputs the
 * application supplied in their place shown as {@code REPLACED} and the slot counts resolved.
 *
 * <p>A plain class (integrations/jvm/README.md "Libraries and bindings"): {@link #start()},
 * {@link #stop()}, {@link #recheck()} and {@link #status()} are what every host binding calls. The Spring binding
 * wraps it in a {@code SmartLifecycle} ({@code DatumSandboxLifecycle}) whose phase sits below the web server's
 * lifecycles, so the programs are proved before the server takes its first request and the runtime stops after the
 * server has stopped taking them; a Quarkus binding would call the same four methods from its startup and shutdown
 * observers.
 *
 * <p>This class holds the public API, the builder and the wiring; the work is in package-private collaborators:
 * {@code SandboxLifecycle} (the state, start, recheck, stop and status), {@code ProgramProof} (one proof of the programs),
 * {@code GuardedRunner} (the pool every run goes through, its backstop and its stuck count), {@code SandboxReports}
 * ({@link #explain()} and {@link #report()}) and {@code ProofRecorder} (the trace and the capture of each run).
 */
public final class DatumSandbox implements AutoCloseable {

    private static final Logger LOG = LoggerFactory.getLogger(DatumSandbox.class);

    /**
     * How long past its own time budget a run is waited for before it is cancelled anyway: a backstop for a
     * runtime that does not enforce its budget (Endive stops a run at the budget, plus its 5 s stop grace).
     */
    static final long BACKSTOP_SECONDS = 30;

    /** How long a cancelled run's thread is waited for before it counts as stuck (Endive's own stop grace). */
    static final Duration STOP_GRACE = Duration.ofSeconds(5);

    /** The mode {@link #engineInfo()} reports when there is no engine at all: it runs nothing, the PDF program included. */
    public static final String NO_ENGINE = "none";

    /** The property of {@link SandboxSettings.Engine#allowBytecode()}, which the refusal names. */
    public static final String ALLOW_BYTECODE = SandboxSettings.ALLOW_BYTECODE;

    /** The loader the engine is looked up in and the programs are read from unless the builder names one. */
    private static ClassLoader defaultLoader() {
        ClassLoader context = Thread.currentThread().getContextClassLoader();
        return context != null ? context : DatumSandbox.class.getClassLoader();
    }

    private final GuestRuntime delegate;
    /** Whether this sandbox made the runtime itself (the builder's selection), so it closes it with itself. */
    private final boolean ownsRuntime;
    /** Set by the first {@link #close()}: the engine is closed once, however often the sandbox is. */
    private final AtomicBoolean closed = new AtomicBoolean();

    private final ProgramLimits limits;
    private final HostOptions hostOptions;
    private final SandboxSettings settings;
    /** Datum's own observation first, then the host's decorators in their order. */
    private final SandboxDecorator sandboxes;

    private final PdfKernelDecorator pdfKernels;
    private final RunSlots validationSlots;
    private final RunSlots pdfSlots;
    private final EngineInfo engine;
    /** The failed-run capture, when enabled. */
    private final @Nullable FailedRunCapture capture;
    /** The pool every run goes through. */
    private final GuardedRunner runner;
    /** What {@link #explain()} and {@link #report()} say. */
    private final SandboxReports reports;
    /** The state and the moves between states. */
    private final SandboxLifecycle lifecycle;

    /**
     * A builder over the defaults: the default host options, the standard ABI gate, no decorators, no observations.
     */
    public static Builder builder() {
        return new Builder();
    }

    /**
     * Builds a {@link DatumSandbox}: every input but the settings has a default, so a host
     * with no framework writes {@code DatumSandbox.builder().build()}. With no {@link #runtime(GuestRuntime)} the engine is
     * selected by {@code settings.engine().id()} through {@code GuestRuntimes} and made for the settings' limits, and the
     * sandbox owns it and closes it with itself; the programs are datum-programs' unless the settings name overrides; the
     * limits and the host options are the settings' unless given. The event publisher, observations, run log, ABI gate and
     * decorators are optional. A binding that has beans for these hands them over.
     */
    public static final class Builder {

        private SandboxSettings settings = SandboxSettings.defaults();
        private GuestRuntime runtime;
        private boolean noRuntime;
        private ClassLoader loader;
        private Clock clock = Clock.systemUTC();
        private ProgramStore store;
        private ProgramLimits limits;
        private HostOptions hostOptions;
        private DatumEventPublisher events = DatumEventPublisher.noop();
        private RunLog runLog = RunLog.slf4j();
        private Supplier<AbiProbe> probes;
        private List<? extends SandboxDecorator> sandboxDecorators = List.of();
        private List<? extends PdfKernelDecorator> pdfKernelDecorators = List.of();
        private DatumObservations observations = DatumObservations.none();
        private @Nullable EngineSettings engineSettings;
        private RunTrace runTrace = RunTrace.log();
        private @Nullable RunCaptureSink captureSink;
        private @Nullable Consumer<String> reportLog;

        private Builder() {}

        /** How the sandbox runs; {@link SandboxSettings#defaults()} when not given. */
        public Builder settings(SandboxSettings value) {
            this.settings = Objects.requireNonNull(value, "settings");
            return this;
        }

        /**
         * The runtime that runs QuickJS, instead of selecting one by id; the caller keeps ownership and closes it. It is the
         * application's own: the report shows the engine and its stop grace and stray bound as {@code REPLACED}, since nothing says it was made from the settings.
         */
        public Builder runtime(GuestRuntime value) {
            this.runtime = Objects.requireNonNull(value, "runtime");
            this.noRuntime = false;
            this.engineSettings = null;
            return this;
        }

        /**
         * A runtime a binding selected and made itself, with the engine settings it was made with: the report compares them with
         * the settings and shows only what differs as {@code REPLACED} (an application's own {@code EngineSettings}, or a
         * runtime whose id is not the configured one). The caller keeps ownership.
         */
        public Builder runtime(GuestRuntime value, EngineSettings madeWith) {
            runtime(value);
            this.engineSettings = Objects.requireNonNull(madeWith, "madeWith");
            return this;
        }

        /** No runtime at all: the sandbox stays DOWN, every run answers 503 (what health shows for a missing engine). */
        public Builder withoutRuntime() {
            this.runtime = null;
            this.noRuntime = true;
            return this;
        }

        /** The class loader the engine is looked up in and the packaged programs are read from; the context loader by default. */
        public Builder classLoader(ClassLoader value) {
            this.loader = Objects.requireNonNull(value, "classLoader");
            return this;
        }

        /** The clock {@code today()} reads and the PDF failure memory uses; UTC by default. */
        public Builder clock(Clock value) {
            this.clock = Objects.requireNonNull(value, "clock");
            return this;
        }

        /** Where the programs come from, instead of the settings' overrides over datum-programs. */
        public Builder store(ProgramStore value) {
            this.store = Objects.requireNonNull(value, "store");
            return this;
        }

        /** The budgets, slots and wait, instead of the settings' own. */
        public Builder limits(ProgramLimits value) {
            this.limits = Objects.requireNonNull(value, "limits");
            return this;
        }

        /** The host's context keys, instead of the settings'. */
        public Builder hostOptions(HostOptions value) {
            this.hostOptions = Objects.requireNonNull(value, "hostOptions");
            return this;
        }

        /** Where the ready and interrupted events go, used as given (the host guards its default publisher); none by default. */
        public Builder events(DatumEventPublisher value) {
            this.events = Objects.requireNonNull(value, "events");
            return this;
        }

        /** Where a real validation's run log goes; the SLF4J logger by default. */
        public Builder runLog(RunLog value) {
            this.runLog = Objects.requireNonNull(value, "runLog");
            return this;
        }

        /** A fresh ABI gate per proof (start and every recheck); on the builder's clock by default. */
        public Builder probes(Supplier<AbiProbe> value) {
            this.probes = Objects.requireNonNull(value, "probes");
            return this;
        }

        /** Wrap the sandbox, the first innermost ({@link SandboxDecorator#compose}). */
        public Builder sandboxDecorators(List<? extends SandboxDecorator> value) {
            this.sandboxDecorators = Objects.requireNonNull(value, "sandboxDecorators");
            return this;
        }

        /** Wrap the PDF program likewise ({@link PdfKernelDecorator#compose}). */
        public Builder pdfKernelDecorators(List<? extends PdfKernelDecorator> value) {
            this.pdfKernelDecorators = Objects.requireNonNull(value, "pdfKernelDecorators");
            return this;
        }

        /** Where Datum's observations go. */
        public Builder observations(DatumObservations value) {
            this.observations = Objects.requireNonNull(value, "observations");
            return this;
        }

        /** Where the run trace goes when {@code datum.runtime.diagnostics.trace} is not off; {@link RunTrace#log()} by default. */
        public Builder runTrace(RunTrace value) {
            this.runTrace = Objects.requireNonNull(value, "runTrace");
            return this;
        }

        /**
         * Where failed runs are kept when {@code datum.runtime.diagnostics.capture.enabled}, instead of the directory sink over
         * {@code capture.directory} (which is then not needed). The capture's bounds and queue apply to it all the same.
         */
        public Builder captureSink(RunCaptureSink value) {
            this.captureSink = Objects.requireNonNull(value, "captureSink");
            return this;
        }

        /** Where the startup report's block goes when {@code datum.runtime.diagnostics.report}; INFO on {@value SandboxReport#LOGGER} by default. */
        public Builder reportLog(Consumer<String> value) {
            this.reportLog = Objects.requireNonNull(value, "reportLog");
            return this;
        }

        /**
         * @throws com.argusvane.datum.sandbox.wasi.EngineSelectionException when no runtime was given and no engine has the
         *     settings' id, or the one that has it is unavailable here
         * @throws com.argusvane.datum.core.DatumConfigurationException when the engine cannot honour the limits (a memory floor)
         * @throws com.argusvane.datum.core.ProgramUnavailableException when the selected engine cannot be made here
         * @throws NullPointerException for an input the setters could not check (a null element of a decorator list); the
         *     checks run before the engine is created, so a refused build leaves no engine open
         * @throws DatumConfigurationException when the capture is enabled with neither {@code capture.directory} nor a sink of
         *     the host's own (also checked before the engine is created)
         */
        public DatumSandbox build() {
            return new DatumSandbox(this);
        }
    }

    private DatumSandbox(Builder builder) {
        SandboxSettings settings = builder.settings;
        ClassLoader loader = builder.loader != null ? builder.loader : defaultLoader();
        ProgramStore store = builder.store != null ? builder.store : settings.programStore(loader);
        ProgramLimits limits = builder.limits != null ? builder.limits : settings.limits(null);
        HostOptions hostOptions = builder.hostOptions != null
                ? builder.hostOptions
                : settings.host().hostOptions(builder.clock);
        DatumEventPublisher events = builder.events;
        RunLog runLog = builder.runLog;
        Clock clock = builder.clock;
        Supplier<AbiProbe> probes = builder.probes != null ? builder.probes : () -> new AbiProbe(clock);
        List<? extends SandboxDecorator> sandboxDecorators = builder.sandboxDecorators;
        List<? extends PdfKernelDecorator> pdfKernelDecorators = builder.pdfKernelDecorators;
        DatumObservations observations = builder.observations;
        SandboxSettings.Diagnostics diagnostics = settings.diagnostics();
        CaptureSettings captureSettings = diagnostics.capture();
        // Every input is checked before the engine is created: the sandbox owns the engine it selects, and a build that
        // fails
        // after that point would leave it open with no owner to close it.
        if (captureSettings.enabled() && builder.captureSink == null && captureSettings.directory() == null) {
            throw new DatumConfigurationException(
                    DirectoryCaptureSink.PROPERTY,
                    SandboxSettings.DIAGNOSTICS + "capture.enabled is true and " + DirectoryCaptureSink.PROPERTY
                            + " is not set: there is nowhere to keep the failed runs.",
                    "Set " + DirectoryCaptureSink.PROPERTY
                            + " to a directory only the JVM's user can read (it is created, mode 700, if it is "
                            + "missing), or set " + SandboxSettings.DIAGNOSTICS + "capture.enabled=false.");
        }
        Supplier<AbiProbe> checkedProbes = Objects.requireNonNull(probes, "probes");
        Objects.requireNonNull(observations, "observations");
        Objects.requireNonNull(sandboxDecorators, "sandboxDecorators")
                .forEach(d -> Objects.requireNonNull(d, "a sandbox decorator"));
        Objects.requireNonNull(pdfKernelDecorators, "pdfKernelDecorators")
                .forEach(d -> Objects.requireNonNull(d, "a PDF kernel decorator"));
        Objects.requireNonNull(store, "store");
        Objects.requireNonNull(limits, "limits");
        Objects.requireNonNull(hostOptions, "hostOptions");
        Objects.requireNonNull(events, "events");
        Objects.requireNonNull(runLog, "runLog");
        GuestRuntime delegate = builder.runtime;
        boolean owned = false;
        if (delegate == null && !builder.noRuntime) {
            delegate = Engines.select(settings, limits, loader);
            owned = true;
        }
        this.delegate = delegate;
        this.ownsRuntime = owned;
        // A run asks the harness for its timings only when a trace or a capture will read them.
        ProgramRunner engineRunner = delegate == null
                ? null
                : ProgramRunner.on(delegate, settings.diagnostics().watchesRuns());
        this.limits = Objects.requireNonNull(limits, "limits");
        this.hostOptions = Objects.requireNonNull(hostOptions, "hostOptions");
        this.settings = Objects.requireNonNull(settings, "settings");
        this.engine = engineOf(delegate, settings.engine().id());
        boolean pdfRunnable = delegate != null && ProgramRunner.canRunPdf(delegate);
        @Nullable EngineSettings engineSettings = owned ? settings.engine().engineSettings() : builder.engineSettings;
        Consumer<String> reportLog =
                builder.reportLog != null ? builder.reportLog : LoggerFactory.getLogger(SandboxReport.LOGGER)::info;
        this.capture = captureSettings.enabled()
                ? new FailedRunCapture(
                        captureSettings,
                        builder.captureSink != null
                                ? builder.captureSink
                                : new DirectoryCaptureSink(captureSettings.directory()))
                : null;
        boolean watched = diagnostics.watchesRuns();
        List<SandboxDecorator> sandboxChain = new ArrayList<>();
        sandboxChain.add(GuestRunObservations.sandbox(observations, engine.mode()));
        sandboxChain.addAll(sandboxDecorators);
        this.sandboxes = SandboxDecorator.compose(sandboxChain);
        List<PdfKernelDecorator> pdfChain = new ArrayList<>();
        pdfChain.add(GuestRunObservations.pdfKernel(observations, engine.mode()));
        pdfChain.addAll(pdfKernelDecorators);
        this.pdfKernels = PdfKernelDecorator.compose(pdfChain);
        int validationCount = limits.validationSlots();
        int pdfCount = settings.pdfSlots();
        // As given: through the host's guarded default a listener's failure is logged and never takes a proved
        // runtime DOWN; an application's own publisher owns its failures.
        this.runner = new GuardedRunner(engineRunner, events, engine.id(), validationCount + pdfCount);
        // Every busy refusal is told to the run observer where it happens, whoever asked: the HTTP routes, a
        // queue consumer, a batch, the definition service.
        // RunSlots.validation's slots and wait; measured (the trace's slotWaitMs) only when runs are watched.
        this.validationSlots = new RunSlots(
                validationCount,
                Duration.ofSeconds(limits.validationWait()),
                "validation",
                () -> runner.refused(Program.Kind.SANDBOX),
                watched);
        this.pdfSlots = new RunSlots(
                pdfCount, settings.pdf().slotWait(), "PDF render", () -> runner.refused(Program.Kind.PDF), watched);
        this.reports = new SandboxReports(
                settings,
                limits,
                hostOptions,
                engine,
                delegate != null && !owned,
                engineSettings,
                validationSlots,
                pdfSlots,
                builder.runTrace,
                capture);
        ProgramProof proof = new ProgramProof(
                delegate != null,
                store,
                checkedProbes,
                runner,
                sandboxes,
                pdfKernels,
                limits,
                hostOptions,
                validationSlots,
                runLog,
                settings.lifecycle(),
                engine,
                pdfRunnable,
                watched
                        ? new ProofRecorder.Sinks(
                                diagnostics.trace(),
                                builder.runTrace,
                                capture,
                                validationSlots,
                                pdfSlots,
                                engine,
                                reports,
                                clock)
                        : null);
        this.lifecycle = new SandboxLifecycle(
                settings,
                store,
                proof,
                runner,
                capture,
                reports,
                reportLog,
                engine,
                pdfRunnable,
                validationSlots,
                pdfSlots,
                delegate,
                events);
    }

    // ---------------------------------------------------------------------------------------------- lifecycle

    /**
     * Loads and proves the programs, warms up, then publishes {@link SandboxReadyEvent}. First, an engine that runs
     * the programs as JVM bytecode is refused unless {@link SandboxSettings.Engine#allowBytecode()}: that throws whatever fail-fast says
     * (see {@code SandboxLifecycle.refuseBytecodeUnlessAllowed}). Past it, with {@code failFast} a failure throws (the host's start
     * fails); without it the runtime is DOWN with the reason. Starting a running runtime does nothing. A
     * runtime that was stopped, or whose start failed, can be started again (as Spring does with a paused context); a closed
     * one cannot.
     *
     * <p>Before all of it, the effective-settings report is logged when {@code datum.runtime.diagnostics.report} (the default);
     * after the bytecode refusal, the failed-run capture is opened when it is enabled, and a capture that cannot open refuses
     * the start like the bytecode refusal does, whatever fail-fast says.
     *
     * @throws EngineBytecodeException when the engine runs as bytecode and {@value #ALLOW_BYTECODE} is false
     * @throws DatumConfigurationException when the failed-run capture's directory is refused
     * @throws IllegalStateException when a proof fails and {@code failFast} is set, or when the runtime was closed
     */
    public void start() {
        lifecycle.start();
    }

    /**
     * Stops taking runs, waits {@code shutdownGrace} for the ones in flight, cancels the rest and shuts the pool
     * down (waiting up to 5 s for its threads); then the failed-run capture writes what it holds in whatever of that same grace
     * is left and drops the rest, counted (one deadline, so a stop never takes longer than the grace
     * plus the pool's 5 s; a predictable shutdown is worth more than the captures of the runs it cancelled). Stopping a stopped
     * runtime does nothing, and {@link #start()} brings it up again.
     */
    public void stop() {
        lifecycle.stop();
    }

    /**
     * {@link #stop()}, then the engine this sandbox selected itself is closed (one a caller handed in with
     * {@link Builder#runtime} stays the caller's). It is final: a closed sandbox does not start again. Closing twice does
     * nothing: so a plain-Java host writes
     * {@code try (DatumSandbox sandbox = DatumSandbox.builder().build()) { sandbox.start(); ... }}.
     */
    @Override
    public void close() {
        lifecycle.close();
        if (closed.compareAndSet(false, true) && ownsRuntime && delegate instanceof AutoCloseable closeable) {
            try {
                closeable.close();
            } catch (Exception e) {
                LOG.warn("Datum sandbox: closing the engine failed: {}", e.toString());
            }
        }
    }

    /** Whether {@link #start()} ran and {@link #stop()} has not. */
    public boolean isRunning() {
        return lifecycle.isRunning();
    }

    // ---------------------------------------------------------------------------------------------- the API

    /**
     * The sandbox service, while the runtime is UP.
     *
     * @throws ProgramUnavailableException (503 {@code server.unavailable}) naming why it is not
     */
    public Sandbox sandbox() {
        Sandbox service = sandboxOrNull();
        if (service == null) {
            throw sandboxUnavailable();
        }
        return service;
    }

    /**
     * A sandbox that is not this runtime's own, wrapped in the chain the runtime's is: Datum's {@code datum.sandbox.run}
     * observation, then the host's {@link SandboxDecorator}s in their order. A
     * binding that lets an application replace the {@link Sandbox} bean applies this to the replacement, so whichever sandbox a
     * request runs on, every decorator sees the run: a replacement can never skip them.
     */
    public Sandbox decorate(Sandbox sandbox) {
        return sandboxes.decorate(Objects.requireNonNull(sandbox, "sandbox"));
    }

    /** As {@link #decorate(Sandbox)}, for a PDF program that is not this runtime's own ({@code datum.pdf.run}, then the host's decorators). */
    public PdfKernel decorate(PdfKernel kernel) {
        return pdfKernels.decorate(Objects.requireNonNull(kernel, "kernel"));
    }

    /** The sandbox while the runtime is UP, else null: the one built for the programs proved last, as the decorators wrapped it. */
    public Sandbox sandboxOrNull() {
        return lifecycle.sandboxOrNull();
    }

    /**
     * The refusal of a run while there is no sandbox (503 {@code server.unavailable}), naming why: for a binding that looks
     * the sandbox up elsewhere (a bean) and must refuse exactly as {@link #sandbox()} does when there is none.
     */
    public ProgramUnavailableException sandboxUnavailable() {
        return lifecycle.sandboxUnavailable();
    }

    /**
     * The PDF program, while the runtime is UP and the program usable: the one built for the program proved last, as the
     * decorators wrapped it. PDF runs take a {@link #pdfSlots()} slot first (the caller's).
     *
     * @throws ProgramUnavailableException (503) naming why it is not
     */
    public PdfKernel pdfProgram() {
        return lifecycle.pdfProgram();
    }

    /** The validation slots ({@code datum.runtime.validation.concurrency}, {@code .wait}). */
    public RunSlots validationSlots() {
        return validationSlots;
    }

    /** The PDF slots ({@code datum.runtime.pdf.concurrency}, {@code .wait}). */
    public RunSlots pdfSlots() {
        return pdfSlots;
    }

    /** The budgets and sizes. */
    public ProgramLimits limits() {
        return limits;
    }

    /** The host's context keys. */
    public HostOptions hostOptions() {
        return hostOptions;
    }

    /**
     * The runtime every run goes through: the delegate behind this runtime's pool, in-flight count, shutdown
     * refusal and interrupted events.
     */
    public ProgramRunner runtime() {
        return runner;
    }

    /** The settings this sandbox runs with. */
    public SandboxSettings settings() {
        return settings;
    }

    /**
     * Every setting as this sandbox runs with it: {@link SandboxSettings#explain()}, with each value that
     * comes from an input the application supplied in place of the settings shown as {@code REPLACED} with the value in force
     * (the builder's limits, host options or runtime, or a binding's replaced beans; a supplied input equal to what the settings
     * give is not a replacement), and the concurrency entries with the slot count they resolve to.
     */
    public SettingsReport explain() {
        return reports.explain();
    }

    /**
     * The effective-settings report: {@link #explain()}, the engine, each program's sha256 and ABI as
     * the last proof that passed proved them (or "not read yet"), and the trace and capture state. What the startup INFO block
     * prints and the actuator's {@code settings} serves ({@link SandboxReport#toJson(boolean)}).
     */
    public SandboxReport report() {
        ProgramStore.Programs loaded = lifecycle.programs();
        return reports.report(loaded, loaded == null ? "not read yet: the sandbox has not proved its programs" : null);
    }

    /** The engine's id: {@code endive}, or the class name of an application's runtime that reports none. */
    public String engine() {
        return engine.id();
    }

    /** What the engine reports about itself: id, version, mode, notes. */
    public EngineInfo engineInfo() {
        return engine;
    }

    /** The state now, for health. */
    public SandboxStatus status() {
        return lifecycle.status();
    }

    /**
     * Proves the runtime again for the actuator: reads the program overrides afresh, asks both programs for
     * their ABI (a fresh gate, so a proof is not taken from memory), warms up, refreshes the status. A failure
     * leaves the runtime DOWN with the reason; it never throws. A stopped runtime is not restarted.
     *
     * <p>A recheck that could not run at all (every validation slot taken, or its wait interrupted) proves nothing
     * either way: an UP runtime stays UP on its last proof, and the answer's {@code reason} says the recheck was not
     * made. Load alone never takes a healthy runtime down.
     */
    public SandboxStatus recheck() {
        return lifecycle.recheck();
    }

    /**
     * Watches every run that goes through {@link #runtime()} (the metrics binder's seam: metrics
     * observe, they never change an answer). A watcher that throws is logged and ignored.
     */
    @FunctionalInterface
    public interface RunObserver {

        /**
         * @param kind which program ran
         * @param outcome the run's {@code Termination} in lower case, or a {@code SandboxException} reason in
         *     lower case, or {@code error}
         * @param elapsed from entering the runtime (slot already held) to the answer
         */
        void ran(Program.Kind kind, String outcome, Duration elapsed);

        /**
         * A run's thread picked it up: how long it sat between the runtime accepting it and starting it (the
         * pool's hand-off). The wait for a slot happens before the runtime is entered and is not seen here.
         */
        default void started(Program.Kind kind, Duration waited) {}

        /**
         * A run was refused because every slot of its program stayed taken (503 {@code server.busy}), told by
         * the slots themselves, so a caller that never reaches an HTTP error mapper (a queue, a batch) is counted too.
         */
        default void refused(Program.Kind kind) {}
    }

    /** Sets the run watcher (null removes it). */
    public void observer(RunObserver observer) {
        runner.observer(observer);
    }

    /** The runs cancelled (past the backstop, at a stop, or for an interrupted caller) whose threads are still going. */
    public int stuckRuns() {
        return runner.stuck();
    }

    /** The backstop past a run's budget and the wait after its cancel (tests shorten both). */
    void timeouts(Duration backstopPastBudget, Duration cancelWait) {
        runner.timeouts(backstopPastBudget, cancelWait);
    }

    /** The failed-run capture's counts, or null when it is off (what health shows as {@code capture}). */
    public FailedRunCapture.@Nullable Counts captureCounts() {
        return capture == null ? null : capture.counts();
    }

    // ---------------------------------------------------------------------------------------------- the engine

    /**
     * The runs a runtime stopped whose threads are still alive ({@code GuestRuntime.strayRuns()}); -1 when there is no
     * runtime, it does not count them, or the count throws (health must not fail on it).
     */
    static int strayRunsOf(GuestRuntime runtime) {
        if (runtime == null) {
            return -1;
        }
        try {
            return runtime.strayRuns();
        } catch (RuntimeException e) {
            return -1;
        }
    }

    /**
     * What the engine reports, or for no runtime the configured id with mode {@code none}. A runtime whose
     * {@code engineInfo()} throws is described by its class name: a report must not stop the start.
     */
    static EngineInfo engineOf(GuestRuntime runtime, String configured) {
        if (runtime == null) {
            return new EngineInfo(
                    configured == null || configured.isBlank() ? "none" : configured,
                    EngineInfo.UNKNOWN,
                    NO_ENGINE,
                    "No GuestRuntime is configured.");
        }
        try {
            EngineInfo info = runtime.engineInfo();
            return info != null
                    ? info
                    : EngineInfo.unreported(runtime.getClass().getName());
        } catch (RuntimeException e) {
            LOG.warn(
                    "Datum runtime: the GuestRuntime's engineInfo() failed ({}); it is described by its class name.",
                    e.toString());
            return EngineInfo.unreported(runtime.getClass().getName());
        }
    }
}
