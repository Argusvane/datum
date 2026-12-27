"""`PdfService`: render, fill, sign and verify through the PDF program, in a fixed order.

For the operations that answer PDF bytes the order is contract, one step at a time:

    size cap > throttle (`pdf`) > PDFs available > the receiver's dry run in PDF mode (`pdf_check`) > the layout >
    a key to seal with > pdf_request_customizers > the program (through `pdf_middleware`) > pdf_result_validators >
    seal > `PdfRenderedEvent`

so a refused PDF costs no signature, no timestamp, no serial and no event: every validator sees the bytes `complete`
embeds into, before any key is used. `render_submission` prints an accepted submission (no throttle, no dry run: the
answers were judged when they were accepted) with the submission's digest as the document's identity and the server's
key as the seal. Every accepted delivery reaches the handler, a repeated one too: a handler that calls
`render_submission` and must seal one PDF per submission de-duplicates before it does.

`verify` reads a file: the size cap, the throttle, the `%PDF-` check (within the first 1024 bytes; a file that is not a
PDF costs no run), the program's report, then the host's checks (`datum_core.pdf.verify`) and `PdfVerifiedEvent`.

The answers: a refusal of a step is an outcome (`datum_core.pdf.outcomes`); a hook's `HookRefusedError`, the
program's `PdfKernelError` (its code kept for the HTTP mapping), a `PdfError` and anything a hook raises are
raised. A run the engine could not make (`SandboxError`, a program that failed its proof) is `Unavailable`
(`server.busy` for a slot that stayed taken, else `server.unavailable`, a full stray bound included). After the
owner's stop (its scoped dispatcher closed) every call is `Unavailable` and no key is used.

The request: `today`, `formulaErrors` and `riskyPatterns` are the host's (`datum.host.*`), as the validation run was
given them; `kinds` is the definition's; `optionSnapshot` gives each choice that names a data source its source's items,
so the PDF prints an answer's label (posted answers: the items their dry run was held to; `render_submission` asks the
providers itself once the layout is known to print, under one deadline, and a source that fails leaves its answers
printed as stored; no customizer sees it; of a long list only the options the answers name are sent);
`env.documentId` is a fresh `secrets.token_hex(16)` for posted answers and the submission's digest for an accepted one,
`env.createdAt` the clock's instant in UTC; the fonts are `datum.pdf.fonts`' faces; a layout named by id must be in
the definition (`default`, when it declares none by that id, is the program's own choice, as naming none is; not on a
fill), and a fill's must be a template layout. Whether the program can use the layout is the program's to say: a
template it cannot read is its refusal `template`, and a layout asked for by id that it answers with one of its own
making is refused with the same word before anything is sealed. A customizer changes the draft's `env`,
`options`, `host_context`, `attachments` and `fonts`, never the ABI, the operation or the program: the kernel service
stamps those. The draft's `host_context` starts as a copy of the context the answers were judged with
(`Datum(host_context=...)`; the accepted submission's own for `render_submission`), and the request carries
`hostContext` whenever there was one, even empty, so the PDF reads `host.` as the verdict did.

Libraries: the standard library (`dataclasses`, `collections.abc`, `logging`) and Datum's own pieces
(`SubmissionService.pdf_check`, `PdfKernel`, `call_hook`, `resolve`, `EventDispatcher`, the throttle key) cover the
steps; no library runs Datum's PDF order, so the service is written here, once, and every operation is a method.
"""

import base64
import copy
import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Final, cast

