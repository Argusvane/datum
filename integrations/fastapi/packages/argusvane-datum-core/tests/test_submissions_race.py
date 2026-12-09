"""Two deliveries of one document in flight may both reach the handler (no lock holds across instances); the third is
a redelivery. A delivery of the key with another document is refused, in flight or after, never given the other's
receipt.

The protocol is `find` before the handler and `record` after it with NO lock between. The test is the guard against a
well-meant lock: both threads must be inside the handler at the same moment, or the barrier breaks and the test fails.
"""

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from submissions_support import FORM, VERSION, bus, envelope, started

from datum_core.submissions import Accepted, KeyConflict, Redelivered, RememberedReceipt, SubmissionReceipt


def test_two_in_flight_deliveries_both_reach_the_handler_and_the_next_one_is_a_redelivery() -> None:
    inside = threading.Barrier(2)

    with started() as rig:
        rig.handler.hold = lambda: inside.wait(timeout=10)

        def deliver() -> Any:
            return rig.submit(envelope(), bus(submission_key="attempt-1"))

        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = [future.result(timeout=30) for future in [pool.submit(deliver), pool.submit(deliver)]]
        later = rig.submit(envelope(), bus(submission_key="attempt-1"))

    assert len(rig.handler.calls) == 2  # both in-flight deliveries, none for the later one
    assert {type(first), type(second)} <= {Accepted, Redelivered}
    assert isinstance(later, Redelivered)
    stored = {remembered.receipt for *_, remembered in rig.idempotency.records}
    assert later.receipt in stored


def test_the_receipt_a_redelivery_answers_is_the_one_the_store_kept_for_the_winner() -> None:
    inside = threading.Barrier(2)
    with started() as rig:
        rig.handler.hold = lambda: inside.wait(timeout=10)
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = [
                f.result(timeout=30)
                for f in [pool.submit(rig.submit, envelope(), bus(submission_key="attempt-1")) for _ in range(2)]
            ]
        later = rig.submit(envelope(), bus(submission_key="attempt-1"))
    winner = rig.idempotency.find("contact", "1", "attempt-1")
    assert isinstance(later, Redelivered)
    assert winner is not None
    assert later.receipt == winner.receipt
    assert all(isinstance(o, Accepted | Redelivered) for o in outcomes)


def test_the_handler_is_handed_the_digest_it_can_be_idempotent_on() -> None:
    with started() as rig:
        rig.submit(envelope())
    (accepted,) = rig.handler.calls
    assert len(accepted.digest) == 64


def test_in_flight_deliveries_of_one_document_share_the_receipt_the_store_kept() -> None:
    inside = threading.Barrier(2)
    with started() as rig:
        rig.handler.hold = lambda: inside.wait(timeout=10)
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = [
                f.result(timeout=30)
                for f in [pool.submit(rig.submit, envelope(), bus(submission_key="attempt-1")) for _ in range(2)]
            ]
    assert isinstance(first, Accepted)
    assert isinstance(second, Accepted)
    assert first.receipt == second.receipt


def test_a_delivery_of_the_key_with_another_document_waits_for_the_one_in_flight_and_is_refused() -> None:
    entered = threading.Event()
    release = threading.Event()

    def hold() -> None:
        entered.set()
        assert release.wait(timeout=10)

    with started() as rig:
        rig.handler.hold = hold
        other = envelope(values={"name": "Grace Hopper"})
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(rig.submit, envelope(), bus(submission_key="attempt-1"))
            assert entered.wait(timeout=10)
            second = pool.submit(rig.submit, other, bus(submission_key="attempt-1"))
            time.sleep(0.2)
            assert not second.done()  # it waits for the first: never inside the handler beside it
            assert len(rig.handler.calls) == 1
            release.set()
            accepted, refused = first.result(timeout=30), second.result(timeout=30)
        later = rig.submit(other, bus(submission_key="attempt-1"))

    assert isinstance(accepted, Accepted)
    assert isinstance(refused, KeyConflict)  # the answer a later delivery of that document gets
    assert isinstance(later, KeyConflict)
    assert refused.digest == later.digest
    assert len(rig.handler.calls) == 1


def test_a_delivery_that_waited_is_judged_as_a_first_one_when_the_one_in_flight_was_not_accepted() -> None:
    entered = threading.Event()
    release = threading.Event()

    with started() as rig:

        def hold() -> None:
            if len(rig.handler.calls) == 1:
                entered.set()
                assert release.wait(timeout=10)
                raise RuntimeError("the first delivery's handler failed")

        rig.handler.hold = hold
        other = envelope(values={"name": "Grace Hopper"})
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(rig.submit, envelope(), bus(submission_key="attempt-1"))
            assert entered.wait(timeout=10)
            second = pool.submit(rig.submit, other, bus(submission_key="attempt-1"))
            release.set()
            with pytest.raises(RuntimeError):
                first.result(timeout=30)
            outcome = second.result(timeout=30)

    assert isinstance(outcome, Accepted)
    assert outcome.submission.values["name"] == "Grace Hopper"


def test_a_delivery_whose_key_another_instance_kept_for_another_document_is_refused_not_given_its_receipt() -> None:
    elsewhere = SubmissionReceipt(id="elsewhere", reference="ELSEWHERE")
    with started() as rig:
        # Another instance accepts another document under the key while this one's handler runs.
        rig.handler.hold = lambda: rig.idempotency.record(
            FORM, VERSION, "attempt-1", RememberedReceipt("0" * 64, elsewhere)
        )
        outcome = rig.submit(envelope(), bus(submission_key="attempt-1"))
    assert isinstance(outcome, KeyConflict)
    assert "elsewhere" not in repr(outcome)
    assert len(rig.handler.calls) == 1
