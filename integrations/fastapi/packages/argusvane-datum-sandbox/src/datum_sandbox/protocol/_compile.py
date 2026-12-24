"""The program compiled once at start, and how a run loads it.

Reading a program's text is most of what a run costs, and every run reads it in an instance of its own. So the host
compiles the text once, at start and again at a recheck, in one run of the runtime's own guest module
(`COMPILE_SCRIPT`), and keeps the QuickJS bytecode in this process's memory. A run then finds `/app/program.bc` and
`/app/load.js` where a run on the text finds `/app/program.js`: `load.js` reads the bytecode and evaluates it, before
`run.js` captures the entry points and removes `std` and `bjson`. The instance is as fresh as ever, and `run.js`, the
nonce, the frame and the freeze are the same text in both forms.

QuickJS does not check the bytecode it reads: bytes it did not write itself can corrupt the guest's memory. So the only
bytecode a run may read is what `ProgramCode.compile` got back, in this process, from a run of the same runtime over the
program's own hash-checked text. It is never cached on disk, nor read from a file, a package or a setting, nor taken
from a caller; a run gets its copy as it gets the text, in the run's own private `/app`. No rule module or other guest
input is ever anything but text.

A runtime that cannot compile (an application's own, or a guest module without `bjson`) runs the text, and
`ProgramCode.describe()` says so. A program that starts to compile and fails is a program that cannot be used:
`ProgramUnavailableError`, which the start treats as a program that does not answer its probe.
"""

import logging
from collections.abc import Callable
from typing import Final, Self, final

from datum_sandbox.loggers import RUNTIME
from datum_sandbox.protocol._classify import sandbox_answer
from datum_sandbox.protocol._errors import (
    ProgramUnavailableError,
    SandboxError,
    SandboxFailure,
    SandboxForkedError,
    StrayBoundError,
)
from datum_sandbox.protocol._frame import new_nonce, run_stdin, started
from datum_sandbox.protocol._protocol import Program
from datum_sandbox.protocol._run_script import APP_PROGRAM, APP_RUN_SCRIPT, program_run
from datum_sandbox.protocol._watch import REFUSED, UNAVAILABLE, note_outcome
from datum_sandbox.wasi import GuestRun, RunBudget, RunEnd, RunResult

logger = logging.getLogger(RUNTIME)

APP_BYTECODE: Final = "program.bc"
"""The compiled program's name inside the run's read-only `/app`."""
APP_LOADER: Final = "load.js"
"""The loader's name inside the run's read-only `/app`."""

COMPILE_ARGV: Final = ("qjs", "--std", f"/app/{APP_RUN_SCRIPT}")
LOAD_ARGV: Final = ("qjs", "--std", "-I", f"/app/{APP_LOADER}", f"/app/{APP_RUN_SCRIPT}")

COMPILE_SCRIPT: Final = """(function () {
  "use strict";
  var nonce = std.in.readAsString().slice(0, 32);
  var mark = function (kind) { return "@@datum:" + nonce + ":" + kind + "@@"; };
  if (typeof bjson !== "object" || typeof bjson.read !== "function" || typeof bjson.write !== "function"
    || !(bjson.READ_OBJ_BYTECODE > 0) || !(bjson.WRITE_OBJ_BYTECODE > 0) || !(bjson.WRITE_OBJ_STRIP_SOURCE > 0)
    || !(std.loadFile("/app/run.js", { binary: true }) instanceof Uint8Array)) { return; }
  print(mark("started"));
  var program = std.evalScript(std.loadFile("/app/program.js"), { compile_only: true });
  var bytes = bjson.write(program, bjson.WRITE_OBJ_BYTECODE | bjson.WRITE_OBJ_STRIP_SOURCE);
  print(mark("begin"));
  std.out.puts("[");
  std.out.write(bytes, 0, bytes.byteLength);
  std.out.puts("]\\n");
  print(mark("end"));
})();
"""
"""The compile run's `run.js`: it evaluates nothing of the program. It ends in silence where the guest cannot write and
read bytecode; else the started marker, then the bytecode in the frame between brackets, so that no byte of it is taken
for the whitespace the frame allows. The function names and line numbers stay in it (a stack trace on stderr names
them); the source text does not."""

LOAD_SCRIPT: Final = """(function () {
  "use strict";
  var file = std.loadFile("/app/program.bc", { binary: true });
  std.evalScript(bjson.read(file.buffer, file.byteOffset, file.byteLength, bjson.READ_OBJ_BYTECODE), { eval_function: true });
})();
"""  # noqa: E501 - a line of the guest's script
"""What a run evaluates before `run.js` in place of the program's text; it leaves no name behind."""

