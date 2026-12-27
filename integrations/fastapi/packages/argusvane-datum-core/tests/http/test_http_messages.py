"""The host's sentences: the table the site shows, and one for every refusal of the request a route answers."""

import json
import logging
import re
from collections.abc import Callable
from pathlib import Path

import pytest

from datum_core.builder import Malformed as BuilderMalformed
from datum_core.builder import Outdated as BuilderOutdated
from datum_core.builder import Refused as BuilderRefused
from datum_core.hooks import HookProblem
from datum_core.http import (
    Conditional,
    HttpAnswer,
    Refused,
    builder_answer,
    check_request_headers,
    conditional_answer,
    datum_error_answer,
    if_match_answer,
    parse_json_body,
    submission_answer,
)
from datum_core.http.messages import HOST_MESSAGES, host_message
from datum_core.submissions import Malformed, Outdated
from datum_sandbox.protocol import DatumError

ROOT = Path(__file__).resolve().parents[6]
ROW = re.compile(r"^\| (\d{3}) \| `([^`]+)` \| (.+) \|$", re.MULTILINE)
"""A row of "What a host says with a code": status, code, sentence. No other table of the page has these columns."""
PASSKEYS = {(404, "signing.off"), (404, "passkey.notFound"), (409, "signature.stale")}
"""The answers of the passkey routes, which this host does not have."""
REFUSED = {400, 404, 409, 501, 503}
"""The statuses whose codes the host alone picks, so each says one sentence. A 422's findings may be the form's own."""


def test_the_table_is_the_one_on_the_codes_page() -> None:
    page = (ROOT / "site" / "docs" / "codes.md").read_text("utf-8")
    shown = {(int(status), code): message for status, code, message in ROW.findall(page)}
    assert shown.keys() > PASSKEYS
    assert dict(HOST_MESSAGES) == {pair: message for pair, message in shown.items() if pair not in PASSKEYS}


def test_every_code_of_a_refused_request_has_a_sentence() -> None:
    catalog = json.loads((ROOT / "integrations" / "shared" / "endpoint-catalog.json").read_text("utf-8"))
    answers = [*catalog["responses"], *(row for endpoint in catalog["endpoints"] for row in endpoint["statuses"])]
    pairs = {(row["status"], code) for row in answers if row["status"] in REFUSED for code in row["codes"]}
    pairs = {pair for pair in pairs if pair[0] == 404 or not pair[1].startswith("passkey.")}
    assert {status for status, _ in pairs} == REFUSED
    assert {pair for pair in pairs - PASSKEYS if host_message(*pair) is None} == set()


def test_a_refusal_says_the_sentence_and_never_what_was_asked_for() -> None:
    class MissingError(DatumError):
        status = 404
        code = "form.notFound"

    reply = datum_error_answer(MissingError('There is no form "SECRET".'), retry_after=5)
    assert json.loads(reply.body) == {"errors": [{"code": "form.notFound", "message": "There is no such form."}]}


JSON_TYPE = {"Content-Type": "application/json"}


@pytest.mark.parametrize(
    ("refuse", "logged"),
    [
        (lambda: parse_json_body(b'{"SECRET"'), "400 bad_document: the body is not usable JSON (syntax)"),
        (
            lambda: check_request_headers({**JSON_TYPE, "Content-Length": "SECRET"}, max_bytes=9),
            "400 bad_document: the Content-Length is not a whole number",
        ),
        (
            lambda: submission_answer(Malformed("a submission is a JSON object"), retry_after=5),
            "400 bad_document: a submission is a JSON object",
        ),
        (
            lambda: submission_answer(Outdated("2", "0" * 64), retry_after=5),
            "409 form.outdated: the document is not of the form's current version '2'",
        ),
        (
            lambda: builder_answer(BuilderMalformed("The definition is not JSON.")),
            "400 bad_document: The definition is not JSON.",
        ),
        (
            lambda: builder_answer(BuilderOutdated("0" * 64, "2")),
            "409 form.outdated: the stored form is another copy, of version '2'",
        ),
        (
            lambda: builder_answer(
                BuilderRefused("definition.tooDeep", (HookProblem("root", "definition.tooDeep", "Past 32 levels."),))
            ),
            "422 definition.tooDeep: 'Past 32 levels.'",
        ),
        (
            lambda: conditional_answer(Conditional.IF_MATCH_FAILED, etag='"a"', cache_control="no-cache"),
            "409 form.outdated: the If-Match header does not hold the current ETag",
        ),
        (
            lambda: if_match_answer({"If-Match": '"SECRET"'}, '"a"'),
            "409 form.outdated: the If-Match header does not hold the current ETag",
        ),
    ],
)
def test_the_log_says_why_a_request_was_refused_and_the_answer_does_not(
    refuse: Callable[[], object], logged: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG, logger="datum"):
        refused = refuse()
    answer = refused.answer if isinstance(refused, Refused) else refused
    assert isinstance(answer, HttpAnswer)
    code = logged.partition(":")[0].split()[1]
    item = json.loads(answer.body)["errors"][0]
    assert item == {"code": code, "message": host_message(answer.status, code)}
    assert [(r.name, r.levelname, r.getMessage()) for r in caplog.records] == [
        ("datum", "DEBUG", f"a request was answered {logged}")
    ]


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
