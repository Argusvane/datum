"""The PDF capability of a `Datum`: its start checks, the seal and service one start builds, its health and words.

The PDF modules are imported only while the capability is on: `argusvane-datum-core[pdf]` brings cryptography, and a
deployment with the capability off never imports it (`datum_core.pdf` itself imports no submodule).
"""

import importlib.util
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final, Protocol, cast

from datum_core._datum.running import Running
from datum_core._datum.state import Phase, not_running
from datum_core._datum.tsa import Timestamps, tsa_on
from datum_core.bindings import HostBindings
from datum_core.checks import (
    pdf_seal_without_key,
    pdf_timestamp_without_source,
    pdf_tsa_client_unused,
    pdf_tsa_policy_unused,
)
from datum_core.config import DatumConfig
from datum_core.events import EventDispatcher
from datum_core.forms import DataSourceService, FormDefinitionRepository, TranslationCatalogStore
from datum_core.health import ComponentHealth
from datum_core.hooks import Awaiter
from datum_core.observe import observed_repository
from datum_core.submissions import SubmissionService
from datum_core.throttle import AsyncSubmissionThrottle, SubmissionThrottle
from datum_core.timestamp.protocols import Timestamper, TsaTransport
from datum_sandbox.checks import DatumCheck, DatumConfigurationError
from datum_sandbox.protocol import PdfKernel, ProgramLimits
from datum_sandbox.runtime import DatumSandbox, SandboxSettings
from datum_sandbox.wasi import EngineInfo

if TYPE_CHECKING:
    from datum_core.pdf.protocols import PdfRequestCustomizer, PdfResultValidator, PdfSigner
    from datum_core.pdf.seal import PdfSeal, TimestampSource
    from datum_core.pdf.service import PdfService
    from datum_core.pdf.trust import PdfTrustPolicy

PDF: Final = "datum.pdf"
_EXTRA_MODULES: Final = ("asn1crypto", "cryptography")


class PdfOwner(Protocol):
    """The seams of `Datum` the PDF capability reads, at each call (the owner's attributes are not copied)."""

    @property
    def config(self) -> DatumConfig: ...
    @property
    def now(self) -> Callable[[], datetime]: ...
    @property
    def limits(self) -> ProgramLimits: ...
    @property
    def sandbox_settings(self) -> SandboxSettings: ...
    @property
    def throttle(self) -> SubmissionThrottle | AsyncSubmissionThrottle: ...
    @property
    def translation_store(self) -> TranslationCatalogStore: ...
    @property
    def tsa_transport(self) -> TsaTransport | None: ...
    @property
    def pdf_signer(self) -> "PdfSigner | None": ...
    @property
    def timestamper(self) -> Timestamper | None: ...
    @property
    def pdf_trust_policy(self) -> "PdfTrustPolicy | None": ...
    @property
    def pdf_request_customizers(self) -> "Sequence[PdfRequestCustomizer]": ...
    @property
    def pdf_result_validators(self) -> "Sequence[PdfResultValidator]": ...
    @property
    def sandbox_runtime(self) -> DatumSandbox | None: ...


@dataclass(frozen=True, slots=True)
class PdfParts:
    """What the PDF service needs that is read or chosen before the other services: the seal, the policy, the chain."""

    seal: "PdfSeal"
    policy: "PdfTrustPolicy"
    known: tuple[bytes, ...]


def pdf_on(config: DatumConfig) -> bool:
    """Whether the PDF capability is on (`datum.enabled` and `datum.pdf.enabled`)."""
    return config.enabled and config.pdf.enabled


def pdf_extra_installed() -> bool:
    """Whether `argusvane-datum-core[pdf]` is installed (found, not imported: the modules need it)."""
    return all(importlib.util.find_spec(name) is not None for name in _EXTRA_MODULES)


def pdf_reported(config: DatumConfig) -> bool:
    """Whether the `pdf` health component is registered: the capability on and `argusvane-datum-core[pdf]` there."""
    return pdf_on(config) and pdf_extra_installed()


def _pdf_demanded(owner: PdfOwner) -> bool:
    """Whether the configuration asks something of the PDF capability: the seal, a key, a PDF route or a seam."""
    config = owner.config
    signing = config.pdf.signing
    endpoints = config.web.api.endpoints
    routes = any(getattr(endpoints, name) is True for name in ("pdf", "fill", "sign", "verify", "certificate"))
    key = bool(signing.pkcs12_file or signing.key_file or signing.cert_file)
    return config.pdf.seal.enabled or routes or key or owner.pdf_signer is not None


