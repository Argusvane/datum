package com.argusvane.datum.sandbox.runtime;

import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.protocol.AbiProbe;
import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.PdfKernel;
import com.argusvane.datum.sandbox.protocol.PdfKernelDecorator;
import com.argusvane.datum.sandbox.protocol.PdfProgram;
import com.argusvane.datum.sandbox.protocol.Program;
import com.argusvane.datum.sandbox.protocol.ProgramCompiler;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.RunLog;
import com.argusvane.datum.sandbox.protocol.RunScript;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.protocol.Sandbox;
import com.argusvane.datum.sandbox.protocol.SandboxDecorator;
import com.argusvane.datum.sandbox.protocol.SandboxService;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import java.util.Objects;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * One proof of the programs, on the starting or rechecking thread: the programs read (or the
 * ones the start already read) and compiled for their runs to load ({@link ProgramCompiler}), a fresh ABI gate, the
 * sandbox service built over the {@link GuardedRunner} and handed to
 * the decorators, its ABI proved, the PDF program proved likewise when the engine can run it, then the warm-up runs, each
 * of which must give the expected verdict. It throws on the first failure and changes nothing of the sandbox's state:
 * what it proved is {@link Proved}, for the lifecycle to put in place.
 */
final class ProgramProof {

    /** The sandbox's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(DatumSandbox.class);

    /** What a proof that passed proved: the programs, the services built over them, the warm-up's time. */
    record Proved(
            ProgramStore.Programs loaded,
            Sandbox sandbox,
            @Nullable PdfKernel pdf,
            @Nullable String pdfReason,
            long warmUpMillis) {}

    private final boolean hasEngine;
    private final ProgramStore store;
    private final Supplier<AbiProbe> probes;
    private final GuardedRunner runner;
    /** Datum's own observation first, then the host's decorators in their order. */
    private final SandboxDecorator sandboxes;

    private final PdfKernelDecorator pdfKernels;
    private final ProgramLimits limits;
    private final HostOptions hostOptions;
    private final RunSlots validationSlots;
    private final RunLog runLog;
    private final SandboxSettings.Lifecycle lifecycle;
    private final EngineInfo engine;
    /** Whether the PDF program can run on this engine. */
    private final boolean pdfRunnable;
    /**
     * Where each proof's {@link ProofRecorder} sends its runs while the trace or the capture is on; null otherwise, and the
     * services then hold no recorder and nothing is done per run.
     */
    private final ProofRecorder.@Nullable Sinks recording;

    /** The gate of the last proof, to notice a supplier that hands the same one back. */
    private volatile AbiProbe lastProbe;

    private volatile boolean sharedProbeWarned;

    ProgramProof(
            boolean hasEngine,
            ProgramStore store,
            Supplier<AbiProbe> probes,
            GuardedRunner runner,
            SandboxDecorator sandboxes,
            PdfKernelDecorator pdfKernels,
            ProgramLimits limits,
            HostOptions hostOptions,
            RunSlots validationSlots,
            RunLog runLog,
            SandboxSettings.Lifecycle lifecycle,
            EngineInfo engine,
            boolean pdfRunnable,
            ProofRecorder.@Nullable Sinks recording) {
        this.hasEngine = hasEngine;
        this.store = store;
        this.probes = probes;
        this.runner = runner;
        this.sandboxes = sandboxes;
        this.pdfKernels = pdfKernels;
        this.limits = limits;
        this.hostOptions = hostOptions;
        this.validationSlots = validationSlots;
        this.runLog = runLog;
        this.lifecycle = lifecycle;
        this.engine = engine;
        this.pdfRunnable = pdfRunnable;
        this.recording = recording;
    }

