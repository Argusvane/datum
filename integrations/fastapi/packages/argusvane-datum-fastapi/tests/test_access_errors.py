"""`access_errors`: the opt-in 401 and 403 handlers an application registers itself."""

from typing import Any

import pytest
from datum_fakes import StubRepository, StubRuntime, StubSandbox, config, definition, refusing, runtime_of, sandbox_of
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import JSONResponse, PlainTextResponse, Response
from starlette.routing import Mount

from datum_core import DatumConfig
from datum_fastapi import Datum, access_errors, routers

PATH = "/api/forms/contact/definition"


def make(cfg: DatumConfig | None = None, **app_kwargs: Any) -> tuple[Datum, FastAPI]:
    datum = Datum(
        config=cfg or config(),
        runtime=runtime_of(StubRuntime()),
        sandbox=sandbox_of(StubSandbox()),
        form_repository=StubRepository(definition("contact")),
    )
    app = FastAPI(**app_kwargs)
    app.include_router(routers.forms(datum, dependencies=[Depends(refusing(403, "guard"))]))
    return datum, app


def test_without_the_handler_the_applications_403_reaches_the_wire_as_the_framework_writes_it() -> None:
    _, app = make()
    with TestClient(app) as client:
        reply = client.get(PATH)
    assert (reply.status_code, reply.json()) == (403, {"detail": "guard refused"})


def test_registered_in_the_constructor_the_403_is_access_denied_in_the_errors_format() -> None:
    datum, _ = make()
    app = FastAPI(exception_handlers=dict(access_errors(datum)))  # type: ignore[arg-type]
    app.include_router(routers.forms(datum, dependencies=[Depends(refusing(403, "guard"))]))
    with TestClient(app) as client:
        reply = client.get(PATH)
    assert reply.status_code == 403
    assert reply.headers["content-type"] == "application/json"
    assert reply.json() == {"errors": [{"code": "access.denied", "message": "You may not do this."}]}
    assert "guard" not in reply.text  # the application's own words stay out of the body


def test_registered_with_add_exception_handler_and_in_the_problem_format() -> None:
    cfg = config(web={"api": {"problem_details": True}})
    datum, app = make(cfg)
    for status, handler in access_errors(datum).items():
        app.add_exception_handler(status, handler)
    with TestClient(app) as client:
        reply = client.get(PATH)
    assert reply.status_code == 403
    assert reply.headers["content-type"] == "application/problem+json"
    assert (reply.json()["code"], reply.json()["status"]) == ("access.denied", 403)


def test_the_headers_the_application_put_on_its_exception_are_kept() -> None:
    datum, _ = make()
    app = FastAPI(exception_handlers=dict(access_errors(datum)))  # type: ignore[arg-type]

    def deny() -> None:
        raise HTTPException(403, "no", headers={"X-Why": "scope"})

    app.include_router(routers.forms(datum, dependencies=[Depends(deny)]))
    with TestClient(app) as client:
        assert client.get(PATH).headers["x-why"] == "scope"


@pytest.mark.parametrize("problem_details", [False, True])
def test_a_401_is_unauthorized_and_keeps_the_challenge(problem_details: bool) -> None:
    datum, _ = make(config(web={"api": {"problem_details": problem_details}}))
    app = FastAPI(exception_handlers=dict(access_errors(datum)))  # type: ignore[arg-type]

    def challenge() -> None:
        raise HTTPException(401, "who", headers={"WWW-Authenticate": "Bearer"})

    app.include_router(routers.forms(datum, dependencies=[Depends(challenge)]))
    with TestClient(app) as client:
        reply = client.get(PATH)
    assert (reply.status_code, reply.headers["www-authenticate"]) == (401, "Bearer")
    assert reply.json()["errors"] == [{"code": "unauthorized", "message": "Sign in to do this."}]
    assert "who" not in reply.text


# -- only Datum's routes -----------------------------------------------------------------------------------------------
STATUSES = pytest.mark.parametrize(
    ("status", "code", "sentence"),
    [(401, "unauthorized", "Sign in to do this."), (403, "access.denied", "You may not do this.")],
)
CHALLENGE = {"WWW-Authenticate": "Bearer"}


def refuse(status: int) -> Any:
    """Return a dependency (or a route) of the application's that refuses with a detail of its own and a header."""

    def refused() -> None:
        raise HTTPException(status, {"why": "ours"}, headers=CHALLENGE)

    return refused


def registered(**app_kwargs: Any) -> tuple[Datum, FastAPI]:
    """Return a Datum and an application that has its handlers and no route yet."""
    datum, _ = make()
    return datum, FastAPI(exception_handlers=dict(access_errors(datum)), **app_kwargs)  # type: ignore[arg-type]


def assert_datums(reply: Any, status: int, code: str, sentence: str) -> None:
    assert (reply.status_code, reply.headers["www-authenticate"]) == (status, "Bearer")
    assert reply.json() == {"errors": [{"code": code, "message": sentence}]}


def assert_applications(reply: Any, status: int) -> None:
    assert (reply.status_code, reply.headers["www-authenticate"]) == (status, "Bearer")
    assert reply.json() == {"detail": {"why": "ours"}}


@STATUSES
def test_a_refusal_of_the_applications_own_route_is_as_fastapi_writes_it(status: int, code: str, sentence: str) -> None:
    datum, app = registered()
    app.include_router(routers.forms(datum, dependencies=[Depends(refuse(status))]))
    app.add_api_route("/account", refuse(status))
    app.add_api_route("/api/forms/contact/notes", refuse(status))  # among Datum's paths, and still the application's
    with TestClient(app) as client:
        assert_datums(client.get(PATH), status, code, sentence)
        assert_applications(client.get("/account"), status)
        assert_applications(client.get("/api/forms/contact/notes"), status)


