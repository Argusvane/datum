"""The engine in a process forked after its start: a run is refused in words, not made with no clock to stop it, and so
is a second engine, whose compile would never end there.

The fork is made by a script in a fresh interpreter, never by the test process (pytest's has threads of its own). The
child writes one line to a pipe and leaves by `os._exit`.
"""

import json
import os
import subprocess
import sys

import pytest

pytestmark = [
    pytest.mark.runtime,
    pytest.mark.skipif(not hasattr(os, "fork"), reason="the platform has no fork"),
]

SCRIPT = """
import json, os, select, signal, sys, warnings

from datum_sandbox import DatumSandbox, SandboxSettings
from datum_sandbox.protocol import ProgramUnavailableError
from datum_sandbox.wasi import EngineForkedError, GuestRun, RunBudget

warnings.simplefilter("ignore", DeprecationWarning)  # Python's own warning that a threaded process forks

SETTINGS = SandboxSettings.build(report=False, warm_up_runs=1)


def refusal(call):
    try:
        call()
    except (ProgramUnavailableError, EngineForkedError) as error:
        return type(error).__name__
    return None


sandbox = DatumSandbox(SETTINGS, pdf=False)
sandbox.start()
held, engine = sandbox.sandbox, sandbox.runtime
job = GuestRun(
    app_files={"run.js": b"print(1)"},
    argv=("qjs", "--std", "/app/run.js"),
    stdin=b"",
    budget=RunBudget(5.0, 32 << 20, pool="validation"),
)


def in_the_child():
    answer = {
        "up": sandbox.status().is_up,
        "held": refusal(held.smoke) or held.smoke().message,
        "engine": refusal(lambda: engine.run(job)),
        "own": refusal(DatumSandbox(SETTINGS, pdf=False).start),
        "adopted": refusal(DatumSandbox(SETTINGS, runtime=engine, pdf=False).start),
    }
    return answer


reader, writer = os.pipe()
child = os.fork()
if child == 0:
    try:
        os.write(writer, json.dumps(in_the_child()).encode())
    except BaseException as error:
        os.write(writer, json.dumps({"failed": repr(error)}).encode())
    finally:
        os._exit(0)
os.close(writer)
answered = select.select([reader], [], [], 60)[0]
if not answered:
    os.kill(child, signal.SIGKILL)
status = os.waitpid(child, 0)[1]
text = os.read(reader, 65536) if answered else b""
answer = json.loads(text) if text else {"failed": f"the child ended with wait status {status} and no answer"}
answer["parent"] = sandbox.sandbox.smoke().ok
sandbox.stop()
print(json.dumps(answer))
"""


def test_a_run_in_a_forked_child_is_refused_and_the_parent_goes_on() -> None:
    ran = subprocess.run(  # noqa: S603 - this interpreter, on the script above
        [sys.executable, "-c", SCRIPT], capture_output=True, text=True, timeout=110, check=False
    )
    assert ran.returncode == 0, ran.stderr
    answer = json.loads(ran.stdout)
    assert "failed" not in answer, answer
    assert answer["up"] is False
    assert "started before this process forked" in answer["held"]
    assert answer["engine"] == "EngineForkedError"
    assert answer["own"] == "SandboxForkedError", "a second engine, which would never finish its compile"
    assert answer["adopted"] == "SandboxForkedError", "a sandbox started in the child on the parent's engine"
    assert answer["parent"] is True


WORKERS = """
import os

import datum_sandbox_wasmtime._runtime  # what a preloading server has imported before it forks
from datum_sandbox import DatumSandbox, SandboxSettings

child = os.fork()
if child == 0:
    code = 1
    try:
        with DatumSandbox(SandboxSettings.build(report=False, warm_up_runs=1), pdf=False) as sandbox:
            code = 0 if sandbox.sandbox.smoke().ok else 2
    finally:
        os._exit(code)
print(os.waitstatus_to_exitcode(os.waitpid(child, 0)[1]))
"""


def test_a_worker_forked_before_any_start_runs_a_sandbox_of_its_own() -> None:
    ran = subprocess.run(  # noqa: S603 - this interpreter, on the script above
        [sys.executable, "-c", WORKERS], capture_output=True, text=True, timeout=110, check=False
    )
    assert (ran.returncode, ran.stdout.strip()) == (0, "0"), ran.stderr
