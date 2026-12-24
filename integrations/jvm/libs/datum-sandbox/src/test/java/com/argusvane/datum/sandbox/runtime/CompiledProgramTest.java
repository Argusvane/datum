package com.argusvane.datum.sandbox.runtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.core.io.ResourceHandle;
import com.argusvane.datum.sandbox.protocol.Frame;
import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.Program;
import com.argusvane.datum.sandbox.protocol.ProgramCompiler;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.RunLog;
import com.argusvane.datum.sandbox.protocol.RunScript;
import com.argusvane.datum.sandbox.wasi.GuestRun;
import com.argusvane.datum.sandbox.wasi.GuestUnavailableException;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import com.argusvane.datum.sandbox.wasi.StrayBoundException;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/** The programs compiled once at start: what a run loads, when they are compiled again, and what falls back to the text. */
class CompiledProgramTest {

    private static final String FELL_BACK = "text (the runtime cannot compile it)";
    private static final List<String> LOADER = List.of("qjs", "--std", "-I", "/app/load.js", "/app/run.js");

    private final TestRuntime engine = new TestRuntime();
    private DatumSandbox sandbox;

    @AfterEach
    void stop() {
        if (sandbox != null) {
            sandbox.close();
        }
    }

    private DatumSandbox sandbox(boolean failFast, ProgramStore store) {
        sandbox = DatumSandbox.builder()
                .runtime(engine)
                .store(store)
                .limits(ProgramLimits.builder().validationMemory(8 << 20).build())
                .hostOptions(HostOptions.defaults())
                .settings(TestSettings.of("endive", failFast, 1, Duration.ofSeconds(1), 1, Duration.ZERO))
                .events(event -> {})
                .runLog(RunLog.slf4j())
                .build();
        return sandbox;
    }

    private DatumSandbox sandbox() {
        return sandbox(true, Programs.packaged().store());
    }

    /** A compile that ends as {@code termination} says, after the started marker or before it. */
    private static Function<GuestRun, RunOutput> ending(Termination termination, int exit, boolean started) {
        return run -> {
            String nonce = new String(run.stdinBytes(), StandardCharsets.US_ASCII).substring(0, 32);
            byte[] out = started ? (Frame.marker(nonce, "started") + "\n").getBytes(StandardCharsets.UTF_8) : null;
            return new RunOutput(termination, exit, out, null, null);
        };
    }

    private void validate() {
        sandbox.sandbox()
                .validate(
                        TestRuntime.json("{\"formId\":\"f\",\"form\":{\"id\":\"root\"},\"values\":{}}"),
                        List.of(),
                        false);
    }

    @Test
    void everyRunLoadsTheCompiledProgramAndNoneItsText() {
        sandbox().start();
        validate();
        assertThat(engine.compiles)
                .extracting(Program.Kind::of)
                .containsExactly(Program.Kind.SANDBOX, Program.Kind.PDF);
        GuestRun compile = engine.compiles.get(0);
        assertThat(new String(compile.file("datum-sandbox-program.js"), StandardCharsets.UTF_8))
                .as("the hash-checked text")
                .isEqualTo(Programs.SANDBOX);
        assertThat(compile.budget().memoryBytes())
                .as("room for a compile, whatever a validation may use")
                .isEqualTo(32L << 20);
        assertThat(engine.runs).hasSize(4);
        for (GuestRun run : engine.runs) {
            String name = Program.Kind.of(run) == Program.Kind.PDF ? "datum-pdf-program" : "datum-sandbox-program";
            assertThat(run.appFiles()).containsOnlyKeys(name + ".bc", "load.js", "run.js");
            assertThat(new String(run.file(name + ".bc"), StandardCharsets.UTF_8))
                    .isEqualTo(TestRuntime.COMPILED);
            assertThat(new String(run.file("load.js"), StandardCharsets.UTF_8)).contains("/app/" + name + ".bc");
            assertThat(run.argv()).isEqualTo(LOADER);
        }
        assertThat(sandbox.status().details())
                .containsEntry("sandboxProgram", "compiled")
                .containsEntry("pdfProgram", "compiled");
    }

