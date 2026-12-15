"""Every delivery is judged and, accepted, handed to the handler as a new record: nothing is remembered between calls.

Two identical deliveries (a double click, a proxy's retry) are two records with two receipts; a host that must keep one
de-duplicates in its handler. An older page still sends `{document, submissionKey}`: the member is tolerated in every
mode, whatever it holds, and read by nothing. The wrapper stays strict for every other member.
"""

import json
from typing import Any

import pytest
from direct_support import Parts
from submissions_support import bus, envelope, http_context, journey_check, wrapped

from datum_core.canonical import canonical_digest
from datum_core.submissions import Accepted, Checked, DryRun, FormRef, Malformed, SubmissionValidatedEvent

OLD_KEY = "old-page-key-7f3a9c"
"""A key an older page minted: it must reach nothing the service keeps or hands on."""


def test_two_identical_deliveries_are_two_records_with_two_receipts() -> None:
    parts = Parts()
    service = parts.service()
    first = service.submit(FormRef.from_document(), envelope(), bus())
    again = service.submit(FormRef.from_document(), envelope(), bus())
    assert isinstance(first, Accepted)
    assert isinstance(again, Accepted)
    assert first.receipt != again.receipt
    assert len(parts.handler.calls) == 2
    assert len(parts.sandbox.validations) == 2  # the second was judged too, not answered from memory
    assert first.submission.digest == again.submission.digest
    assert [type(event) for event in parts.events] == [SubmissionValidatedEvent, SubmissionValidatedEvent]


def test_an_older_page_retrying_with_its_key_makes_a_second_record() -> None:
    parts = Parts()
    service = parts.service()
    body = {"document": envelope(), "submissionKey": OLD_KEY}
    first = service.submit(FormRef.from_document(), body, http_context())
    again = service.submit(FormRef.from_document(), body, http_context())
    assert isinstance(first, Accepted)
    assert isinstance(again, Accepted)
    assert first.receipt != again.receipt
    assert len(parts.handler.calls) == 2


@pytest.mark.parametrize(
    "key",
    [
        pytest.param(OLD_KEY, id="a key an older page minted"),
        pytest.param("has space and é", id="text no key rule ever allowed"),
        pytest.param("", id="empty text"),
        pytest.param(7, id="a number"),
        pytest.param({"nested": [1, 2]}, id="an object"),
        pytest.param(None, id="null"),
    ],
)
def test_a_submission_key_beside_the_document_is_accepted_and_kept_nowhere(key: Any) -> None:
    parts = Parts()
    outcome = parts.service().submit(
        FormRef.from_document(), {"document": envelope(), "submissionKey": key}, http_context()
    )
    assert isinstance(outcome, Accepted)
    (accepted,) = parts.handler.calls
    assert accepted.digest == canonical_digest(envelope())  # the digest of the document alone
    assert not hasattr(accepted, "submission_key")
    seen = json.dumps(parts.sent) + repr(accepted) + repr(outcome) + repr(parts.events)
    assert "submissionKey" not in seen
    assert OLD_KEY not in seen


def test_a_check_and_a_dry_run_accept_and_ignore_a_submission_key_too() -> None:
    parts = Parts()
    service = parts.service()
    checked = service.validate(
        FormRef.from_document(), {**journey_check(envelope()), "submissionKey": OLD_KEY}, http_context()
    )
    dry = service.test(FormRef.from_document(), {**wrapped(envelope()), "submissionKey": OLD_KEY}, http_context())
    assert isinstance(checked, Checked)
    assert checked.accepted
    assert isinstance(dry, DryRun)
    assert dry.accepted
    assert OLD_KEY not in json.dumps(dict(dry.report))


@pytest.mark.parametrize(
    "member",
    [
        pytest.param("submission_key", id="the key under another spelling"),
        pytest.param("idempotencyKey", id="another key's name"),
        pytest.param("hostContext", id="a host context"),
    ],
)
def test_the_wrapper_stays_strict_for_every_other_member(member: str) -> None:
    parts = Parts()
    outcome = parts.service().submit(FormRef.from_document(), {"document": envelope(), member: OLD_KEY}, bus())
    assert isinstance(outcome, Malformed)
    assert parts.sandbox.validations == []
    assert parts.handler.calls == []
