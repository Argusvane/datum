"""The checks a `Datum` start runs before it builds anything (step 2 of `datum_core.datum`'s start).

The builder's shared-store rule (`datum.E002`), per-process memory stores (`datum.W004`), the default handler and the
throttle of a deployment that serves submissions (`datum.W003`, `datum.W004`), the timestamp server's memory stores
(`datum.E001`, `datum.W009`), the PDF seal's key and timestamp sources, the memory the slots may take (`datum.W002`),
routers whose every switch is off (`datum.W001`), the process zone (`datum.W010`) and the routes that are on
(`datum.I001`).
"""

import os
from collections.abc import Iterator, Mapping
from typing import Protocol

from datum_core._datum.pdf import PdfOwner, pdf_checks
from datum_core._datum.tsa import TsaOwner, tsa_store_checks
from datum_core.checks import E002, I001, W001, default_handler_in_use, startup_memory_check
from datum_core.config import DatumConfig, process_zone
from datum_core.forms import DefinitionSnapshotStore, FormDefinitionRepository, TranslationCatalogStore
from datum_core.stores.memory import (
    MemoryDefinitionSnapshotStore,
    MemoryFormDefinitionRepository,
    MemoryTranslationCatalogStore,
)
from datum_core.throttle import LimitsThrottleBase
from datum_sandbox.checks import CheckLevel, DatumCheck
from datum_sandbox.protocol import ProgramLimits


class ChecksOwner(TsaOwner, PdfOwner, Protocol):
    """The seams of `Datum` the start checks read: the timestamp server's and the PDF capability's, and these."""

    @property
    def snapshot_store(self) -> DefinitionSnapshotStore: ...
    @property
    def translation_store(self) -> TranslationCatalogStore: ...
    @property
    def default_handler(self) -> bool: ...


def start_checks(
    owner: ChecksOwner,
    limits: ProgramLimits,
    *,
    given_repository: FormDefinitionRepository | None,
    routers: Mapping[str, Mapping[str, bool]],
) -> list[DatumCheck]:
    """Return every check of the start, in the order they are reported.

    `given_repository` is the form repository the application gave (`None` when the start loads the files) and
    `routers` the switches each built router reads (`Datum.register_router`).
    """
    config = owner.config
    found = [
        *_builder_store_checks(owner, given_repository),
        *_memory_store_checks(owner, given_repository),
        *_submission_checks(owner),
        *tsa_store_checks(owner),
        *pdf_checks(owner),
    ]
    memory = startup_memory_check(limits, expected_workers(config))
    if memory is not None:
        found.append(memory)
    found.extend(_router_checks(config, routers))
    zone = process_zone()
    if zone.check is not None and config.host.time_zone == zone.name:
        found.append(zone.check)
    found.append(_routes_on(config))
    return found


def expected_workers(config: DatumConfig) -> int:
    """`datum.workers_expected`, else `WEB_CONCURRENCY` as a hint, else 1."""
    if config.workers_expected is not None:
        return config.workers_expected
    hint = os.environ.get("WEB_CONCURRENCY", "").strip()
    return int(hint) if hint.isdecimal() and int(hint) > 0 else 1


def _memory_stores(
    owner: ChecksOwner,
) -> Iterator[tuple[str, MemoryDefinitionSnapshotStore | MemoryTranslationCatalogStore]]:
    for store in (owner.snapshot_store, owner.translation_store):
        if isinstance(store, MemoryDefinitionSnapshotStore | MemoryTranslationCatalogStore):
            yield store.health_name, store


def _memory_repository(given: FormDefinitionRepository | None) -> MemoryFormDefinitionRepository | None:
    """Return the in-memory form repository the application gave, else None (the file repository is read-only)."""
    return given if isinstance(given, MemoryFormDefinitionRepository) else None


def _forms_reachable(config: DatumConfig) -> bool:
    return config.enabled and (config.web.api.endpoints.definition or config.builder.enabled)


def _memory_store_checks(owner: ChecksOwner, given_repository: FormDefinitionRepository | None) -> list[DatumCheck]:
    config = owner.config
    if not _forms_reachable(config):
        return []
    found = [store.check() for _, store in _memory_stores(owner)]
    repository = _memory_repository(given_repository)
    if repository is not None and config.enabled and config.builder.enabled:
        found.append(repository.check())
    return found


def _submissions_reachable(config: DatumConfig) -> bool:
    endpoints = config.web.api.endpoints
    return config.enabled and any(
        getattr(endpoints, name) is True for name in ("submissions", "validate", "test", "inspect")
    )


def _submission_checks(owner: ChecksOwner) -> list[DatumCheck]:
    """`datum.W003` and the per-process `datum.W004` notices, for a deployment whose routes serve submissions."""
    if not _submissions_reachable(owner.config):
        return []
    found: list[DatumCheck] = []
    if owner.default_handler:
        found.append(default_handler_in_use())
    throttle = owner.throttle
    if isinstance(throttle, LimitsThrottleBase):
        found.extend(
            check
            for check in (throttle.storage_check(), throttle.check_key_salt(), throttle.check_w004())
            if check is not None
        )
    return found


def _builder_store_checks(owner: ChecksOwner, given_repository: FormDefinitionRepository | None) -> list[DatumCheck]:
    config = owner.config
    workers = expected_workers(config)
    memory = [name for name, _ in _memory_stores(owner)]
    if _memory_repository(given_repository) is not None:
        memory.insert(0, MemoryFormDefinitionRepository.health_name)
    if not (config.enabled and config.builder.enabled and workers > 1 and memory):
        return []
    return [
        DatumCheck(
            CheckLevel.ERROR,
            E002,
            f"the builder is on with in-memory stores ({', '.join(memory)}) and {workers} workers expected;"
            " a save on one worker is invisible on the others",
            "give Datum shared stores (a SQL engine or your own), or set datum.workers_expected to 1",
        )
    ]


def _router_checks(config: DatumConfig, routers: Mapping[str, Mapping[str, bool]]) -> list[DatumCheck]:
    found: list[DatumCheck] = []
    for capability, switches in sorted(routers.items()):
        if config.enabled and any(switches.values()):
            continue
        names = ["datum.enabled"] if not config.enabled else sorted(switches)
        found.append(
            DatumCheck(
                CheckLevel.WARNING,
                W001,
                f"the Datum router {capability} was included but every switch it reads is off, so it serves no route",
                f"set {' or '.join(names)} to true, or do not include the router",
            )
        )
    return found


def _routes_on(config: DatumConfig) -> DatumCheck:
    on: list[str] = []
    if config.enabled:
        endpoints = config.web.api.endpoints
        on = [name for name in type(endpoints).model_fields if getattr(endpoints, name) is True]
        if config.web.assets.enabled:
            on.append("assets")
    listing = ", ".join(on) if on else "none (set datum.web.api.endpoints.* or datum.web.assets.enabled)"
    return DatumCheck(CheckLevel.INFO, I001, f"Datum routes on: {listing}")