    @Test
    void aRecheckAndARestartCompileAgain() {
        sandbox().start();
        assertThat(sandbox.recheck().isUp()).isTrue();
        assertThat(engine.compiles).hasSize(4);
        sandbox.stop();
        assertThat(sandbox.status().details()).doesNotContainKeys("sandboxProgram", "pdfProgram");
        sandbox.start();
        assertThat(engine.compiles).hasSize(6);
    }

    @Test
    void aRuntimeThatCannotCompileRunsTheTextAndTheStatusSaysSo() {
        engine.compiler = ending(Termination.EXITED, 0, false);
        sandbox().start();
        validate();
        assertThat(sandbox.status().details())
                .containsEntry("sandboxProgram", FELL_BACK)
                .containsEntry("pdfProgram", FELL_BACK);
        for (GuestRun run : engine.runs) {
            assertThat(run.argv()).isEqualTo(RunScript.argv(Program.Kind.of(run)));
            assertThat(run.appFiles()).hasSize(2);
        }
    }

    /** Scripted ends for the next compiles, in order; the ones after them compile. */
    private void nextCompiles(List<Function<GuestRun, RunOutput>> ends) {
        Deque<Function<GuestRun, RunOutput>> left = new ArrayDeque<>(ends);
        engine.compiler = run -> left.isEmpty()
                ? TestRuntime.compiled(run, TestRuntime.COMPILED)
                : left.pop().apply(run);
    }

    private static final Function<GuestRun, RunOutput> REFUSES = run -> {
        throw new GuestUnavailableException("cannot start");
    };

    @Test
    void aCompileThatEndsTwiceBeforeItStartsLeavesTheTextAndTheStatusSaysHow() {
        for (Termination termination :
                List.of(Termination.TRAP, Termination.MEMORY, Termination.BUDGET, Termination.OUTPUT_CAP)) {
            engine.compiler = ending(termination, -1, false);
            engine.compiles.clear();
            sandbox().start();
            assertThat(sandbox.status().details())
                    .containsEntry(
                            "sandboxProgram",
                            "text (the compile failed: " + termination.name().toLowerCase(Locale.ROOT) + ")");
            assertThat(engine.compiles).as("two tries per program").hasSize(4);
            sandbox.close();
        }
        engine.compiler = REFUSES;
        sandbox().start();
        assertThat(sandbox.status().details())
                .containsEntry("sandboxProgram", "text (the compile failed: unavailable)");
    }

    @Test
    void onePassingFailureOfTheCompileIsTriedAgainAfterTheProbe() {
        for (Function<GuestRun, RunOutput> passing : List.of(REFUSES, ending(Termination.TRAP, -1, false))) {
            nextCompiles(List.of(passing));
            engine.runs.clear();
            sandbox().start();
            assertThat(sandbox.status().details())
                    .containsEntry("sandboxProgram", "compiled")
                    .containsEntry("pdfProgram", "compiled");
            assertThat(engine.runs.get(0).argv())
                    .as("the text is proved between the two tries")
                    .isEqualTo(RunScript.argv(Program.Kind.SANDBOX));
            assertThat(engine.runs.get(1).argv()).isEqualTo(LOADER);
            sandbox.close();
        }
    }

    @Test
    void aRecheckWhoseCompilesFailKeepsTheProgramsCompiledBefore() {
        sandbox().start();
        engine.compiler = REFUSES;
        SandboxStatus status = sandbox.recheck();
        assertThat(status.isUp()).isTrue();
        assertThat(status.details())
                .containsEntry("sandboxProgram", "compiled")
                .containsEntry("pdfProgram", "compiled");
        validate();
        assertThat(engine.runs.get(engine.runs.size() - 1).argv()).isEqualTo(LOADER);

        engine.compiler = ending(Termination.EXITED, 0, false);
        assertThat(sandbox.recheck().details())
                .as("a clean, silent end is the runtime's word that it cannot compile")
                .containsEntry("sandboxProgram", FELL_BACK);
    }

