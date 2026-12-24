package com.argusvane.datum.sandbox.protocol;

import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.diagnostics.RunRecorder;
import com.argusvane.datum.sandbox.protocol.SandboxException.Reason;
import com.argusvane.datum.sandbox.wasi.Budget;
import com.argusvane.datum.sandbox.wasi.GuestRun;
import com.argusvane.datum.sandbox.wasi.OutputCapExceededException;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import com.argusvane.datum.sandbox.wasi.StrayBoundException;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.function.Consumer;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Compiles a program's text once, at start and again at a recheck, so that a run loads QuickJS bytecode in place of the
 * text, whose reading is most of what a small validation costs. ("Bytecode" here is QuickJS's own; an engine's
 * {@code bytecode} mode is the JVM's.)
 *
 * <p>The compile is one run of the runtime's own guest module over the program's text ({@link #compileScript}); what it
 * prints stays in this JVM's memory, on the {@link Program} the compile answers. A run then finds the compiled program and
 * {@value #LOADER} under {@code /app} where a run on the text finds the text: the loader reads the bytecode and evaluates
 * it, before {@code run.js} captures the entry points and removes {@code std} and {@code bjson} ({@link RunScript}). The
 * instance is as fresh as ever, and {@code run.js}, the nonce, the frame and the freeze are the same text in both forms.
 *
 * <p>QuickJS does not check the bytecode it reads: bytes it did not write itself can corrupt the guest's memory. So the
 * only bytecode a run may read is what this class got back, in this process, from a run of the same runtime over the
 * program's own hash-checked text. It is never cached on disk, nor read from a file, a jar or a property; a run gets its
 * copy as it gets the text, in the run's own private {@code /app}. No rule module or other guest input is ever anything but
 * text.
 *
 * <p>A runtime that cannot compile (an application's own, or a guest module without {@code bjson}) ends the compile run
 * cleanly and prints nothing; its runs load the text, and {@link Program#form()} says so. A compile run that is refused, or
 * stopped before its started marker, says nothing of the runtime and is made once more after a proof. A program that starts
 * to compile and fails is a program that cannot be used, as one that does not answer its probe.
 */
public final class ProgramCompiler {

    /** The runtime's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger("com.argusvane.datum.sandbox.runtime.DatumSandbox");

    /** The loader's name under {@code /app}. */
    static final String LOADER = "load.js";

    private static final List<String> ARGV = List.of("qjs", "--std", "/app/" + ProgramRunner.RUN_SCRIPT);

    /**
     * The compile run's {@code run.js}: it evaluates nothing of the program. It ends in silence where the guest cannot write
     * and read bytecode; else it prints the started marker, then the bytecode in the frame between brackets, so that no byte
     * of it is taken for the whitespace the frame allows. The function names and line numbers stay in it (a stack trace on
     * stderr names them); the source text does not.
     */
    private static final String COMPILE = """
            (function () {
              "use strict";
              var nonce = std.in.readAsString().slice(0, 32);
              var mark = function (kind) { return "@@datum:" + nonce + ":" + kind + "@@"; };
              if (typeof bjson !== "object" || typeof bjson.read !== "function" || typeof bjson.write !== "function"
                || !(bjson.READ_OBJ_BYTECODE > 0) || !(bjson.WRITE_OBJ_BYTECODE > 0) || !(bjson.WRITE_OBJ_STRIP_SOURCE > 0)
                || !(std.loadFile("/app/run.js", { binary: true }) instanceof Uint8Array)) { return; }
              print(mark("started"));
              var program = std.evalScript(std.loadFile("%s"), { compile_only: true });
              var bytes = bjson.write(program, bjson.WRITE_OBJ_BYTECODE | bjson.WRITE_OBJ_STRIP_SOURCE);
              print(mark("begin"));
              std.out.puts("[");
              std.out.write(bytes, 0, bytes.byteLength);
              std.out.puts("]\\n");
              print(mark("end"));
            })();
            """;

    /** What a run evaluates before {@code run.js} in place of the program's text; it leaves no name behind. */
    private static final String LOAD = """
            (function () {
              "use strict";
              var file = std.loadFile("/app/%s", { binary: true });
              std.evalScript(bjson.read(file.buffer, file.byteOffset, file.byteLength, bjson.READ_OBJ_BYTECODE), { eval_function: true });
            })();
            """;

    private ProgramCompiler() {}

    /** {@link #compile(ProgramRunner, Program, Program, ProgramLimits, RunRecorder, Consumer)}, with no earlier form and no proof. */
    public static Program compile(
            ProgramRunner runner, Program program, ProgramLimits limits, @Nullable RunRecorder recorder) {
        return compile(runner, program, null, limits, recorder, asLoaded -> {});
    }

    /**
     * {@code program} compiled in one run of {@code runner}, the runtime that will read the bytecode; or as its text, where
     * that runtime cannot compile: its compile run ends cleanly and prints nothing.
     *
     * <p>A compile run that is refused, or stopped before its started marker, says nothing of the runtime. The program is
     * proved ({@code proof}) in the form its runs load meanwhile, and compiled once more; if that ends the same way, that
     * form is the answer: {@code before}, when it is this program compiled earlier on the same runtime, else the text.
     *
     * @param before what the runs of the same {@code runner} load today, or null
     * @param limits the limits its runs have; the compile gets the room it needs whatever they are
     * @param recorder told of each compile run, or null
     * @param proof proves the program it is given, or throws
     * @throws ProgramUnavailableException when the program does not compile, or as {@code proof} throws, or when no run is
     *     made because stopped runs fill their bound ({@link StrayBoundException} is then the cause)
     * @throws SandboxException {@link Reason#INTERRUPTED} when the host cancelled the run: nothing was judged
     */
    public static Program compile(
            ProgramRunner runner,
            Program program,
            @Nullable Program before,
            ProgramLimits limits,
            @Nullable RunRecorder recorder,
            Consumer<Program> proof) {
        Objects.requireNonNull(runner, "runner");
        Attempt first = attempt(runner, program, limits, recorder);
        if (first.settled() != null) {
            return first.settled();
        }
        boolean kept = before != null && before.compiled() && before.equals(program);
        proof.accept(kept ? before : program.onText("not compiled"));
        Attempt second = attempt(runner, program, limits, recorder);
        if (second.settled() != null) {
            return second.settled();
        }
        LOG.warn(
                "Datum runtime: the compile of the {} program failed twice before it started ({}): {}; a recheck tries again.",
                word(program.kind()),
                second.outcome(),
                kept
                        ? "the runs go on loading the program compiled before"
                        : "every run reads its text, which is slower");
        return kept ? before : program.onText("the compile failed: " + second.outcome());
    }

    /**
     * What one compile run told.
     *
     * @param settled how this runtime loads the program, or null when the run was refused or stopped before it started
     * @param outcome the run's word ({@link RunWatch})
     */
    private record Attempt(@Nullable Program settled, String outcome) {}

    private static Attempt attempt(
            ProgramRunner runner, Program program, ProgramLimits limits, @Nullable RunRecorder recorder) {
        Budget budget = limits.compileBudget(program.kind());
        String script = compileScript(program.kind());
        String nonce = Nonce.generate();
        byte[] stdin = Nonce.stdin(nonce, "");
        RunWatch watch = RunWatch.start(recorder, program, "compile", script, stdin);
        long started = System.nanoTime();
        RunOutput output;
        try {
            output = runner.run(program.onText("not compiled"), script, ARGV, stdin, budget);
        } catch (OutputCapExceededException e) {
            output = new RunOutput(Termination.OUTPUT_CAP, -1, null, null, null);
        } catch (RuntimeException e) {
            String outcome = RunWatch.outcomeOf(e);
            end(watch, outcome);
            if (e.getCause() instanceof StrayBoundException) {
                throw e; // no run starts until those runs have ended: the proof could not be made either
            }
            return new Attempt(null, outcome);
        }
        if (output == null) {
            end(watch, RunWatch.UNAVAILABLE);
            return new Attempt(null, RunWatch.UNAVAILABLE);
        }
        if (watch != null) {
            watch.ran(output);
        }
        byte[] bytecode;
        try {
            bytecode = bytecode(RunClassifier.sandboxAnswer(output, nonce, budget));
        } catch (SandboxException | ProgramUnavailableException e) {
            String outcome = RunWatch.outcomeOf(e);
            if (e instanceof SandboxException failure && failure.reason() == Reason.INTERRUPTED) {
                end(watch, outcome);
                throw e;
            }
            if (!Frame.started(output.stdoutView(), nonce)) {
                if (output.termination() == Termination.EXITED
                        && output.exitCode() == 0
                        && output.stdoutLength() == 0) {
                    end(watch, RunWatch.REFUSED);
                    LOG.warn(
                            "Datum runtime: the runtime cannot compile the {} program: every run reads its text, which is slower{}.",
                            word(program.kind()),
                            program.kind() == Program.Kind.PDF
                                    ? ""
                                    : ", and a run with a rule module is refused where the guest module has no bjson");
                    return new Attempt(program.onText("the runtime cannot compile it"), RunWatch.REFUSED);
                }
                end(watch, outcome);
                return new Attempt(null, outcome);
            }
            end(watch, outcome);
            throw new ProgramUnavailableException(
                    "The " + word(program.kind()) + " program could not be compiled (" + outcome
                            + "): rebuild the program assets (npm run jvm:assets) or install a datum-programs release.",
                    e);
        }
        end(watch, RunWatch.VERDICT);
        Program compiled = program.compiledTo(bytecode);
        LOG.info(
                "Datum runtime: the {} program was compiled in {} ms ({} bytes of text, {} compiled).",
                word(program.kind()),
                (System.nanoTime() - started) / 1_000_000,
                program.size(),
                compiled.loadedSize());
        return new Attempt(compiled, RunWatch.VERDICT);
    }

    /**
     * Whether a guest run is a program's compile, which the host makes once per program at start and at a recheck. For a
     * stand-in runtime: one that answers it with nothing (a clean exit, no output) is given the program's text.
     */
    public static boolean isCompile(GuestRun run) {
        Program.Kind kind = Program.Kind.of(run);
        byte[] script = run.file(ProgramRunner.RUN_SCRIPT);
        return kind != null
                && script != null
                && Arrays.equals(script, compileScript(kind).getBytes(StandardCharsets.UTF_8));
    }

    static String compileScript(Program.Kind kind) {
        return COMPILE.formatted(kind.guestPath());
    }

    static byte[] loadScript(Program.Kind kind) {
        return LOAD.formatted(kind.compiledName()).getBytes(StandardCharsets.UTF_8);
    }

    /** The bytecode between the brackets of a compile run's answer. */
    private static byte[] bytecode(byte[] answer) {
        if (answer.length <= 2 || answer[0] != '[' || answer[answer.length - 1] != ']') {
            throw new SandboxException(Reason.NO_OUTCOME, "The compile run printed no program.");
        }
        return Arrays.copyOfRange(answer, 1, answer.length - 1);
    }

    private static void end(@Nullable RunWatch watch, String outcome) {
        if (watch != null) {
            watch.end(outcome);
        }
    }

    private static String word(Program.Kind kind) {
        return kind == Program.Kind.PDF ? "PDF" : "sandbox";
    }
}
