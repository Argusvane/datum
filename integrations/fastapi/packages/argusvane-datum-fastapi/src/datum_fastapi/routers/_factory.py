"""What every router factory shares: the router itself (route class, lifespan, guard, tag) and the privileged rule.

Datum's rules for a factory: it takes `prefix` (the catalog base by default) and declares
absolute paths; its router sets `route_class=DatumRoute`, carries `lifespan=datum.lifespan` and the `started` guard
first among its dependencies (second, after the application's own, when the factory is privileged); each route sets an
explicit `operation_id`. A catalog operation is added with `catalog_route`, which takes its method, its path under
`prefix`, its tag (`datum-<tag>`, the prefix from `tag_prefix`) and its documentation from the endpoint catalog. A
privileged factory (management, authoring, builder, pdf) takes `dependencies` as a REQUIRED keyword, so an
unprotected one reads `dependencies=[]` in the application's source.
"""

import inspect
from collections.abc import Callable, Mapping, Sequence
from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Depends, params

from datum_fastapi.endpoint_catalog import endpoint_catalog
from datum_fastapi.openapi import operation_options
from datum_fastapi.routing import route_class_for

if TYPE_CHECKING:
    from datum_fastapi.datum import Datum

__all__ = ["Dependencies", "capability_router", "catalog_route", "privileged"]

type Dependencies = Sequence[params.Depends]
"""A router's dependencies, as `include_router` and `APIRouter` take them."""


def capability_router(
    datum: "Datum",
    *,
    capability: str,
    dependencies: Dependencies,
    switches: Mapping[str, bool],
    privileged: bool = False,
) -> APIRouter:
    """Build a capability's router: the guard first, then the application's `dependencies` (the router-level list).

    A `privileged` router reverses that: the application's `dependencies` run FIRST and the guard second, so an
    unauthenticated caller gets its 401 before any 503 and never learns the server's state (a public factory has no
    dependencies of its own to run first).

    `switches` names the settings the factory reads and their values; Datum's start warns (`datum.W001`) when a
    router was built and every one of them is off. The router carries no tag: each catalog operation takes its own
    from the catalog (`catalog_route`), so the authoring router's routes carry `submissions` and the builder's `ui`.
    """
    datum.register_router(capability, switches)
    guard = Depends(datum.started_guard)
    return APIRouter(
        route_class=route_class_for(datum),
        lifespan=datum.lifespan,
        dependencies=[*dependencies, guard] if privileged else [guard, *dependencies],
    )


def catalog_route[F: Callable[..., Any]](
    router: APIRouter,
    datum: "Datum",
    operation_id: str,
    *,
    prefix: str,
    **keywords: Any,  # noqa: ANN401 - add_api_route's own keywords, passed through
) -> Callable[[F], F]:
    """Add the decorated endpoint to `router` as the catalog's operation `operation_id`.

    The method and the path (under `prefix`, the router's base) are the catalog's; the id, the tag and the
    documentation are `operation_options`'. `keywords` go to `add_api_route` as they are (a route's own
    `dependencies`, a `route_class_override`).
    """
    endpoint = endpoint_catalog().endpoint(operation_id)

    def register(function: F) -> F:
        router.add_api_route(
            f"{prefix}{endpoint.path}",
            function,
            methods=[endpoint.method],
            **operation_options(datum, operation_id),
            **keywords,
        )
        return function

    return register


def privileged[**P, R](factory: Callable[P, R]) -> Callable[P, R]:
    """Mark a privileged router factory, refusing at definition time one whose `dependencies` is not required.

    The keyword must be keyword-only with no default, so a type checker and the interpreter both refuse a call
    that leaves the routes unprotected without saying so (`dependencies=[]` is the explicit opt-out).
    """
    parameter = inspect.signature(factory).parameters.get("dependencies")
    if (
        parameter is None
        or parameter.kind is not inspect.Parameter.KEYWORD_ONLY
        or parameter.default is not inspect.Parameter.empty
    ):
        name = getattr(factory, "__qualname__", repr(factory))
        raise TypeError(f"the privileged router factory {name} must take dependencies as a required keyword")
    return factory
