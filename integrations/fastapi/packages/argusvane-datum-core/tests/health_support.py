"""The started `Datum` the health tests read, shared with the throttle tests that read the same components."""

from typing import Any

from submissions_support import Repository, StubRuntime, plain_datum

from datum_core import Datum
from datum_sandbox.wasi import EngineInfo, HarnessStats

# The PDF capability is on by default and has a `pdf` component of its own (test_datum_pdf_wiring); these tests are
# about the engine and the stores, over runtimes that are not PDF capable or cannot run a program at all.
SUBMISSIONS_ON = {"web": {"api": {"endpoints": {"submissions": True}}}, "pdf": {"enabled": False}}


class CountingRuntime(StubRuntime):
    """A runtime that reports its slots the way the wasmtime engine does."""

    pools = frozenset({"validation", "pdf"})  # serves both pools, as the wasmtime engine does

    def __init__(self, stats: HarnessStats) -> None:
        self._stats = stats

    def stats(self) -> HarnessStats:
        return self._stats

    def engine_info(self) -> EngineInfo:
        return EngineInfo(id="counting", release="9.9", mode="jit", notes=("note one",))


def started_datum(runtime: StubRuntime | None = None, **seams: Any) -> Datum:
    given: dict[str, Any] = {"runtime": runtime} if runtime is not None else {}
    datum = plain_datum(SUBMISSIONS_ON, form_repository=Repository([]), **given, **seams)
    datum.start()
    return datum
