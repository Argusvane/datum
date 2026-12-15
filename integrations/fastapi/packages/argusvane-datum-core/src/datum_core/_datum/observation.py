"""Datum's observation of the runs: the innermost sandbox layer, the PDF kernel's, and the interrupted-run event."""

import time
from collections.abc import Callable, Mapping, Sequence
from typing import Final

from datum_core.events import EventDispatcher, InterruptReason, SandboxRunInterruptedEvent
from datum_core.observe import ObservedPdfKernel, run_observed
from datum_sandbox.json import JsonValue
from datum_sandbox.protocol import (
    PdfKernel,
    Program,
    ProgramKind,
    RuleModule,
    Sandbox,
    SandboxError,
    SandboxFailure,
    SandboxResult,
    Smoke,
)

_INTERRUPTS: Final[Mapping[SandboxFailure, InterruptReason]] = {
    SandboxFailure.BUDGET: "budget",
    SandboxFailure.MEMORY: "memory",
    SandboxFailure.TRAP: "trap",
    SandboxFailure.OUTPUT_CAP: "output-cap",
    SandboxFailure.INTERRUPTED: "interrupted",
}


class ObservedSandbox:
    """Datum's observation, the innermost sandbox layer: a span and the instruments around every call, and the event.

    A call's span is `datum.sandbox.run` and its metrics are recorded here, not in the routes, so a queue consumer or a
    batch that calls the service gets them too (`datum_core.observe`). A stopped run publishes its event.
    """

    def __init__(self, inner: Sandbox, events: EventDispatcher, engine_mode: Callable[[], str]) -> None:
        self._inner = inner
        self._events = events
        self._engine_mode = engine_mode

    @property
    def program(self) -> Program:
        return self._inner.program

    def validate(
        self, context: Mapping[str, JsonValue], rules: Sequence[RuleModule] = (), *, real: bool
    ) -> SandboxResult:
        return self._watched("validate", lambda: self._inner.validate(context, rules, real=real), ran=_elapsed)

    def inspect(
        self,
        op: str,
        definition: Mapping[str, JsonValue],
        *,
        formula_errors: str | None = None,
        extra: Mapping[str, JsonValue] | None = None,
        rules: Sequence[RuleModule] = (),
    ) -> dict[str, JsonValue]:
        return self._watched(
            "inspect",
            lambda: self._inner.inspect(op, definition, formula_errors=formula_errors, extra=extra, rules=rules),
        )

    def check(
        self, definition: Mapping[str, JsonValue], types: Sequence[str], rules: Sequence[RuleModule] = ()
    ) -> dict[str, JsonValue]:
        return self._watched("check", lambda: self._inner.check(definition, types, rules))

    def public_copy(self, definition: Mapping[str, JsonValue]) -> dict[str, JsonValue]:
        return self._watched("public", lambda: self._inner.public_copy(definition))

    def smoke(self) -> Smoke:
        return self._watched("smoke", self._inner.smoke, ran=_elapsed)

    def prove_abi(self) -> None:
        self._watched("abi", self._inner.prove_abi)

    def _watched[T](
        self, op: str, call: Callable[[], T], *, ran: Callable[[T], float | None] = lambda _result: None
    ) -> T:
        began = time.perf_counter()
        try:
            return run_observed(op, self._engine_mode(), call, ran=ran)
        except SandboxError as error:
            reason = _INTERRUPTS.get(error.reason)
            if reason is not None:
                self._events.publish(
                    SandboxRunInterruptedEvent(
                        program=ProgramKind.SANDBOX.value, reason=reason, elapsed=time.perf_counter() - began
                    )
                )
            raise


def observe_pdf(kernel: PdfKernel, events: EventDispatcher, engine_mode: Callable[[], str]) -> PdfKernel:
    """Wrap the PDF kernel in Datum's observation; a stopped run publishes `SandboxRunInterruptedEvent` on `events`."""

    def interrupted(error: SandboxError, elapsed: float) -> None:
        reason = _INTERRUPTS.get(error.reason)
        if reason is not None:
            events.publish(SandboxRunInterruptedEvent(program=ProgramKind.PDF.value, reason=reason, elapsed=elapsed))

    return ObservedPdfKernel(kernel, engine_mode, interrupted)


def _elapsed(result: SandboxResult | Smoke) -> float:
    return result.elapsed
