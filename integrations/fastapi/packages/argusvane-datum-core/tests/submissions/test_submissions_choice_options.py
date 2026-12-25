"""The caller's `choice_options`: the options it drew for a choice, by component id, as the run's `choiceOptions`.

`SubmissionService.submit`, `validate`, `test` and `pdf_check` (and the observed and async faces, and the PDF service's
`render`, `fill` and `sign`) take it per call. It rides the run context as `choiceOptions` (absent when None), a plain
copy, and is never read from the body. One the sandbox cannot take (not an object, an entry that is not a list, a key
that is not text, a value JSON cannot carry, past the host context's bounds) is the caller's bug: `Unavailable`
`server.unavailable`, logged with the reason, before any run. On the real engine a choice it names is held to exactly
its list; one the definition gives no options, no source and no entry takes any answer of its shape. A call that gives
none asks `Datum(choice_options_provider=...)` instead (the argument wins); its answer is held alike, for the dry run
behind a PDF as for the others.
"""

import logging
import math
from collections.abc import Generator, Mapping
from contextlib import contextmanager
from typing import Any

import pytest
from pdf_support import started_pdf
from submissions_support import FORM as FORM_KEY
from submissions_support import ThreadLoopAwaiter, bus, envelope, journey_check, started, wrapped

from datum_core import Datum, DatumConfig
from datum_core.aio import AsyncPdfService, AsyncRunner, AsyncSubmissionService
from datum_core.canonical import canonical_digest
from datum_core.forms import StoredDefinition
from datum_core.loggers import SUBMISSIONS
from datum_core.pdf.outcomes import Printed
from datum_core.submissions import (
    Accepted,
    AcceptedSubmission,
    Checked,
    DryRun,
    FormRef,
    PdfChecked,
    Rejected,
    SubmissionReceipt,
    SubmissionService,
    Unavailable,
)

DRAWN: dict[str, Any] = {"province": [{"value": "ON", "label": "Ontario"}, {"value": "QC", "label": "Quebec"}]}
MODES = ["submit", "validate", "test", "pdf"]


def call(service: SubmissionService, mode: str, choice_options: Any = None, document: Any = None) -> Any:
    given = document or envelope()
    if mode == "submit":
        return service.submit(FormRef.from_document(), wrapped(given), bus(), choice_options=choice_options)
    if mode == "validate":
        return service.validate(FormRef.from_document(), journey_check(given), bus(), choice_options=choice_options)
    if mode == "pdf":
        return service.pdf_check(FormRef.from_document(), given, bus(), choice_options=choice_options)
    return service.test(FormRef.from_document(), wrapped(given), bus(), choice_options=choice_options)


def run_context(rig: Any) -> dict[str, Any]:
    assert rig.sandbox.validations, rig.trail
    return rig.sandbox.validations[-1][0]  # type: ignore[no-any-return]


# -- what the run is handed ------------------------------------------------------------------------------------------
@pytest.mark.parametrize("mode", MODES)
def test_without_choice_options_the_run_context_has_none(mode: str) -> None:
    with started() as rig:
        call(rig.service, mode)
        assert "choiceOptions" not in run_context(rig)


@pytest.mark.parametrize("mode", MODES)
def test_the_callers_choice_options_ride_the_run_context_in_every_mode(mode: str) -> None:
    with started() as rig:
        call(rig.service, mode, DRAWN)
        assert run_context(rig)["choiceOptions"] == DRAWN


def test_an_empty_object_and_an_empty_list_are_sent_as_given() -> None:
    with started() as rig:
        call(rig.service, "validate", {})
        assert run_context(rig)["choiceOptions"] == {}
        call(rig.service, "validate", {"province": []})
        assert run_context(rig)["choiceOptions"] == {"province": []}


def test_the_run_reads_a_copy_so_a_caller_that_changes_its_object_after_changes_nothing() -> None:
    kept: dict[str, Any] = {"province": [{"value": "ON"}]}
    with started() as rig:
        call(rig.service, "validate", kept)
        kept["province"].append({"value": "QC"})
        kept["other"] = []
        assert run_context(rig)["choiceOptions"] == {"province": [{"value": "ON"}]}


