"""Every delivery is judged and, accepted, handed to the handler as a new record: nothing is remembered between calls.

Two identical deliveries (a double click, a proxy's retry) are two records with two receipts; a host that must keep one
de-duplicates in its handler. The wrapper holds the document and, on a check, its scope: any other member is malformed.
"""

import pytest
from direct_support import Parts
from submissions_support import bus, envelope, http_context, journey_check, wrapped

from datum_core.submissions import Accepted, FormRef, Malformed, SubmissionValidatedEvent


def test_two_identical_deliveries_are_two_records_with_two_receipts() -> None:
    parts = Parts()
    service = parts.service()
    first = service.submit(FormRef.from_document(), wrapped(envelope()), bus())
    again = service.submit(FormRef.from_document(), wrapped(envelope()), bus())
    assert isinstance(first, Accepted)
    assert isinstance(again, Accepted)
    assert first.receipt != again.receipt
    assert len(parts.handler.calls) == 2
    assert len(parts.sandbox.validations) == 2  # the second was judged too, not answered from memory
    assert first.submission.digest == again.submission.digest
    assert [type(event) for event in parts.events] == [SubmissionValidatedEvent, SubmissionValidatedEvent]


@pytest.mark.parametrize("member", ["other", "hostContext"])
def test_a_member_beside_the_document_is_malformed_in_every_mode(member: str) -> None:
    parts = Parts()
    service = parts.service()
    form = FormRef.from_document()
    more = {member: "k-1"}
    assert isinstance(service.submit(form, {**wrapped(envelope()), **more}, http_context()), Malformed)
    assert isinstance(service.validate(form, {**journey_check(envelope()), **more}, http_context()), Malformed)
    assert isinstance(service.test(form, {**wrapped(envelope()), **more}, http_context()), Malformed)
    assert parts.trail == []
    assert parts.sandbox.validations == []
    assert parts.handler.calls == []