def pdf_timestamp_source(owner: PdfOwner) -> "TimestampSource":
    """Name where the seal's tokens come from, in the order the seal chooses (it builds nothing to say so)."""
    if not pdf_on(owner.config):
        return "none"
    if owner.timestamper is not None:
        return "custom"
    if owner.config.pdf.signing.tsa.url is not None:
        return "server"
    return "site" if tsa_on(owner.config) else "none"


def pdf_timestamp_word(owner: PdfOwner, running: Running | None) -> "TimestampSource":
    """Name the timestamp source of the PDF service that was built; `none` when there is none (nothing asked).

    Before a start there is no service to ask, so the configuration answers; once started the built service does (a
    deployment without `argusvane-datum-core[pdf]` that asks nothing of PDFs has no source whatever its settings
    say).
    """
    if running is None:
        return pdf_timestamp_source(owner)
    return "none" if running.pdf is None else running.pdf.timestamp_source


def read_pdf_parts(owner: PdfOwner, timestamps: Timestamps | None) -> PdfParts | None:
    """Read the signer and the anchors once and choose the timestamper; `None` while the capability is off.

    The PDF modules are imported here, not at the top of the module: `argusvane-datum-core[pdf]` brings
    cryptography, and a deployment with the capability off never imports it. A key or an anchor file that cannot be
    read stops the start naming its setting.
    """
    if not pdf_on(owner.config):
        return None
    if not (pdf_extra_installed() or _pdf_demanded(owner)):
        return None  # the capability is on by default; a deployment that asks nothing of it needs no extra
    try:
        from datum_core.pdf.seal import PdfSeal, choose_timestamper  # noqa: PLC0415 - needs the extra
        from datum_core.pdf.signer import KeyFilePdfSigner  # noqa: PLC0415
        from datum_core.pdf.trust import PdfTrustPolicy  # noqa: PLC0415
    except ModuleNotFoundError as error:
        if (error.name or "").partition(".")[0] not in _EXTRA_MODULES:
            raise
        missing = (error.name or "").partition(".")[0]
        raise DatumConfigurationError(
            f"{PDF} is enabled but the pdf extra is not installed "
            f"({missing} is missing): install argusvane-datum-core[pdf]",
            hint="install argusvane-datum-core[pdf], or set datum.pdf.enabled to false",
        ) from error
    signing = owner.config.pdf.signing
    signer = owner.pdf_signer
    if signer is None and (signing.pkcs12_file or signing.key_file or signing.cert_file):
        signer = KeyFilePdfSigner.from_settings(signing)
    authority = None if timestamps is None else timestamps.authority
    timestamper, source = choose_timestamper(
        owner.timestamper, options=signing.tsa, transport=owner.tsa_transport, authority=authority
    )
    seal = PdfSeal(
        owner.config.pdf.seal, signer=signer, timestamper=timestamper, timestamp_source=source, now=owner.now
    )
    site: list[bytes] = []
    if seal.server_signer is not None:
        site.append(seal.server_signer.certificates()[0])
    if authority is not None:
        site.append(authority.certificate_chain_der[0])
    policy = owner.pdf_trust_policy or PdfTrustPolicy.standard(signing, site_certificates=site)
    known = () if authority is None else tuple(authority.certificate_chain_der)
    return PdfParts(seal, policy, known)


