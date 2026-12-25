"""The definition's `kinds` map rides in every validation run's context and in a PDF job.

The map says which engine type a plugin's or a design system's type is read as. The programs read the request, never
the definition: without the map the sandbox checks such a field as nothing and the PDF prints it as text. The last test
(marker `runtime`) sends a mapped form's bad answers through the submission service to the real sandbox.
"""

from typing import Any

import pytest
from pdf_support import pdf_definition, started_pdf
from submissions_support import Repository, bus, definition, envelope, journey_check, started, wrapped

from datum_core import Datum, DatumConfig
from datum_core.submissions import Accepted, FormRef, Rejected

KINDS = {"gcds-date": "date", "gcds-checkbox": "checkbox"}
NO_SEAL = {"pdf": {"seal": {"enabled": False}}}


def test_every_validation_run_carries_the_definitions_kinds_map() -> None:
    with started(form_repository=Repository([], {**definition(), "kinds": KINDS})) as rig:
        rig.submit(envelope(), bus())
        rig.service.validate(FormRef.from_document(), journey_check(envelope()), bus())
        rig.service.test(FormRef.from_document(), {"document": envelope()}, bus())
        contexts = [context for context, _rules, _real in rig.sandbox.validations]
    assert [context["kinds"] for context in contexts] == [KINDS] * 3


@pytest.mark.parametrize("form", [definition(), {**definition(), "kinds": {}}])
def test_a_validation_run_of_a_definition_with_no_mapped_type_carries_no_key(form: dict[str, Any]) -> None:
    with started(form_repository=Repository([], form)) as rig:
        rig.submit(envelope(), bus())
        (context, _rules, _real) = rig.sandbox.validations[-1]
    assert "kinds" not in context


def test_a_pdf_job_carries_the_definitions_kinds_map_only_when_it_names_a_type() -> None:
    with started_pdf(NO_SEAL, form={**pdf_definition(), "kinds": KINDS}) as rig:
        rig.render()
        rig.render_submission()
        assert [request["kinds"] for request in rig.runtime.requests("document")] == [KINDS] * 2
    with started_pdf(NO_SEAL, form={**pdf_definition(), "kinds": {}}) as rig:
        rig.render()
        (request,) = rig.runtime.requests("document")
    assert "kinds" not in request


MAPPED: dict[str, Any] = {
    "id": "contact",
    "version": "1",
    "kinds": KINDS,
    "root": {
        "id": "root",
        "type": "form",
        "configuration": {},
        "children": {
            "content": [
                {"id": "agree", "type": "gcds-checkbox", "configuration": {"label": "I agree", "required": True}},
                {"id": "born", "type": "gcds-date", "configuration": {"label": "Born", "min": "1900-01-01"}},
            ]
        },
    },
}


@pytest.mark.runtime
def test_the_real_sandbox_checks_a_mapped_type_as_its_base(request: pytest.FixtureRequest) -> None:
    if hasattr(request.config, "workerinput"):
        pytest.skip("tests marked runtime never run under xdist: run them in one process")
    datum = Datum(
        config=DatumConfig.model_validate({"runtime": {"warm_up_runs": 1}}), form_repository=Repository([], MAPPED)
    )
    datum.start()
    try:
        service = datum.submission_service
        refused = service.submit(
            FormRef.from_document(), wrapped(envelope(values={"agree": False, "born": "not a date"})), bus()
        )
        accepted = service.submit(
            FormRef.from_document(), wrapped(envelope(values={"agree": True, "born": "1990-05-01"})), bus()
        )
    finally:
        datum.stop()
    assert isinstance(refused, Rejected)
    assert {(field, code) for field, code, _message in refused.errors} == {("agree", "required"), ("born", "date")}
    assert isinstance(accepted, Accepted)