from datum_core.bindings import HostBindings
from datum_core.config.models import PdfFonts, ThrottleKind
from datum_core.events import EventDispatcher, PdfRenderedEvent, PdfVerifiedEvent
from datum_core.forms import FormDefinitionRepository
from datum_core.forms.keys import version_matches
from datum_core.forms.protocols import TranslationCatalogStore
from datum_core.forms.sources import DataSourceService, sourced_components
from datum_core.hooks import Awaiter, HookFindings, HookProblem, HookRefusedError, call_hook, resolve
from datum_core.loggers import PDF
from datum_core.pdf.outcomes import (
    LayoutNotFound,
    LayoutNotTemplate,
    NotAPdf,
    PdfError,
    PdfOutcome,
    PdfUnavailableError,
    Printed,
    ResultRejected,
    SealNote,
    Unreadable,
    Verified,
    VerifyOutcome,
)
from datum_core.pdf.protocols import (
    PdfOperation,
    PdfRequestCustomizer,
    PdfRequestDraft,
    PdfResultCandidate,
    PdfResultValidator,
)
from datum_core.pdf.request import (
    b64,
    find_layout,
    font_resources,
    iso_instant,
    known_certificates,
    layout_signature,
    likely_layout,
    new_document_id,
    option_snapshot,
    problems_of,
)
from datum_core.pdf.seal import PdfSeal, Sealed, SealPlan, TimestampSource
from datum_core.pdf.trust import PdfTrustPolicy
from datum_core.pdf.verify import assemble_report
from datum_core.submissions import (
    AcceptedSubmission,
    ChoiceOptions,
    FormRef,
    Malformed,
    NotFound,
    Outdated,
    PdfChecked,
    SubmissionContext,
    SubmissionService,
    Throttled,
    TooLarge,
    Unavailable,
)
from datum_core.throttle import Deny, SubmissionThrottle, ThrottleKey, counted_address
from datum_sandbox.checks import DatumConfigurationError
from datum_sandbox.json import BadDocumentError, JsonValue, json_size
from datum_sandbox.protocol import (
    MAX_DOCUMENT_DEPTH,
    DatumError,
    HostOptions,
    PdfKernel,
    PdfKernelError,
    PdfProduced,
    PdfSigningHandoff,
    ProgramUnavailableError,
    SandboxError,
    StrayBoundError,
    json_depth,
)
from datum_sandbox.wasi import EngineBusyError, EngineClosedError

__all__ = ["PdfService"]

logger = logging.getLogger(PDF)

_PDF_HEADER: Final = b"%PDF-"
_HEADER_WINDOW: Final = 1024
_DEFAULT_LAYOUT: Final = "default"
"""The id of the layout the program derives for a form that declares none; asking for it asks the program to choose."""
_UNSEALED: Final = "signature.noCertificates"
"""The program's warning on a file it leaves unsigned though its layout asks for a signature."""
_BUSY: Final = "server.busy"
_UNAVAILABLE: Final = "server.unavailable"
_RUN_ANSWERS: Final = frozenset({_BUSY, "wasm.execution_error", "outcome_too_large"})
"""The codes of a `SandboxError` a PDF call answers as they are; any other is `server.unavailable`."""
_REASONS: Final = {
    "wasm.execution_error": "The PDF run gave no answer.",
    "outcome_too_large": "The PDF run's answer was larger than the server will read.",
    _BUSY: "Every PDF slot is taken; try again shortly.",
    _UNAVAILABLE: "PDFs cannot be made now; try again later.",
}
_STRAYS_REASON: Final = "PDFs cannot be made now: runs that would not stop have not ended."
"""The reason of the `server.unavailable` a full stray bound answers: a fault of the runtime, never "try again"."""


class _Stop(Exception):  # noqa: N818 - control flow inside this module only
    """A step reached the call's answer: unwind to the caller with it."""

    def __init__(self, outcome: Unavailable) -> None:
        super().__init__(outcome.code)
        self.outcome = outcome


@dataclass(frozen=True, slots=True)
class _Job:
    """One PDF to print: the operation, the form, the answers, who asked, the layout asked, the document's identity."""

    op: PdfOperation
    form_key: str
    definition: Mapping[str, JsonValue]
    values: Mapping[str, JsonValue]
    locale: str
    principal: object | None
    layout_id: str | None
    document_id: str
    notes: tuple[HookProblem, ...] = ()
    catalog: Mapping[str, JsonValue] | None = None
    host_context: Mapping[str, JsonValue] | None = None
    """The host context the answers were judged with (`Datum(host_context=...)`), `None` when none was supplied."""
    source_items: Mapping[str, Sequence[Mapping[str, JsonValue]]] | None = None
    """The items of the form's data sources, by source id: the labels a sourced choice prints."""
    fonts: PdfFonts | None = None
    """The font pack asked for, `None` for the host's (`datum.pdf.fonts`)."""
    options: Mapping[str, JsonValue] = field(default_factory=dict[str, JsonValue])
    """The render options asked for (`compact`, `tagged`, `pdfa`)."""


