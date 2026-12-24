"""The values a submission travels as: the form it names, who sent it, what the hooks and the handler are handed.

Every record is a frozen, slotted dataclass. None of them names a transport: a queue consumer, a batch import and a
route build the same `SubmissionContext`, and only its `channel` word tells them apart.
"""

import enum
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Final, Literal

from datum_core.config.models import LogLevel, UnknownFields
from datum_core.hooks import HookProblem
from datum_core.throttle import ThrottleKey
from datum_sandbox.json import JsonValue

__all__ = [
    "AcceptedSubmission",
    "ChoiceOptions",
    "FormRef",
    "IncomingSubmission",
    "JourneyCheck",
    "RunSettings",
    "SubmissionContext",
    "SubmissionError",
    "SubmissionMode",
    "SubmissionNote",
    "SubmissionReceipt",
    "ValidatedSubmission",
    "ValidationScope",
]

_CHANNEL: Final = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/\-]{0,63}")

type SubmissionError = tuple[str | None, str, str | None]
"""One error of a verdict: (component id or None, code, message or None).

The message is the text the sandbox or a hook gave the item (None when it gave none or an empty one); the sandbox's
words are the form's own, never its stderr."""

type SubmissionNote = tuple[str | None, str, str, str | None]
"""One non-blocking item of a verdict: (component id or None, code, severity `warning` or `info`, message or None).

The message is the one the sandbox or a validator gave (text for a person; None when it gave none or gave an empty
one). Carried on the authoring surfaces (`Checked`, the dry-run report), never on an accepted submission."""

type ChoiceOptions = Mapping[str, Sequence[Mapping[str, JsonValue]]]
"""The options the host drew for its choices, by component id: each a list of `{"value": ..., "label": ...}`.

The run context's `choiceOptions`: for a choice whose source the host's renderer names at a property path of its own,
which the definition does not carry at `data.sourceId`. The run holds that component's answer to exactly these values,
over whatever the definition says about its options; an empty list allows nothing. Passed per call
(`SubmissionService.submit`, `validate`, `test`), never read from the body."""


class SubmissionMode(enum.StrEnum):
    """What a call asks of the pipeline: a delivery, a check that keeps nothing, a dry run, or the PDF routes' check."""

    SUBMIT = "submit"
    VALIDATE = "validate"
    TEST = "test"
    PDF = "pdf"


@dataclass(frozen=True, slots=True)
class FormRef:
    """Which form a call judges.

    `from_document()` judges the one the document names; `of(key)` also refuses a document naming another form
    (`Malformed`, before anything is asked).
    """

    key: str | None = None

    @classmethod
    def from_document(cls) -> "FormRef":
        """Judge the form the document names (`versionContext.form.id`)."""
        return cls(None)

    @classmethod
    def of(cls, key: str) -> "FormRef":
        """Judge the form `key`; a document naming another form is malformed."""
        return cls(key)


@dataclass(frozen=True, slots=True)
class SubmissionContext:
    """Who sent a document and how. Every hook and every submission event sees `channel`.

    `channel` is `http`, `bus`, `sync`, `other`, or any word of 1 to 64 letters, digits and `. _ : / -` that starts
    with a letter or a digit (a `ValueError` otherwise). The rest is optional and `None` when the caller has none:
    `principal` (the application's), `remote_address`, `user_agent`, `headers` (read-only), `throttle_key` (a
    caller with none is not counted; the service completes the form and the kind) and `body_digest` (the SHA-256
    of the raw bytes a route read).
    """

    channel: str
    principal: object | None = None
    remote_address: str | None = None
    user_agent: str | None = None
    headers: Mapping[str, str] | None = None
    throttle_key: ThrottleKey | None = None
    body_digest: str | None = None

    def __post_init__(self) -> None:
        """Hold the channel to its word rule and freeze the headers."""
        if _CHANNEL.fullmatch(self.channel) is None:
            raise ValueError(
                "a submission channel is 1 to 64 letters, digits and . _ : / -, starting with a letter or a digit"
            )
        if self.headers is not None and not isinstance(self.headers, MappingProxyType):
            object.__setattr__(self, "headers", MappingProxyType(dict(self.headers)))


