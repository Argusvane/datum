package com.argusvane.datum.sandbox.spring;

import com.argusvane.datum.sandbox.runtime.SandboxSettings;
import com.argusvane.datum.sandbox.wasi.EngineSettings;
import com.argusvane.datum.springweb.config.SpringResources;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Duration;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.boot.context.properties.bind.Name;
import org.springframework.core.io.Resource;
import org.springframework.util.unit.DataSize;

/**
 * {@code datum.runtime.*}: which engine runs the programs, how the runtime starts and stops, and the budgets
 * and slots of the two programs. The budgets, the slots and the validation
 * wait are clamped to their documented safety bounds through {@code ProgramLimits} (a value used other than as set is logged
 * once at WARN).
 *
 * <p>{@code datum.runtime.output.*} (stdout 32 MiB, stderr 64 KiB,
 * outcome 8 MiB) is not offered. Those caps are datum-core's constants ({@code Budget.STDOUT_LIMIT} and {@code STDERR_LIMIT}, and the TypeScript hosts' {@code maxResultLength}), which no budget reads from
 * configuration; a property that changed nothing would mislead.
 *
 * <p>The Spring binding of {@link SandboxSettings}: the clamping is the settings', and
 * {@link #toSettings()} is what the library reads. The defaults stay literals here so the configuration metadata
 * names them; a test holds them equal to {@link SandboxSettings#defaults()}. {@code datum.runtime.verify-max-bytes} is the PDF
 * verify route's cap and is bound by the PDF binding, under the same key.
 *
 * <p>A record component cannot be called {@code wait}, so the two slot waits carry that name twice: {@code @Name} binds it, and
 * {@code @JsonProperty} is where Actuator's {@code configprops} endpoint finds it.
 *
 * @param engine The engine that runs QuickJS, by the id of its {@code GuestRuntimeProvider} on the class path:
 *     {@code endive} (the default, in-process, the only engine). An id no engine has, or one unavailable here, stops
 *     the start naming the engines found; an application's own {@code GuestRuntime} bean is used instead and this is
 *     then not read.
 * @param failFast Whether a runtime that cannot prove its programs at startup stops the application context. When
 *     false the application starts, health reports DOWN with the reason and every run answers 503 until a recheck
 *     passes.
 * @param allowBytecode Whether the application may start when the engine would run the programs as JVM bytecode (no
 *     native code for this platform, or no native runner it can use): validation then runs several times slower and
 *     the PDF routes answer 503. False refuses the start, naming the platform and the fix, whatever fail-fast says.
 * @param warmUpRuns How many smoke runs warm the runtime up at startup (0: none).
 * @param shutdownGrace How long a shutdown waits for runs in flight before cancelling them.
 * @param startupBudget The wall-time budget of the proof runs at startup and recheck: the ABI probes, the smoke run
 *     and the warm-up runs. A run gets the longer of this and its own per-run budget; requests keep the per-run
 *     budgets. Whole seconds from 1 s to 5 min (outside that it is clamped with a WARN).
 * @param stopGrace How long a run that was stopped (at its time budget, or by a shutdown) is given to end and close
 *     its instance before its output is read as it stands. Raise it on a slow host or an engine with slow set-up. Not
 *     negative.
 * @param maxStrays How many stopped runs may outlive their grace before new runs are refused (a stopped run's caller
 *     is answered, so the slots do not bound it). 0 is the default: one per CPU the JVM may use, at least two.
 * @param validation {@code datum.runtime.validation.*}
 * @param pdf {@code datum.runtime.pdf.*}
 * @param programs {@code datum.runtime.programs.*}
 * @param diagnostics {@code datum.runtime.diagnostics.*}
 */