def test_a_tuple_of_options_is_a_list() -> None:
    with started() as rig:
        call(rig.service, "validate", {"province": ({"value": "ON"},)})
        assert run_context(rig)["choiceOptions"] == {"province": [{"value": "ON"}]}


def test_choice_options_forged_in_the_body_never_reach_the_run() -> None:
    forged = envelope(extra={"choiceOptions": DRAWN})
    with started() as rig:
        call(rig.service, "validate", document=forged)
        assert "choiceOptions" not in run_context(rig)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.mark.anyio
async def test_the_async_face_hands_them_on_in_every_mode() -> None:
    with started() as rig:
        facade = AsyncSubmissionService(rig.service, AsyncRunner(worker_threads=2, wait=1.0, shutdown_grace=2.0))
        await facade.submit(FormRef.from_document(), wrapped(envelope()), bus(), choice_options=DRAWN)
        assert run_context(rig)["choiceOptions"] == DRAWN
        await facade.validate(FormRef.from_document(), journey_check(envelope()), bus(), choice_options={"a": []})
        assert run_context(rig)["choiceOptions"] == {"a": []}
        await facade.test(FormRef.from_document(), wrapped(envelope()), bus(), choice_options={"b": []})
        assert run_context(rig)["choiceOptions"] == {"b": []}


# -- the caller's own bug fails closed -------------------------------------------------------------------------------
BAD = [
    pytest.param([{"value": "ON"}], id="a list"),
    pytest.param("ON", id="text"),
    pytest.param({"province": "ON"}, id="an entry that is text"),
    pytest.param({"province": {"value": "ON"}}, id="an entry that is an object"),
    pytest.param({"province": None}, id="an entry that is null"),
    pytest.param({1: []}, id="a key that is not text"),
    pytest.param({"province": [{"value": math.nan}]}, id="NaN"),
    pytest.param({"province": [{"value": object()}]}, id="a value with no JSON form"),
    pytest.param({"province": [{"value": "\ud800"}]}, id="a lone surrogate"),
    pytest.param({"province": [0] * 1_000_000}, id="1,000,001 values"),
]


@pytest.mark.parametrize("given", BAD)
@pytest.mark.parametrize("mode", MODES)
def test_choice_options_the_program_cannot_take_are_server_unavailable_and_run_nothing(
    given: object, mode: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.ERROR, SUBMISSIONS), started() as rig:
        outcome = call(rig.service, mode, given)
        assert rig.sandbox.validations == []
    assert isinstance(outcome, Unavailable), outcome
    assert outcome.code == "server.unavailable"
    assert any("choice options" in record.getMessage() for record in caplog.records)
    assert "Ontario" not in caplog.text
    assert not rig.handler.calls


# -- on the real engine ------------------------------------------------------------------------------------------------
FORM_ID = "drawn-form"
FORM: dict[str, Any] = {
    "id": FORM_ID,
    "version": "1",
    "schemaVersion": "1",
    "root": {
        "id": "form",
        "type": "form",
        "configuration": {},
        "children": {
            "content": [
                # Its options come from a source the host's renderer names at a path of its own, not at data.sourceId.
                {"id": "province", "type": "select", "configuration": {"lookup": {"source": "provinces"}}},
            ]
        },
    },
}


class Repository:
    def current(self, key: str) -> StoredDefinition | None:
        return StoredDefinition(key, FORM, canonical_digest(FORM)) if key == FORM_ID else None


def handle(accepted: AcceptedSubmission) -> SubmissionReceipt:
    return SubmissionReceipt(id=f"id-{accepted.digest[:8]}", reference="R")


@contextmanager
def real_datum(request: pytest.FixtureRequest) -> Generator[Datum]:
    if hasattr(request.config, "workerinput"):
        pytest.skip("tests marked runtime never run under xdist: run them in one process")
    datum = Datum(
        config=DatumConfig.model_validate({"runtime": {"warm_up_runs": 1}}),
        form_repository=Repository(),
        handler=handle,
    )
    datum.start()
    try:
        yield datum
    finally:
        datum.stop()


def post(datum: Datum, province: object, choice_options: Mapping[str, Any] | None = None) -> Any:
    document = envelope(form=FORM_ID, values={"province": province})
    return datum.submission_service.submit(
        FormRef.from_document(), wrapped(document), bus(), choice_options=choice_options
    )