    /**
     * A proof of the programs the start already read ({@code preloaded}, or the failure of that read), or of what the store
     * reads now when the start did not read them (a recheck passes neither). {@code before} is what the last proof on this
     * runtime proved, at a recheck: its compiled programs stay in use when this compile gives none. Run inside
     * {@link GuardedRunner#proving}, so its runs get the startup budget.
     */
    Proved prove(
            ProgramStore.@Nullable Programs preloaded,
            @Nullable RuntimeException unread,
            ProgramStore.@Nullable Programs before) {
        if (!hasEngine) {
            throw new ProgramUnavailableException(
                    "There is no GuestRuntime: add datum-sandbox-endive (the submissions starter "
                            + "brings it, with datum.runtime.engine=endive) or define a GuestRuntime bean.");
        }
        if (unread != null) {
            throw unread;
        }
        ProgramStore.Programs loaded = preloaded != null ? preloaded : store.load();
        // The services of this proof name the ABIs of the programs they run, whatever a later proof loads; nothing is
        // published for the report until the proof has passed.
        ProofRecorder recorder = recording != null ? new ProofRecorder(recording, loaded) : null;
        // A fresh gate: a recheck proves again rather than trusting an earlier proof of the same file. The host
        // supplies it
        // (the binding's is a prototype on the application's clock).
        AbiProbe probe = Objects.requireNonNull(probes.get(), "The AbiProbe supplier answered null.");
        if (probe == lastProbe && !sharedProbeWarned) {
            sharedProbeWarned = true;
            LOG.warn(
                    "Datum runtime: the AbiProbe supplier answered the gate of the previous proof again, so this recheck trusts the "
                            + "proofs it remembers (the same program file is not asked again). Supply a fresh AbiProbe per call (a prototype bean).");
        }
        lastProbe = probe;
        // Built here over this runtime's guarded engine, then handed to the decorators (Datum's observation first), so
        // a decorator
        // sees the proof, the warm-ups and every run, and no decorator can build its sandbox over other parts.
        Program sandbox = ProgramCompiler.compile(
                runner,
                loaded.sandbox(),
                before != null ? before.sandbox() : null,
                limits,
                recorder,
                form -> service(loaded, form, new AbiProbe(), recorder).proveAbi());
        Program pdf = null;
        Sandbox service = sandboxes.decorate(service(loaded, sandbox, probe, recorder));
        service.proveAbi();

        PdfKernel pdfProgram = null;
        String pdfReason = loaded.pdfUnavailable();
        if (loaded.hasPdf()) {
            if (!pdfRunnable) {
                // The PDF path is unavailable on bytecode (and the protocol's runner refuses such a
                // run itself), so no PDF run is tried. A fixed sentence of the id and mode: the notes can carry a
                // passed-over runner's exception text (a native library's file path), and pdfUnavailable is on the
                // actuator read, which strips engineNotes for that reason. The lifecycle's WARN logs them.
                pdfReason =
                        "The " + engine.id() + " engine cannot run the PDF program here (mode " + engine.mode() + ").";
            } else {
                // Built over the guarded engine and decorated as the sandbox is: a decorator sees the PDF program's ABI
                // proof
                // (its capabilities run) and every PDF run after it.
                pdf = ProgramCompiler.compile(
                        runner,
                        loaded.pdf(),
                        before != null ? before.pdf() : null,
                        limits,
                        recorder,
                        form -> new PdfProgram(runner, form, limits, new AbiProbe(), recorder).capabilities());
                pdfProgram = pdfKernels.decorate(new PdfProgram(runner, pdf, limits, probe, recorder));
                pdfProgram.capabilities();
            }
        }

        long started = System.nanoTime();
        for (int i = 0; i < lifecycle.warmUpRuns(); i++) {
            Sandbox.Smoke smoke = service.smoke();
            if (!smoke.ok()) {
                throw new ProgramUnavailableException(
                        "Warm-up run " + (i + 1) + " did not give the expected verdict: " + smoke.message());
            }
        }
        long millis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
        return new Proved(loaded.loadedAs(sandbox, pdf), service, pdfProgram, pdfReason, millis);
    }

    private SandboxService service(
            ProgramStore.Programs loaded, Program sandbox, AbiProbe probe, @Nullable ProofRecorder recorder) {
        return new SandboxService(
                runner,
                sandbox,
                new RunScript(loaded.freezeSnippet()),
                limits,
                hostOptions,
                validationSlots,
                probe,
                runLog,
                recorder);
    }
}
