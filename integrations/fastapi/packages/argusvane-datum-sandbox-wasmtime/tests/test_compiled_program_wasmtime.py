"""The compiled programs on the real engine: a bad program, a guest module without `bjson`, and the C stack they take.

The answers from both forms are the contract kit's (`test_wasmtime_runtime_contracts.py` binds it to each). Nothing here
runs under xdist.
"""

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from guests import datum_limits

from datum_sandbox import DatumSandbox, SandboxSettings, SandboxState
from datum_sandbox.json import JsonValue
from datum_sandbox.protocol import (
    APP_RUN_SCRIPT,
    PDF_RUN_SCRIPT,
    PdfKernelService,
    ProgramLimits,
    ProgramUnavailableError,
    run_script,
    run_stdin,
)
from datum_sandbox.protocol._compile import COMPILE_SCRIPT
from datum_sandbox.testing.fixtures import freeze_snippet, pdf_program
from datum_sandbox.testing.runtime_support import context, service
from datum_sandbox.wasi import EngineInfo, EngineSettings, GuestIo, GuestRun, OutputSink, RunResult
from datum_sandbox_wasmtime import WasmtimeGuestRuntime

pytestmark = pytest.mark.runtime

KIB = 1024
MIB = 1024 * KIB


@pytest.fixture(scope="module")
def runtime(tmp_path_factory: pytest.TempPathFactory) -> Iterator[WasmtimeGuestRuntime]:
    made = WasmtimeGuestRuntime(datum_limits(2, 1, tmp_path_factory.mktemp("work")), EngineSettings(stop_grace=5.0))
    yield made
    made.close()


class WithoutBjson:
    """The engine with a guest module that has no `bjson`, as an own build may."""

    pools = frozenset({"validation"})

    def __init__(self, inner: WasmtimeGuestRuntime) -> None:
        self.inner = inner

    def run(self, job: GuestRun, /) -> RunResult:
        if job.app_files[APP_RUN_SCRIPT] == COMPILE_SCRIPT.encode():
            files = {**job.app_files, APP_RUN_SCRIPT: b"delete globalThis.bjson;\n" + COMPILE_SCRIPT.encode()}
            job = GuestRun(app_files=files, argv=job.argv, stdin=job.stdin, budget=job.budget)
        return self.inner.run(job)

    def engine_info(self) -> EngineInfo:
        return self.inner.engine_info()

    def close(self) -> None:
        """Leave the shared engine open."""


def test_a_guest_module_without_bjson_runs_the_text(runtime: WasmtimeGuestRuntime) -> None:
    with DatumSandbox(SandboxSettings.build(report=False), runtime=WithoutBjson(runtime)) as sandbox:
        assert sandbox.status().details["sandboxProgram"] == "text (the runtime cannot compile it)"
        assert sandbox.sandbox.validate(context("Ada"), real=False).outcome["errors"] == []


def test_a_program_that_does_not_parse_fails_the_start_as_one_that_does_not_answer(tmp_path: Path) -> None:
    broken = tmp_path / "broken.js"
    broken.write_text("globalThis.__datum_run = function () {")
    sandbox = DatumSandbox(SandboxSettings.build(report=False, sandbox_program=str(broken)))
    with pytest.raises(ProgramUnavailableError, match="could not be compiled"):
        sandbox.start()
    assert sandbox.state is SandboxState.FAILED


def test_a_program_that_throws_as_it_loads_fails_the_start(tmp_path: Path) -> None:
    broken = tmp_path / "throws.js"
    broken.write_text("throw new Error('at load');")
    sandbox = DatumSandbox(SandboxSettings.build(report=False, sandbox_program=str(broken)))
    with pytest.raises(ProgramUnavailableError):
        sandbox.start()
    assert sandbox.state is SandboxState.FAILED


def test_the_least_memory_and_time_a_validation_may_have_still_leave_room_to_compile() -> None:
    settings = SandboxSettings.build(report=False, validation_memory=8 * MIB, validation_time_limit=1)
    with DatumSandbox(settings) as sandbox:
        assert sandbox.status().details["sandboxProgram"] == "compiled"


# -- the C stack -------------------------------------------------------------------------------------------------------


def _deep_context() -> dict[str, JsonValue]:
    """A field whose rule nests ten operators deep, in 29 fieldsets: near every cap a definition is held to."""
    rule = "not(" * 10 + "x='b'" + ")" * 10
    node: dict[str, JsonValue] = {
        "id": "x",
        "type": "text",
        "configuration": {"label": "X"},
        "rules": {"visibleWhen": rule},
    }
    for depth in range(29):
        node = {
            "id": f"c{depth}",
            "type": "fieldset",
            "configuration": {"legend": "L"},
            "children": {"content": [node]},
        }
    form: dict[str, JsonValue] = {"id": "root", "type": "form", "configuration": {}, "children": {"content": [node]}}
    return {"formId": "d", "form": form, "values": {"x": "a"}, "locale": "en"}


def _stack_used(runtime: WasmtimeGuestRuntime, job: GuestRun, work: Path) -> int:
    """Run `job` and return the bytes of the 64 KiB C stack it wrote to, read from the instance's memory after it."""
    app = work / "app"
    app.mkdir(parents=True)
    for name, data in job.app_files.items():
        (app / name).write_bytes(data)
    (work / "stdin").write_bytes(job.stdin)
    out = OutputSink(1 * MIB)
    io = GuestIo(app_dir=app, stdin_path=work / "stdin", stdout=out, stderr=OutputSink(KIB), argv=tuple(job.argv))
    instance = runtime.instantiate(io, job.budget)
    try:
        guard, memory, store = runtime._guard, instance._memory, instance._store
        assert guard is not None
        assert memory is not None
        before = memory.read(store, guard.floor, guard.top)
        instance.start()
        after = memory.read(store, guard.floor, guard.top)
        assert out.value(), "the run answered"
        return len(before) - next(at for at in range(len(before)) if before[at] != after[at])
    finally:
        instance.close()


def test_loading_the_compiled_sandbox_program_takes_no_more_stack_than_the_deepest_formulas(
    runtime: WasmtimeGuestRuntime, tmp_path: Path
) -> None:
    """The deepest formulas set the peak, and it is the same in both forms, well inside the guard's 61 KiB."""
    script = run_script(freeze_snippet()).encode()
    peaks: dict[bool, int] = {}
    for compiled in (False, True):
        code = service(runtime, compiled=compiled).code
        stdin = run_stdin("0" * 32, json.dumps(_deep_context()).encode())
        job = code.run(script, stdin, ProgramLimits().validation_budget())
        peaks[compiled] = _stack_used(runtime, job, tmp_path / str(compiled))
    assert peaks[True] == peaks[False]
    assert 32 * KIB < peaks[True] < 48 * KIB


def test_loading_the_compiled_pdf_program_stays_inside_the_stack(runtime: WasmtimeGuestRuntime, tmp_path: Path) -> None:
    kernel = PdfKernelService(runtime, pdf_program())
    kernel.compile()
    assert kernel.code.compiled
    request = b'{"abi":"1.0.0","op":"capabilities"}'
    job = kernel.code.run(PDF_RUN_SCRIPT.encode(), request, kernel.limits.pdf_budget())
    assert _stack_used(runtime, job, tmp_path) < 52 * KIB
