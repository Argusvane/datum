"""Slab canary: 16 threads x 200 Store + WasiConfig cycles with custom outputs, no corruption, no crosstalk.

What it guards. wasmtime-py keeps the Python callbacks of a `WasiConfig`'s custom stdout and stderr in a process-wide
table, and wasmtime frees the entries on its own tokio threads, outside any Python lock, so a lock around output set-up
and disposal cannot protect it: the table itself must be thread safe. The required wasmtime ships such a table (upstream
PR #344), a `handles` mapping.

The stress test's deciding audit is behavioural: an exception in a run, a callback that received bytes that are not its
own token (a duplicate handle shows up as that), a short or long total, an unraisable exception, a thread that died with
an exception, anything the binding printed on the process's streams, and a thread left behind; a table left corrupt is
caught by a second round of sequential runs after the threads are gone. A direct audit then checks that every handle the
runs took was given back. This test is the one place allowed to read a private module of the binding
(`wasmtime._wasi.CUSTOM_OUTPUTS`), and a table of another shape fails it, so a new release cannot skip the audit
silently. Product code never reads it.
"""

import gc
import importlib
import sys
import threading
import time
from collections.abc import Sized
from dataclasses import dataclass, field
from importlib import metadata
from typing import Final

import pytest
import wasmtime
from guests import Clock, epoch_engine

pytestmark = pytest.mark.runtime

THREADS: Final = 16
CYCLES: Final = 200
WRITES: Final = 4
VERSION: Final = metadata.version("wasmtime")


def _live_handles() -> int:
    """Return how many handles the binding's private table of custom-output callbacks holds; any other shape fails."""
    table: object = getattr(importlib.import_module("wasmtime._wasi"), "CUSTOM_OUTPUTS", None)
    handles = getattr(table, "handles", None)
    assert isinstance(handles, Sized), f"wasmtime {VERSION} keeps no `handles` mapping of custom outputs to audit"
    return len(handles)


WAT_TEMPLATE: Final = """
(module
 (import "wasi_snapshot_preview1" "args_sizes_get" (func $asg (param i32 i32) (result i32)))
 (import "wasi_snapshot_preview1" "args_get" (func $ag (param i32 i32) (result i32)))
 (import "wasi_snapshot_preview1" "fd_write" (func $fw (param i32 i32 i32 i32) (result i32)))
 (memory (export "memory") 1)
 (func (export "_start") (local $i i32)
   (drop (call $asg (i32.const 0) (i32.const 4)))
   (drop (call $ag (i32.const 16) (i32.const 256)))
   (i32.store (i32.const 8) (i32.const 256))
   (i32.store (i32.const 12) (i32.load (i32.const 4)))
   (block $done (loop $l
     (br_if $done (i32.ge_u (local.get $i) (i32.const WRITES)))
     (drop (call $fw (i32.const 1) (i32.const 8) (i32.const 1) (i32.const 1024)))
     (drop (call $fw (i32.const 2) (i32.const 8) (i32.const 1) (i32.const 1024)))
     (local.set $i (i32.add (local.get $i) (i32.const 1)))
     (br $l)))))
"""
WAT: Final = WAT_TEMPLATE.replace("WRITES", str(WRITES))
"""A guest that writes its argv token (`g\\0<token>\\0`) four times to stdout and to stderr."""


def _cycle(engine: wasmtime.Engine, module: wasmtime.Module, linker: wasmtime.Linker, token: str) -> tuple[bool, bool]:
    """Run one Store + WasiConfig cycle; return whether its stdout and its stderr were exactly its own bytes."""
    want = (b"g\0" + token.encode() + b"\0") * WRITES
    out: list[bytes] = []
    err: list[bytes] = []
    store = wasmtime.Store(engine)
    try:
        store.set_limits(memory_size=64 << 20, instances=1, memories=1, tables=1)
        store.set_epoch_deadline(400)
        wasi = wasmtime.WasiConfig()
        wasi.argv = ["g", token]
        wasi.stdout_custom = out.append
        wasi.stderr_custom = err.append
        store.set_wasi(wasi)
        instance = linker.instantiate(store, module)
        start = instance.exports(store)["_start"]
        assert isinstance(start, wasmtime.Func)
        start(store)
    finally:
        store.close()
    return b"".join(out) == want, b"".join(err) == want


