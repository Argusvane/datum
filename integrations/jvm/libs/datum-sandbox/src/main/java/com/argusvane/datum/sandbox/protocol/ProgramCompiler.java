package com.argusvane.datum.sandbox.protocol;

import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.diagnostics.RunRecorder;
import com.argusvane.datum.sandbox.protocol.SandboxException.Reason;
import com.argusvane.datum.sandbox.wasi.Budget;
import com.argusvane.datum.sandbox.wasi.GuestRun;
import com.argusvane.datum.sandbox.wasi.OutputCapExceededException;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Compiles a program's text once, at start and again at a recheck, so that a run loads QuickJS bytecode in place of the
 * text, whose reading is most of what a run costs. ("Bytecode" here is QuickJS's own; an engine's {@code bytecode} mode is
 * the JVM's.)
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
 * <p>A runtime that cannot compile (an application's own, or a guest module without {@code bjson}) runs the text, and
 * {@link Program#form()} says so. A program that starts to compile and fails is a program that cannot be used, as one that
 * does not answer its probe.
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

    /**
     * {@code program} compiled in one run of {@code runner}, the runtime that will read the bytecode; or as its text, where
     * that runtime cannot compile.
     *
     * @param limits the limits its runs have; the compile gets the room it needs whatever they are
     * @param recorder told of the run, or null
     * @throws ProgramUnavailableException when the program does not compile
     * @throws SandboxException {@link Reason#INTERRUPTED} when the host cancelled the run: nothing was judged
     */
    public static Program compile(
            ProgramRunner runner, Program program, ProgramLimits limits, @Nullable RunRecorder recorder) {
        Objects.requireNonNull(runner, "runner");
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
            // A runtime that refuses the run: the probe's own run says whether it can run anything.
            return onText(program, watch, RunWatch.outcomeOf(e));
        }
        if (output == null) {
            return onText(program, watch, RunWatch.UNAVAILABLE);
        }
        if (watch != null) {
            watch.ran(output);
        }
        byte[] bytecode;
        try {
            bytecode = bytecode(RunClassifier.sandboxAnswer(output, nonce, budget));
        } catch (SandboxException | ProgramUnavailableException e) {
            if (e instanceof SandboxException failure && failure.reason() == Reason.INTERRUPTED) {
                end(watch, RunWatch.outcomeOf(e));
                throw e;
            }
            if (!Frame.started(output.stdoutView(), nonce)) {
                boolean silent = output.termination() == Termination.EXITED && output.exitCode() == 0;
                return onText(program, watch, silent ? RunWatch.REFUSED : RunWatch.outcomeOf(e));
            }
            end(watch, RunWatch.outcomeOf(e));
            throw new ProgramUnavailableException(
                    "The " + word(program.kind()) + " program could not be compiled (" + RunWatch.outcomeOf(e)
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
        return compiled;
    }

    /** Whether a guest run is a program's compile: for a stand-in runtime, which may answer it with nothing to be given the text. */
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

    private static Program onText(Program program, @Nullable RunWatch watch, String outcome) {
        end(watch, outcome);
        LOG.warn(
                "Datum runtime: the runtime cannot compile the {} program ({}): every run reads its text, several times slower.",
                word(program.kind()),
                outcome);
        return program.onText("the runtime cannot compile it");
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
