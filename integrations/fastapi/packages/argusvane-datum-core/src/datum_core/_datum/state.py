"""The lifecycle words a collaborator reads: the phase of a start and the health of a capability before one."""

from typing import Final, Literal

from datum_core.health import ComponentHealth

type Phase = Literal["new", "starting", "ready", "down", "failed", "stopped"]

LIFESPAN_NOT_RUN: Final = "lifespan not run"


def not_running(phase: Phase) -> ComponentHealth:
    """Return the health of a capability the current start did not build: why, in the phase's word."""
    return ComponentHealth.down(LIFESPAN_NOT_RUN if phase == "new" else phase)
