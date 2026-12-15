package com.argusvane.datum.sandbox.runtime;

import com.argusvane.datum.sandbox.diagnostics.CaptureSettings;
import com.argusvane.datum.sandbox.diagnostics.FailedRunCapture;
import com.argusvane.datum.sandbox.diagnostics.Guarded;
import com.argusvane.datum.sandbox.diagnostics.RunTrace;
import com.argusvane.datum.sandbox.diagnostics.SandboxReport;
import com.argusvane.datum.sandbox.diagnostics.SettingsReport;
import com.argusvane.datum.sandbox.diagnostics.SettingsReport.Entry;
import com.argusvane.datum.sandbox.diagnostics.TraceMode;
import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import com.argusvane.datum.sandbox.wasi.EngineSettings;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.Nullable;

/**
 * What {@link DatumSandbox} says it runs with: {@link DatumSandbox#explain()}, the settings with each input the
 * application supplied in their place shown as {@code REPLACED} and the slot counts resolved, and the
 * effective-settings report ({@link SandboxReport}) over it, with the engine, the programs a proof read and the trace
 * and capture state. Built from what the sandbox was made with; it changes nothing and runs nothing.
 */
final class SandboxReports {

    private final SandboxSettings settings;
    private final ProgramLimits limits;
    private final HostOptions hostOptions;
    private final EngineInfo engine;
    /** Whether a runtime was handed in rather than made from the settings (so the engine's settings may differ). */
    private final boolean suppliedRuntime;
    /** What the runtime was made with, when known: the settings' for an owned engine, the binding's for its own, else null. */
    private final @Nullable EngineSettings engineSettings;

    private final RunSlots validationSlots;
    private final RunSlots pdfSlots;
    private final RunTrace runTrace;
    private final @Nullable FailedRunCapture capture;

    SandboxReports(
            SandboxSettings settings,
            ProgramLimits limits,
            HostOptions hostOptions,
            EngineInfo engine,
            boolean suppliedRuntime,
            @Nullable EngineSettings engineSettings,
            RunSlots validationSlots,
            RunSlots pdfSlots,
            RunTrace runTrace,
            @Nullable FailedRunCapture capture) {
        this.settings = settings;
        this.limits = limits;
        this.hostOptions = hostOptions;
        this.engine = engine;
        this.suppliedRuntime = suppliedRuntime;
        this.engineSettings = engineSettings;
        this.validationSlots = validationSlots;
        this.pdfSlots = pdfSlots;
        this.runTrace = runTrace;
        this.capture = capture;
    }

