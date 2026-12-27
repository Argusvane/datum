"""`access_errors`: the opt-in handlers that give the application's own 401 and 403 Datum's error body.

Datum adds no authentication and registers no handler of its own: an application dependency's 401 or 403 reaches the
wire as FastAPI writes it (`{"detail": ...}`). An application that wants its refusals in Datum's error format, so one
client code path reads every refusal, registers this itself:

    app = FastAPI(exception_handlers=access_errors(datum))

or `for status, handler in access_errors(datum).items(): app.add_exception_handler(status, handler)`. The mapping is
keyed by status code, which Starlette accepts for `HTTPException`. A 401 is `unauthorized` and a 403 `access.denied`,
each with the host's sentence and never the application's own words. The headers the application put on its exception
are kept, the `WWW-Authenticate` challenge of a 401 among them. Built on: Starlette's status-keyed handlers are the
mechanism; there is nothing to add.
"""

from collections.abc import Awaitable, Callable, Mapping
from http import HTTPStatus

from fastapi import Request
from starlette.exceptions import HTTPException
from starlette.responses import Response

from datum_core.datum import Datum
from datum_core.http import error_answer

__all__ = ["AccessHandler", "access_errors"]

type AccessHandler = Callable[[Request, Exception], Awaitable[Response]]


def access_errors(datum: Datum) -> Mapping[int, AccessHandler]:
    """Return the handlers to register: 401 answers `unauthorized`, 403 `access.denied`, in the configured format."""
    problem_details = datum.config.web.api.problem_details

    def handler(status: HTTPStatus, code: str) -> AccessHandler:
        answer = error_answer(status, code, problem_details=problem_details)

        async def refused(request: Request, error: Exception) -> Response:  # noqa: ARG001 - the handler signature
            headers = dict(answer.headers)
            if isinstance(error, HTTPException) and error.headers:
                headers = {**error.headers, **headers}
            return Response(content=answer.body, status_code=answer.status, headers=headers)

        return refused

    return {
        HTTPStatus.UNAUTHORIZED.value: handler(HTTPStatus.UNAUTHORIZED, "unauthorized"),
        HTTPStatus.FORBIDDEN.value: handler(HTTPStatus.FORBIDDEN, "access.denied"),
    }