    @Test
    void theProgramCompiledBeforeIsKeptForTheSameTextOnly() {
        ProgramRunner runner = ProgramRunner.on(engine);
        ProgramLimits limits = ProgramLimits.defaults();
        Program text = Program.of(Program.Kind.SANDBOX, new byte[] {1, 2, 3});
        Program before = ProgramCompiler.compile(runner, text, limits, null);
        engine.compiler = REFUSES;
        assertThat(ProgramCompiler.compile(runner, text, before, limits, null, form -> {}))
                .isSameAs(before);
        Program other = Program.of(Program.Kind.SANDBOX, new byte[] {4});
        assertThat(ProgramCompiler.compile(runner, other, before, limits, null, form -> {})
                        .compiled())
                .isFalse();
    }

    @Test
    void aRefusalForRunsThatWouldNotEndIsAnsweredAsItselfAndNotTriedAgain() {
        engine.compiler = run -> {
            throw new StrayBoundException("2 stopped runs have not ended yet.");
        };
        assertThatThrownBy(sandbox()::start).hasMessageContaining("2 stopped runs have not ended yet.");
        assertThat(engine.compiles).hasSize(1);
        assertThat(engine.runs).isEmpty();
    }

    @Test
    void aProgramThatStartsToCompileAndFailsFailsTheStart() {
        List<Function<GuestRun, RunOutput>> failures = List.of(
                ending(Termination.EXITED, 1, true),
                ending(Termination.EXITED, 0, true),
                ending(Termination.MEMORY, -1, true),
                ending(Termination.BUDGET, -1, true),
                run -> TestRuntime.compiled(run, ""));
        for (Function<GuestRun, RunOutput> failure : failures) {
            engine.compiler = failure;
            assertThatThrownBy(sandbox()::start)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("The sandbox program could not be compiled");
            assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.DOWN);
        }
        assertThat(engine.runs).as("no run on a program that does not compile").isEmpty();
    }

    @Test
    void withoutFailFastAProgramThatDoesNotCompileIsDownUntilARecheckCompilesIt() {
        engine.compiler = ending(Termination.EXITED, 1, true);
        sandbox(false, Programs.packaged().store()).start();
        assertThat(sandbox.status().state()).isEqualTo(SandboxStatus.State.DOWN);
        assertThat(sandbox.status().reason()).contains("could not be compiled");
        engine.compiler = null;
        assertThat(sandbox.recheck().isUp()).isTrue();
    }

    @Test
    void aRecheckWhoseCompileIsCancelledProvesNothingAndTheRunsKeepTheCompiledProgram() {
        sandbox().start();
        engine.compiler = ending(Termination.INTERRUPTED, -1, false);
        SandboxStatus status = sandbox.recheck();
        assertThat(status.isUp()).isTrue();
        assertThat(status.reason()).startsWith("Not rechecked:");
        assertThat(status.details()).containsEntry("sandboxProgram", "compiled");
        validate();
        assertThat(engine.runs.get(engine.runs.size() - 1).argv()).isEqualTo(LOADER);
    }

    @Test
    void anOverrideIsCompiledFromItsOwnTextAtStartAndAtARecheck() {
        String own = "/* an own program */";
        Programs packaged = Programs.packaged();
        sandbox(
                        true,
                        new ProgramStore(
                                packaged.lookup(),
                                ResourceHandle.of("own", own.getBytes(StandardCharsets.UTF_8)),
                                null))
                .start();
        sandbox.recheck();
        assertThat(engine.compiles.stream()
                        .filter(run -> Program.Kind.of(run) == Program.Kind.SANDBOX)
                        .map(run -> new String(run.file("datum-sandbox-program.js"), StandardCharsets.UTF_8)))
                .containsExactly(own, own);
    }

    @Test
    void aProgramIsEqualInBothFormsAndOnlyTheCompilerMakesTheCompiledOne() {
        Program text = Program.of(Program.Kind.SANDBOX, new byte[] {1, 2, 3});
        assertThat(text.form()).isEqualTo("text (not compiled)");
        assertThat(text.loadedSize()).isEqualTo(3);
        Program compiled = ProgramCompiler.compile(ProgramRunner.on(engine), text, ProgramLimits.defaults(), null);
        assertThat(compiled.compiled()).isTrue();
        assertThat(compiled.loadedSize()).isEqualTo(TestRuntime.COMPILED.length());
        assertThat(compiled).isEqualTo(text).hasSameHashCodeAs(text);
        assertThat(compiled.bytes()).as("the text, whatever the runs load").containsExactly(1, 2, 3);
    }
}