def refusals(outcome: Any) -> list[tuple[str, str]]:
    assert isinstance(outcome, Rejected), outcome
    return sorted((code, field or "") for field, code, _ in outcome.errors)


@pytest.mark.runtime
def test_the_real_engine_holds_a_drawn_choice_to_the_options_the_caller_gave(request: pytest.FixtureRequest) -> None:
    with real_datum(request) as datum:
        assert isinstance(post(datum, "QC", DRAWN), Accepted)
        assert refusals(post(datum, "ZZ", DRAWN)) == [("option.notAllowed", "province")]
        assert refusals(post(datum, "QC", {"province": []})) == [("option.notAllowed", "province")]
        assert refusals(post(datum, "QC", {"province": [{"value": "ON"}]})) == [("option.notAllowed", "province")]


@pytest.mark.runtime
def test_the_real_engine_takes_any_text_for_it_without_options_and_still_holds_the_shape(
    request: pytest.FixtureRequest,
) -> None:
    with real_datum(request) as datum:
        assert isinstance(post(datum, "ZZ"), Accepted)
        assert refusals(post(datum, 5)) == [("option.notAllowed", "province")]


@pytest.mark.runtime
def test_the_real_engines_check_dry_run_and_pdf_check_read_them_too(request: pytest.FixtureRequest) -> None:
    with real_datum(request) as datum:
        document = envelope(form=FORM_ID, values={"province": "ZZ"})
        service = datum.submission_service
        checked = service.validate(FormRef.from_document(), journey_check(document), bus(), choice_options=DRAWN)
        assert isinstance(checked, Checked)
        assert [code for _, code, _ in checked.errors] == ["option.notAllowed"]
        dry = service.test(FormRef.from_document(), wrapped(document), bus(), choice_options=DRAWN)
        assert isinstance(dry, DryRun)
        assert dry.accepted is False
        assert refusals(service.pdf_check(FormRef.from_document(), document, bus(), choice_options=DRAWN)) == [
            ("option.notAllowed", "province")
        ]
        inside = envelope(form=FORM_ID, values={"province": "QC"})
        printable = service.pdf_check(FormRef.from_document(), inside, bus(), choice_options=DRAWN)
        assert isinstance(printable, PdfChecked), printable


# -- the host's provider (`Datum(choice_options_provider=...)`) ------------------------------------------------------
class Provider:
    """A `ChoiceOptionsProvider` that records what it was asked and answers `answer` (or raises `error`)."""

    def __init__(self, answer: Any = DRAWN, error: Exception | None = None) -> None:
        self.answer = answer
        self.error = error
        self.asked: list[tuple[str, Any]] = []

    def __call__(self, form_key: str, context: Any) -> Any:
        self.asked.append((form_key, context))
        if self.error is not None:
            raise self.error
        return self.answer


@pytest.mark.parametrize("mode", MODES)
def test_without_an_argument_the_providers_options_ride_the_run_context(mode: str) -> None:
    provider = Provider()
    with started(choice_options_provider=provider) as rig:
        call(rig.service, mode)
        assert run_context(rig)["choiceOptions"] == DRAWN
    assert [key for key, _ in provider.asked] == [FORM_KEY]
    assert provider.asked[0][1].channel == "bus"


@pytest.mark.parametrize("mode", MODES)
def test_the_callers_argument_wins_over_the_provider_which_is_not_asked(mode: str) -> None:
    provider = Provider()
    with started(choice_options_provider=provider) as rig:
        call(rig.service, mode, {"province": [{"value": "ZZ"}]})
        assert run_context(rig)["choiceOptions"] == {"province": [{"value": "ZZ"}]}
        call(rig.service, mode, {})
        assert run_context(rig)["choiceOptions"] == {}
    assert provider.asked == []


def test_a_provider_that_answers_none_sends_none() -> None:
    with started(choice_options_provider=Provider(None)) as rig:
        call(rig.service, "validate")
        assert "choiceOptions" not in run_context(rig)


