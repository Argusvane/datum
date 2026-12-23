"""The services one `Datum` start builds (step 5 of `datum_core.datum`'s start), and where its forms and assets are.

The timestamp authority is built first and the PDF key and anchors are read next, so a key that cannot be read leaves
nothing half-built; then the bindings, the forms services, the submission service, the builder service and, while the
capability is on, the PDF service. The services read the sandbox through the owner at each call: the runtime may be
down.
"""

from collections.abc import Callable, Sequence
from contextlib import ExitStack
from typing import TYPE_CHECKING, Protocol, cast

from datum_core._datum.pdf import PdfOwner, build_pdf_service, read_pdf_parts
from datum_core._datum.running import Running
from datum_core._datum.tsa import TsaOwner, build_timestamps
from datum_core.bindings import HostBindings
from datum_core.builder import BuilderSaveCustomizer, BuilderSaveValidator, BuilderService, known_component_types
from datum_core.config import DatumConfig
from datum_core.events import EventDispatcher
from datum_core.forms import (
    DataSourceProvider,
    DataSourceService,
    DefinitionCustomizer,
    DefinitionService,
    DefinitionSnapshotStore,
    FormDefinitionRepository,
    TranslationService,
)
from datum_core.hooks import Awaiter
from datum_core.http.assets import AssetCatalog, WithheldAssets
from datum_core.observe import ObservedSubmissionService, observed_repository
from datum_core.submissions import (
    ChoiceOptionsProvider,
    ContextContributor,
    HostContextProvider,
    HostOptionsCustomizer,
    RulesProvider,
    SubmissionHandler,
    SubmissionPreCheck,
    SubmissionSignatureCheck,
    SubmissionValidator,
)
from datum_sandbox.checks import DatumConfigurationError
from datum_sandbox.protocol import Sandbox

if TYPE_CHECKING:
    from datum_core.throttle import SubmissionThrottle


class ServicesOwner(TsaOwner, PdfOwner, Protocol):
    """The seams of `Datum` a start's services are built from: the timestamp server's, the PDF capability's, these."""

    @property
    def events(self) -> EventDispatcher: ...
    @property
    def sandbox(self) -> Sandbox: ...
    @property
    def snapshot_store(self) -> DefinitionSnapshotStore: ...
    @property
    def data_sources(self) -> Sequence[DataSourceProvider]: ...
    @property
    def definition_customizers(self) -> Sequence[DefinitionCustomizer]: ...
    @property
    def handler(self) -> SubmissionHandler: ...
    @property
    def pre_checks(self) -> Sequence[SubmissionPreCheck]: ...
    @property
    def context_contributors(self) -> Sequence[ContextContributor]: ...
    @property
    def host_options_customizers(self) -> Sequence[HostOptionsCustomizer]: ...
    @property
    def rules_providers(self) -> Sequence[RulesProvider]: ...
    @property
    def validators(self) -> Sequence[SubmissionValidator]: ...
    @property
    def signature_check(self) -> SubmissionSignatureCheck | None: ...
    @property
    def host_context(self) -> HostContextProvider | None: ...
    @property
    def choice_options_provider(self) -> ChoiceOptionsProvider | None: ...
    @property
    def builder_save_customizers(self) -> Sequence[BuilderSaveCustomizer]: ...
    @property
    def builder_save_validators(self) -> Sequence[BuilderSaveValidator]: ...


