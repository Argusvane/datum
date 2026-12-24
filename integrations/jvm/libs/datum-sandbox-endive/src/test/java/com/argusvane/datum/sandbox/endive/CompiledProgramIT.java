package com.argusvane.datum.sandbox.endive;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.protocol.Program;
import com.argusvane.datum.sandbox.protocol.ProgramCompiler;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.tck.RuntimeTckAssets;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;

/**
 * A program's compile on the real guest module: a text that does not parse is refused, and a module without {@code bjson}
 * runs the text. The answers from both forms are datum-sandbox-tck's, which {@link SandboxHardeningIT}, {@link GoldenIT} and
 * {@link PdfRenderIT} hold the compiled programs to and their {@code OnTheTextIT} twins the text.
 */
class CompiledProgramIT {

    private static final EndiveGuestRuntime RUNTIME = new EndiveGuestRuntime();
    private static final ProgramRunner RUNNER = ProgramRunner.on(RUNTIME);
    private static final ProgramLimits LIMITS =
            ProgramLimits.builder().validationSeconds(60).build();

    @AfterAll
    static void stop() {
        RUNTIME.close();
    }

    @Test
    void aProgramThatDoesNotParseIsRefused() {
        Program broken = Program.of(
                Program.Kind.SANDBOX, "globalThis.__datum_run = function () {".getBytes(StandardCharsets.UTF_8));
        assertThatThrownBy(() -> ProgramCompiler.compile(RUNNER, broken, LIMITS, null))
                .isInstanceOf(ProgramUnavailableException.class)
                .hasMessageContaining("could not be compiled (threw)");
    }

    @Test
    void aGuestModuleWithoutBjsonRunsTheText() {
        ProgramRunner without = (program, script, argv, stdin, budget) ->
                RUNNER.run(program, "delete globalThis.bjson;\n" + script, argv, stdin, budget);
        Program program = ProgramCompiler.compile(without, RuntimeTckAssets.sandboxProgram(), LIMITS, null);
        assertThat(program.compiled()).isFalse();
        assertThat(program.form()).isEqualTo("text (the runtime cannot compile it)");
    }

    /** The least memory a validation may have is less than a compile takes: the compile has its own. */
    @Test
    void theLeastValidationMemoryStillLeavesRoomToCompile() {
        ProgramLimits small = ProgramLimits.builder()
                .validationMemory(ProgramLimits.VALIDATION_MEMORY.min())
                .validationSeconds(60)
                .build();
        assertThat(ProgramCompiler.compile(RUNNER, RuntimeTckAssets.sandboxProgram(), small, null)
                        .compiled())
                .isTrue();
    }
}
