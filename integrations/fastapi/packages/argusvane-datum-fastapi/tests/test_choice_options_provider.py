"""The host's choice options over HTTP: `Datum(choice_options_provider=...)` answers the run's `choiceOptions`.

The routes never read options from the body (the browser would then choose which answers count), so a host that
serves only the routes supplies them through the provider, worked out from the form key and the request's context.
The first rows run on the binding's fakes and show the provider's answer reaching the run and the body's never doing
so; the last run on the real engine (marker `runtime`, serial) and show an answer outside the options refused and one
inside accepted, and a direct caller's own `choice_options` winning over the provider.
"""

import json
import uuid
from collections.abc import Callable, Iterator, Mapping
from typing import Any

import pytest
from datum_fakes import StubRepository
from fastapi import FastAPI
from fastapi.testclient import TestClient
from submissions_fakes import FORM, Handler, Parts, build_app, config, envelope, make_datum

from datum_core.submissions import Accepted, FormRef, Rejected, SubmissionContext
from datum_fastapi import Datum, routers
from datum_sandbox.wasi import GuestRuntimes

JSON = {"Content-Type": "application/json"}
ENGINE = "wasmtime"
DRAWN: dict[str, Any] = {"province": [{"value": "ON", "label": "Ontario"}, {"value": "QC", "label": "Quebec"}]}
FORGED: dict[str, Any] = {"province": [{"value": "ZZ"}]}


def check(document: Mapping[str, Any], **more: Any) -> bytes:
    return json.dumps({"document": document, "scope": "journey", **more}).encode()


def delivery(document: Mapping[str, Any], **more: Any) -> bytes:
    return json.dumps({"document": document, "submissionKey": str(uuid.uuid4()), **more}).encode()


def forged(document: dict[str, Any]) -> dict[str, Any]:
    """The document with options forged on the envelope and on its submission."""
    document = {**document, "choiceOptions": FORGED}
    document["submission"] = {**document["submission"], "choiceOptions": FORGED}
    return document


class Provider:
    """A `ChoiceOptionsProvider` that records what it was asked and answers `answer`."""

    def __init__(self, answer: Any = DRAWN) -> None:
        self.answer = answer
        self.asked: list[tuple[str, SubmissionContext]] = []

    def __call__(self, form_key: str, context: SubmissionContext) -> Any:
        self.asked.append((form_key, context))
        return self.answer


ROUTES = [
    pytest.param("/api/submissions/validate", check, id="validate"),
    pytest.param("/api/submissions", delivery, id="submit"),
    pytest.param("/api/submissions/test", delivery, id="test"),
]


# -- the binding's path, on the fakes ----------------------------------------------------------------------------------
@pytest.fixture
def provided() -> Iterator[tuple[TestClient, Parts, Provider]]:
    provider = Provider()
    datum, parts = make_datum(config(), choice_options_provider=provider)
    with TestClient(build_app(datum, authoring=[])) as client:
        yield client, parts, provider


@pytest.mark.parametrize(("path", "body"), ROUTES)
def test_the_providers_options_reach_the_run_on_every_route(
    provided: tuple[TestClient, Parts, Provider], path: str, body: Callable[..., bytes]
) -> None:
    client, parts, provider = provided
    reply = client.post(path, content=body(envelope()), headers={**JSON, "X-Region": "ca"})
    assert reply.status_code == 200, reply.text
    assert parts.sandbox.contexts[-1]["choiceOptions"] == DRAWN
    [(form_key, context)] = provider.asked
    assert form_key == FORM
    assert context.channel == "http"
    assert context.headers is not None
    assert context.headers.get("x-region") == "ca"


@pytest.mark.parametrize(("path", "body"), ROUTES)
def test_options_forged_in_the_document_never_reach_the_run(
    provided: tuple[TestClient, Parts, Provider], path: str, body: Callable[..., bytes]
) -> None:
    client, parts, _ = provided
    reply = client.post(path, content=body(forged(envelope())), headers=JSON)
    assert reply.status_code == 200, reply.text
    assert parts.sandbox.contexts[-1]["choiceOptions"] == DRAWN


@pytest.mark.parametrize(("path", "body"), ROUTES)
def test_without_a_provider_options_forged_in_the_document_still_never_reach_the_run(
    path: str, body: Callable[..., bytes]
) -> None:
    datum, parts = make_datum(config())
    with TestClient(build_app(datum, authoring=[])) as client:
        reply = client.post(path, content=body(forged(envelope())), headers=JSON)
    assert reply.status_code == 200, reply.text
    assert "choiceOptions" not in parts.sandbox.contexts[-1]


@pytest.mark.parametrize(("path", "body"), ROUTES)
def test_options_beside_the_document_are_refused_before_any_run(
    provided: tuple[TestClient, Parts, Provider], path: str, body: Callable[..., bytes]
) -> None:
    client, parts, provider = provided
    reply = client.post(path, content=body(envelope(), choiceOptions=FORGED), headers=JSON)
    assert reply.status_code == 400, reply.text
    assert reply.json()["errors"][0]["code"] == "bad_document"
    assert parts.sandbox.contexts == []
    assert provider.asked == []


def test_a_provider_that_answers_none_sends_none() -> None:
    datum, parts = make_datum(config(), choice_options_provider=Provider(None))
    with TestClient(build_app(datum)) as client:
        assert client.post("/api/submissions/validate", content=check(envelope()), headers=JSON).status_code == 200
    assert "choiceOptions" not in parts.sandbox.contexts[-1]


