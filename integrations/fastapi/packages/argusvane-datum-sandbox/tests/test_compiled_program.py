"""The program compiled once at start: what a run loads, when it is compiled again, and what falls back to the text."""

import logging
from pathlib import Path

import pytest
from sandbox_fakes import COMPILED, FakeRuntime, context

from datum_sandbox import DatumSandbox, SandboxSettings, SandboxState
from datum_sandbox.protocol import (
    APP_PROGRAM,
    APP_RUN_SCRIPT,
    PdfKernelService,
    PoolKind,
    Program,
    ProgramKind,
    ProgramLimits,
    ProgramUnavailableError,
    SandboxService,
    marker,
)
from datum_sandbox.protocol._compile import APP_BYTECODE, APP_LOADER, COMPILE_ARGV, LOAD_ARGV
from datum_sandbox.testing.fixtures import sandbox_program
from datum_sandbox.wasi import EngineBusyError, GuestRun, RunEnd, RunResult

MIB = 1024 * 1024
FELL_BACK = "text (the runtime cannot compile it)"


class CompileEnds(FakeRuntime):
    """Compiles as `ending` says; every other run answers."""

    def __init__(self, end: RunEnd, *, started: bool, answer: bytes | None = None) -> None:
        super().__init__()
        self.ending = end
        self.started = started
        self.answer = answer

    def _compile(self, job: GuestRun) -> RunResult:
        self.compiles.append(job)
        nonce = job.stdin[:32].decode("ascii")
        out = marker(nonce, "started") + b"\n" if self.started else b""
        if self.answer is not None:
            out += marker(nonce, "begin") + b"\n" + self.answer + b"\n" + marker(nonce, "end") + b"\n"
        return RunResult(self.ending, out, b"SyntaxError: unexpected token", elapsed=0.01)


def sandbox_over(runtime: FakeRuntime, **settings: object) -> DatumSandbox:
    return DatumSandbox(SandboxSettings.build(report=False, **settings), runtime=runtime)  # type: ignore[arg-type]


def test_every_run_of_a_started_sandbox_loads_the_compiled_program_and_none_its_text() -> None:
    runtime = FakeRuntime()
    with sandbox_over(runtime) as sandbox:
        sandbox.sandbox.validate(context("Ada"), real=False)
        assert sandbox.status().details["sandboxProgram"] == "compiled"
        assert f"sandbox program loaded as: compiled, {len(COMPILED)} bytes" in str(sandbox.explain())
    (compiled,) = runtime.compiles
    assert set(compiled.app_files) == {APP_PROGRAM, APP_RUN_SCRIPT}
    assert compiled.app_files[APP_PROGRAM] == sandbox_program().data, "the hash-checked text"
    assert tuple(compiled.argv) == COMPILE_ARGV
    assert len(runtime.runs) >= 3, "the ABI proof, the smoke and the validation"
    for run in runtime.runs:
        assert set(run.app_files) == {APP_BYTECODE, APP_LOADER, APP_RUN_SCRIPT}
        assert run.app_files[APP_BYTECODE] == COMPILED
        assert tuple(run.argv) == LOAD_ARGV


def test_a_recheck_and_a_restart_compile_the_program_again() -> None:
    runtime = FakeRuntime()
    sandbox = sandbox_over(runtime)
    sandbox.start()
    assert sandbox.recheck().is_up
    assert len(runtime.compiles) == 2
    sandbox.stop()
    assert "sandboxProgram" not in sandbox.status().details, "nothing compiled outlives the stop"
    sandbox.start()
    assert len(runtime.compiles) == 3
    sandbox.stop()


def test_a_program_override_is_compiled_from_its_own_text(tmp_path: Path) -> None:
    override = tmp_path / "own.js"
    override.write_bytes(b"/* own */" + sandbox_program().data)
    runtime = FakeRuntime()
    with sandbox_over(runtime, sandbox_program=str(override)) as sandbox:
        sandbox.recheck()
    assert [run.app_files[APP_PROGRAM] for run in runtime.compiles] == [override.read_bytes()] * 2


def test_a_runtime_that_cannot_compile_runs_the_text_and_the_status_and_the_log_say_so(
    caplog: pytest.LogCaptureFixture,
) -> None:
    runtime = FakeRuntime(cannot_compile=True)
    with caplog.at_level(logging.WARNING, logger="datum.runtime"), sandbox_over(runtime) as sandbox:
        assert sandbox.sandbox.validate(context("Ada"), real=False).outcome["errors"] == []
        assert sandbox.status().details["sandboxProgram"] == FELL_BACK
        assert f"sandbox program loaded as: {FELL_BACK}" in str(sandbox.explain())
    assert all(run.app_files[APP_PROGRAM] == sandbox_program().data for run in runtime.runs)
    assert "the runtime cannot compile the sandbox program (refused)" in caplog.text


