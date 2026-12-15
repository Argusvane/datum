package com.argusvane.datum.sandbox.runtime;

import com.argusvane.datum.sandbox.diagnostics.FailedRunCapture;
import com.argusvane.datum.sandbox.diagnostics.Guarded;
import com.argusvane.datum.sandbox.diagnostics.RunCapture;
import com.argusvane.datum.sandbox.diagnostics.RunFacts;
import com.argusvane.datum.sandbox.diagnostics.RunRecorder;
import com.argusvane.datum.sandbox.diagnostics.RunTrace;
import com.argusvane.datum.sandbox.diagnostics.TraceMode;
import com.argusvane.datum.sandbox.diagnostics.TraceRecord;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import com.argusvane.datum.sandbox.wasi.RunTimings;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * What the protocol's services hand each judged run to while the trace or the capture is on,
 * one per proof, over the programs that proof loaded: the run gets a random run id (never its nonce), its program's ABI as
 * its own service's programs say, the engine and its slot wait. The slot wait is read while the run still holds its slot;
 * the rest is done on the same thread once the slot is released ({@link RunSlots#afterRelease}): a failed run is captured
 * when the capture is on (queued, never written on this thread) and the trace record names the capture's id, or
 * {@code dropped}; then the record goes to the {@link RunTrace} when the mode traces it. Whatever either throws, an Error
 * included, the run's answer stands ({@link Guarded#rethrowFatal}). A normal verdict under {@code failures} with the capture
 * off costs this one check.
 */
final class ProofRecorder implements RunRecorder {

    /** The sandbox's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(DatumSandbox.class);

    private static final SecureRandom RUN_IDS = new SecureRandom();

    /** What every proof's recorder shares: where runs go and what they are described with. */
    record Sinks(
            TraceMode trace,
            RunTrace runTrace,
            @Nullable FailedRunCapture capture,
            RunSlots validationSlots,
            RunSlots pdfSlots,
            EngineInfo engine,
            SandboxReports reports,
            Clock clock) {}

    private final Sinks sinks;
    private final ProgramStore.Programs loaded;
    /** The report's JSON for these programs, made at the first capture, for every capture's meta.json. */
    private volatile @Nullable Map<String, Object> reportJson;

    ProofRecorder(Sinks sinks, ProgramStore.Programs loaded) {
        this.sinks = sinks;
        this.loaded = loaded;
    }

    @Override
    public void ran(RunFacts facts) {
        boolean failed = facts.failed();
        boolean traced = sinks.trace().traces(failed);
        FailedRunCapture keep = failed ? sinks.capture() : null;
        if (!traced && keep == null) {
            return;
        }
        RunSlots slots = "pdf".equals(facts.program()) ? sinks.pdfSlots() : sinks.validationSlots();
        long slotWait = slots.heldWaitNanos();
        slots.afterRelease(() -> deliver(facts, slotWait, traced, keep));
    }

    /** The trace record and the capture of one run, made after its slot is free. */
    private void deliver(RunFacts facts, long slotWait, boolean traced, @Nullable FailedRunCapture keep) {
        TraceRecord record;
        try {
            record = record(facts, slotWait);
        } catch (Throwable e) {
            Guarded.rethrowFatal(e);
            if (keep != null) {
                keep.lost("its record could not be made (" + e.getClass().getName() + ")");
            }
            LOG.warn(
                    "Datum: the run diagnostics failed ({}); the run's answer is unchanged.",
                    e.getClass().getName());
            return;
        }
        if (keep != null) {
            String captureId = RunCapture.id(sinks.clock().instant(), record.run());
            TraceRecord queued = record.withCapture(captureId);
            boolean kept;
            try {
                kept = keep.offer(RunCapture.of(captureId, facts, meta(queued, facts)));
            } catch (Throwable e) {
                // An OutOfMemoryError building the capture of a run that itself ran out of heap is this capture's
                // loss.
                Guarded.rethrowFatal(e);
                keep.lost("it could not be assembled (" + e.getClass().getName() + ")");
                kept = false;
            }
            record = kept ? queued : record.withCapture("dropped");
        }
        if (traced) {
            try {
                sinks.runTrace().trace(record);
            } catch (Throwable e) {
                Guarded.rethrowFatal(e);
                LOG.warn(
                        "Datum: the run trace failed ({}); the run's answer is unchanged.",
                        e.getClass().getName());
            }
        }
    }

    private TraceRecord record(RunFacts facts, long slotWait) {
        byte[] id = new byte[6];
        RUN_IDS.nextBytes(id);
        String runId = HexFormat.of().formatHex(id);
        RunOutput output = facts.output();
        RunTimings timings = output == null ? null : output.timings();
        EngineInfo engine = sinks.engine();
        return new TraceRecord(
                runId,
                facts.program(),
                facts.op(),
                abiOf(facts.sha256()),
                engine.id(),
                engine.mode(),
                slotWait,
                timings == null ? -1 : timings.prepareNanos(),
                timings == null ? -1 : timings.instantiateNanos(),
                timings == null ? -1 : timings.startNanos(),
                facts.totalNanos(),
                output == null ? null : output.termination().name().toLowerCase(Locale.ROOT),
                output != null && output.termination() == Termination.EXITED ? output.exitCode() : null,
                facts.outcome(),
                facts.stdin().remaining(),
                output == null ? 0 : output.stdoutLength(),
                output == null ? 0 : output.stderrLength(),
                null,
                facts.failed());
    }

    /** The ABI this proof's store read for the program of this sha256, or null when the run's program is not one of them. */
    private @Nullable String abiOf(String sha256) {
        if (loaded.sandbox().sha256().equals(sha256)) {
            return loaded.sandboxAbi();
        }
        if (loaded.hasPdf() && loaded.pdf().sha256().equals(sha256)) {
            return loaded.pdfAbi();
        }
        return null;
    }

    /** The full report's JSON for these programs, made once. */
    private Map<String, Object> reportJson() {
        Map<String, Object> json = reportJson;
        if (json == null) {
            json = sinks.reports().report(loaded, null).toJson(false);
            reportJson = json;
        }
        return json;
    }

    /** A capture's meta.json: the trace fields, the program's sha256 and ABI, the engine and the full settings report. */
    private Map<String, Object> meta(TraceRecord record, RunFacts facts) {
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("capture", record.capture());
        meta.put("trace", record.fields());
        Map<String, Object> program = new LinkedHashMap<>();
        program.put("program", facts.program());
        program.put("sha256", facts.sha256());
        program.put("abi", record.abi());
        meta.put("program", program);
        EngineInfo engine = sinks.engine();
        Map<String, Object> engineJson = new LinkedHashMap<>();
        engineJson.put("id", Guarded.scrub(engine.id()));
        engineJson.put("version", Guarded.scrub(engine.version()));
        engineJson.put("mode", Guarded.scrub(engine.mode()));
        engineJson.put("notes", Guarded.scrub(engine.notes()));
        meta.put("engine", engineJson);
        meta.put("settings", reportJson());
        return meta;
    }
}
