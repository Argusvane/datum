"""What the application's validators see and may say on a check of one page (`SubmissionService.validate`).

Someone on page 1 has not filled in page 2, so the run blocks there and gives no `values`. A check asks for the fold's
`submittable` answers (`reportFold`) and hands those to the validators, whose findings are held to the page as the
program's own are. A delivery, a dry run and the PDF check are judged whole. The last tests (marker `runtime`) run the
real program.
"""

from collections.abc import Generator, Mapping
from typing import Any

import pytest
from submissions_support import bus, envelope, journey_check, started, wrapped

from datum_core import Datum, DatumConfig
from datum_core.canonical import canonical_digest
from datum_core.forms import StoredDefinition
from datum_core.hooks import HookFindings, HookProblem
from datum_core.submissions import (
    Accepted,
    AcceptedSubmission,
    Checked,
    DryRun,
    FormRef,
    Rejected,
    SubmissionContext,
    SubmissionReceipt,
    Unavailable,
    ValidatedSubmission,
    ValidationScope,
)
from datum_sandbox.protocol import SandboxResult

FORM_ID = "trip"


def text(component: str) -> dict[str, Any]:
    return {"id": component, "type": "text", "configuration": {"label": component, "required": True}}


AGE: dict[str, Any] = {"id": "age", "type": "number", "configuration": {"label": "age"}}
FORM: dict[str, Any] = {
    "id": FORM_ID,
    "version": "1",
    "schemaVersion": "1",
    "root": {
        "id": "form",
        "type": "form",
        "configuration": {},
        "children": {"content": [text("reg"), text("city"), AGE]},
    },
    "journey": {
        "journeys": [
            {
                "id": "main",
                "pages": [
                    {"id": "p1", "components": ["reg"]},
                    {"id": "p2", "components": ["city", "age"]},
                ],
            }
        ]
    },
}


class Repository:
    def current(self, key: str) -> StoredDefinition | None:
        return StoredDefinition(key, FORM, canonical_digest(FORM)) if key == FORM_ID else None


class Registry:
    """A validator that keeps what it was handed, and judges the two answers together as a register would."""

    def __init__(self) -> None:
        self.seen: list[ValidatedSubmission] = []
        self.needs_city = True

    def __call__(self, submission: ValidatedSubmission, context: SubmissionContext) -> HookFindings | None:
        self.seen.append(submission)
        errors: list[HookProblem] = []
        warnings: list[HookProblem] = []
        reg = submission.values.get("reg")
        if reg == "BAD":
            errors.append(HookProblem("reg", "reg.unknown", "Not in the register."))
        if reg == "OLD":
            warnings.append(HookProblem("reg", "reg.old", "Renew it soon."))
        if self.needs_city and "city" not in submission.values:
            errors.append(HookProblem("city", "city.needed", "Which city?"))
            warnings.append(HookProblem("city", "city.later", "You will be asked for a city."))
        return HookFindings(tuple(errors), tuple(warnings))


def page_check(service: Any, page: str, values: Mapping[str, Any]) -> Checked:
    body = journey_check(envelope(form=FORM_ID, values=values), "page", pageId=page)
    outcome = service.validate(FormRef.from_document(), body, bus())
    assert isinstance(outcome, Checked), outcome
    return outcome


def codes(items: Any) -> list[tuple[str | None, str]]:
    return [(item[0], item[1]) for item in items]


# -- over a recording sandbox ------------------------------------------------------------------------------------------
@pytest.mark.parametrize("call", ["submit", "validate", "test", "pdf"])
def test_only_a_check_asks_for_the_answers_the_fold_judged(call: str) -> None:
    document = envelope()
    with started() as rig:
        if call == "submit":
            rig.submit(document)
        elif call == "validate":
            rig.service.validate(FormRef.from_document(), journey_check(document), bus())
        elif call == "test":
            rig.service.test(FormRef.from_document(), wrapped(document), bus())
        else:
            rig.service.pdf_check(FormRef.from_document(), document, bus())
        ((sent, _, _),) = rig.sandbox.validations
    assert sent.get("reportFold") == (True if call == "validate" else None)


def test_a_run_with_no_answers_skips_the_validators_and_says_so() -> None:
    registry = Registry()
    with started(form_repository=Repository(), validators=[registry]) as rig:
        rig.sandbox.verdict = SandboxResult({"errors": [], "pageComponentIds": ["reg"]}, 0.01)
        outcome = page_check(rig.service, "p1", {"reg": "R1"})
    assert registry.seen == []
    assert outcome.accepted
    assert outcome.notes == ((None, "server.skipped", "info", None),)


def test_a_page_check_whose_run_named_no_components_is_no_verdict() -> None:
    registry = Registry()
    with started(form_repository=Repository(), validators=[registry]) as rig:
        rig.sandbox.verdict = SandboxResult({"errors": [], "values": {"reg": "R1"}}, 0.01)
        body = journey_check(envelope(form=FORM_ID, values={"reg": "R1"}), "page", pageId="p1")
        outcome = rig.service.validate(FormRef.from_document(), body, bus())
    assert isinstance(outcome, Unavailable)
    assert outcome.code == "validator_unavailable"
    assert registry.seen == []


