"""The host's row cap (`datum.host.rows_cap`) on the real engine: the most rows a collection may hold.

Unset, the program holds a data grid and a repeating section to 500 rows (`rows.max` at the collection); set, the
host's number is the cap for every form; a value that is no positive whole number stops the configuration.
"""

from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

import pytest
from pydantic import ValidationError
from submissions_support import bus, envelope, wrapped

from datum_core import Datum, DatumConfig
from datum_core.canonical import canonical_digest
from datum_core.forms import StoredDefinition
from datum_core.submissions import Accepted, AcceptedSubmission, FormRef, Rejected, SubmissionReceipt

FORM_ID = "rows-form"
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
                {
                    "id": "people",
                    "type": "repeatingSection",
                    "configuration": {},
                    "collection": {"collectionPath": "people", "itemFields": ["name"]},
                    "children": {"content": [{"id": "name", "type": "text", "configuration": {}}]},
                },
                {
                    "id": "lines",
                    "type": "dataGrid",
                    "configuration": {"initialRows": 0},
                    "collection": {"collectionPath": "lines"},
                    "children": {"content": [{"id": "sku", "type": "text", "configuration": {}}]},
                },
            ]
        },
    },
}


def rows(count: int, key: str) -> list[dict[str, str]]:
    return [{key: f"r{index}"} for index in range(count)]


class Repository:
    def current(self, key: str) -> StoredDefinition | None:
        return StoredDefinition(key, FORM, canonical_digest(FORM)) if key == FORM_ID else None


def handle(accepted: AcceptedSubmission) -> SubmissionReceipt:
    return SubmissionReceipt(id=f"id-{accepted.digest[:8]}", reference="R")


@contextmanager
def real_datum(request: pytest.FixtureRequest, host: dict[str, Any]) -> Generator[Datum]:
    if hasattr(request.config, "workerinput"):
        pytest.skip("tests marked runtime never run under xdist: run them in one process")
    datum = Datum(
        config=DatumConfig.model_validate({"runtime": {"warm_up_runs": 1}, "host": host}),
        form_repository=Repository(),
        handler=handle,
    )
    datum.start()
    try:
        yield datum
    finally:
        datum.stop()


def post(datum: Datum, values: dict[str, Any]) -> Any:
    return datum.submission_service.submit(
        FormRef.from_document(), wrapped(envelope(form=FORM_ID, values=values)), bus()
    )


def refusals(outcome: Any) -> list[tuple[str, str]]:
    assert isinstance(outcome, Rejected)
    return sorted((code, field or "") for field, code, _ in outcome.errors)


@pytest.mark.runtime
def test_with_no_cap_set_the_real_engine_refuses_501_rows_and_takes_500(request: pytest.FixtureRequest) -> None:
    with real_datum(request, {}) as datum:
        assert refusals(post(datum, {"lines": rows(501, "sku")})) == [("rows.max", "lines")]
        assert refusals(post(datum, {"people": rows(501, "name")})) == [("rows.max", "people")]
        assert isinstance(post(datum, {"lines": rows(500, "sku")}), Accepted)


@pytest.mark.runtime
def test_with_a_raised_cap_the_real_engine_takes_501_rows_and_refuses_past_the_cap(
    request: pytest.FixtureRequest,
) -> None:
    with real_datum(request, {"rows_cap": 600}) as datum:
        assert isinstance(post(datum, {"lines": rows(501, "sku")}), Accepted)
        assert isinstance(post(datum, {"people": rows(501, "name")}), Accepted)
        assert refusals(post(datum, {"lines": rows(601, "sku")})) == [("rows.max", "lines")]


@pytest.mark.runtime
def test_with_a_lowered_cap_the_real_engine_refuses_what_the_default_would_take(request: pytest.FixtureRequest) -> None:
    with real_datum(request, {"rows_cap": 3}) as datum:
        assert refusals(post(datum, {"lines": rows(4, "sku")})) == [("rows.max", "lines")]
        assert isinstance(post(datum, {"lines": rows(3, "sku")}), Accepted)


@pytest.mark.parametrize("bad", [0, -1, 2.5, "many", True, 9007199254740992])
def test_a_cap_that_is_no_positive_whole_number_stops_the_configuration(bad: object) -> None:
    with pytest.raises(ValidationError) as caught:
        DatumConfig.model_validate({"host": {"rows_cap": bad}})
    assert ("host", "rows_cap") in [tuple(str(part) for part in error["loc"]) for error in caught.value.errors()]
