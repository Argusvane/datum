package com.argusvane.datum.sandbox.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.argusvane.datum.core.DefinitionTooDeepException;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.sandbox.protocol.AbiProbe;
import com.argusvane.datum.sandbox.protocol.HostOptions;
import com.argusvane.datum.sandbox.protocol.Program;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.RuleModule;
import com.argusvane.datum.sandbox.protocol.RunLog;
import com.argusvane.datum.sandbox.protocol.RunScript;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.protocol.SandboxAbi;
import com.argusvane.datum.sandbox.protocol.SandboxException;
import com.argusvane.datum.sandbox.protocol.SandboxException.Reason;
import com.argusvane.datum.sandbox.protocol.SandboxResult;
import com.argusvane.datum.sandbox.protocol.SandboxService;
import com.argusvane.datum.sandbox.wasi.Budget;
import com.argusvane.datum.sandbox.wasi.GuestRuntime;
import com.argusvane.datum.sandbox.wasi.RunOutput;
import com.argusvane.datum.sandbox.wasi.Termination;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import tools.jackson.databind.node.ObjectNode;

/**
 * The sandbox hardening on the engine, through {@link SandboxService} with the real program: the hardening of the WASM sandbox
 * (the ABI gate, a rule module that cannot forge, rebind, import, make code from text or write outside the
 * frame, thrown words, the depth guard) plus the budget, memory and trap stops. The conformance
 * suite checks the HTTP subset of these on a packaged host (HRD-01..04: the budget, memory, the output cap, a forged
 * frame).
 *
 * <p>Not here, because the JVM side has no counterpart: the probe running the proved bytes (a {@link Program} is an
 * immutable copy hashed at construction, and {@link RuntimeContract} proves the guest reads exactly those bytes); a
 * precompiled-module cache; the ABI gate's stored state (the proof lives in {@link AbiProbe}).
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
public interface SandboxHardeningContract extends RuntimeUnderTest {

    /** What quickjs-ng says when code that names no file calls {@code import()}. */
    String IMPORT_REFUSED = "no function filename for import()";

    /** Makes the guest's {@code bjson} keep the file name when it is asked to leave it out. */
    String KEEPS_THE_FILE_NAME = "(function (own) { globalThis.bjson = { read: own.read, write: own.write, "
            + "READ_OBJ_BYTECODE: own.READ_OBJ_BYTECODE, WRITE_OBJ_BYTECODE: own.WRITE_OBJ_BYTECODE, "
            + "WRITE_OBJ_STRIP_DEBUG: own.WRITE_OBJ_BYTECODE, WRITE_OBJ_STRIP_SOURCE: own.WRITE_OBJ_BYTECODE }; })(bjson);\n";

    /**
     * Two tests below stop a looping rule at a 2 s budget and need its started marker within it. In a cold JVM the first
     * runs miss that (BUDGET before the marker twice, then tooCostly), and the class may run first in
     * its fork, so it warms the engine itself: three raw runs, then a full sandbox run.
     */
    @BeforeAll
    default void warmUpTheEngineForTheTwoSecondBudgets() {
        for (int i = 0; i < 3; i++) {
            runtime()
                    .run(ProgramRunner.guestRun(
                            RuntimeTckAssets.sandboxProgram(),
                            "print(1);",
                            List.of("qjs", "--std", "/app/run.js"),
                            new byte[0],
                            new Budget(30, 32L << 20, Budget.STDOUT_LIMIT, Budget.STDERR_LIMIT)));
        }
        realService(ProgramLimits.builder().validationSeconds(30).build()).proveAbi();
    }

    /** A one-field context. */
    private static ObjectNode context(String name) {
        ObjectNode context = (ObjectNode)
                RuntimeTckAssets.JSON.readTree("{\"formId\":\"t\",\"form\":{\"id\":\"root\",\"type\":\"form\","
                        + "\"configuration\":{},\"children\":{\"content\":[{\"id\":\"name\",\"type\":\"text\",\"configuration\":"
                        + "{\"label\":\"Name\",\"required\":true}}]}},\"values\":{},\"locale\":\"en\"}");
        if (name != null) {
            ((ObjectNode) context.get("values")).put("name", name);
        }
        return context;
    }

    /**
     * A stand-in program that answers for an ABI and a fixed run answer. Its {@code __datum_inspect} refuses a request
     * naming an ABI newer than its own, as the real one does.
     */
    private static Program fakeProgram(String abi, String answer) {
        String source = "globalThis.__datum_register = function () { return 0; };"
                + "globalThis.__datum_run = function () { return " + answer + "; };"
                + "globalThis.__datum_inspect = function (r) { var q = JSON.parse(r); var a = q.abi.split(\".\").map(Number); var p = \""
                + abi + "\".split(\".\").map(Number);"
                + " return JSON.stringify(a[0] === p[0] && a[1] <= p[1] ? { ok: true, op: q.op } : { ok: false, error: { code: \"abi_mismatch\", message: \"older program\" } }); };"
                + "\"sandbox-ready\";";
        return Program.of(Program.Kind.SANDBOX, source.getBytes(StandardCharsets.UTF_8));
    }

    private static Program fakeProgram(String abi) {
        return fakeProgram(abi, "JSON.stringify({ errors: [] })");
    }

    private static SandboxService service(ProgramRunner on, Program program, ProgramLimits limits, AbiProbe probe) {
        return new SandboxService(
                on,
                program,
                RuntimeTckAssets.scripts(),
                limits,
                HostOptions.defaults(),
                RunSlots.validation(limits),
                probe,
                RunLog.slf4j(),
                null);
    }

    private SandboxService realService(ProgramLimits limits) {
        return service(ProgramRunner.on(runtime()), loaded(RuntimeTckAssets.sandboxProgram()), limits, new AbiProbe());
    }

    private static List<RuleModule> rule(String id, String source) {
        return List.of(new RuleModule(id, "1", source));
    }

    private static List<String> codes(SandboxResult result) {
        List<String> codes = new ArrayList<>();
        result.outcome()
                .path("errors")
                .values()
                .forEach(error -> codes.add(error.path("code").asString("")));
        return codes;
    }

    /** The engine compiles the real program (an engine that cannot is held to the contract with {@link #compiled()} false). */
    @Test
    default void theProgramIsLoadedInTheFormThisContractNames() {
        Program program = loaded(RuntimeTckAssets.sandboxProgram());
        assertThat(program.compiled()).as(program.form()).isEqualTo(compiled());
    }

    /** No name of the program's loader or of the run script is a global for a module to read. */
    @Test
    default void aRuleModuleFindsNothingOfTheLoader() {
        String leaked = "({ validators: [function () { return { errors: ['file', 'program', 'nonce', 'mark', 'bytes', "
                + "'bytecode', 'load', 'raw', 'input', 'register', 'entry'].filter(function (n) { return n in globalThis; })"
                + ".map(function (n) { return { code: 'leak.' + n, componentId: 'name', message: n }; }) }; }] })";
        assertThat(codes(realService(ProgramLimits.defaults()).validate(context("Ada"), rule("leaked", leaked), false)))
                .isEmpty();
    }

    /**
     * Behind what a rule module is refused: a guest with {@code std} and {@code bjson} still cannot reach another run. The
     * script runs beside the program in the form this contract names. It cannot write any file of {@code /app}, and what it
     * replaces through bytecode it made is its own instance's; the next runs answer as before.
     */
    @Test
    default void aGuestThatHoldsStdAndBjsonChangesOnlyItsOwnRun() {
        String script = """
                var wrote = ['datum-sandbox-program.js', 'datum-sandbox-program.bc', 'load.js', 'run.js', 'own.js']
                  .filter(function (name) {
                    var f = std.open('/app/' + name, 'w'); if (f) { f.puts('x'); f.close(); } return f !== null; });
                var ran = null;
                if (typeof bjson === 'object') {
                  var made = bjson.write(std.evalScript('globalThis.__datum_register = function () { return 1; }; 7',
                    { compile_only: true }), bjson.WRITE_OBJ_BYTECODE);
                  ran = std.evalScript(bjson.read(made, 0, made.byteLength, bjson.READ_OBJ_BYTECODE),
                    { eval_function: true });
                }
                print(JSON.stringify([wrote, ran]));
                """;
        Program program = loaded(RuntimeTckAssets.sandboxProgram());
        RunOutput output =
                ProgramRunner.on(runtime()).run(program, script, RunScript.argv(program), new byte[0], raw());
        assertThat(output.termination())
                .as(RuntimeTckAssets.text(output.stderr()))
                .isEqualTo(Termination.EXITED);
        if (compiled()) {
            assertThat(RuntimeTckAssets.text(output.stdout()))
                    .as("it used bjson, and wrote nothing")
                    .isEqualTo("[[],7]\n");
        } else { // a guest module that cannot compile may have no bjson
            assertThat(RuntimeTckAssets.text(output.stdout())).isIn("[[],7]\n", "[[],null]\n");
        }
        SandboxService service = realService(ProgramLimits.defaults());
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
        assertThat(codes(service.validate(context(""), List.of(), false))).containsExactly("required");
    }

    /** {@code import()} is refused in a rule module, at its top level and in its validators, and fails its run. */
    @Test
    default void aRuleModuleThatImportsIsRefused() {
        SandboxService service = realService(ProgramLimits.defaults());
        for (String module : List.of("qjs:std", "qjs:os", "qjs:bjson", "/app/run.js")) {
            for (String source : List.of(
                    "(import('" + module + "'), { validators: [] })",
                    "({ validators: [function () { import('" + module + "'); return { errors: [] }; }] })")) {
                SandboxException refused = catchThrowableOfType(
                        SandboxException.class, () -> service.validate(context("Ada"), rule("imports", source), false));
                assertThat(refused).as(source).isNotNull();
                assertThat(refused.reason()).as(source).isEqualTo(Reason.THREW);
                assertThat(refused.stderr()).as(source).contains(IMPORT_REFUSED);
            }
        }
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
    }

    /**
     * A module that handles the refusal goes on, and got nothing, whatever function the {@code import()} is in. Each place
     * that did get a module throws, which would refuse the run.
     */
    @Test
    default void noKindOfFunctionInARuleModuleCanImport() {
        String tries =
                "function got() { throw new Error('IMPORTED'); } function refused() {} var names = ['qjs:std', 'qjs:os', 'qjs:bjson']; function each(from) { names.forEach(function (n) { from(n).then(got, refused); }); } each(function (n) { return import(n); }); "
                        + "each((n) => import(n)); "
                        + "each(async function (n) { return await import(n); }); "
                        + "each(async (n) => import(n)); "
                        + "each(function (n) { return (function* () { yield import(n); })().next().value; }); "
                        + "each(function (n) { return (async function* () { yield import(n); })().next(); }); "
                        + "each(function (n) { return new (class { constructor() { this.p = import(n); } })().p; }); "
                        + "each(function (n) { return new (class { p = import(n); })().p; }); "
                        + "each(function (n) { return ({ get p() { return import(n); } }).p; }); "
                        + "each(function (n) { return (function (m) { return import(m); }).bind(null, n)(); }); "
                        + "each(function (n) { return Reflect.apply(function () { return import(n); }, null, []); }); "
                        + "each(function (n) { return [n].map(function (m) { return import(m); })[0]; }); "
                        + "each(function (n) { return Promise.resolve(n).then(function (m) { return import(m); }); }); "
                        + "each(function (n) { return new Proxy({}, { get: function () { return import(n); } }).p; }); "
                        + "each(function (n) { return import({ toString: function () { return n; } }); }); ";
        String source = "(function () { " + tries + "return { validators: [function () { " + tries
                + "return { errors: [] }; }] }; })()";
        assertThat(codes(
                        realService(ProgramLimits.defaults()).validate(context("Ada"), rule("handled", source), false)))
                .isEmpty();
    }

    /**
     * No {@code eval}, no {@code Function}, and no constructor of one through any function a module can reach: such code
     * would name a file, and so could import. The raw run shows that each route is real on this engine.
     */
    @Test
    default void aRuleModuleCannotMakeCodeFromText() {
        String script = "print(JSON.stringify(std.evalScript("
                + RuntimeTckAssets.JSON.writeValueAsString(CodeFromText.OPEN) + ")));";
        RunOutput real = ProgramRunner.on(runtime())
                .run(
                        RuntimeTckAssets.sandboxProgram(),
                        script,
                        List.of("qjs", "--std", "/app/run.js"),
                        new byte[0],
                        raw());
        assertThat(RuntimeTckAssets.text(real.stdout()).strip())
                .as(RuntimeTckAssets.text(real.stderr()))
                .isEqualTo(RuntimeTckAssets.JSON.writeValueAsString(CodeFromText.NAMES));
        String source = "(function () { var top = " + CodeFromText.OPEN + "; return { validators: [function () { "
                + "return { errors: top.concat(" + CodeFromText.OPEN + ").map(function (n) { "
                + "return { code: 'open', componentId: 'name', message: n }; }) }; }] }; })()";
        SandboxResult result =
                realService(ProgramLimits.defaults()).validate(context("Ada"), rule("text", source), false);
        assertThat(result.outcome().path("errors")).isEmpty();
    }

    /** Rules are never loaded in a form that could import: the run ends before its started marker, and says why. */
    @Test
    default void aGuestModuleWithoutBjsonRefusesARuleModuleAndRunsTheRest() {
        SandboxService service = service(
                before("delete globalThis.bjson;\n"),
                RuntimeTckAssets.sandboxProgram(),
                ProgramLimits.defaults(),
                new AbiProbe());
        SandboxException refused = catchThrowableOfType(
                SandboxException.class,
                () -> service.validate(context("Ada"), rule("probe", "({ validators: [] })"), false));
        assertThat(refused).isNotNull();
        assertThat(refused.reason()).isEqualTo(Reason.THREW);
        assertThat(refused.stderr()).contains("this guest module cannot run rule modules: it has no bjson");
        assertThat(codes(service.validate(context(""), List.of(), false))).containsExactly("required");
    }

    /** The run script imports for itself before the first module: a guest that answers it judges nothing. */
    @Test
    default void aGuestModuleThatLeavesTheFileNameInRefusesEveryRunWithARuleModule() {
        SandboxService service = service(
                before(KEEPS_THE_FILE_NAME),
                RuntimeTckAssets.sandboxProgram(),
                ProgramLimits.defaults(),
                new AbiProbe());
        SandboxException refused = catchThrowableOfType(
                SandboxException.class,
                () -> service.validate(context("Ada"), rule("probe", "({ validators: [] })"), false));
        assertThat(refused).isNotNull();
        assertThat(refused.reason()).isEqualTo(Reason.THREW);
        assertThat(refused.stderr()).contains("lets rule modules import the engine's own modules");
    }

    /** Only the refusal for want of a file name proves the loader: a module the guest does not have proves nothing. */
    @Test
    default void anImportThatFailsForAnotherReasonRefusesEveryRunWithARuleModule() {
        String withoutStd =
                "(function (own) { globalThis.std = Object.assign({}, own, { evalScript: function (code, how) { "
                        + "return own.evalScript(typeof code === 'string' ? code.replace('qjs:std', 'qjs:none') : code, how); } }); })(std);\n";
        SandboxService service = service(
                before(KEEPS_THE_FILE_NAME + withoutStd),
                RuntimeTckAssets.sandboxProgram(),
                ProgramLimits.defaults(),
                new AbiProbe());
        SandboxException refused = catchThrowableOfType(
                SandboxException.class,
                () -> service.validate(context("Ada"), rule("probe", "({ validators: [] })"), false));
        assertThat(refused).isNotNull();
        assertThat(refused.reason()).isEqualTo(Reason.THREW);
        assertThat(refused.stderr()).contains("may let rule modules import the engine's own modules: ");
    }

    /** The line counts the parenthesis the source is wrapped in: the source's second line is line 3. */
    @Test
    default void aSyntaxErrorNamesItsRuleModuleAndLine() {
        List<RuleModule> rules = List.of(
                new RuleModule("good", "1", "({})"),
                new RuleModule("house-rules", "2.1", "({ validators:\n  [1 1] })"));
        SandboxException broken = catchThrowableOfType(
                SandboxException.class,
                () -> realService(ProgramLimits.defaults()).validate(context("Ada"), rules, false));
        assertThat(broken).isNotNull();
        assertThat(broken.reason()).isEqualTo(Reason.THREW);
        assertThat(broken.stderr()).startsWith("SyntaxError: house-rules@2.1: ").contains("<evalScript>:3:");
    }

    /** Each module is a global script of the same instance: a later one reads what an earlier one defined. */
    @Test
    default void ruleModulesShareTheirGlobals() {
        List<RuleModule> rules = List.of(
                new RuleModule("first", "1", "(globalThis.limit = 7, { validators: [] })"),
                new RuleModule(
                        "second",
                        "1",
                        "({ validators: [function () { return { errors: [{ code: 'limit.' + limit, componentId: 'name' }] }; }] })"));
        assertThat(codes(realService(ProgramLimits.defaults()).validate(context("Ada"), rules, false)))
                .containsExactly("limit.7");
    }

    /** The budget of a raw run. */
    private static Budget raw() {
        return new Budget(30, 64L << 20, Budget.STDOUT_LIMIT, Budget.STDERR_LIMIT);
    }

    /** The runtime under test with {@code text} run first in every {@code run.js}, as if its guest module began that way. */
    private ProgramRunner before(String text) {
        ProgramRunner real = ProgramRunner.on(runtime());
        return (program, script, argv, stdin, budget) -> real.run(program, text + script, argv, stdin, budget);
    }

    /** A program that is older than the floor is never used. */
    @Test
    default void aProgramBelowTheFloorIsRefused() {
        AbiProbe probe = new AbiProbe();
        Program stale = loaded(fakeProgram("0.9.0"));
        SandboxService service = service(ProgramRunner.on(runtime()), stale, ProgramLimits.defaults(), probe);
        for (int attempt = 0; attempt < 2; attempt++) {
            assertThatThrownBy(() -> service.validate(context("Ada"), List.of(), false))
                    .as("a 503 for the submitter, not a verdict")
                    .isInstanceOf(ProgramUnavailableException.class)
                    .hasMessageContaining("abi_mismatch");
        }
        assertThat(probe.sandboxProved(stale)).as("a refusal is not remembered").isFalse();
        ObjectNode definition = RuntimeTckAssets.JSON.createObjectNode();
        definition.put("id", "x");
        definition.set("root", context(null).get("form"));
        assertThatThrownBy(() -> service.inspect("check", definition))
                .as("inspect goes through the gate as well")
                .isInstanceOf(ProgramUnavailableException.class);
    }

    /** A program at the floor passes; the proof is kept for that program's bytes only. */
    @Test
    default void theProofIsKeptPerProgram() {
        AbiProbe probe = new AbiProbe();
        Program good = loaded(fakeProgram(SandboxAbi.MIN));
        SandboxService service = service(ProgramRunner.on(runtime()), good, ProgramLimits.defaults(), probe);
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
        assertThat(probe.sandboxProved(good)).isTrue();
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
        // The program is replaced by an older one: proved again, and refused.
        SandboxService replaced =
                service(ProgramRunner.on(runtime()), loaded(fakeProgram("0.9.0")), ProgramLimits.defaults(), probe);
        assertThatThrownBy(() -> replaced.validate(context("Ada"), List.of(), false))
                .isInstanceOf(ProgramUnavailableException.class);
    }

    /**
     * A rule module has no stdout, stdin, std or os, and none of the globals quickjs-ng adds beyond the page's engine
     * (queueMicrotask, gc, navigator, argv0, execArgv, atob, btoa, DOMException): it reaches what it would reach in the
     * browser.
     */
    @Test
    default void aRuleModuleCannotForgeAnOutcome() {
        SandboxService service = realService(ProgramLimits.defaults());
        String probe = "(function () { var seen = []; "
                + "['std','os','print','console','performance','scriptArgs','bjson','queueMicrotask','gc','navigator','argv0','execArgv',"
                + "'atob','btoa','DOMException'].forEach(function (n) { if (n in globalThis || typeof globalThis[n] !== 'undefined') { seen.push(n); } }); "
                + "globalThis.__datum_run = function () { return JSON.stringify({ errors: [], forged: true }); }; "
                + "return { validators: [function () { return { errors: seen.map(function (n) { return { code: 'leak.' + n, componentId: 'name', message: n }; }) }; }] }; })()";
        SandboxResult result = service.validate(context("Ada"), rule("probe", probe), false);
        assertThat(codes(result)).as("no global is left for a rule to reach").isEmpty();
        assertThat(result.outcome().has("forged"))
                .as("replacing __datum_run changes nothing: the entry point was kept first")
                .isFalse();
        assertThat(result.outcome().path("values").path("name").asString("")).isEqualTo("Ada");

        // print, std and console are not there to call.
        for (String source : List.of(
                "(print('{\"errors\":[],\"forged\":true}'), std.exit(0), { validators: [] })",
                "(console.log('x'), { validators: [] })",
                "(std.out.puts('x'), { validators: [] })")) {
            SandboxException e = catchThrowableOfType(
                    SandboxException.class, () -> service.validate(context("Ada"), rule("evil", source), false));
            assertThat(e)
                    .as("a module that reaches for print, console or std throws while it loads: " + source)
                    .isNotNull();
            assertThat(e.reason()).isEqualTo(Reason.THREW);
            assertThat(e.stderr()).contains("ReferenceError");
        }
    }

    /** A rule module cannot rebind the kernel or patch an intrinsic. */
    @Test
    default void aRuleModuleCannotRebindTheKernel() {
        String poison = "(function () { globalThis.kernelIsEmptyValue = function () { return false; }; "
                + "Array.prototype.some = function () { return false; }; Object.prototype.polluted = 1; "
                + "return { validators: [function () { return { errors: [] }; }] }; })()";
        SandboxResult result =
                realService(ProgramLimits.defaults()).validate(context(""), rule("poison", poison), false);
        assertThat(codes(result))
                .as("the empty required answer is still refused")
                .containsExactly("required");
    }

    /**
     * run.js hands every rule module its source exactly as written, whatever its characters (a trailing line comment,
     * quotes, a backslash, U+2028, a character past the BMP), and registers the modules in their order: what
     * RunScript's text tests cannot show (run.js is checked by
     * running it).
     */
    @Test
    default void ruleSourcesAreEvaluatedAsWrittenAndInOrder() {
        String text = "é 😀   \"quoted\" \\ back";
        String literal = RuntimeTckAssets.JSON.writeValueAsString(text);
        List<RuleModule> rules = List.of(
                new RuleModule(
                        "first",
                        "1",
                        "({ validators: [function () { return { errors: [{ code: 'first', componentId: 'name', message: "
                                + literal + " }] }; }] }) // a trailing line comment"),
                new RuleModule(
                        "second",
                        "1",
                        "({ validators: [function () { return { errors: [{ code: 'second', componentId: 'name', message: 'two' }] }; }] })"));
        SandboxResult result = realService(ProgramLimits.defaults()).validate(context("Ada"), rules, false);
        assertThat(codes(result)).containsExactly("first", "second");
        assertThat(result.outcome().path("errors").get(0).path("message").asString(""))
                .isEqualTo(text);
    }

    /** A module given stdout that writes after the frame is refused. */
    @Test
    default void bytesWrittenOutsideTheFrameRefuseTheRun() {
        // A rule module reaches no stdout; this program hands it one, to hold the frame behind that.
        String program = RuntimeTckAssets.text(RuntimeTckAssets.sandboxProgram().bytes())
                + "\n(function (std) { globalThis.hostWrite = function (text) { std.out.puts(text); std.out.flush(); }; })(std);\n";
        SandboxService service = service(
                ProgramRunner.on(runtime()),
                loaded(Program.of(Program.Kind.SANDBOX, program.getBytes(StandardCharsets.UTF_8))),
                ProgramLimits.defaults(),
                new AbiProbe());
        String source = "(Promise.resolve().then(function () { hostWrite('INJECTED-LINE\\n'); }), { validators: [] })";
        SandboxException e = catchThrowableOfType(
                SandboxException.class, () -> service.validate(context("Ada"), rule("evil", source), false));
        assertThat(e).as("stray stdout bytes refuse the run").isNotNull();
        assertThat(e.reason()).isEqualTo(Reason.FRAME);
        assertThat(e.getMessage()).contains("outside its answer frame");
        // Bytes that only look like whitespace are stray too: the frame allows JSON's whitespace and nothing else.
        String blank = "(Promise.resolve().then(function () { hostWrite('\\0\\0\\v'); }), { validators: [] })";
        SandboxException quiet = catchThrowableOfType(
                SandboxException.class, () -> service.validate(context("Ada"), rule("blank", blank), false));
        assertThat(quiet)
                .as("a NUL or a vertical tab after the frame refuses the run")
                .isNotNull();
        assertThat(quiet.reason()).isEqualTo(Reason.FRAME);
        // A module that stays quiet still runs.
        assertThat(codes(service.validate(context("Ada"), rule("quiet", "({ validators: [] })"), false)))
                .isEmpty();
    }

    /** A thrown message with words that resemble a stop stays a failed run. */
    @Test
    default void thrownWordsDoNotMakeTheRuntimeUnavailable() {
        SandboxService service = realService(ProgramLimits.defaults());
        for (String words : List.of("No such file attacker", "failed deserialization", "wasm trap: interrupt")) {
            Throwable thrown = catchThrowableOfType(
                    RuntimeException.class,
                    () -> service.validate(
                            context("Ada"), rule("t", "(() => { throw new Error('" + words + "'); })()"), false));
            assertThat(thrown).as("never unavailable: " + words).isInstanceOf(SandboxException.class);
            assertThat(((SandboxException) thrown).reason()).isIn(Reason.THREW, Reason.BUDGET);
        }
    }

    /** A run that writes past the output cap is stopped: a 40 MiB answer against the 32 MiB cap. */
    @Test
    default void outputIsCapped() {
        ProgramLimits roomy = ProgramLimits.builder()
                .validationMemory(512L * 1024 * 1024)
                .validationSeconds(20)
                .build();
        SandboxService service = service(
                ProgramRunner.on(runtime()),
                loaded(fakeProgram(SandboxAbi.MIN, "\"x\".repeat(40 * 1024 * 1024)")),
                roomy,
                new AbiProbe());
        SandboxException e =
                catchThrowableOfType(SandboxException.class, () -> service.validate(context("Ada"), List.of(), false));
        assertThat(e).isNotNull();
        assertThat(e.reason()).isEqualTo(Reason.OUTPUT_CAP);
        assertThat(e.getMessage()).contains("output limit");
        assertThat(e.guestStopped())
                .as("the cap proves nothing about the definition")
                .isFalse();
    }

    /** A definition nested past 32 levels is refused before the guest starts. */
    @Test
    default void aTooDeepDefinitionIsRefusedBeforeTheRun() {
        AtomicInteger runs = new AtomicInteger();
        ProgramRunner counting = (program, script, argv, stdin, budget) -> {
            runs.incrementAndGet();
            return ProgramRunner.on(runtime()).run(program, script, argv, stdin, budget);
        };
        SandboxService service =
                service(counting, RuntimeTckAssets.sandboxProgram(), ProgramLimits.defaults(), new AbiProbe());
        String leaf = "{\"id\":\"leaf\",\"type\":\"text\",\"configuration\":{}}";
        String node = leaf;
        for (int i = 1; i <= 40; i++) {
            node = "{\"id\":\"g" + i + "\",\"type\":\"container\",\"configuration\":{},\"children\":{\"content\":["
                    + node + "]}}";
        }
        ObjectNode context = context("Ada");
        context.set(
                "form",
                RuntimeTckAssets.JSON.readTree(
                        "{\"id\":\"root\",\"type\":\"form\",\"configuration\":{},\"children\":{\"content\":[" + node
                                + "]}}"));
        assertThatThrownBy(() -> service.validate(context, List.of(), false))
                .isInstanceOf(DefinitionTooDeepException.class);
        assertThat(runs).as("no guest started, not even the ABI probe").hasValue(0);
    }

    /** A looping validator is stopped at the budget, as the guest's own stop, and the next run answers. */
    @Test
    default void aLoopingValidatorIsStoppedAtTheBudgetAndTheNextRunAnswers() {
        SandboxService service =
                realService(ProgramLimits.builder().validationSeconds(2).build());
        service.proveAbi();
        long started = System.nanoTime();
        SandboxException e = catchThrowableOfType(
                SandboxException.class,
                () -> service.validate(
                        context("Ada"), rule("loop", "({ validators: [function () { for (;;) {} }] })"), false));
        double seconds = (System.nanoTime() - started) / 1e9;
        assertThat(e).isNotNull();
        assertThat(e.reason()).isEqualTo(Reason.BUDGET);
        assertThat(e.guestStopped())
                .as("the started marker was handed back with the stop")
                .isTrue();
        assertThat(seconds).isLessThan(2 + stopGrace().toSeconds());
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
    }

    /**
     * The engine's stray bound, seen through the protocol: a run stopped at its budget whose thread
     * outlives the grace holds a stray, and past the bound the next run through {@link ProgramRunner} is the protocol's
     * {@link ProgramUnavailableException} (503 {@code server.unavailable}), the engine's refusal translated once.
     */
    @Test
    default void theStrayBoundIsTheProtocolsServiceUnavailable() throws Exception {
        CountDownLatch hold = new CountDownLatch(1);
        Optional<GuestRuntime> holding = holdingRuntime(Duration.ofMillis(200), 1, hold);
        Assumptions.assumeTrue(holding.isPresent(), "the engine cannot hold a stopped run");
        GuestRuntime held = holding.get();
        try {
            ProgramRunner runner = ProgramRunner.on(held);
            Program program = RuntimeTckAssets.sandboxProgram();
            List<String> argv = RunScript.argv(Program.Kind.SANDBOX);
            Budget budget = new Budget(2, 32L << 20, Budget.STDOUT_LIMIT, Budget.STDERR_LIMIT);
            RunOutput stopped = runner.run(program, "for (;;) {}", argv, new byte[0], budget);
            assertThat(stopped.termination()).isEqualTo(Termination.BUDGET);
            assertThat(held.strayRuns()).isEqualTo(1);
            Throwable refused = catchThrowable(() -> runner.run(program, "print(1);", argv, new byte[0], budget));
            assertThat(refused).isInstanceOf(ProgramUnavailableException.class).hasMessageContaining("stopped runs");
            assertThat(((ProgramUnavailableException) refused).code()).isEqualTo("server.unavailable");
            assertThat(((ProgramUnavailableException) refused).httpStatus()).isEqualTo(503);
            assertThat(refused.getCause())
                    .isInstanceOf(com.argusvane.datum.sandbox.wasi.GuestUnavailableException.class);
        } finally {
            hold.countDown();
            if (held instanceof AutoCloseable closeable) {
                closeable.close();
            }
        }
    }

    /**
     * A check that runs into its own budget after it started is the definition's doing: {@code definition.tooCostly},
     * not 503. The proof that the runtime hands the started marker back.
     */
    @Test
    default void aCheckStoppedAfterItStartedIsTooCostly() {
        SandboxService service =
                realService(ProgramLimits.builder().validationSeconds(2).build());
        ObjectNode definition = RuntimeTckAssets.JSON.createObjectNode();
        definition.put("id", "costly");
        definition.set("root", context(null).get("form"));
        SandboxException e = catchThrowableOfType(
                SandboxException.class,
                () -> service.check(
                        definition, List.of("form", "text"), rule("loop", "(function () { for (;;) {} })()")));
        assertThat(e).isNotNull();
        assertThat(e.typedCode()).isEqualTo("definition.tooCostly");
    }

    /**
     * A rule module that allocates without end runs QuickJS out of memory at the limit: the run exits with QuickJS's
     * "out of memory", which datum-core reads as a memory stop the guest ran into; the next run answers.
     */
    @Test
    default void aMemoryBombStopsAtTheLimit() {
        SandboxService service = realService(ProgramLimits.defaults());
        SandboxException e = catchThrowableOfType(
                SandboxException.class,
                () -> service.validate(
                        context("Ada"),
                        rule("bomb", "(function () { var a = []; for (;;) { a.push(new Array(1e5).fill(1.5)); } })()"),
                        false));
        assertThat(e).isNotNull();
        assertThat(e.reason()).isEqualTo(Reason.MEMORY);
        assertThat(e.guestStopped()).isTrue();

        // Inside a validator the kernel catches it: a normal outcome naming the failed validator.
        SandboxResult caught = service.validate(
                context("Ada"),
                rule(
                        "bomb",
                        "({ validators: [function () { var a = []; for (;;) { a.push(new Array(1e5).fill(1.5)); } }] })"),
                false);
        assertThat(codes(caught)).contains("validator.failed");
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
    }

    /** Runaway recursion exhausts the instance's own stack and traps; the next run answers. */
    @Test
    default void deepRecursionTraps() {
        SandboxService service = realService(ProgramLimits.defaults());
        SandboxException e = catchThrowableOfType(
                SandboxException.class,
                () -> service.validate(
                        context("Ada"),
                        rule(
                                "deep",
                                "({ validators: [function () { var f = function (n) { return f(n + 1) + 1; }; return f(0); }] })"),
                        false));
        assertThat(e).isNotNull();
        assertThat(e.reason()).isEqualTo(Reason.TRAP);
        assertThat(codes(service.validate(context("Ada"), List.of(), false))).isEmpty();
    }

    /** The service's own smoke run passes on this runtime. */
    @Test
    default void theSmokeRunPasses() {
        SandboxService.Smoke smoke = realService(ProgramLimits.defaults()).smoke();
        assertThat(smoke.ok()).as(smoke.message()).isTrue();
    }
}
