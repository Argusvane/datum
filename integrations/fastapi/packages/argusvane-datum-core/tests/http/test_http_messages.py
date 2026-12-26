"""The host's sentences: the table the site shows, and one for every 404 and 503 a route answers."""

import json
import re
from pathlib import Path

import pytest

from datum_core.http import datum_error_answer
from datum_core.http.messages import HOST_MESSAGES, host_message
from datum_sandbox.protocol import DatumError

ROOT = Path(__file__).resolve().parents[6]
ROW = re.compile(r"^\| (\d{3}) \| `([^`]+)` \| (.+) \|$", re.MULTILINE)
"""A row of "What a host says with a code": status, code, sentence. No other table of the page has these columns."""
PASSKEYS = {(404, "signing.off"), (404, "passkey.notFound")}
"""The answers of the passkey routes, which this host does not have."""


def test_the_table_is_the_one_on_the_codes_page() -> None:
    page = (ROOT / "site" / "docs" / "codes.md").read_text("utf-8")
    shown = {(int(status), code): message for status, code, message in ROW.findall(page)}
    assert shown.keys() > PASSKEYS
    assert dict(HOST_MESSAGES) == {pair: message for pair, message in shown.items() if pair not in PASSKEYS}


def test_every_404_and_503_a_route_answers_has_a_sentence() -> None:
    catalog = json.loads((ROOT / "integrations" / "shared" / "endpoint-catalog.json").read_text("utf-8"))
    answers = [*catalog["responses"], *(row for endpoint in catalog["endpoints"] for row in endpoint["statuses"])]
    pairs = {(row["status"], code) for row in answers if row["status"] in {404, 503} for code in row["codes"]}
    assert pairs
    assert {pair for pair in pairs - PASSKEYS if host_message(*pair) is None} == set()


def test_a_refusal_says_the_sentence_and_never_what_was_asked_for() -> None:
    class MissingError(DatumError):
        status = 404
        code = "form.notFound"

    reply = datum_error_answer(MissingError('There is no form "SECRET".'), retry_after=5)
    assert json.loads(reply.body) == {"errors": [{"code": "form.notFound", "message": "There is no such form."}]}


@pytest.mark.parametrize("problem_details", [False, True])
def test_a_500_a_library_names_itself_carries_its_id_and_no_words(problem_details: bool) -> None:
    class SealError(DatumError):
        status = 500
        code = "signature"

    reply = datum_error_answer(
        SealError("SECRET"), retry_after=5, problem_details=problem_details, correlation_id="req-42"
    )
    assert reply.status == 500
    assert reply.headers["X-Datum-Correlation-Id"] == "req-42"
    document = json.loads(reply.body)
    assert document["errors"] == [{"code": "signature"}]
    assert document.get("correlationId") == ("req-42" if problem_details else None)