@pytest.mark.parametrize("end", [RunEnd.EXIT, RunEnd.TRAP, RunEnd.MEMORY, RunEnd.BUDGET, RunEnd.OUTPUT_CAP])
def test_a_compile_that_ends_before_it_starts_leaves_the_text_and_its_probe_judges(end: RunEnd) -> None:
    with sandbox_over(CompileEnds(end, started=False)) as sandbox:
        assert sandbox.status().is_up
        assert sandbox.status().details["sandboxProgram"] == FELL_BACK


@pytest.mark.parametrize(
    ("end", "answer"),
    [
        (RunEnd.EXIT, None),  # the text does not parse
        (RunEnd.MEMORY, None),
        (RunEnd.BUDGET, None),
        (RunEnd.CLEAN, None),
        (RunEnd.CLEAN, b"[]"),
        (RunEnd.CLEAN, b"[cut"),
    ],
)
def test_a_program_that_starts_to_compile_and_fails_fails_the_start(end: RunEnd, answer: bytes | None) -> None:
    runtime = CompileEnds(end, started=True, answer=answer)
    sandbox = sandbox_over(runtime)
    with pytest.raises(ProgramUnavailableError, match="sandbox program could not be compiled"):
        sandbox.start()
    assert sandbox.state is SandboxState.FAILED
    assert runtime.runs == [], "no run is made on a program that does not compile"
    assert runtime.closed == 1


def test_without_fail_fast_a_program_that_does_not_compile_leaves_the_sandbox_down() -> None:
    runtime = CompileEnds(RunEnd.EXIT, started=True)
    sandbox = sandbox_over(runtime, fail_fast=False)
    sandbox.start()
    assert sandbox.state is SandboxState.DOWN
    assert "could not be compiled" in str(sandbox.status().reason)
    sandbox.stop()


def test_a_recheck_whose_compile_finds_no_slot_proves_nothing_and_the_runs_keep_the_compiled_program() -> None:
    runtime = FakeRuntime()
    with sandbox_over(runtime) as sandbox:
        runtime.fail_compile_with = EngineBusyError("slots")
        status = sandbox.recheck()
        assert status.is_up
        assert str(status.reason).startswith("Not rechecked:")
        assert status.details["sandboxProgram"] == "compiled"
        sandbox.sandbox.validate(context("Ada"), real=False)
        assert runtime.runs[-1].app_files[APP_BYTECODE] == COMPILED


def test_the_compile_has_the_starts_time_and_room_whatever_the_runs_have() -> None:
    runtime = FakeRuntime()
    with sandbox_over(runtime, validation_time_limit=1, startup_budget=40):
        pass
    small = ProgramLimits(validation_memory=8 * MIB, validation_time_limit=1)
    assert runtime.compiles[0].budget.wall_seconds == 40
    assert runtime.runs[0].budget.wall_seconds == 1
    assert small.compile_budget(PoolKind.VALIDATION, 30).memory_bytes == 32 * MIB
    assert small.compile_budget(PoolKind.PDF, 30).memory_bytes == small.pdf_memory
    assert small.compile_budget(PoolKind.PDF, 30).pool is PoolKind.PDF


def test_a_service_of_its_own_runs_the_text_until_it_is_compiled() -> None:
    runtime = FakeRuntime()
    service = SandboxService(runtime, sandbox_program(), freeze_snippet="/* freeze */")
    assert service.code.describe() == "text (not compiled)"
    service.validate(context("Ada"), real=False)
    assert runtime.runs[-1].app_files[APP_PROGRAM] == sandbox_program().data
    service.compile()
    service.validate(context("Ada"), real=False)
    assert APP_PROGRAM not in runtime.runs[-1].app_files


def test_the_pdf_program_is_compiled_in_the_pdf_pool() -> None:
    runtime = FakeRuntime(pools=frozenset({"validation", "pdf"}))
    kernel = PdfKernelService(runtime, Program(ProgramKind.PDF, b"/* pdf */"))
    kernel.compile()
    assert kernel.code.describe() == "compiled"
    assert runtime.compiles[0].budget.pool is PoolKind.PDF
    assert runtime.compiles[0].budget.memory_bytes == ProgramLimits().pdf_memory
