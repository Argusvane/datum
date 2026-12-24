"""A sandbox used in a process forked after its start: refused with what to do, at once, whatever lock a thread held.

The fork is made by a script in a fresh interpreter, never by the test process: pytest's process has threads of its own,
and on macOS its system frameworks do not survive a fork. The child only writes one line to a pipe and leaves by
`os._exit`.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(not hasattr(os, "fork"), reason="the platform has no fork")

SCRIPT = """
import json, os, select, signal, sys, threading, warnings
from pathlib import Path

from sandbox_fakes import FakeRuntime, context

from datum_sandbox import DatumSandbox, SandboxSettings
from datum_sandbox.protocol import ProgramUnavailableError
from datum_sandbox.wasi import EngineForkedError, GuestRun, RunBudget, RunHarness

warnings.simplefilter("ignore", DeprecationWarning)  # Python's own warning that a threaded process forks


def refusal(call):
    try:
        call()
    except (ProgramUnavailableError, EngineForkedError) as error:
        return [type(error).__name__, str(error)]
    return None


harness = RunHarness(object(), slots=1, work_dir=Path("."))


class Slotted(FakeRuntime):
    def stats(self):
        return harness.stats()


runtime = Slotted(pools=frozenset({"validation", "pdf"}))
sandbox = DatumSandbox(SandboxSettings.build(report=False), runtime=runtime, pdf=False)
sandbox.start()
held = sandbox.sandbox
sandbox._pdf_kernel = object()  # a composed kernel: this fake engine runs no PDF program
reads = (sandbox.stats()["slots"], sandbox.slot_limit(), sandbox.pdf_kernel is not None, sandbox.pdf_runnable)
job = GuestRun(app_files={}, argv=("qjs",), stdin=b"", budget=RunBudget(1.0, 1 << 20, 1024, 1024, 0.0))

# Another thread holds every lock at the fork: in the child nobody ever releases them.
locked, release = threading.Event(), threading.Event()


def hold():
    with sandbox._lock, sandbox._probe._lock, harness._lock:
        locked.set()
        release.wait()


holder = threading.Thread(target=hold)
holder.start()
locked.wait()


def in_the_child():
    status = sandbox.status()
    answer = {
        "up": status.is_up,
        "state": sandbox.state.value,
        "reason": status.reason,
        "recheck": sandbox.recheck().is_up,
        "sandbox": refusal(lambda: sandbox.sandbox),
        "held": refusal(lambda: held.validate(context("Ada"), real=False)),
        "start": refusal(sandbox.start),
        "harness": refusal(lambda: harness.run(job)),
        "runs": len(runtime.runs) - runs,
        "reads": [sandbox.stats(), sandbox.slot_limit(), sandbox.pdf_kernel, sandbox.pdf_runnable],
    }
    sandbox.stop()
    answer["closed"] = runtime.closed
    with DatumSandbox(SandboxSettings.build(report=False), runtime=FakeRuntime()) as own:
        answer["own"] = own.sandbox.validate(context("Ada"), real=False).outcome["errors"]
    return answer


runs = len(runtime.runs)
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
answered = select.select([reader], [], [], 30)[0]
if not answered:
    os.kill(child, signal.SIGKILL)
os.waitpid(child, 0)
release.set()
holder.join()
answer = json.loads(os.read(reader, 65536)) if answered else {"failed": "the child hangs"}
after = sandbox.sandbox.validate(context("Ada"), real=False)
answer["parent"] = sandbox.status().is_up and after.outcome["errors"] == []
answer["parent reads"] = reads
sandbox.stop()
print(json.dumps(answer))
"""

FORKED = (
    "The Datum sandbox was started before this process forked, so it cannot run here. Start a DatumSandbox in each"
    " worker process, and none in the process they are forked from."
)


def test_a_sandbox_started_before_a_fork_refuses_in_the_child_and_goes_on_in_the_parent() -> None:
    ran = subprocess.run(  # noqa: S603 - this interpreter, on the script above
        [sys.executable, "-c", SCRIPT],
        env={**os.environ, "PYTHONPATH": str(Path(__file__).parent)},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert ran.returncode == 0, ran.stderr
    answer = json.loads(ran.stdout)
    assert "failed" not in answer, answer
    assert (answer["up"], answer["state"], answer["reason"]) == (False, "down", FORKED)
    assert answer["recheck"] is False
    for refused in ("sandbox", "held", "start"):
        assert answer[refused] == ["SandboxForkedError", FORKED], refused
    assert answer["harness"][0] == "EngineForkedError"
    assert answer["runs"] == 0, "no run reaches the parent's engine"
    assert answer["reads"] == [{}, 0, None, False], "the counters and the PDF kernel are the parent's, and unread"
    assert answer["parent reads"] == [1, 1, True, True]
    assert answer["closed"] == 0, "a stop in the child leaves the parent's engine alone"
    assert answer["own"] == [], "on an engine a fork does not harm, a sandbox the child starts itself answers"
    assert answer["parent"] is True
