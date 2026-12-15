"""The shared endpoint catalog (`integrations/shared/endpoint-catalog.json`), as this distribution ships it.

The catalog is the wire contract of every Datum route: per operation its capability, tag, method, base, path, whether
it takes a body and its statuses (codes and headers), and the shared headers, parameters and error responses with the
rule that adds them to an operation. The asset build (`npm run fastapi:assets`) copies it into this package beside
`datum-build.json`, generated and never edited here, so the binding documents what the catalog says rather than a copy
of it (`datum_fastapi.openapi`). It is read once, on first use, into the frozen records below.

Built on: pydantic reads and checks the JSON into the records (a camelCase key through its field's alias); a member
the records do not name is ignored, as the catalog may grow fields this binding has no use for.
"""

from collections.abc import Mapping
from functools import cache
from importlib import resources
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

__all__ = [
    "CATALOG_FILE",
    "CatalogDefault",
    "CatalogEndpoint",
    "CatalogHeader",
    "CatalogParameter",
    "CatalogResponse",
    "CatalogStatus",
    "EndpointCatalog",
    "endpoint_catalog",
]

CATALOG_FILE = "endpoint-catalog.json"
"""The catalog's file name, in this package (written by the asset build)."""


class _Record(BaseModel):
    model_config = ConfigDict(frozen=True)


class CatalogStatus(_Record):
    """One status an operation may answer: the codes it carries and the response headers it may send."""

    status: int
    codes: tuple[str, ...]
    headers: tuple[str, ...]
    header_codes: Mapping[str, tuple[str, ...]] = Field(default_factory=dict, alias="headerCodes")
    """Per header, the codes that send it when not every code does (`Retry-After`: `server.busy` alone)."""


class CatalogEndpoint(_Record):
    """One operation of the catalog."""

    capability: str
    groups: tuple[str, ...]
    tag: str
    operation_id: str = Field(alias="operationId")
    method: str
    base: str
    path: str
    switch: str
    body: bool
    statuses: tuple[CatalogStatus, ...]


class CatalogHeader(_Record):
    """A shared response header: its component name, wire name, words and schema."""

    component: str
    header: str
    description: str
    type: str
    minimum: int | None = None


class CatalogParameter(_Record):
    """A shared request header parameter."""

    component: str
    name: str
    description: str
    type: str


class CatalogResponse(_Record):
    """A shared error response: its status, the codes it carries and whether it sends `Retry-After` (for which)."""

    component: str
    status: int
    description: str
    codes: tuple[str, ...]
    retry_after: bool = Field(alias="retryAfter")
    retry_after_codes: tuple[str, ...] = Field(default=(), alias="retryAfterCodes")


class CatalogDefault(_Record):
    """A shared response every operation adds when it does not list the status: always, with a body, or as a POST."""

    status: int
    component: str
    when: Literal["always", "body", "post"]


class EndpointCatalog(_Record):
    """The whole catalog: the bases, the operations, and the shared headers, parameters and responses."""

    bases: Mapping[str, str]
    endpoints: tuple[CatalogEndpoint, ...]
    headers: tuple[CatalogHeader, ...]
    parameters: tuple[CatalogParameter, ...]
    responses: tuple[CatalogResponse, ...]
    default_responses: tuple[CatalogDefault, ...] = Field(alias="defaultResponses")

    def endpoint(self, operation_id: str) -> CatalogEndpoint:
        """Return the operation `operation_id`; `KeyError` when the catalog has none."""
        for entry in self.endpoints:
            if entry.operation_id == operation_id:
                return entry
        raise KeyError(f"the endpoint catalog has no operation {operation_id!r}")

    def header(self, name: str) -> CatalogHeader:
        """Return the shared header sent as `name`; `KeyError` when the catalog has none."""
        for entry in self.headers:
            if entry.header == name:
                return entry
        raise KeyError(f"the endpoint catalog has no header {name!r}")

    def parameter(self, component: str) -> CatalogParameter:
        """Return the shared parameter named `component`; `KeyError` when the catalog has none."""
        for entry in self.parameters:
            if entry.component == component:
                return entry
        raise KeyError(f"the endpoint catalog has no parameter {component!r}")

    def response(self, component: str) -> CatalogResponse:
        """Return the shared response named `component`; `KeyError` when the catalog has none."""
        for entry in self.responses:
            if entry.component == component:
                return entry
        raise KeyError(f"the endpoint catalog has no response {component!r}")

    def defaults_for(self, endpoint: CatalogEndpoint, *, body: bool) -> tuple[CatalogResponse, ...]:
        """Return the shared responses `endpoint` adds, in the catalog's order, given whether it documents a `body`.

        `always` adds to every operation, `body` to one that takes a body, `post` to a POST; an operation that lists
        the status itself keeps its own (the caller skips it).
        """
        added = {"always": True, "body": body, "post": endpoint.method == "POST"}
        return tuple(self.response(item.component) for item in self.default_responses if added[item.when])


@cache
def endpoint_catalog() -> EndpointCatalog:
    """Return the catalog this distribution ships, read once.

    Raises `RuntimeError` naming the asset build when the file is absent (a source tree whose assets were never built).
    """
    shipped = resources.files(__package__ or "datum_fastapi").joinpath(CATALOG_FILE)
    try:
        text = shipped.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise RuntimeError(
            f"datum_fastapi/{CATALOG_FILE} is missing: run `npm run fastapi:assets` from the repository root"
        ) from None
    return EndpointCatalog.model_validate_json(text)