_COMPILE: Final = COMPILE_SCRIPT.encode("utf-8")
_LOAD: Final = LOAD_SCRIPT.encode("utf-8")


@final
class ProgramCode:
    """One program as its runs load it: compiled (its bytecode) or, without that, its text.

    Only `compile` makes one with bytecode; there is no other way to give a run any.
    """

    __slots__ = ("_bytecode", "_program", "_why_text")

    def __init__(self, program: Program, *, why_text: str = "not compiled") -> None:
        """Load `program` as its text; `why_text` is the reason `describe` gives."""
        self._program = program
        self._bytecode: bytes | None = None
        self._why_text = why_text

    @property
    def compiled(self) -> bool:
        """Whether the runs load the compiled form."""
        return self._bytecode is not None

    @property
    def size(self) -> int:
        """The bytes a run reads the program from: the bytecode's, or the text's."""
        return len(self._program.data if self._bytecode is None else self._bytecode)

    def describe(self) -> str:
        """Return `compiled`, or `text` with the reason, for the status and the report."""
        return "compiled" if self.compiled else f"text ({self._why_text})"

    def run(self, script: bytes, stdin: bytes, budget: RunBudget, *, timed: bool = False) -> GuestRun:
        """Return the one `GuestRun` of this program with `script` as its `run.js`."""
        if self._bytecode is None:
            return program_run(self._program.data, script, stdin, budget, timed=timed)
        return GuestRun(
            app_files={APP_BYTECODE: self._bytecode, APP_LOADER: _LOAD, APP_RUN_SCRIPT: script},
            argv=LOAD_ARGV,
            stdin=stdin,
            budget=budget,
            timed=timed,
        )

    @classmethod
    def compile(
        cls, program: Program, budget: RunBudget, run: Callable[[GuestRun], RunResult], *, timed: bool = False
    ) -> Self:
        """Compile `program` in one run on the runtime `run` runs on, the one that will read the bytecode.

        Raises `ProgramUnavailableError` when the program does not compile, and what `run` raises when the run was not
        made (`SandboxError` `BUSY` or `INTERRUPTED`, `StrayBoundError`, `SandboxForkedError`): that says nothing about
        the program.
        """
        nonce = new_nonce()
        job = GuestRun(
            app_files={APP_PROGRAM: program.data, APP_RUN_SCRIPT: _COMPILE},
            argv=COMPILE_ARGV,
            stdin=run_stdin(nonce, b""),
            budget=budget,
            timed=timed,
        )
        try:
            result = run(job)
        except (StrayBoundError, SandboxForkedError):
            raise
        except ProgramUnavailableError:  # a runtime that raises: the probe's run says whether it can run anything
            return cls._on_text(program, UNAVAILABLE)
        try:
            bytecode = _bytecode(sandbox_answer(result, nonce, budget))
        except SandboxError as error:
            if error.reason is SandboxFailure.INTERRUPTED:
                raise
            if not started(result.stdout, nonce):
                return cls._on_text(program, REFUSED if result.end is RunEnd.CLEAN else error.reason.value)
            raise ProgramUnavailableError(
                f"The {program.kind.value} program could not be compiled ({error.reason}). Rebuild the program assets "
                "(npm run fastapi:assets) or install a argusvane-datum-programs release that ships them."
            ) from error
        code = cls(program)
        code._bytecode = bytecode
        logger.info(
            "the %s program was compiled in %.0f ms (%d bytes of text, %d compiled)",
            program.kind.value,
            result.elapsed * 1000,
            len(program.data),
            code.size,
        )
        return code

    @classmethod
    def _on_text(cls, program: Program, outcome: str) -> Self:
        note_outcome(outcome)
        logger.warning(
            "the runtime cannot compile the %s program (%s): every run reads its text, several times slower",
            program.kind.value,
            outcome,
        )
        return cls(program, why_text="the runtime cannot compile it")


def _bytecode(answer: bytes) -> bytes:
    """Return the bytecode between the brackets of a compile run's answer."""
    if len(answer) <= len(b"[]") or not (answer.startswith(b"[") and answer.endswith(b"]")):
        raise SandboxError(SandboxFailure.NO_OUTCOME, "The compile run printed no program.")
    return answer[1:-1]
