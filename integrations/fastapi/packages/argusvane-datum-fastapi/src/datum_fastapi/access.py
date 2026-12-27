"""`access_errors`: the opt-in handlers that give a 401 or 403 on Datum's routes Datum's error body.

Datum adds no authentication and registers no handler of its own: an application dependency's 401 or 403 reaches the
wire as FastAPI writes it (`{"detail": ...}`). An application that wants its refusals on Datum's routes in Datum's error
format, so one client code path reads every refusal there, registers this itself:

    app = FastAPI(exception_handlers=access_errors(datum))

or `for status, handler in access_errors(datum).items(): app.add_exception_handler(status, handler)`. The mapping is
keyed by status code, which Starlette accepts for `HTTPException`. A 401 is `unauthorized` and a 403 `access.denied`,
each with the host's sentence and never the application's own words. The headers the application put on its exception
are kept, the `WWW-Authenticate` challenge of a 401 among them.

A Datum route is one the application's Datum routers registered: the handler asks the route the request matched
(`serves_datum`), never the path. So:

- A refusal of a Datum route has Datum's body whatever raised it, a dependency of the route, of its router, of the
  `include_router` call or of the whole application, and under any prefix. A route you add yourself to a router that
  Datum returned counts as Datum's: put your own routes on your own router.
- A refusal of any other route goes to the handler the application has for the exception without this one: its own for
  `HTTPException`, else FastAPI's, which writes the detail and the headers as they are. So does one raised where no
  route was matched (a path nobody serves, a router's own `default`).
- The handlers take the application's 401 and 403 status keys, and one key holds one handler. Register the application's
  own reply for the class `HTTPException`, not for the number: a handler of its own registered for 401 before these is
  replaced by them, and one registered after replaces them, on Datum's routes too.
- An application mounted inside another handles its own exceptions: register the handlers on the application that
  includes the Datum routers. A plain router that is mounted belongs to the application around it.
- A refusal that a middleware answers itself never reaches an exception handler and stays as the middleware wrote it.

Built on: Starlette's status-keyed handlers and the `route` FastAPI puts in the request's scope are the mechanism.
"""

from collections.abc import Awaitable, Callable, Mapping
from http import HTTPStatus
from inspect import isawaitable
from typing import Any, cast

from fastapi import Request
from fastapi.exception_handlers import http_exception_handler
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.responses import Response

from datum_core.datum import Datum
from datum_core.http import error_answer
from datum_fastapi.routing import serves_datum

__all__ = ["AccessHandler", "access_errors"]

type AccessHandler = Callable[[Request, Exception], Awaitable[Response]]


def access_errors(datum: Datum) -> Mapping[int, AccessHandler]:
    """Return the handlers to register: on Datum's routes 401 answers `unauthorized`, 403 `access.denied`.

    The body is in the configured format. On any other route the application's reply is as it is without them.
    """
    problem_details = datum.config.web.api.problem_details

    def handler(status: HTTPStatus, code: str) -> AccessHandler:
        answer = error_answer(status, code, problem_details=problem_details)

        async def refused(request: Request, error: Exception) -> Response:
            if not serves_datum(request.scope):
                return await _application_answer(request, error)
            headers = dict(answer.headers)
            if isinstance(error, HTTPException) and error.headers:
                headers = {**error.headers, **headers}
            return Response(content=answer.body, status_code=answer.status, headers=headers)

        return refused

    return {
        HTTPStatus.UNAUTHORIZED.value: handler(HTTPStatus.UNAUTHORIZED, "unauthorized"),
        HTTPStatus.FORBIDDEN.value: handler(HTTPStatus.FORBIDDEN, "access.denied"),
    }


async def _application_answer(request: Request, error: Exception) -> Response:
    """Answer as the application does without a handler for the status: by the exception's class, as Starlette looks."""
    handlers = cast("Mapping[Any, Callable[[Request, Exception], Any]]", request.app.exception_handlers)
    handler = next((handlers[kind] for kind in type(error).__mro__ if kind in handlers), None)
    if handler is None:
        return await http_exception_handler(request, cast("HTTPException", error))
    # A plain function runs in a thread, as Starlette runs it; what an async one hands back is awaited here.
    answered = await run_in_threadpool(handler, request, error)
    return cast("Response", await answered if isawaitable(answered) else answered)
