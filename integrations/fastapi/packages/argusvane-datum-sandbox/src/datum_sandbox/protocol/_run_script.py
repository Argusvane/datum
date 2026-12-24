"""The `run.js` a sandbox run executes, and the guest's arguments.

One function, so what it holds is out of the rule modules' reach. It reads stdin (the run's nonce, a line feed, then the
input) and keeps `std`, `print`, the entry point, the registration function and, for a run with rule modules, their
loader in locals; removes `std`, `os`, `print`, `console`, `performance`, `scriptArgs` and `bjson` from the global
scope, and the extras quickjs-ng adds that the page's engine does not have (`queueMicrotask`, `gc`, `navigator`,
`argv0`, `execArgv`, `atob`, `btoa`, `DOMException`), failing the run if one stays (the ES-standard `DisposableStack`,
`AsyncDisposableStack` and `SuppressedError` stay, under the freeze);
evaluates the freeze snippet (the engine's `FREEZE_INTRINSICS_SNIPPET`, shipped as `freeze-intrinsics.js` by
argusvane-datum-programs and never copied here), so the kernel and the intrinsics are read-only to what follows and
nothing makes code from text; prints the started marker; evaluates each rule module as a global expression and registers
it, in order; calls the entry point; and prints the answer between the begin and end markers.

The order is the hardening: the entry point and the registration function are captured before the globals are removed (a
module that redefines `__datum_run` changes nothing), the globals are removed and the intrinsics frozen before the
started marker, and every module is registered after it. A rule module therefore cannot reach stdin, `print` or `std` by
name, nor print a verdict without the nonce.

Nor can it import them. quickjs-ng refuses `import()` from code that names no file, so the loader compiles each module
from its text, takes the file name (with the line numbers and the source) out through QuickJS's own bytecode, made and
read in this run, and evaluates that. The freeze closes `eval`, `Function` and the function constructors, whose code
would name one. Every run with a rule module proves it: before the first module the script loads an `import()` of its
own the same way, and unless the engine refuses that one for want of a file name, the run is refused. A guest module
without `bjson` cannot load a rule module: the run ends before its started marker, with the reason on stderr.

Rule modules stay reviewed, host-trusted code; what one does stays in its own run's instance, and the strict
frame refuses anything printed outside it.

The PDF program registers no untrusted module, so its script is one line with no nonce frame (`PDF_RUN_SCRIPT`).
"""

import enum
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final

from datum_sandbox.wasi import GuestRun, RunBudget

APP_PROGRAM: Final = "program.js"
"""The program's name inside the run's read-only `/app`."""
APP_RUN_SCRIPT: Final = "run.js"
"""The run script's name inside the run's read-only `/app`."""

REMOVED_GLOBALS: Final = (
    "std",
    "os",
    "print",
    "console",
    "performance",
    "scriptArgs",
    "bjson",
    "queueMicrotask",
    "gc",
    "navigator",
    "argv0",
    "execArgv",
    "atob",
    "btoa",
    "DOMException",
)
"""The globals the script removes before any module is evaluated, in the script's order: the host's, then the extras
quickjs-ng has and the page's engine does not."""

PDF_RUN_SCRIPT: Final = "__datum_pdf(std.in.readAsString()).then((json) => print(json));\n"
"""The PDF program's script: qjs runs the pending jobs after the script, so the promise settles before it exits."""

_RULE_LOADER: Final = """\
  var bytecode = globalThis.bjson;
  if (typeof bytecode !== "object" || typeof bytecode.read !== "function" || typeof bytecode.write !== "function"
    || !(bytecode.READ_OBJ_BYTECODE > 0) || !(bytecode.WRITE_OBJ_BYTECODE > 0)
    || !(bytecode.WRITE_OBJ_STRIP_DEBUG > 0) || !(bytecode.WRITE_OBJ_STRIP_SOURCE > 0)) {
    throw new Error("this guest module cannot run rule modules: it has no bjson to keep import() out of their code");
  }
  var load = (function (evalScript, write, read, written, compiled, SyntaxError) {
    return function (label, source) {
      var code;
      try { code = evalScript(source, { compile_only: true }); } catch (error) {
        if (error instanceof SyntaxError) { error.message = label + ": " + error.message; }
        throw error;
      }
      var bytes = write(code, written);
      return evalScript(read(bytes, 0, bytes.byteLength, compiled), { eval_function: true });
    };
  })(std.evalScript, bytecode.write, bytecode.read,
    bytecode.WRITE_OBJ_BYTECODE | bytecode.WRITE_OBJ_STRIP_DEBUG | bytecode.WRITE_OBJ_STRIP_SOURCE,
    bytecode.READ_OBJ_BYTECODE, SyntaxError);"""
"""How a run with rule modules loads them: `load(label, text)` evaluates a global script's text and returns its value,
with no file name left in its code, so `import()` in it is refused. A text that does not parse is reported under its
module's label."""