def test_the_provider_answers_over_choice_options_forged_in_the_body() -> None:
    forged = envelope(extra={"choiceOptions": {"province": [{"value": "ZZ"}]}})
    with started(choice_options_provider=Provider()) as rig:
        call(rig.service, "validate", document=forged)
        assert run_context(rig)["choiceOptions"] == DRAWN


def test_the_provider_is_asked_once_for_the_dry_run_behind_a_pdf() -> None:
    provider = Provider()
    with started(choice_options_provider=provider) as rig:
        outcome = rig.service.pdf_check(FormRef.from_document(), envelope(), bus())
        assert run_context(rig)["choiceOptions"] == DRAWN
    assert isinstance(outcome, PdfChecked), outcome
    assert [key for key, _ in provider.asked] == [FORM_KEY]


def test_an_async_provider_is_awaited_through_the_awaiter() -> None:
    async def drawn(form_key: str, context: Any) -> Any:
        return DRAWN

    awaiter = ThreadLoopAwaiter()
    try:
        with started(awaiter=awaiter, choice_options_provider=drawn) as rig:
            call(rig.service, "validate")
            assert run_context(rig)["choiceOptions"] == DRAWN
    finally:
        awaiter.close()


@pytest.mark.parametrize(
    "provider",
    [
        pytest.param(Provider(error=RuntimeError("down")), id="a raise"),
        pytest.param(Provider([{"value": "ON"}]), id="a list"),
        pytest.param(Provider({"province": "ON"}), id="an entry that is text"),
        pytest.param(Provider({"province": [{"value": math.nan}]}), id="NaN"),
    ],
)
@pytest.mark.parametrize("mode", MODES)
def test_a_provider_that_fails_or_answers_what_the_program_cannot_take_is_server_unavailable(
    provider: Provider, mode: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.ERROR, SUBMISSIONS), started(choice_options_provider=provider) as rig:
        outcome = call(rig.service, mode)
        assert rig.sandbox.validations == []
    assert isinstance(outcome, Unavailable), outcome
    assert outcome.code == "server.unavailable"
    assert not rig.handler.calls
    if provider.error is None:
        assert any("choice options provider" in record.getMessage() for record in caplog.records)


def test_a_provider_that_is_not_callable_is_a_type_error() -> None:
    with pytest.raises(TypeError, match="choice_options_provider"):
        Datum(choice_options_provider=DRAWN)  # type: ignore[arg-type]


# -- the PDF service's dry run (`render`, `fill`, `sign`, and their async twins) -------------------------------------
UNSEALED: dict[str, Any] = {"pdf": {"seal": {"enabled": False}}}


def test_a_pdf_render_without_an_argument_holds_the_answers_to_the_providers_options() -> None:
    provider = Provider()
    with started_pdf(UNSEALED, choice_options_provider=provider) as rig:
        assert isinstance(rig.render(), Printed)
        assert run_context(rig)["choiceOptions"] == DRAWN
    assert [key for key, _ in provider.asked] == [FORM_KEY]


def test_a_pdf_renders_own_choice_options_win_over_the_provider() -> None:
    provider = Provider()
    with started_pdf(UNSEALED, choice_options_provider=provider) as rig:
        assert isinstance(rig.render(choice_options={"province": []}), Printed)
        assert run_context(rig)["choiceOptions"] == {"province": []}
    assert provider.asked == []


@pytest.mark.anyio
async def test_the_async_pdf_face_hands_them_on() -> None:
    with started_pdf(UNSEALED) as rig:
        facade = AsyncPdfService(rig.service, AsyncRunner(worker_threads=2, wait=1.0, shutdown_grace=2.0))
        answer = await facade.render(FormRef.from_document(), envelope(), bus(), choice_options=DRAWN)
        assert isinstance(answer, Printed), answer
        assert run_context(rig)["choiceOptions"] == DRAWN


def test_a_provider_that_raises_refuses_the_pdf_before_any_run_or_print() -> None:
    provider = Provider(error=RuntimeError("down"))
    with started_pdf(UNSEALED, choice_options_provider=provider) as rig:
        outcome = rig.render()
        assert rig.sandbox.validations == []
        assert rig.runtime.ops() == []
    assert isinstance(outcome, Unavailable), outcome
    assert outcome.code == "server.unavailable"