@pytest.mark.parametrize(
    "provider",
    [
        pytest.param(Provider({"province": "ON"}), id="an entry that is not a list"),
        pytest.param(Provider(["ON"]), id="not an object"),
    ],
)
def test_a_provider_that_answers_what_the_run_cannot_take_is_503_server_unavailable(provider: Provider) -> None:
    datum, parts = make_datum(config(), choice_options_provider=provider)
    with TestClient(build_app(datum)) as client:
        reply = client.post("/api/submissions/validate", content=check(envelope()), headers=JSON)
    assert reply.status_code == 503
    assert reply.json()["errors"][0]["code"] == "server.unavailable"
    assert parts.sandbox.contexts == []


def test_a_direct_callers_argument_wins_over_the_provider() -> None:
    provider = Provider()
    datum, parts = make_datum(config(), choice_options_provider=provider)
    with TestClient(build_app(datum)):
        context = SubmissionContext(channel="bus", submission_key=str(uuid.uuid4()))
        outcome = datum.submission_service.submit(FormRef.from_document(), envelope(), context, choice_options=FORGED)
    assert isinstance(outcome, Accepted), outcome
    assert parts.sandbox.contexts[-1]["choiceOptions"] == FORGED
    assert provider.asked == []


# -- on the real engine ------------------------------------------------------------------------------------------------
FORM_ID = "drawn-form"
DRAWN_FORM: dict[str, Any] = {
    "id": FORM_ID,
    "version": "1",
    "schemaVersion": "1",
    "root": {
        "id": "form",
        "type": "form",
        "configuration": {},
        "children": {
            "content": [
                # Its options come from a source the host's renderer names at a path of its own, not data.sourceId.
                {"id": "province", "type": "select", "configuration": {"lookup": {"source": "provinces"}}},
            ]
        },
    },
}


def drawn(province: object) -> dict[str, Any]:
    return {
        "versionContext": {"form": {"id": FORM_ID, "version": "1"}, "client": {"runtimeVersion": "x"}},
        "submission": {"locale": "en", "values": {"province": province}},
    }


class Rig:
    def __init__(self, client: TestClient, datum: Datum, provider: Provider) -> None:
        self.client = client
        self.datum = datum
        self.provider = provider

    def validate(self, document: Mapping[str, Any], **more: Any) -> Any:
        return self.client.post("/api/submissions/validate", content=check(document, **more), headers=JSON)

    def submit(self, document: Mapping[str, Any], **more: Any) -> Any:
        return self.client.post("/api/submissions", content=delivery(document, **more), headers=JSON)

    def test(self, document: Mapping[str, Any], **more: Any) -> Any:
        return self.client.post("/api/submissions/test", content=delivery(document, **more), headers=JSON)


@pytest.fixture(scope="module")
def real(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Rig]:
    if ENGINE not in GuestRuntimes.discover().ids():
        pytest.skip(f"the {ENGINE} engine is not installed (argusvane-datum-sandbox-wasmtime registers it)")
    provider = Provider()
    work = tmp_path_factory.mktemp("drawn")
    datum = Datum(
        config=config(runtime={"work_dir": str(work), "warm_up_runs": 0}),
        form_repository=StubRepository(DRAWN_FORM),
        choice_options_provider=provider,
        handler=Handler(),
    )
    app = FastAPI()
    app.include_router(routers.submissions(datum))
    app.include_router(routers.authoring(datum, dependencies=[]))
    with TestClient(app) as client:
        yield Rig(client, datum, provider)


@pytest.mark.runtime
def test_an_answer_outside_the_providers_options_is_refused_on_every_route(real: Rig) -> None:
    checked = real.validate(drawn("ZZ"))
    assert (checked.status_code, checked.json()["accepted"]) == (200, False), checked.text
    assert {"field": "province", "code": "option.notAllowed"} in checked.json()["errors"]
    submitted = real.submit(drawn("ZZ"))
    assert submitted.status_code == 422, submitted.text
    assert {"field": "province", "code": "option.notAllowed"} in submitted.json()["errors"]
    dry = real.test(drawn("ZZ"))
    assert dry.status_code == 200, dry.text
    assert dry.json()["outcome"] == "rejected", dry.text


@pytest.mark.runtime
def test_an_answer_inside_the_providers_options_is_accepted_on_every_route(real: Rig) -> None:
    checked = real.validate(drawn("QC"))
    assert (checked.status_code, checked.json()["accepted"], checked.json()["errors"]) == (200, True, [])
    assert real.submit(drawn("QC")).status_code == 200
    dry = real.test(drawn("QC"))
    assert (dry.status_code, dry.json()["outcome"]) == (200, "accepted"), dry.text


@pytest.mark.runtime
def test_options_forged_in_the_document_do_not_let_an_answer_outside_the_providers_in(real: Rig) -> None:
    checked = real.validate(forged(drawn("ZZ")))
    assert (checked.status_code, checked.json()["accepted"]) == (200, False), checked.text
    assert real.submit(forged(drawn("ZZ"))).status_code == 422


@pytest.mark.runtime
def test_a_direct_callers_options_win_over_the_providers_on_the_real_engine(real: Rig) -> None:
    before = len(real.provider.asked)
    context = SubmissionContext(channel="bus", submission_key=str(uuid.uuid4()))
    service = real.datum.submission_service
    allowed = service.submit(FormRef.from_document(), drawn("ZZ"), context, choice_options=FORGED)
    assert isinstance(allowed, Accepted), allowed
    context = SubmissionContext(channel="bus", submission_key=str(uuid.uuid4()))
    refused = service.submit(FormRef.from_document(), drawn("QC"), context, choice_options=FORGED)
    assert isinstance(refused, Rejected), refused
    assert len(real.provider.asked) == before