@ConfigurationProperties(prefix = "datum.runtime")
public record DatumSandboxProperties(
        @DefaultValue("endive") String engine,
        @DefaultValue("true") boolean failFast,
        @DefaultValue("false") boolean allowBytecode,
        @DefaultValue("3") int warmUpRuns,
        @DefaultValue("10s") Duration shutdownGrace,
        @DefaultValue("30s") Duration startupBudget,
        Duration stopGrace,
        @DefaultValue("0") int maxStrays,
        @DefaultValue Validation validation,
        @DefaultValue Pdf pdf,
        @DefaultValue Programs programs,
        @DefaultValue Diagnostics diagnostics) {

    public DatumSandboxProperties {
        stopGrace = stopGrace == null ? EngineSettings.DEFAULT_STOP_GRACE : stopGrace;
    }

    /** These properties as the settings builder, the program overrides as resource handles; the settings clamp what they are given. */
    public SandboxSettings.Builder toBuilder() {
        Capture capture = diagnostics.capture();
        return SandboxSettings.builder()
                .engine(engine)
                .allowBytecode(allowBytecode)
                .stopGrace(stopGrace)
                .maxStrays(maxStrays)
                .failFast(failFast)
                .warmUpRuns(warmUpRuns)
                .startupBudget(startupBudget)
                .shutdownGrace(shutdownGrace)
                .validationTimeLimit(validation.timeLimit())
                .validationMemory(bytes(validation.memory()))
                .validationConcurrency(validation.concurrency())
                .validationWait(validation.slotWait())
                .pdfTimeLimit(pdf.timeLimit())
                .pdfMemory(bytes(pdf.memory()))
                .pdfConcurrency(pdf.concurrency())
                .pdfWait(pdf.slotWait())
                .sandboxProgram(SpringResources.handle(programs.sandbox()))
                .pdfProgram(SpringResources.handle(programs.pdf()))
                .trace(
                        diagnostics.trace() == null
                                ? null
                                : diagnostics.trace().name().toLowerCase(Locale.ROOT))
                .report(diagnostics.report())
                .captureEnabled(capture.enabled())
                .captureDirectory(capture.directory())
                .captureMaxRuns(capture.maxRuns())
                .captureMaxBytes(bytes(capture.maxBytes()))
                .captureQueueBytes(bytes(capture.queueBytes()));
    }

    /** These properties as the library's settings, with the host's keys at their defaults. */
    public SandboxSettings toSettings() {
        return toBuilder().build();
    }

    /** These properties and the {@code datum.host.*} ones as the library's settings: the one value the sandbox runs with. */
    public SandboxSettings toSettings(DatumHostProperties host) {
        return host.applyTo(toBuilder()).build();
    }

    private static Long bytes(DataSize size) {
        return size == null ? null : size.toBytes();
    }

    /** Which runs the run trace writes a line for. */
    public enum Trace {
        /** None (the default). */
        OFF,
        /** Only runs that failed: a trap, an output cap, a time or memory budget, a stop, an unavailable runtime, an answer the protocol could not take. A program's own refusal is not a failed run. */
        FAILURES,
        /** Every run, the start-up proofs and warm-ups included. */
        ALL
    }

    /**
     * {@code datum.runtime.validation.*}: one validation run (the sandbox program).
     *
     * @param timeLimit The wall time one validation may take, whole seconds, 1 to 60.
     * @param memory The linear memory one validation may use, 4 MB to 1 GB.
     * @param concurrency Validation runs at once, up to 64; 0 is one per CPU.
     * @param slotWait How long a run waits for a free slot before 503 server.busy, whole seconds, 0 to 10 (0
     *     refuses at once).
     */
    public record Validation(
            @DefaultValue("5s") Duration timeLimit,
            @DefaultValue("32MB") DataSize memory,
            @DefaultValue("0") int concurrency,

            @JsonProperty("wait") @Name("wait") @DefaultValue("2s")
            Duration slotWait) {}

    /**
     * {@code datum.runtime.pdf.*}: one PDF run (the PDF program).
     *
     * @param timeLimit The wall time one PDF run may take, whole seconds, 1 to 300.
     * @param memory The linear memory one PDF run may use, 32 MB to 4 GB.
     * @param concurrency PDF runs at once, up to 64; 0 is min(2, CPUs).
     * @param slotWait How long a PDF run waits for a free slot before 503 server.busy, whole seconds, 0 to 10.
     */
    public record Pdf(
            @DefaultValue("15s") Duration timeLimit,
            @DefaultValue("256MB") DataSize memory,
            @DefaultValue("0") int concurrency,

            @JsonProperty("wait") @Name("wait") @DefaultValue("2s")
            Duration slotWait) {}

    /**
     * {@code datum.runtime.diagnostics.*}: what the sandbox tells an operator about its runs. The run trace and the failed-run
     * capture are off by default; the startup settings report is on.
     *
     * @param trace Which runs get one trace line at INFO on the logger datum.sandbox.trace: off, failures or all.
     *     It never holds answers.
     * @param report Whether the effective settings (every value and where it came from, the engine, the programs'
     *     sha256 and ABI) are logged once at start, at INFO on the logger datum.sandbox.settings.
     * @param capture {@code datum.runtime.diagnostics.capture.*}
     */
    public record Diagnostics(
            @DefaultValue("off") Trace trace,
            @DefaultValue("true") boolean report,
            @DefaultValue Capture capture) {}

    /**
     * {@code datum.runtime.diagnostics.capture.*}: failed runs kept whole for debugging. A capture holds the submitted answers and
     * the form definition (personal data) in clear text; turn it off after debugging.
     *
     * @param enabled Whether failed runs are written to the capture directory (stdin, stdout, stderr, run.js and
     *     meta.json per run). A capture holds the submitted answers and the form definition (personal data) in
     *     clear text: turn it off after debugging.
     * @param directory Where captures go, required when enabled: created mode 700 if missing; refused at start
     *     unless it is a real directory (not a link) owned by the JVM's user with no group or other permission,
     *     on a POSIX file system, and on macOS with no access control list (ls -lde lists none; one inherited
     *     from the parent counts, so remove the parent's too with chmod -N). Checked again before every write.
     * @param maxRuns The most captures kept; the oldest are removed first.
     * @param maxBytes The most bytes all kept captures take together; a single capture larger than this is
     *     dropped.
     * @param queueBytes The most bytes of captures waiting to be written; a capture that does not fit is dropped
     *     (runs never wait for it).
     */
    public record Capture(
            @DefaultValue("false") boolean enabled,
            String directory,
            @DefaultValue("20") int maxRuns,
            @DefaultValue("64MB") DataSize maxBytes,
            @DefaultValue("64MB") DataSize queueBytes) {}

    /**
     * {@code datum.runtime.programs.*}: program files used instead of datum-programs' (a {@code file:} or
     * {@code classpath:} resource). An override is still proved by the ABI probe; it is read again by the
     * actuator's recheck.
     *
     * @param sandbox The sandbox program ({@code datum-sandbox-program.js}) to run instead of the packaged one.
     * @param pdf The PDF program ({@code datum-pdf-program.js}) to run instead of the packaged one.
     */
    public record Programs(Resource sandbox, Resource pdf) {}
}