@STATUSES
def test_a_dependency_of_the_whole_application_or_of_the_include_refuses_a_datum_route_in_datums_words(
    status: int, code: str, sentence: str
) -> None:
    datum, app = registered(dependencies=[Depends(refuse(status))])
    app.include_router(routers.forms(datum))
    app.add_api_route("/account", lambda: None)
    outer_datum, outer = registered()
    outer.include_router(
        routers.forms(outer_datum, prefix="/forms-api"), prefix="/v1", dependencies=[Depends(refuse(status))]
    )
    with TestClient(app) as client, TestClient(outer) as included:
        assert_datums(client.get(PATH), status, code, sentence)
        assert_applications(client.get("/account"), status)
        assert_datums(included.get("/v1/forms-api/forms/contact/definition"), status, code, sentence)


@STATUSES
def test_a_mounted_application_handles_its_own_refusals_and_a_mounted_router_is_the_outer_ones(
    status: int, code: str, sentence: str
) -> None:
    # Management runs the application's dependencies before the started guard: a mount forwards no lifespan.
    datum, inner = registered()
    inner.include_router(routers.management(datum, dependencies=[Depends(refuse(status))]))
    inner.add_api_route("/account", refuse(status))
    with TestClient(FastAPI(routes=[Mount("/inside", app=inner)])) as client:
        assert_datums(client.get("/inside/health"), status, code, sentence)
        assert_applications(client.get("/inside/account"), status)

    datum, around = registered()
    plain = FastAPI()  # has no handlers, though the application around it does
    router = APIRouter()
    for holder in (plain, router):
        holder.include_router(routers.management(datum, dependencies=[Depends(refuse(status))]))
    around.mount("/plain", plain)
    around.mount("/router", router)
    with TestClient(around) as client:
        assert_applications(client.get("/plain/health"), status)
        assert_datums(client.get("/router/health"), status, code, sentence)


@STATUSES
def test_a_refusal_where_no_route_matched_is_the_applications(status: int, code: str, sentence: str) -> None:
    del code, sentence
    datum, app = registered()
    app.include_router(routers.forms(datum))

    async def nobody(scope: Any, receive: Any, send: Any) -> None:
        raise HTTPException(status, {"why": "ours"}, headers=CHALLENGE)

    app.router.default = nobody
    with TestClient(app) as client:
        assert_applications(client.get("/api/forms/contact/nothing"), status)


@STATUSES
def test_a_refusal_a_middleware_writes_is_left_alone(status: int, code: str, sentence: str) -> None:
    del code, sentence
    datum, app = registered()
    app.include_router(routers.forms(datum))

    @app.middleware("http")
    async def gate(request: Request, call_next: Any) -> Response:
        del request, call_next
        return PlainTextResponse("ours", status)

    with TestClient(app) as client:
        reply = client.get(PATH)
    assert (reply.status_code, reply.text) == (status, "ours")


@STATUSES
@pytest.mark.parametrize("is_async", [False, True])
def test_an_application_with_a_handler_of_its_own_keeps_it_on_its_own_routes(
    is_async: bool, status: int, code: str, sentence: str
) -> None:
    datum, app = registered()

    def own(request: Request, error: Exception) -> Response:
        assert isinstance(error, StarletteHTTPException)
        return JSONResponse({"at": request.url.path, "why": error.detail}, error.status_code)

    async def own_async(request: Request, error: Exception) -> Response:
        return own(request, error)

    app.add_exception_handler(StarletteHTTPException, own_async if is_async else own)
    app.include_router(routers.forms(datum, dependencies=[Depends(refuse(status))]))
    app.add_api_route("/account", refuse(status))
    with TestClient(app) as client:
        assert_datums(client.get(PATH), status, code, sentence)
        reply = client.get("/account")
    assert (reply.status_code, reply.json()) == (status, {"at": "/account", "why": {"why": "ours"}})


@STATUSES
def test_a_route_added_to_a_router_datum_returned_counts_as_datums(status: int, code: str, sentence: str) -> None:
    datum, app = registered()
    router = routers.forms(datum)
    router.add_api_route("/extra", refuse(status))
    app.include_router(router)
    with TestClient(app) as client:
        assert_datums(client.get("/extra"), status, code, sentence)


@STATUSES
@pytest.mark.parametrize("own_first", [True, False])
def test_a_handler_of_the_applications_for_the_number_and_datums_replace_each_other(
    own_first: bool, status: int, code: str, sentence: str
) -> None:
    datum, _ = make()
    app = FastAPI()

    async def own(request: Request, error: Exception) -> Response:
        del request, error
        return PlainTextResponse("ours", status)

    datums = access_errors(datum)[status]
    for handler in (own, datums) if own_first else (datums, own):
        app.add_exception_handler(status, handler)
    app.include_router(routers.forms(datum, dependencies=[Depends(refuse(status))]))
    app.add_api_route("/account", refuse(status))
    with TestClient(app) as client:
        datum_route, own_route = client.get(PATH), client.get("/account")
    if own_first:
        assert_datums(datum_route, status, code, sentence)
        assert_applications(own_route, status)
    else:
        assert (datum_route.text, own_route.text) == ("ours", "ours")


def test_including_the_routers_registers_no_handler() -> None:
    _, app = make()
    assert not {401, 403} & app.exception_handlers.keys()
