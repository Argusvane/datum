"""What a `Datum` reports of its stores and capabilities: their health components and `info()`'s `capabilities`.

The runtime's own component and the engine fields of `info()` stay with the lifecycle in `datum_core.datum`; the
timestamp server's and the PDF capability's words come from their modules.
"""

from collections.abc import Sequence
from typing import Protocol

from datum_core._datum.pdf import PdfOwner, pdf_timestamp_word
from datum_core._datum.running import Running
from datum_core._datum.tsa import TsaOwner, tsa_info
from datum_core.builder import BuilderSaveCustomizer, BuilderSaveValidator
from datum_core.forms import (
    DataSourceProvider,
    DefinitionCustomizer,
    DefinitionSnapshotStore,
    FileFormDefinitionRepository,
    FormDefinitionRepository,
)
from datum_core.health import ComponentHealth
from datum_core.stores.memory import (
    MemoryDefinitionSnapshotStore,
    MemoryFormDefinitionRepository,
    MemoryTranslationCatalogStore,
)
from datum_core.throttle import LimitsThrottleBase


class InfoOwner(TsaOwner, PdfOwner, Protocol):
    """The seams of `Datum` `info()`'s capabilities read: the timestamp server's and the PDF capability's, and these."""

    @property
    def snapshot_store(self) -> DefinitionSnapshotStore: ...
    @property
    def data_sources(self) -> Sequence[DataSourceProvider]: ...
    @property
    def definition_customizers(self) -> Sequence[DefinitionCustomizer]: ...
    @property
    def builder_save_customizers(self) -> Sequence[BuilderSaveCustomizer]: ...
    @property
    def builder_save_validators(self) -> Sequence[BuilderSaveValidator]: ...
    @property
    def form_repository(self) -> FormDefinitionRepository | None: ...


def capabilities(owner: InfoOwner, running: Running | None) -> dict[str, object]:
    """Return `info()`'s `capabilities`: the stores, the hooks counted, the switches and the timestamp sources.

    `running` is what the owner's running start built (`None` before a start or while stopped).
    """
    config = owner.config
    return {
        "forms": {
            "snapshots": _store_kind(owner.snapshot_store),
            "translations": _store_kind(owner.translation_store),
            "dataSources": len(owner.data_sources),
            "definitionCustomizers": len(owner.definition_customizers),
        },
        "builder": {
            "enabled": config.enabled and config.builder.enabled,
            "repository": _repository_kind(owner.form_repository),
            "customizers": len(owner.builder_save_customizers),
            "validators": len(owner.builder_save_validators),
        },
        "assets": {"enabled": config.enabled and config.web.assets.enabled},
        "throttle": _throttle_kind(owner.throttle),
        "throttleDegraded": _throttle_degraded(owner.throttle),
        "tsa": tsa_info(owner),
        "timestamp": pdf_timestamp_word(owner, running),
    }


def forms_health(repository: FormDefinitionRepository | None) -> ComponentHealth:
    """Report the form repository (`stores.forms`): a memory one's details, else which kind it is."""
    if isinstance(repository, MemoryFormDefinitionRepository):
        return ComponentHealth.up(**repository.details())
    return ComponentHealth.up(store=_repository_kind(repository))


def store_health(store: object) -> ComponentHealth:
    """Report a snapshot or translation store: a memory one's details, else `custom`."""
    if isinstance(store, MemoryDefinitionSnapshotStore | MemoryTranslationCatalogStore):
        return ComponentHealth.up(**store.details())
    return ComponentHealth.up(store="custom")


def throttle_health(throttle: object) -> ComponentHealth:
    """Report the throttle: the limits throttle's details, else `custom`."""
    if isinstance(throttle, LimitsThrottleBase):
        return ComponentHealth.up(**throttle.details())
    return ComponentHealth.up(store="custom")


def _repository_kind(repository: object) -> str:
    """Name the form repository as `info()` does: `memory`, `files` (Datum's own, the default) or `custom`."""
    if repository is None or isinstance(repository, FileFormDefinitionRepository):
        return "files"
    return "memory" if isinstance(repository, MemoryFormDefinitionRepository) else "custom"


def _throttle_kind(throttle: object) -> str:
    """Name the throttle's counter store as `info()` does: `memory`, the limits scheme (`redis`...) or `custom`."""
    if isinstance(throttle, LimitsThrottleBase):
        return str(throttle.details().get("store", "custom"))
    return "custom"


def _throttle_degraded(throttle: object) -> bool:
    """Whether the throttle's counter storage failed on its last call (it fails open; the status stays up)."""
    return isinstance(throttle, LimitsThrottleBase) and throttle.details().get("degraded") is True


def _store_kind(store: object) -> str:
    return "memory" if isinstance(store, MemoryDefinitionSnapshotStore | MemoryTranslationCatalogStore) else "custom"