@dataclass(frozen=True, slots=True)
class JourneyCheck:
    """What a `validate` call checks: the whole journey (`journey`) or one page of it (`page`, `page_id`).

    A page check needs the page's id; a page id goes with a page check only (`ValueError` otherwise).
    """

    scope: Literal["journey", "page"] = "journey"
    page_id: str | None = None

    def __post_init__(self) -> None:
        """Hold the scope and the page id together."""
        if self.scope not in {"journey", "page"}:
            raise ValueError('a check\'s scope is "journey" or "page"')
        if self.scope == "page" and not self.page_id:
            raise ValueError("a page check names the page it checks")
        if self.scope == "journey" and self.page_id is not None:
            raise ValueError("a page id goes with a page check only")


@dataclass(frozen=True, slots=True)
class IncomingSubmission:
    """What a pre-check is handed: the form key, the mode and the caller's context (before the definition is read)."""

    form_key: str
    mode: SubmissionMode
    context: SubmissionContext
    version: str | None = None
    locale: str | None = None


@dataclass(frozen=True, slots=True)
class ValidationScope:
    """What a validator is judging: a delivery, or a check of a whole journey or of one of its pages.

    `kind` is `submission` (a delivery, a dry run and the PDF routes' check), `journey` or `page`; it is `journey` too
    when a check judges a form that has no journeys. `journey_id` is `None` when there is no journey, `page_id` unless
    one page is checked. `component_ids` are the components a page check answers for: a finding on any other is left
    out of its answer.
    """

    kind: Literal["submission", "journey", "page"] = "submission"
    journey_id: str | None = None
    page_id: str | None = None
    component_ids: tuple[str, ...] | None = None


@dataclass(frozen=True, slots=True)
class ValidatedSubmission:
    """What a validator is handed: the answers, after a verdict with nothing blocking in what is being judged.

    `digest` is the canonical SHA-256 of the delivered document. For a delivery or a whole journey, `values` are the
    answers the sandbox kept. On a page check (`scope.kind` is `page`) only the checked page has nothing blocking: an
    answer of another page may be missing, or be one the sandbox refused (a wrong type, out of range, an option the
    person may not pick). There a validator trusts only the answers of `scope.component_ids`, and checks the type of
    any other before using it.
    """

    form_key: str
    values: Mapping[str, JsonValue]
    digest: str
    version: str | None = None
    locale: str | None = None
    scope: ValidationScope = field(default_factory=ValidationScope)


@dataclass(frozen=True, slots=True)
class AcceptedSubmission:
    """What the handler is handed: the answers the sandbox kept, the validators' warnings and who sent them.

    Every accepted delivery reaches the handler, a repeated one too: a double click or a proxy's retry may hand it the
    same answers twice, and a handler that must keep one record de-duplicates itself (on a key of its own, never on
    `digest` alone, which two people who give the same answers share). `remote_address` and `user_agent` are `None`
    for a caller that gave none. `host_context` is the copy of what `Datum(host_context=...)` answered for this call
    (the values the form's `host.` paths were judged with), `None` when it supplied none;
    `PdfService.render_submission` draws the record's PDF with it.
    """

    form_key: str
    digest: str
    values: Mapping[str, JsonValue]
    warnings: tuple[HookProblem, ...]
    channel: str
    remote_address: str | None
    user_agent: str | None
    version: str | None = None
    locale: str | None = None
    principal: object | None = None
    host_context: Mapping[str, JsonValue] | None = None


@dataclass(frozen=True, slots=True)
class SubmissionReceipt:
    """What the handler answers: an id, a reference for a person, optional data.

    `receipt` (the handler's own JSON) takes no part in the hash, so receipts can be kept in a set.
    """

    id: str
    reference: str
    receipt: Mapping[str, JsonValue] | None = field(default=None, hash=False)


@dataclass(slots=True)
class RunSettings:
    """The typed draft a host-options customizer may change: the run's words, nothing that names the run.

    The ABI, the op, the program, the form and its id are not on it. A word the program does not read is refused
    after the customizers ran, as a raise is (`Unavailable`, `validator_unavailable`).
    """

    unknown_fields: UnknownFields = UnknownFields.STRIP
    log_level: LogLevel = LogLevel.WARN