@dataclass(frozen=True, slots=True)
class _Asked:
    """How a caller asked for posted answers to be printed."""

    layout_id: str | None
    locale: str | None
    fonts: PdfFonts | None
    options: Mapping[str, JsonValue]


def _unavailable(code: str, cause: BaseException | None = None) -> Unavailable:
    return Unavailable(code, _REASONS.get(code, _REASONS[_UNAVAILABLE]), cause)


def _read[T](what: str, read: Callable[[], T]) -> T:
    """Read a store; one that raises is `Unavailable` `server.unavailable`, as it is for the submission service.

    A `HookRefusedError`, a `DatumError` and a configuration error rise as they are.
    """
    try:
        return read()
    except (HookRefusedError, DatumError, DatumConfigurationError, MemoryError):
        raise
    except Exception as error:
        logger.warning("%s failed (%s)", what, type(error).__name__)
        raise _Stop(_unavailable(_UNAVAILABLE, error)) from None


class PdfService:
    """Render, fill, sign and verify PDFs (see the module text); one call per thread, no state between calls.

    Every seam is a keyword. `kernel` answers the composed `PdfKernel` or raises `PdfUnavailableError` when PDFs cannot
    be made (it is asked once per call, after the throttle). `submissions` runs the dry run (`pdf_check`) and gives the
    document cap; `repository` serves the definition `render_submission` prints with. `seal` is the preset over the
    server's key, the test seal and the timestamper; `trust_policy` places verified signers. `events` is the owner's
    scoped dispatcher: once it is closed the service answers `Unavailable` and uses no key. `known_certificates` are
    certificates the program is told it knows on verify, beside the server's chain and the policy's site and retired
    certificates (the in-process authority's chain, say). `awaiter` resolves an async hook or throttle.
    `verify_max_bytes` is the CLAMPED budget (`Datum.limits.verify_max_bytes`), the cap the verify route reads too, so a
    file the route admits is never refused here for a smaller number.
    """

    __slots__ = (
        "_awaiter",
        "_bindings",
        "_customizers",
        "_data_sources",
        "_events",
        "_fonts",
        "_host_options",
        "_kernel",
        "_known",
        "_max_verify",
        "_now",
        "_policy",
        "_repository",
        "_seal",
        "_submissions",
        "_throttle",
        "_translation_store",
        "_validators",
    )

    def __init__(
        self,
        *,
        kernel: Callable[[], PdfKernel],
        submissions: SubmissionService,
        repository: FormDefinitionRepository,
        seal: PdfSeal,
        trust_policy: PdfTrustPolicy,
        events: EventDispatcher,
        now: Callable[[], datetime],
        verify_max_bytes: int,
        fonts: PdfFonts | str = PdfFonts.DEFAULT,
        throttle: SubmissionThrottle | None = None,
        customizers: Sequence[PdfRequestCustomizer] = (),
        validators: Sequence[PdfResultValidator] = (),
        known_certificates: Sequence[bytes] = (),
        awaiter: Awaiter | None = None,
        translation_store: TranslationCatalogStore | None = None,
        bindings: HostBindings | None = None,
        host_options: HostOptions | None = None,
        data_sources: DataSourceService | None = None,
    ) -> None:
        """Keep the seams; the fonts are read here, once.

        `data_sources` gives `render_submission` the labels of the choices that name a data source (posted answers
        print those their dry run asked for). Without it their answers print as stored.

        `host_options` are the words the answers are judged under (`datum.host.*`): every print carries their `today`,
        `formulaErrors` and `riskyPatterns`. Without them the program's own defaults stand, with the day in UTC.

        `bindings` says which binding each form route is drawn by: a form's request that names no `theme` of its
        own carries the PDF theme object its binding suggests as the host rung of the engine's ladder.
        """
        if verify_max_bytes < 1:
            raise ValueError("verify_max_bytes is at least 1")
        self._kernel = kernel
        self._submissions = submissions
        self._repository = repository
        self._translation_store = translation_store
        self._bindings = bindings
        self._seal = seal
        self._policy = trust_policy
        self._events = events
        self._now = now
        self._data_sources = data_sources
        self._host_options = host_options or HostOptions(now=now)
        self._max_verify = verify_max_bytes
        self._fonts = font_resources(fonts)
        self._throttle = throttle
        self._customizers = tuple(customizers)
        self._validators = tuple(validators)
        self._known = tuple(bytes(item) for item in known_certificates)
        self._awaiter = awaiter

    def __repr__(self) -> str:
        """Name the seal and the policy only."""
        return f"PdfService({self._seal!r}, policy={self._policy.name!r})"

    def _catalog_of(self, form_key: str) -> Mapping[str, JsonValue] | None:
        """Return the form's stored host catalog when it holds anything, else None."""
        if self._translation_store is None:
            return None
        store = self._translation_store
        stored = _read("the translation catalog store (stores.translations)", lambda: store.read(form_key))
        return cast("Mapping[str, JsonValue]", stored.catalog) if stored is not None and stored.catalog else None

    def _source_items_of(
        self, form_key: str, definition: Mapping[str, JsonValue], locale: str, principal: object | None
    ) -> Mapping[str, Sequence[Mapping[str, JsonValue]]] | None:
        """Return the items of the sources the form's choices name; one that fails or is late is left out."""
        if self._data_sources is None:
            return None
        sources = [component.source_id for component in sourced_components(definition)]
        return self._data_sources.available(sources, form_key=form_key, locale=locale, principal=principal)

    # -- what the service is built with ------------------------------------------------------------------------------
    @property
    def seal(self) -> PdfSeal:
        """The seal preset."""
        return self._seal

    @property
    def trust_policy(self) -> PdfTrustPolicy:
        """The policy verified signers are placed under."""
        return self._policy

    @property
    def timestamp_source(self) -> TimestampSource:
        """Where the seal's tokens come from (`custom`, `server`, `site`, `none`)."""
        return self._seal.timestamp_source

    def certificate_chain(self) -> str | None:
        """Return the server's certificate chain as PEM (leaf first), or None when the server has no key."""
        return self._seal.certificate_chain()

    # -- the operations ----------------------------------------------------------------------------------------------
    # `choice_options` (render, fill, sign) is the dry run's `choiceOptions`, as `SubmissionService.pdf_check` takes
    # it: the caller's own wins, and None asks the `choice_options_provider` (the routes give none). `locale` is the
    # language to print in (None: the document's), `fonts` the font pack (None: `datum.pdf.fonts`) and `options` the
    # program's render options (`compact`, `tagged`, `pdfa`), which a customizer sees and may change.
    def render(
        self,
        form: FormRef,
        document: object,
        context: SubmissionContext,
        *,
        layout_id: str | None = None,
        locale: str | None = None,
        fonts: PdfFonts | None = None,
        options: Mapping[str, JsonValue] | None = None,
        choice_options: ChoiceOptions | None = None,
    ) -> PdfOutcome:
        """Print posted answers (`layout_id`, or the layout the program chooses); sealed as the preset says."""
        asked = _Asked(layout_id, locale, fonts, options or {})
        return self._posted("render", form, document, context, asked, choice_options=choice_options)

    def fill(
        self,
        form: FormRef,
        document: object,
        context: SubmissionContext,
        *,
        layout_id: str,
        locale: str | None = None,
        fonts: PdfFonts | None = None,
        options: Mapping[str, JsonValue] | None = None,
        choice_options: ChoiceOptions | None = None,
    ) -> PdfOutcome:
        """Fill the template layout `layout_id` with posted answers; sealed as the preset says."""
        asked = _Asked(layout_id, locale, fonts, options or {})
        return self._posted("fill", form, document, context, asked, choice_options=choice_options)

    def sign(
        self,
        form: FormRef,
        document: object,
        context: SubmissionContext,
        *,
        layout_id: str | None = None,
        locale: str | None = None,
        fonts: PdfFonts | None = None,
        options: Mapping[str, JsonValue] | None = None,
        choice_options: ChoiceOptions | None = None,
    ) -> PdfOutcome:
        """Print posted answers and sign them with the server's key, whatever the preset's switches say."""
        asked = _Asked(layout_id, locale, fonts, options or {})
        return self._posted("sign", form, document, context, asked, choice_options=choice_options)

    def render_submission(self, accepted: AcceptedSubmission, *, layout_id: str | None = None) -> PdfOutcome:
        """Print an accepted submission (the handler's input) with the server's seal; its digest is the document id.

        The answers are held to `MAX_DOCUMENT_DEPTH` first, as the submission routes hold a submitted document: no dry
        run read them, and an application may build the submission itself.
        """
        try:
            if self._events.closed:
                return _unavailable(_UNAVAILABLE)
            if json_depth(accepted.values) > MAX_DOCUMENT_DEPTH:
                return Malformed(f"the answers nest deeper than {MAX_DOCUMENT_DEPTH}")
            kernel = self._available()
            stored = _read("the form repository", lambda: self._repository.current(accepted.form_key))
            if stored is None:
                return NotFound(accepted.form_key)
            if accepted.version is not None and not version_matches(stored.definition, accepted.version):
                held = stored.definition.get("version")
                current = str(held) if isinstance(held, str | int) and not isinstance(held, bool) else ""
                return Outdated(current, stored.sha256)
            job = _Job(
                op="render_submission",
                form_key=accepted.form_key,
                definition=stored.definition,
                values=accepted.values,
                locale=accepted.locale or "en",
                principal=accepted.principal,
                layout_id=layout_id,
                document_id=accepted.digest,
                catalog=self._catalog_of(accepted.form_key),
                host_context=accepted.host_context,
            )
            return self._print(kernel, job, ask_sources=True)
        except _Stop as stop:
            return stop.outcome

    def verify(self, data: bytes, context: SubmissionContext) -> VerifyOutcome:  # noqa: PLR0911 - one answer per step
        """Read every signature of `data` and place each signer (`Verified`), or say why the file was not read."""
        try:
            if self._events.closed:
                return _unavailable(_UNAVAILABLE)
            data = bytes(data)
            if len(data) > self._max_verify:
                return TooLarge(self._max_verify)
            throttled = self._throttled(context, None)
            if throttled is not None:
                return throttled
            if _PDF_HEADER not in data[: _HEADER_WINDOW + len(_PDF_HEADER) - 1]:
                return NotAPdf()
            kernel = self._available()
            known = self._known_certificates()
            request: dict[str, JsonValue] = {"pdf": {"data": b64(data)}}
            sent = known_certificates([known])  # the program's caps (64 x 16 KiB); the report is judged on the same set
            if sent:
                request["knownCertificates"] = cast("JsonValue", sent)
            try:
                verified = self._run(lambda: kernel.verify(request))
            except PdfKernelError as error:
                logger.info("the PDF program could not read a file to verify (%s)", error.code)
                return Unreadable(error.code)
            capped = tuple(base64.b64decode(item) for item in sent)
            report = assemble_report(data, verified, policy=self._policy, now=self._now(), known_certificates=capped)
            self._events.publish(
                PdfVerifiedEvent(
                    sha256=report.sha256,
                    size=report.size,
                    document_id=report.document_id,
                    signatures=len(report.signatures),
                    trust_policy=report.trust_policy.name,
                )
            )
            return Verified(report)
        except _Stop as stop:
            return stop.outcome

    # -- the steps ---------------------------------------------------------------------------------------------------
    def _posted(  # noqa: PLR0911 - one answer per step
        self,
        op: PdfOperation,
        form: FormRef,
        document: object,
        context: SubmissionContext,
        asked: "_Asked",
        *,
        choice_options: ChoiceOptions | None,
    ) -> PdfOutcome:
        try:
            if self._events.closed:
                return _unavailable(_UNAVAILABLE)
            try:
                size = json_size(document)
            except BadDocumentError:
                return Malformed("the document has no JSON form")
            limit = self._submissions.max_document_bytes
            if size > limit:
                return TooLarge(limit)
            throttled = self._throttled(context, _form_key_of(form, document))
            if throttled is not None:
                return throttled
            kernel = self._available()
            checked = self._submissions.pdf_check(form, document, context, choice_options=choice_options)
            if not isinstance(checked, PdfChecked):
                return checked
            job = _Job(
                op=op,
                form_key=checked.form_key,
                definition=checked.definition,
                values=checked.values,
                locale=asked.locale or checked.locale,
                principal=context.principal,
                layout_id=asked.layout_id,
                document_id=new_document_id(),
                notes=checked.warnings,
                catalog=self._catalog_of(checked.form_key),
                host_context=checked.host_context,
                source_items=checked.source_items,
                fonts=asked.fonts,
                options=asked.options,
            )
            return self._print(kernel, job)
        except _Stop as stop:
            return stop.outcome

    def _print(self, kernel: PdfKernel, job: _Job, *, ask_sources: bool = False) -> PdfOutcome:
        """Print `job`; `ask_sources` for one whose answers no dry run judged, so nothing asked its sources yet."""
        if (
            job.op != "fill"
            and job.layout_id == _DEFAULT_LAYOUT
            and find_layout(job.definition, _DEFAULT_LAYOUT) is None
        ):
            job = replace(job, layout_id=None)  # it names no layout unless the form has one by it: the program chooses
        refused = self._layout_refusal(job)
        if refused is not None:
            return refused
        guess = job.layout_id or likely_layout(job.definition)
        # Without a key, only a layout asked for or a preset over every one is the 503 before any run: the answers may
        # choose a layout that is not sealed.
        certain = job.layout_id is not None or self._seal.covers(job.op, None) is True
        plan = self._plan(job, guess) if certain or self._seal.can_sign(job.op) else None
        if ask_sources:
            items = self._source_items_of(job.form_key, job.definition, job.locale, job.principal)
            job = replace(job, source_items=items)
        draft = PdfRequestDraft(
            op=job.op,
            form_key=job.form_key,
            layout_id=job.layout_id,
            principal=job.principal,
            env={"documentId": job.document_id, "createdAt": iso_instant(self._now())},
            options=copy.deepcopy(dict(job.options)),
            host_context=copy.deepcopy(dict(job.host_context)) if job.host_context is not None else {},
            attachments=[],
            fonts=[dict(face) for face in (self._fonts if job.fonts is None else font_resources(job.fonts))],
        )
        for customizer in self._customizers:
            call_hook(customizer, self._awaiter, draft)
        request = _document_request(job, draft, self._host_options)
        suggested = self._bindings.pdf_theme(job.form_key) if self._bindings is not None else None
        if suggested is not None and "theme" not in request:
            request["theme"] = dict(suggested)
        produced, plan = self._produced(kernel, request, job, plan)
        if job.layout_id is not None and _not_used(job.op, produced):
            # the program cannot use the layout and derived one from the form, which is not what was asked for
            logger.warning("the PDF layout %r of %s cannot be used; nothing is printed", job.layout_id, job.form_key)
            raise PdfKernelError("template", "The form's PDF layout cannot be used.")
        printed_layout = produced.layout_id or guess
        if job.layout_id is None and printed_layout is not None and (not certain or printed_layout != guess):
            # the answers chose the layout: when it is not sealed as this print was, it is printed again by its id
            own = self._plan(job, printed_layout)
            if own != plan:
                if find_layout(job.definition, printed_layout) is not None:  # a layout made from the form has no id
                    request["layoutId"] = printed_layout
                produced, plan = self._produced(kernel, request, job, own)
        pdf, handoff = produced.pdf, produced.signing
        kernel_warnings = problems_of(produced.warnings)
        findings = self._validate(
            PdfResultCandidate(
                op=job.op,
                form_key=job.form_key,
                layout_id=printed_layout,
                principal=job.principal,
                pdf=pdf,
                page_count=produced.page_count,
                warnings=kernel_warnings,
            )
        )
        if findings.errors:
            return ResultRejected(findings.errors)
        notes = [*job.notes, *kernel_warnings, *findings.warnings]
        signed_by: str | None = None
        field_name: str | None = None
        timestamped = False
        note: SealNote | None = None
        if plan is None and any(warning.code == _UNSEALED for warning in kernel_warnings):
            note = "seal.missing"
        if plan is not None:
            sealed = self._sealed(kernel, plan, pdf, handoff)
            pdf, signed_by, field_name, timestamped, note = (
                sealed.pdf,
                sealed.signed_by,
                sealed.field_name,
                sealed.timestamped,
                sealed.note,
            )
            notes += sealed.warnings
        self._events.publish(
            PdfRenderedEvent(
                form_key=job.form_key,
                op=job.op,
                bytes=len(pdf),
                layout_id=printed_layout,
                signed=plan is not None,
                timestamped=timestamped,
            )
        )
        return Printed(
            data=pdf,
            page_count=produced.page_count,
            layout_id=printed_layout,
            signed_by=signed_by,
            signature_field=field_name,
            timestamped=timestamped,
            warnings=tuple(notes),
            seal=plan.word if plan is not None else "none",
            pdf_theme=self._bindings.pdf_theme_id(job.form_key) if self._bindings is not None else None,
            form_key=job.form_key,
            seal_note=note,
        )

    def _plan(self, job: _Job, layout_id: str | None) -> SealPlan | None:
        """Return how the PDF of `job` is sealed when it prints `layout_id`; no key for a seal it must have: 503."""
        block = layout_signature(job.definition, layout_id)
        return self._run(lambda: self._seal.plan(job.op, layout_id, block))

    def _produced(
        self, kernel: PdfKernel, request: Mapping[str, JsonValue], job: _Job, plan: SealPlan | None
    ) -> tuple[PdfProduced, SealPlan | None]:
        """Run the document call under `plan`; answer the file and the plan it was printed under.

        The program refuses to print a layout that requires a signature without certificates, and its refusal does not
        name the layout the answers chose. So an unsealed print it refuses is asked again with the certificates alone,
        under which the layout's own settings hold; on a server with no key it is the 503.
        """

        def document(sealed: SealPlan | None) -> PdfProduced:
            sent = dict(request) if sealed is None else {**request, "signature": sealed.signature()}
            return self._run(lambda: kernel.document(sent))

        try:
            return document(plan), plan
        except PdfKernelError as error:
            if error.code != "signature" or plan is not None:
                raise
            if not self._seal.can_sign(job.op):
                logger.warning("a layout requires a signature and the server has no signing key (datum.pdf.signing)")
                raise _Stop(_unavailable(_UNAVAILABLE, error)) from None
        plan = self._run(lambda: self._seal.plan(job.op, None, {}))
        return document(plan), plan

    def _sealed(self, kernel: PdfKernel, plan: SealPlan, pdf: bytes, handoff: PdfSigningHandoff | None) -> Sealed:
        if handoff is None:
            raise PdfError("the PDF program prepared no signature")
        return self._run(lambda: self._seal.seal(kernel, plan, pdf, handoff, open_=lambda: not self._events.closed))

    def _layout_refusal(self, job: _Job) -> LayoutNotFound | LayoutNotTemplate | None:
        if job.layout_id is None:
            return None
        layout = find_layout(job.definition, job.layout_id)
        if layout is None:
            return LayoutNotFound(job.layout_id)
        if job.op == "fill" and layout.get("kind") != "template":
            return LayoutNotTemplate(job.layout_id)
        return None

    def _validate(self, candidate: PdfResultCandidate) -> HookFindings:
        """Run every validator in order (a `HookRefusedError` stops at once); the findings, merged."""
        findings = HookFindings()
        for validator in self._validators:
            answer = call_hook(validator, self._awaiter, candidate)
            if answer is None:
                continue
            if not isinstance(answer, HookFindings):  # pyright: ignore[reportUnnecessaryIsInstance]
                raise TypeError(f"a PDF result validator answered {type(answer).__name__}, not HookFindings or None")
            findings = findings.merged(answer)
        return findings

    def _throttled(self, context: SubmissionContext, form_key: str | None) -> Throttled | None:
        given = context.throttle_key
        if given is None or self._throttle is None:
            return None
        key = ThrottleKey(
            ip=counted_address(given.ip),
            form_key=form_key,
            principal=given.principal,
            kind=ThrottleKind.PDF,
            channel=context.channel,
        )
        answer = resolve(self._throttle.check(key), self._awaiter, what="the throttle")
        return Throttled(answer.retry_after, key) if isinstance(answer, Deny) else None

    def _available(self) -> PdfKernel:
        try:
            return self._kernel()
        except (PdfUnavailableError, ProgramUnavailableError) as error:
            logger.warning("PDFs cannot be made now (%s)", error)
            raise _Stop(_unavailable(_UNAVAILABLE, error)) from None

    def _run[T](self, call: Callable[[], T]) -> T:
        """Make one program call; a run the engine could not make is the `Unavailable` answer."""
        try:
            return call()
        except SandboxError as error:
            code = error.code if error.code in _RUN_ANSWERS else _UNAVAILABLE  # a failed run keeps its own code
            logger.warning("a PDF run gave no answer (%s)", error.reason)
            raise _Stop(_unavailable(code, error)) from None
        except EngineBusyError as error:
            raise _Stop(_unavailable(_BUSY, error)) from None
        except StrayBoundError as error:
            logger.warning("a PDF run could not be made (%s)", type(error).__name__)
            raise _Stop(Unavailable(_UNAVAILABLE, _STRAYS_REASON, error)) from None
        except (EngineClosedError, ProgramUnavailableError, PdfUnavailableError) as error:
            logger.warning("a PDF run could not be made (%s)", type(error).__name__)
            raise _Stop(_unavailable(_UNAVAILABLE, error)) from None

    def _known_certificates(self) -> tuple[bytes, ...]:
        """Return the certificates verify tells the program it knows: the server's chain first, then the rest, once."""
        signer = self._seal.server_signer
        groups: list[Sequence[bytes]] = [
            signer.certificates() if signer is not None else (),
            self._known,
            self._policy.site_certificates,
            self._policy.retired_certificates,
        ]
        seen: set[bytes] = set()
        kept: list[bytes] = []
        for group in groups:
            for item in group:
                der = bytes(item)
                if der not in seen:
                    seen.add(der)
                    kept.append(der)
        return tuple(kept)