def test_a_check_of_the_whole_journey_keeps_every_finding() -> None:
    registry = Registry()
    with started(form_repository=Repository(), validators=[registry]) as rig:
        body = journey_check(envelope(form=FORM_ID, values={"reg": "BAD"}))
        outcome = rig.service.validate(FormRef.from_document(), body, bus())
    assert isinstance(outcome, Checked)
    assert codes(outcome.errors) == [("reg", "reg.unknown"), ("city", "city.needed")]
    assert registry.seen[0].scope == ValidationScope("journey", "main")


def test_a_validated_submission_built_by_hand_needs_no_scope() -> None:
    assert ValidatedSubmission("contact", {}, "00").scope == ValidationScope("submission", None, None, None)


# -- on the real engine ------------------------------------------------------------------------------------------------
@pytest.fixture(scope="module")
def registry() -> Registry:
    return Registry()


@pytest.fixture(scope="module")
def real(request: pytest.FixtureRequest, registry: Registry) -> Generator[Datum]:
    if hasattr(request.config, "workerinput"):
        pytest.skip("tests marked runtime never run under xdist: run them in one process")

    def handle(accepted: AcceptedSubmission) -> SubmissionReceipt:
        return SubmissionReceipt(id="1", reference="R")

    datum = Datum(
        config=DatumConfig.model_validate({"runtime": {"warm_up_runs": 1}}),
        form_repository=Repository(),
        handler=handle,
        validators=[registry],
    )
    datum.start()
    try:
        yield datum
    finally:
        datum.stop()


@pytest.mark.runtime
def test_a_right_first_page_passes_while_a_later_required_page_is_empty(real: Datum, registry: Registry) -> None:
    registry.seen.clear()
    outcome = page_check(real.submission_service, "p1", {"reg": "R1"})
    (seen,) = registry.seen
    assert dict(seen.values) == {"reg": "R1"}
    assert seen.scope == ValidationScope("page", "main", "p1", ("reg",))
    assert (outcome.accepted, outcome.errors, outcome.notes) == (True, (), ())  # nothing about page 2


@pytest.mark.runtime
def test_a_bad_answer_does_not_pass_because_a_later_required_page_is_empty(real: Datum, registry: Registry) -> None:
    registry.needs_city = False  # it judges only the answers that are there
    try:
        outcome = page_check(real.submission_service, "p1", {"reg": "BAD"})
    finally:
        registry.needs_city = True
    assert not outcome.accepted
    assert codes(outcome.errors) == [("reg", "reg.unknown")]


@pytest.mark.runtime
def test_a_page_check_hands_over_another_pages_refused_answer_as_it_is(real: Datum, registry: Registry) -> None:
    refused = page_check(real.submission_service, "p2", {"reg": "R1", "city": "Oslo", "age": "abc"})
    assert [field for field, _ in codes(refused.errors)] == ["age"]
    registry.seen.clear()
    outcome = page_check(real.submission_service, "p1", {"reg": "R1", "age": "abc"})
    (seen,) = registry.seen
    assert dict(seen.values) == {"reg": "R1", "age": "abc"}
    assert seen.scope.component_ids == ("reg",)  # the only answers a validator may trust here
    assert (outcome.accepted, outcome.errors, outcome.notes) == (True, (), ())


@pytest.mark.runtime
def test_a_page_shows_no_error_and_no_warning_of_another_page(real: Datum) -> None:
    for reg in ("BAD", "OLD"):
        outcome = page_check(real.submission_service, "p2", {"reg": reg, "city": "Oslo"})
        assert (outcome.accepted, outcome.errors, outcome.notes) == (True, (), ())
    assert codes(page_check(real.submission_service, "p1", {"reg": "OLD"}).notes) == [("reg", "reg.old")]


@pytest.mark.runtime
def test_a_delivery_and_a_dry_run_keep_every_finding(real: Datum, registry: Registry) -> None:
    service = real.submission_service
    document = envelope(form=FORM_ID, values={"reg": "BAD", "city": "Oslo"})
    registry.seen.clear()
    delivered = service.submit(FormRef.from_document(), wrapped(document), bus())
    tried = service.test(FormRef.from_document(), wrapped(document), bus())
    assert isinstance(delivered, Rejected)
    assert isinstance(tried, DryRun)
    assert codes(delivered.errors) == codes(tried.errors) == [("reg", "reg.unknown")]
    assert [seen.scope for seen in registry.seen] == [ValidationScope("submission", "main")] * 2
    accepted = service.submit(
        FormRef.from_document(), wrapped(envelope(form=FORM_ID, values={"reg": "OLD", "city": "Oslo"})), bus()
    )
    assert isinstance(accepted, Accepted)
    assert [warning.code for warning in accepted.warnings] == ["reg.old"]
