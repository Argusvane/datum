"""The timestamp server of a `Datum`: its start checks, the authority one start builds, its health and `info` words.

Everything here runs only while `datum.tsa.enabled`. The authority's modules are imported when a start builds it, not
at the top of the module: `argusvane-datum-core[timestamp]` brings asn1crypto and cryptography, and a deployment
without the server never imports either.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final, Protocol

from datum_core._datum.state import Phase, not_running
from datum_core.checks import trust_store_acknowledged, trust_store_refused
from datum_core.config import DatumConfig
from datum_core.events import EventDispatcher
from datum_core.health import ComponentHealth
from datum_core.hooks import Awaiter
from datum_core.stores.memory import InMemoryTsaFlood, MemoryTsaLog, MemoryTsaSerialAllocator
from datum_core.stores.tsa import SettingsTsaClientStore, TsaClientStore, TsaLog, TsaSerialAllocator
from datum_core.timestamp.protocols import (
    TimestampRequestCustomizer,
    TimestampRequestHook,
    TsaKeyMaterial,
    TsaTimeSource,
)
from datum_sandbox.checks import DatumCheck, DatumConfigurationError

if TYPE_CHECKING:
    from datum_core.http.timestamp import TimestampGate
    from datum_core.timestamp.authority import TimestampAuthority

TSA: Final = "datum.tsa"
_EXTRA_MODULES: Final = ("asn1crypto", "cryptography")
_FLAG: Final = "datum.tsa.allow_memory_stores"
_SERIALS_CONSEQUENCE: Final = (
    "serials are seeded from the clock and unique only within this process, so a second instance, a restart after the"
    " clock was set back or more than 1000 tokens a millisecond could repeat one (RFC 3161 section 2.4.2)."
)
_LOG_CONSEQUENCE: Final = (
    "it keeps only the last 1000 tokens of this process, so a restart loses the record of what was issued and a second"
    " instance keeps a record of its own."
)


class TsaOwner(Protocol):
    """The seams of `Datum` the timestamp server reads, at each call (the owner's attributes are not copied)."""

    @property
    def config(self) -> DatumConfig: ...
    @property
    def now(self) -> Callable[[], datetime]: ...
    @property
    def timestamp_request_customizers(self) -> tuple[TimestampRequestHook | TimestampRequestCustomizer, ...]: ...
    @property
    def tsa_time_source(self) -> TsaTimeSource | None: ...
    @property
    def tsa_key_material(self) -> TsaKeyMaterial | None: ...
    @property
    def tsa_serial_allocator(self) -> TsaSerialAllocator: ...
    @property
    def tsa_log(self) -> TsaLog: ...
    @property
    def tsa_client_store(self) -> TsaClientStore | None: ...


@dataclass(slots=True)
class Timestamps:
    """The timestamp server one start built: the authority, the flood counters and client store the gate reads."""

    authority: "TimestampAuthority"
    flood: InMemoryTsaFlood
    clients: TsaClientStore
    gate: "TimestampGate | None" = None


def tsa_on(config: DatumConfig) -> bool:
    """Whether the timestamp server is on (`datum.enabled` and `datum.tsa.enabled`)."""
    return config.enabled and config.tsa.enabled


def build_timestamps(owner: TsaOwner, events: EventDispatcher, awaiter: Awaiter | None) -> Timestamps | None:
    """Build the authority from the seams and the settings, once per start; `None` while the server is off.

    The authority is imported here, not at the top of the module: `argusvane-datum-core[timestamp]` brings
    asn1crypto and cryptography, and a deployment without the server never imports either. Its events go to the
    start's scoped dispatcher, which `stop()` closes: after that no serial is allocated and nothing is signed.
    """
    if not tsa_on(owner.config):
        return None
    tsa = owner.config.tsa
    try:
        from datum_core.timestamp.authority import TimestampAuthority  # noqa: PLC0415 - needs the extra
        from datum_core.timestamp.certificate import read_retired_certificates  # noqa: PLC0415
        from datum_core.timestamp.query import policy_problem  # noqa: PLC0415
    except ModuleNotFoundError as error:
        if (error.name or "").partition(".")[0] not in _EXTRA_MODULES:
            raise
        missing = (error.name or "").partition(".")[0]
        raise DatumConfigurationError(
            f"{TSA} is enabled but the timestamp extra is not installed ({missing} is missing)",
            hint="install argusvane-datum-core[timestamp], or set datum.tsa.enabled to false",
        ) from error
    if tsa.policy is None:
        raise DatumConfigurationError(
            f"{TSA}.policy is not set; the timestamp server issues under one policy OID",
            hint="set datum.tsa.policy to an OID your organisation owns",
        )
    for setting, policy in (
        (f"{TSA}.policy", tsa.policy),
        *((f"{TSA}.accepted_policies", accepted) for accepted in tsa.accepted_policies),
    ):
        problem = policy_problem(policy)
        if problem is not None:
            raise DatumConfigurationError(f"{setting} is refused: {problem}", hint=f"fix {setting}")
    key = owner.tsa_key_material if owner.tsa_key_material is not None else _signing_key(owner)
    try:
        authority = TimestampAuthority(
            key,
            owner.tsa_serial_allocator,
            policy=tsa.policy,
            accepted_policies=tsa.accepted_policies,
            accuracy=tsa.accuracy.total_seconds(),
            time_source=owner.tsa_time_source,
            now=owner.now,
            customizers=owner.timestamp_request_customizers,
            log=owner.tsa_log,
            events=events,
            awaiter=awaiter,
            retired_certificates=read_retired_certificates(tsa.retired_certificates),
        )
    except ValueError as error:
        if isinstance(error, DatumConfigurationError):
            raise
        raise DatumConfigurationError(f"{TSA} cannot be set up: {error}", hint=f"fix {TSA}") from error
    return Timestamps(authority, InMemoryTsaFlood(), _clients(owner))


def _signing_key(owner: TsaOwner) -> TsaKeyMaterial:
    """Read the key `datum.tsa.signer` names (once), or make the throwaway one `self_signed` asks for."""
    from datum_core.timestamp.certificate import SelfSignedTsaCertificate  # noqa: PLC0415 - needs the extra
    from datum_core.timestamp.keys import KeyFileTsaKeyMaterial  # noqa: PLC0415

    signer = owner.config.tsa.signer
    if not signer.self_signed:
        return KeyFileTsaKeyMaterial.from_settings(signer)
    if signer.pkcs12_file or signer.key_file or signer.cert_file:
        raise DatumConfigurationError(
            f"{TSA}.signer.self_signed is true and a key file is named as well",
            hint="name a key (pkcs12_file, or key_file and cert_file) or set self_signed, not both",
        )
    return SelfSignedTsaCertificate.generate(owner.now())


def _clients(owner: TsaOwner) -> TsaClientStore:
    tsa = owner.config.tsa
    if owner.tsa_client_store is not None:
        return owner.tsa_client_store
    if tsa.client_store.value == "sql" and tsa.access.value == "clients":
        raise DatumConfigurationError(
            f"{TSA}.client_store is sql but Datum was given no tsa_client_store",
            hint="pass tsa_client_store=..., or set datum.tsa.client_store to settings",
        )
    return SettingsTsaClientStore.from_settings(tsa)


def _memory_stores(owner: TsaOwner) -> list[tuple[str, str, str, str]]:
    """Name the TSA trust-state stores kept in memory: the store, its `Datum` option and protocol, the consequence."""
    stores: list[tuple[str, str, str, str]] = []
    if isinstance(owner.tsa_serial_allocator, MemoryTsaSerialAllocator):
        stores.append(("its serial allocator", "tsa_serial_allocator", "TsaSerialAllocator", _SERIALS_CONSEQUENCE))
    if isinstance(owner.tsa_log, MemoryTsaLog):
        stores.append(("its issue log", "tsa_log", "TsaLog", _LOG_CONSEQUENCE))
    return stores


def tsa_store_checks(owner: TsaOwner) -> list[DatumCheck]:
    """`datum.E001` for each TSA store in memory, or `datum.W009` for each once the flag acknowledges it."""
    if not tsa_on(owner.config):
        return []
    acknowledged = owner.config.tsa.allow_memory_stores
    found: list[DatumCheck] = []
    for store, option, protocol, consequence in _memory_stores(owner):
        if acknowledged:
            found.append(trust_store_acknowledged(TSA, store=store, flag=_FLAG))
        else:
            found.append(
                trust_store_refused(
                    TSA,
                    store=store,
                    option=option,
                    consequence=consequence,
                    protocol=protocol,
                    flag=_FLAG,
                )
            )
    return found


def tsa_health(owner: TsaOwner, timestamps: Timestamps | None, phase: Phase) -> ComponentHealth:
    """Report the timestamp server: how its serials are kept, whether the time can be vouched for, the flood.

    Down only for the time source (`time: unavailable (<reason>)`); never a path, a password or a key id. It
    reports the outcome of the authority's LAST time read (`not read yet` before the first token) and never calls
    the time source: `health()` runs on the event loop, where an async source cannot be awaited and a slow one
    would block every request. The reason is the source's own words, which carry no host or address; a source
    that raises reads as "the time source failed" and its message goes to the `datum.tsa` log. It never fails
    `readyz`. `timestamps` is what the running start built (`None` before a start or while stopped).
    """
    if timestamps is None:
        return not_running(phase)
    details: dict[str, object] = {"serials": tsa_serials_word(owner), "flood": "memory (per process)"}
    authority = timestamps.authority
    if not authority.time_read:
        return ComponentHealth.up(time="not read yet", **details)
    reason = authority.last_time_problem
    if reason is None:
        return ComponentHealth.up(time="available", **details)
    return ComponentHealth.down(f"time: unavailable ({reason})", time=f"unavailable ({reason})", **details)


def tsa_serials_word(owner: TsaOwner) -> str:
    """How the trust-state stores are kept: `memory`, `custom`, or each store named when the pair is mixed.

    A memory store reads `memory`, and `memory (acknowledged)` once `datum.tsa.allow_memory_stores` is set. Two
    memory stores or two supplied ones read as one word; a mixed pair names each, for example
    `allocator: custom, log: memory (acknowledged)`. Health and `info` share this helper.
    """
    memory = "memory (acknowledged)" if owner.config.tsa.allow_memory_stores else "memory"
    allocator = memory if isinstance(owner.tsa_serial_allocator, MemoryTsaSerialAllocator) else "custom"
    log = memory if isinstance(owner.tsa_log, MemoryTsaLog) else "custom"
    if allocator == log:
        return allocator
    return f"allocator: {allocator}, log: {log}"


def tsa_info(owner: TsaOwner) -> dict[str, object]:
    """Return the `tsa` entry of `info()`'s capabilities."""
    if not tsa_on(owner.config):
        return {"enabled": False}
    return {
        "enabled": True,
        "access": owner.config.tsa.access.value,
        "customizers": len(owner.timestamp_request_customizers),
        "serials": tsa_serials_word(owner),
    }