@dataclass
class Audit:
    """What the 16 threads saw: every way a corrupt output table shows up."""

    raised: list[str] = field(default_factory=list[str])
    wrong: list[str] = field(default_factory=list[str])
    crashed: list[str] = field(default_factory=list[str])
    unraisable: list[str] = field(default_factory=list[str])
    guard: threading.Lock = field(default_factory=threading.Lock)

    def note(self, kind: list[str], text: str) -> None:
        with self.guard:
            kind.append(text[:200])


def _hammer(engine: wasmtime.Engine, module: wasmtime.Module, linker: wasmtime.Linker) -> Audit:
    """Run `THREADS` workers of `CYCLES` cycles at a 1 microsecond switch interval and return what they saw."""
    audit = Audit()
    barrier = threading.Barrier(THREADS)

    def worker(index: int) -> None:
        barrier.wait()
        for cycle in range(CYCLES):
            token = f"T{index:02d}C{cycle:03d}"
            try:
                good_out, good_err = _cycle(engine, module, linker, token)
            except BaseException as error:
                audit.note(audit.raised, f"{token}: {type(error).__name__}: {error}")
                continue
            if not (good_out and good_err):
                audit.note(audit.wrong, token)

    old_interval = sys.getswitchinterval()
    old_thread_hook, old_unraisable_hook = threading.excepthook, sys.unraisablehook
    threading.excepthook = lambda args: audit.note(audit.crashed, repr(args.exc_value))
    sys.unraisablehook = lambda args: audit.note(audit.unraisable, repr(args.exc_value))
    sys.setswitchinterval(1e-6)
    try:
        threads = [threading.Thread(target=worker, args=(i,), name=f"canary-{i}") for i in range(THREADS)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    finally:
        sys.setswitchinterval(old_interval)
        threading.excepthook, sys.unraisablehook = old_thread_hook, old_unraisable_hook
    return audit


def test_a_table_without_a_handles_mapping_fails_the_audit(monkeypatch: pytest.MonkeyPatch) -> None:
    """The audit is required: a table of another shape, or none, is a failure and never a skipped check."""

    class OtherShape:
        def __init__(self) -> None:
            self.list: list[object] = []
            self.next = 0

    wasi = importlib.import_module("wasmtime._wasi")
    monkeypatch.setattr(wasi, "CUSTOM_OUTPUTS", OtherShape())
    with pytest.raises(AssertionError, match="no `handles` mapping"):
        _live_handles()
    monkeypatch.delattr(wasi, "CUSTOM_OUTPUTS")
    with pytest.raises(AssertionError, match="no `handles` mapping"):
        _live_handles()


def test_sixteen_threads_cycle_stores_with_custom_outputs_without_corruption(
    capfd: pytest.CaptureFixture[str],
) -> None:
    engine = epoch_engine()
    module = wasmtime.Module(engine, WAT)
    linker = wasmtime.Linker(engine)
    linker.define_wasi()
    gc.collect()
    handles_before = _live_handles()
    before = threading.active_count()
    clock = Clock(engine)
    try:
        audit = _hammer(engine, module, linker)
        gc.collect()
        # Sequential rounds after the threads are gone: a table left corrupt shows here as an exception or crosstalk.
        after_wrong = [t for t in (f"S{n:03d}" for n in range(64)) if _cycle(engine, module, linker, t) != (True, True)]
    finally:
        clock.close()
    gc.collect()
    time.sleep(0.05)  # let wasmtime's own threads drop their last entries

    assert audit.raised == [], f"{len(audit.raised)} of {THREADS * CYCLES} runs raised, first: {audit.raised[:3]}"
    assert audit.wrong == [], f"{len(audit.wrong)} runs received bytes that were not their own: {audit.wrong[:5]}"
    assert audit.crashed == []
    assert audit.unraisable == []
    assert after_wrong == [], "a corrupt output table shows in the runs that follow"
    seen = capfd.readouterr()
    assert (seen.out, seen.err) == ("", ""), "the binding printed a failed custom output on the process's streams"
    assert threading.active_count() <= before, "threads left behind"
    # wasmtime gives entries back on its own threads, so allow a settle.
    deadline = time.monotonic() + 2.0
    while _live_handles() > handles_before and time.monotonic() < deadline:
        gc.collect()
        time.sleep(0.01)
    assert _live_handles() == handles_before, "every handle the runs took was given back"