def build_pdf_service(
    owner: PdfOwner,
    parts: PdfParts,
    *,
    repository: FormDefinitionRepository,
    submissions: SubmissionService,
    events: EventDispatcher,
    awaiter: Awaiter | None,
    bindings: HostBindings,
    data_sources: DataSourceService,
    ready: Callable[[], bool],
) -> "PdfService":
    """Build the PDF service over the running PDF kernel (read at each call: the runtime may be down).

    `ready` says whether the owner's start is ready; the kernel is the owner's `sandbox_runtime`'s while it is.
    """
    from datum_core.observe.pdf import ObservedPdfService  # noqa: PLC0415 - needs the extra
    from datum_core.pdf.outcomes import PdfUnavailableError  # noqa: PLC0415

    def kernel() -> PdfKernel:
        runtime = owner.sandbox_runtime
        current = runtime.pdf_kernel if runtime is not None else None
        if not ready() or current is None or runtime is None:
            down = (runtime.pdf_down or runtime.pdf_absent) if runtime is not None else None
            raise PdfUnavailableError(down or "the PDF program is not running")
        return current

    return ObservedPdfService(
        kernel=kernel,
        submissions=submissions,
        repository=observed_repository(repository),
        seal=parts.seal,
        trust_policy=parts.policy,
        events=events,
        now=owner.now,
        verify_max_bytes=owner.limits.verify_max_bytes,  # the clamped value, as the verify route reads it
        fonts=owner.config.pdf.fonts,
        throttle=cast("SubmissionThrottle", owner.throttle),
        customizers=owner.pdf_request_customizers,
        validators=owner.pdf_result_validators,
        known_certificates=parts.known,
        awaiter=awaiter,
        translation_store=owner.translation_store,
        bindings=bindings,
        host_options=owner.sandbox_settings.host.options(owner.now),
        data_sources=data_sources,
    )


def pdf_checks(owner: PdfOwner) -> list[DatumCheck]:
    """`datum.W013` (no signing key), `datum.W011` (timestamps asked, a server key, no source), `W012`, `I002`.

    W013 only while the PDF capability and its seal are on; the other three while the capability is on and the seal
    or the `sign` route is (`sign` seals with the server key and asks a token whatever the seal switch says). The
    in-process authority is a source of its own and is never counted as the application's `timestamper`, so it
    raises neither unused-setting notice.
    """
    config = owner.config
    seal_on = config.pdf.seal.enabled
    if not (pdf_on(config) and (seal_on or config.web.api.endpoints.sign is True)):
        return []
    found: list[DatumCheck] = []
    signing = config.pdf.signing
    named = bool(signing.pkcs12_file or signing.key_file or signing.cert_file)
    if seal_on and not named and not _server_signer_given(owner):
        found.append(pdf_seal_without_key(test_seal=owner.pdf_signer is not None))
    server_key = named or _server_signer_given(owner)
    if config.pdf.seal.timestamp and server_key and pdf_timestamp_source(owner) == "none":
        found.append(pdf_timestamp_without_source())
    if owner.timestamper is not None:
        tsa = signing.tsa
        if tsa.policy is not None:
            found.append(pdf_tsa_policy_unused())
        if tsa.url is not None or tsa.bearer_token is not None or tsa.basic_user or tsa.basic_password is not None:
            found.append(pdf_tsa_client_unused())
    return found


def _server_signer_given(owner: PdfOwner) -> bool:
    """Whether the application gave a signer that is the server's own key (the test seal is not)."""
    signer = owner.pdf_signer
    if signer is None:
        return False
    if not pdf_extra_installed():
        return True  # counts as the server's; read_pdf_parts then names argusvane-datum-core[pdf]
    from datum_core.pdf.signer import TestSealSigner  # noqa: PLC0415 - a signer was given, so the extra is there

    return not isinstance(signer, TestSealSigner)


def pdf_health(
    running: Running | None,
    phase: Phase,
    reason: str | None,
    runtime: DatumSandbox | None,
    engine_info: Callable[[], EngineInfo],
) -> ComponentHealth:
    """Report the PDF capability: the engine and its mode.

    Down with the reason when the PDF program failed its proof; up with `unavailable` when the engine simply cannot
    run it (the `runtime` component says so too). Never a path, a key or a certificate. It never fails `readyz`,
    which reads the `runtime` component alone. The owner's lifecycle state is passed in as values: the running
    start, its phase and reason, and the sandbox runtime.
    """
    if running is None or running.pdf is None:
        return not_running(phase)
    info = engine_info()
    if phase != "ready" or runtime is None:
        return ComponentHealth.down(reason or phase, engine=info.id, engineMode=info.mode)
    kernel = runtime.pdf_kernel
    if kernel is None and runtime.pdf_absent is not None:  # the engine's choice, not a failure
        return ComponentHealth.up(engine=info.id, engineMode=info.mode, unavailable=runtime.pdf_absent)
    if kernel is None:
        down = runtime.pdf_down or "the PDF program is not running"
        return ComponentHealth.down(down, engine=info.id, engineMode=info.mode)
    return ComponentHealth.up(engine=info.id, engineMode=info.mode)