def _not_used(op: PdfOperation, produced: PdfProduced) -> bool:
    """Say whether the program printed a layout of its own making for one named by id."""
    return produced.layout_kind == "derived" or (op == "fill" and produced.layout_kind != "template")


def _form_key_of(form: FormRef, document: object) -> str | None:
    """Return the form a document names (what the throttle counts under), read without judging anything."""
    if form.key is not None:
        return form.key
    if not isinstance(document, Mapping):
        return None
    given = cast("Mapping[str, object]", document)
    # a signed wrapper carries the envelope as its payload: the form counted is the form the dry run judges
    envelope = given.get("payload") if "payload" in given else given
    if not isinstance(envelope, Mapping):
        return None
    context = cast("Mapping[str, object]", envelope).get("versionContext")
    named = cast("Mapping[str, object]", context).get("form") if isinstance(context, Mapping) else None
    form_id = cast("Mapping[str, object]", named).get("id") if isinstance(named, Mapping) else None
    return form_id if isinstance(form_id, str) else None


def _options_of(job: _Job) -> dict[str, JsonValue]:
    """Return the job's option snapshot; items it cannot be made from never stop the print."""
    if not job.source_items:
        return {}
    try:
        return option_snapshot(job.definition, job.source_items, job.values)
    except Exception as error:
        logger.warning("a PDF is printed without its option labels (%s)", type(error).__name__)
        return {}