    /** {@link DatumSandbox#explain()}. */
    SettingsReport explain() {
        String rt = "datum.runtime.";
        List<Entry> swaps = new ArrayList<>();
        if (suppliedRuntime) {
            if (engineSettings == null) {
                swaps.add(Entry.replaced(rt + "engine", engine.id()));
                swaps.add(Entry.replaced(rt + "stop-grace", "(the supplied runtime's own)"));
                swaps.add(Entry.replaced(rt + "max-strays", "(the supplied runtime's own)"));
            } else {
                if (!SandboxSettings.engineId(engine.id())
                        .equals(settings.engine().id())) {
                    swaps.add(Entry.replaced(rt + "engine", engine.id()));
                }
                if (!engineSettings.stopGrace().equals(settings.engine().stopGrace())) {
                    swaps.add(Entry.replaced(rt + "stop-grace", engineSettings.stopGrace()));
                }
                if (engineSettings.maxStrays() != settings.engine().maxStrays()) {
                    swaps.add(Entry.replaced(rt + "max-strays", engineSettings.maxStrays()));
                }
            }
        }
        ProgramLimits asSet = settings.limits(limits.maxBodyBytes());
        if (limits.validationSeconds() != asSet.validationSeconds()) {
            swaps.add(Entry.replaced(rt + "validation.time-limit", Duration.ofSeconds(limits.validationSeconds())));
        }
        if (limits.validationMemory() != asSet.validationMemory()) {
            swaps.add(Entry.replaced(rt + "validation.memory", limits.validationMemory()));
        }
        if (limits.validationConcurrency() != asSet.validationConcurrency()) {
            swaps.add(Entry.replaced(rt + "validation.concurrency", limits.validationConcurrency()));
        }
        if (limits.validationWait() != asSet.validationWait()) {
            swaps.add(Entry.replaced(rt + "validation.wait", Duration.ofSeconds(limits.validationWait())));
        }
        if (limits.pdfSeconds() != asSet.pdfSeconds()) {
            swaps.add(Entry.replaced(rt + "pdf.time-limit", Duration.ofSeconds(limits.pdfSeconds())));
        }
        if (limits.pdfMemory() != asSet.pdfMemory()) {
            swaps.add(Entry.replaced(rt + "pdf.memory", limits.pdfMemory()));
        }
        HostOptions hostAsSet = settings.host().hostOptions(Clock.systemUTC());
        if (!hostOptions.formulaErrors().equals(hostAsSet.formulaErrors())) {
            swaps.add(Entry.replaced("datum.host.formula-errors", hostOptions.formulaErrors()));
        }
        if (!hostOptions.riskyPatterns().equals(hostAsSet.riskyPatterns())) {
            swaps.add(Entry.replaced("datum.host.risky-patterns", hostOptions.riskyPatterns()));
        }
        if (!hostOptions.zone().equals(hostAsSet.zone())) {
            swaps.add(Entry.replaced("datum.host.time-zone", hostOptions.zone().getId()));
        }
        if (!Objects.equals(hostOptions.rowsCap(), hostAsSet.rowsCap())) {
            swaps.add(Entry.replaced(
                    "datum.host.rows-cap",
                    hostOptions.rowsCap() == null ? HostOptions.DEFAULT_ROWS_CAP : hostOptions.rowsCap()));
        }
        SettingsReport effective = settings.explain().with(swaps);
        List<Entry> slots = new ArrayList<>();
        Entry validation = effective.get(rt + "validation.concurrency");
        // The setting stays the value (a number, as a JSON reader expects); what it comes to here is beside it.
        if (validation != null && Integer.valueOf(0).equals(validation.value())) {
            slots.add(validation.withResolved("one per CPU", validationSlots.size()));
        }
        Entry pdfConcurrency = effective.get(rt + "pdf.concurrency");
        if (pdfConcurrency != null && Integer.valueOf(0).equals(pdfConcurrency.value())) {
            slots.add(pdfConcurrency.withResolved("min(2, CPUs)", pdfSlots.size()));
        }
        return effective.with(slots);
    }

    /**
     * The effective-settings report over these programs, or over none with why they were not read.
     *
     * @param loaded the programs a proof read (or the start read), or null
     * @param unread why there are none, for each program's line
     */
    SandboxReport report(ProgramStore.@Nullable Programs loaded, @Nullable String unread) {
        List<SandboxReport.ProgramLine> lines = new ArrayList<>();
        if (loaded == null) {
            lines.add(new SandboxReport.ProgramLine("sandbox", null, null, null, unread));
            lines.add(new SandboxReport.ProgramLine("pdf", null, null, null, unread));
        } else {
            lines.add(new SandboxReport.ProgramLine(
                    "sandbox", loaded.sandbox().sha256(), loaded.sandboxAbi(), loaded.sandboxSource(), null));
            lines.add(
                    loaded.hasPdf()
                            ? new SandboxReport.ProgramLine(
                                    "pdf", loaded.pdf().sha256(), loaded.pdfAbi(), loaded.pdfSource(), null)
                            : new SandboxReport.ProgramLine("pdf", null, null, null, loaded.pdfUnavailable()));
        }
        SandboxSettings.Diagnostics diagnostics = settings.diagnostics();
        CaptureSettings bounds = diagnostics.capture();
        return new SandboxReport(
                explain(),
                engine,
                lines,
                new SandboxReport.Trace(
                        diagnostics.trace().word(),
                        diagnostics.trace() == TraceMode.OFF ? null : Guarded.describe(runTrace)),
                new SandboxReport.Capture(
                        capture != null,
                        capture == null ? null : capture.describe(),
                        bounds.maxRuns(),
                        bounds.maxBytes(),
                        bounds.queueBytes()));
    }
}