_IMPORT_CHECK: Final = """\
  load("import-check", "import('qjs:std')").then(function () {
    print("import() answered");
    throw new Error("this guest module lets rule modules import the engine's own modules");
  }, function (error) {
    if (error.message !== "no function filename for import()") {
      throw new Error("this guest module may let rule modules import the engine's own modules: " + error.message);
    }
  });"""
"""The proof that `load` keeps `import()` out, queued before the first module. The run is refused if the `import()` is
answered, or fails for another reason than the missing file name (a module this guest does not have, for one)."""

_LABEL_DROP: Final = re.compile(r"[^A-Za-z0-9_.@-]")


class Entry(enum.StrEnum):
    """Which entry point of the sandbox program a run calls."""

    RUN = "run"
    """`__datum_run`: a validation."""
    INSPECT = "inspect"
    """`__datum_inspect`: a question about a definition."""


@dataclass(frozen=True, slots=True)
class RuleModule:
    """A rule module: an ES2020 program text whose completion value is ``{validators: [...], functions: {...}}``."""

    id: str
    version: str
    source: str


def guest_argv() -> tuple[str, ...]:
    """Return the guest's arguments: `--std` gives the script `std` (which it removes); `-I` runs the program first."""
    return ("qjs", "--std", "-I", f"/app/{APP_PROGRAM}", f"/app/{APP_RUN_SCRIPT}")


def program_run(program: bytes, script: bytes, stdin: bytes, budget: RunBudget, *, timed: bool = False) -> GuestRun:
    """Return the one `GuestRun` of a Datum program: `/app/program.js` and `/app/run.js`, the guest's arguments, stdin.

    The two names are the program and run script `guest_argv` passes to qjs, byte for byte; nothing else is in `/app`.
    """
    return GuestRun(
        app_files={APP_PROGRAM: program, APP_RUN_SCRIPT: script},
        argv=guest_argv(),
        stdin=stdin,
        budget=budget,
        timed=timed,
    )


def _freeze_lines(freeze_snippet: str) -> list[str]:
    text = freeze_snippet
    # A generated file may end with a line break, which is not a line of the script; nothing else is touched.
    while text.endswith(("\n", "\r")):
        text = text[:-1]
    if not text.strip():
        # Never optional: without the freeze a module could rebind a kernel function for the rest of the run.
        raise ValueError("the freeze snippet is empty: rebuild the program assets (npm run fastapi:assets)")
    return text.split("\n")


def _label(module: RuleModule) -> str:
    """Return a module's label, for its comment line and its syntax errors.

    ASCII letters, digits, `_`, `.`, `@` and `-` only: no line and no string can end in it.
    """
    return _LABEL_DROP.sub("", f"{module.id}@{module.version}")


def _literal(source: str) -> str:
    """Return the module's source as an ASCII-only JSON string literal.

    Every character, a lone surrogate included, reaches the loader unchanged; U+2028 or U+2029 never end a script line.
    """
    # The parentheses make the source an expression; the line feeds keep a trailing line comment from swallowing ")".
    return json.dumps("(\n" + source + "\n)", ensure_ascii=True)


def run_script(freeze_snippet: str, modules: Iterable[RuleModule] = (), entry: Entry = Entry.RUN) -> str:
    """Return the sandbox `run.js` for these rule modules, registered in the order given, calling `entry`."""
    registrations: list[str] = []
    for module in modules:
        label = _label(module)
        registrations.append("  // " + label)
        registrations.append(f'  register(load("{label}", ' + _literal(module.source) + "));")
    lines = [
        "(function (std, print) {",
        '  "use strict";',
        "  var raw = std.in.readAsString();",
        "  var nonce = raw.slice(0, 32);",
        '  if (raw.charAt(32) !== "\\n" || !/^[0-9a-f]{32}$/.test(nonce)) { throw new Error("no run nonce"); }',
        "  var input = raw.slice(33);",
        f"  var entry = globalThis.__datum_{Entry(entry).value};",
        "  var register = globalThis.__datum_register;",
        (
            '  if (typeof entry !== "function" || typeof register !== "function") '
            '{ throw new Error("no sandbox program"); }'
        ),
        *(_RULE_LOADER.split("\n") if registrations else ()),
        "  [" + ", ".join(f'"{name}"' for name in REMOVED_GLOBALS) + "].forEach(function (name) {",
        "    delete globalThis[name];",
        '    if (name in globalThis) { throw new Error("cannot remove " + name); }',
        "  });",
        *_freeze_lines(freeze_snippet),
        '  var mark = function (kind) { return "@@datum:" + nonce + ":" + kind + "@@"; };',
        '  print(mark("started"));',
        *(_IMPORT_CHECK.split("\n") if registrations else ()),
        *registrations,
        "  var answer = entry(input);",
        '  print(mark("begin"));',
        "  print(answer);",
        '  print(mark("end"));',
        "})(std, print);",
    ]
    return "\n".join(lines) + "\n"