def _document_request(job: _Job, draft: PdfRequestDraft, host: HostOptions) -> dict[str, JsonValue]:
    """Return the `document` request of a job after its customizers (the kernel service adds `abi` and `op`)."""
    request: dict[str, JsonValue] = {
        "form": job.definition.get("root"),
        "values": dict(job.values),
        "locale": job.locale,
        "env": dict(draft.env),
        "fonts": cast("JsonValue", list(draft.fonts)),
        # `today`, `formulaErrors` and `riskyPatterns`, as the validation run was given them
        **host.context_keys(),
    }
    block = job.definition.get("pdf")
    if isinstance(block, dict):
        request["pdf"] = block
    form_translations = job.definition.get("translations")
    if isinstance(form_translations, dict):
        # The form's own map, for the layout's texts; the host catalog rides beside it as `translations`.
        request["formTranslations"] = form_translations
    kinds = job.definition.get("kinds")
    if isinstance(kinds, dict) and kinds:
        # The engine type each plugin or design-system type is printed as.
        request["kinds"] = kinds
    snapshot = _options_of(job)
    if snapshot:
        request["optionSnapshot"] = snapshot
    if job.catalog:
        request["translations"] = dict(job.catalog)
    if job.layout_id is not None:
        request["layoutId"] = job.layout_id
    if draft.options:
        request["options"] = dict(draft.options)
    if draft.host_context or job.host_context is not None:
        # the verdict's context, present even when empty (every `host.` rule judged), and what a customizer added
        request["hostContext"] = dict(draft.host_context)
    if draft.attachments:
        request["attachments"] = cast("JsonValue", list(draft.attachments))
    return request