def build_services(
    owner: ServicesOwner,
    repository: FormDefinitionRepository,
    catalog: AssetCatalog | None,
    awaiter: Awaiter | None,
    *,
    ready: Callable[[], bool],
) -> Running:
    """Build the services of one start over `repository` and `catalog`; `ready` says whether the start is ready."""
    config = owner.config
    forms = config.forms
    events = owner.events.scoped()  # closed at stop: a call the grace abandons publishes nothing further
    timestamps = build_timestamps(owner, events, awaiter)  # first: an unreadable key leaves nothing half-built
    parts = read_pdf_parts(owner, timestamps)  # the PDF key and anchors are read here, for the same reason
    bindings = HostBindings.build(config.bindings)  # a binding or PDF theme that cannot work stops the start
    definitions = DefinitionService(
        repository=repository,
        snapshots=owner.snapshot_store,
        sandbox=lambda: owner.sandbox,
        customizers=owner.definition_customizers,
        cache_size=forms.snapshots.public_copy_cache_size,
        awaiter=awaiter,
    )
    translations = TranslationService(repository=repository, store=owner.translation_store)
    data_sources = DataSourceService(
        owner.data_sources,
        timeout=forms.data_sources.timeout.total_seconds(),
        max_threads=forms.data_sources.max_threads,
        awaiter=awaiter,
    )
    submissions = ObservedSubmissionService(
        repository=observed_repository(repository),
        sandbox=lambda: owner.sandbox,  # read once per call: the runtime may be down
        events=events,
        max_document_bytes=int(config.web.api.max_body_size),
        handler=owner.handler,
        # An async throttle answers an awaitable, which the service resolves through the start's awaiter.
        throttle=cast("SubmissionThrottle", owner.throttle),
        data_sources=data_sources,
        pre_checks=owner.pre_checks,
        context_contributors=owner.context_contributors,
        host_options_customizers=owner.host_options_customizers,
        rules_providers=owner.rules_providers,
        validators=owner.validators,
        signature_check=owner.signature_check,
        unknown_fields=config.host.unknown_fields,
        log_level=config.host.log_level,
        locked_answers=config.host.locked_answers,
        awaiter=awaiter,
        translation_store=owner.translation_store,
        host_context=owner.host_context,
        choice_options_provider=owner.choice_options_provider,
    )
    builder: BuilderService | DatumConfigurationError
    try:
        types = known_component_types()
    except DatumConfigurationError as error:
        if config.enabled and config.builder.enabled:
            raise
        builder = error  # never a service over an empty type list: every component would warn
    else:
        builder = BuilderService(
            repository=repository,
            snapshots=owner.snapshot_store,
            translations=owner.translation_store,
            sandbox=lambda: owner.sandbox,
            types=types,
            events=events,
            max_definition_bytes=int(config.builder.max_definition_size),
            now=owner.now,
            customizers=owner.builder_save_customizers,
            validators=owner.builder_save_validators,
            awaiter=awaiter,
        )
    pdf = (
        None
        if parts is None
        else build_pdf_service(
            owner,
            parts,
            repository=repository,
            submissions=submissions,
            events=events,
            awaiter=awaiter,
            bindings=bindings,
            data_sources=data_sources,
            ready=ready,
        )
    )
    resources = ExitStack()
    resources.callback(events.close)
    resources.callback(data_sources.close)
    return Running(
        resources,
        repository,
        definitions,
        translations,
        data_sources,
        submissions,
        catalog,
        builder,
        timestamps,
        pdf,
        bindings,
    )


def form_locations(config: DatumConfig) -> tuple[str, ...]:
    """Return where the file repository loads forms from: `datum.forms.locations`, while a form route is on.

    The file repository loads eagerly and warns about a location matching nothing: only when a form route is on, so an
    application with none does not hear about the default location.
    """
    return config.forms.locations if _forms_resolved(config) else ()


def _forms_resolved(config: DatumConfig) -> bool:
    """Whether a route that looks a form up by its id is on (`inspect` looks nothing up)."""
    endpoints = config.web.api.endpoints
    names = ("definition", "submissions", "validate", "test", "pdf", "fill", "sign")
    return config.enabled and (config.builder.enabled or any(getattr(endpoints, name) is True for name in names))


def asset_catalog(config: DatumConfig, withheld: Sequence[WithheldAssets]) -> AssetCatalog | None:
    """Resolve the installed asset catalog while `datum.web.assets.enabled`, else `None`."""
    if not (config.enabled and config.web.assets.enabled):
        return None
    return AssetCatalog.installed(
        builder_enabled=config.builder.enabled,
        omit_features=config.web.assets.omit_features,
        withheld=withheld,
    )
