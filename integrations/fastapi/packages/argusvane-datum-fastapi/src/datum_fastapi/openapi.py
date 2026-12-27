"""OpenAPI support: tags, the shared `responses` dicts, operation options, group documents.

Built on: `fastapi.openapi.utils.get_openapi` builds a document from a list of routes, so a group
document is that call over a Datum-owned router's routes, never over the application's. The error body schemas are
pydantic models (`DatumWireModel`) so FastAPI registers them under `components.schemas` once; `http.HTTPStatus`
supplies the status phrases; `datum_core.http.error_envelope_schema` is the framework-free twin of the models for a
caller that has no FastAPI. Nothing here iterates the application's routes or sets `generate_unique_id_function`.

Each operation's statuses, codes and response headers, its method, path and tag, the shared headers, the `If-Match`
parameter and the default responses are read from the endpoint catalog this distribution ships
(`datum_fastapi.endpoint_catalog`, the asset build's copy of `integrations/shared/endpoint-catalog.json`), the way the
Spring binding's customizer reads them. `OPERATIONS` holds only what the catalog does not: the summaries and
descriptions, the request and success bodies, the per-status words that differ from the generic ones, and the codes
and headers this binding documents beyond the catalog's (each named where it is added; the drift test holds them to a
named allowance). Every operation also documents the catalog's `always` defaults (`500`, `503`) and a `default`
response: the default is what keeps FastAPI from adding its own `422` (it adds that only when no `422`, `4XX` or
`default` is documented), and Datum answers a bad parameter as `400 bad_request`. A route that takes a body adds the
catalog's body defaults (400, 413, 415, 422) and a POST its `429`; the builder's two saves (`saveForm`,
`saveFormTranslations`) are PUTs, so they document no `429`, and they carry the catalog's `If-Match` header parameter
(`IfMatch`), as the two reads those saves answer to do (`getFormDefinition`, `getFormTranslations`); `createForm` has
none.

The PDF routes (`routers.pdf`) document raw bodies: `{document, layoutId?, locale?, options?}` JSON for the three that
print and a binary `application/pdf` for verify, which still takes the catalog's body defaults. The three that print
document their 500 as `internal` and `signature` (a seal not made), the one 500 code beyond the catalog's. The printing
routes answer a binary PDF with the catalog's `X-Page-Count` and the headers the kit reads beyond it
(`_PRINTED_HEADERS`; the drift test names them as an allowance); verify answers the catalog's `PdfVerifyReport` with its
`PdfSignatureVerdict`, `PdfTimestampVerdict` and `PdfTrustPolicySummary` (models here, registered under
`components.schemas` by name); the server's certificate answers PEM text. The routes that write their own bytes (the
PDF, PEM and timestamp answers) have no JSON response class, so their JSON refusals are documented under
`application/json`, with a note in problem mode.
"""

import copy
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from http import HTTPStatus
from typing import Any, Final, Literal

from fastapi import APIRouter, Request, params
from fastapi.exceptions import HTTPException
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse
from starlette.responses import Response

from datum_core.datum import Datum, core_version
from datum_core.http import DEFAULT_RESPONSE_DESCRIPTION, PDF_MEDIA_TYPE, DatumWireModel, openapi_extra
from datum_core.http.builder import NO_STORE
from datum_core.http.timestamp import (
    BASIC_CHALLENGE,
    CERTIFICATE_DER_MEDIA_TYPE,
    PEM_MEDIA_TYPE,
    QUERY_MEDIA_TYPES,
    REPLY_MEDIA_TYPE,
)
from datum_fastapi.endpoint_catalog import (
    CatalogEndpoint,
    CatalogHeader,
    CatalogResponse,
    CatalogStatus,
    endpoint_catalog,
)

__all__ = [
    "DATUM_OPENAPI_TAGS",
    "IF_MATCH_PARAMETER",
    "MANAGEMENT",
    "ErrorItem",
    "ErrorsBody",
    "OperationDoc",
    "PdfAttachmentReport",
    "PdfCertificateSummary",
    "PdfCommitment",
    "PdfLaterRevisions",
    "PdfReliedOnSignature",
    "PdfRevisionChange",
    "PdfSignatureVerdict",
    "PdfTimestampSigner",
    "PdfTimestampVerdict",
    "PdfTrustPolicySummary",
    "PdfVerifyReport",
    "ProblemDetail",
    "ProblemJSONResponse",
    "add_group_document",
    "management_options",
    "openapi_tags",
    "operation_options",
]

JSON: Final = "application/json"
PROBLEM_JSON: Final = "application/problem+json"
_REFUSED_BY_APPLICATION: Final = (
    "Refused by the application's own security (access.denied); Datum adds no authentication of its own."
)
_CATALOG: Final = endpoint_catalog()
_RETRY_AFTER: Final = "Retry-After"
_CACHE_CONTROL: Final = "Cache-Control"
_CATALOG_TAG_PREFIX: Final = "datum-"
"""The prefix of the catalog's tag names, which the `tag_prefix` setting replaces."""
_IF_MATCH: Final = _CATALOG.parameter("IfMatch")
IF_MATCH_PARAMETER: Final = {
    "name": _IF_MATCH.name,
    "in": "header",
    "required": False,
    "description": _IF_MATCH.description,
    "schema": {"type": _IF_MATCH.type},
}
"""The catalog's `IfMatch` parameter, documented on `saveForm` and `saveFormTranslations`."""


# ---- the error bodies --------------------------------------------------------------------------------------------
class ErrorItem(DatumWireModel):
    """One error: the component id it belongs to (null when none), a stable code, and host-worded text."""

    field: str | None = None
    code: str
    message: str | None = None


class ErrorsBody(DatumWireModel):
    """An error answer: `{errors:[{field, code, message?}]}`."""

    errors: list[ErrorItem]


class ProblemDetail(DatumWireModel):
    """RFC 9457 problem details with the same codes (`datum.web.api.problem_details=true`)."""

    type: str = "about:blank"
    title: str
    status: int
    detail: str | None = None
    code: str
    correlation_id: str | None = None
    errors: list[ErrorItem]


# ---- the verify report (the catalog's schemas) --------------------------------------------------------------------
class _Documented(DatumWireModel):
    """A wire model whose members' docstrings are their schema descriptions (pydantic's own option)."""

    model_config = {"use_attribute_docstrings": True}  # noqa: RUF012 - pydantic's config, merged with the base's


class PdfTrustPolicySummary(_Documented):
    """The trust policy a verify report placed its signers under."""

    name: str
    """The policy's name; `default` for the configured anchors."""
    revocation_checking: bool
    """Whether revocation status was checked."""
    validation_time: Literal["now", "signing-time"]
    """When chains were judged."""


class PdfRevisionChange(_Documented):
    """One object that an update after a signature added, changed or freed."""

    ref: str
    """The object's reference in the file."""
    kind: str
    """What the object is: `field-value`, `signature-field`, `annotation`, `other`, ..."""
    detail: str | None = None
    """A short description of the change."""


class PdfReliedOnSignature(_Documented):
    """A later signature that the judgement of the changes relied on."""

    field: str
    """Its signature field."""
    byte_range: tuple[int, ...]
    """The integers of its /ByteRange."""


class PdfLaterRevisions(_Documented):
    """What the updates after a signature changed."""

    revisions: int
    """How many revisions follow the signed one."""
    changes: tuple[PdfRevisionChange, ...]
    """Each object they added, changed or freed."""
    permitted: bool | None = None
    """Whether the certification permits every change; null for an approval signature."""
    relied_on_signatures: tuple[PdfReliedOnSignature, ...] | None = None
    """The later signatures that `permitted` relies on, or null when the program names none."""


class PdfCertificateSummary(_Documented):
    """The certificate a signature is checked under."""

    subject: str
    """Its subject, as `attribute=value` pairs joined by a comma and a space, the most specific first."""
    issuer: str
    """Its issuer, written the same way."""
    common_name: str
    """The subject's common name, or the whole subject without one."""
    serial: str
    """Its serial number, upper-case hex of an even length."""
    not_before: int
    """When it starts to be valid, Unix seconds."""
    not_after: int
    """When it stops being valid, Unix seconds."""
    fingerprint: str
    """Its SHA-256, lowercase hex."""


class PdfTimestampSigner(_Documented):
    """The certificate of the timestamp authority that signed a token."""

    subject: str
    """Its subject, as `attribute=value` pairs joined by a comma and a space, the most specific first."""
    common_name: str
    """The subject's common name, or the whole subject without one."""
    fingerprint: str
    """Its SHA-256, lowercase hex."""


class PdfCommitment(_Documented):
    """What a signature says it commits its signer to."""

    type: str
    """A known commitment type's name, else its OID."""
    statement: str | None
    """The signer's statement."""


class PdfAttachmentReport(_Documented):
    """A file embedded in the PDF."""

    name: str
    """Its name."""
    sha256: str
    """The SHA-256 of its bytes, base64."""
    size: int
    """Its size in bytes."""
    relationship: str | None = None
    """Its relationship to the document (/AFRelationship); left out when the file names none."""


class PdfTimestampVerdict(_Documented):
    """The RFC 3161 token of a signature, checked for itself, whatever the signature it is in."""

    time: str
    """The token's time, ISO 8601; empty when it cannot be read."""
    tsa: str | None
    """The authority the token names, or null."""
    covers_signature: bool
    """Whether the token is over this signature's value."""
    verified: bool
    """Whether the token counts: it is over this signature and its own signature holds."""
    trust: Literal["site", "trusted", "unknown", "invalid"]
    """Where its authority stands; `invalid` for a token that does not hold."""
    site: bool
    """Whether the authority is this server's own."""
    signer: PdfTimestampSigner | None
    """The authority's certificate; null when none is found that signed the token."""
    signer_source: Literal["token", "known"] | None
    """Where that certificate came from: `token` (the token carries it) or `known` (this server's)."""
    problem: Literal["unreadable", "imprint", "signature", "binding", "time"] | None
    """The first thing found wrong: `unreadable`, `imprint` (it is over another value), `signature`, `binding` (it names
    another certificate) or `time` (outside its certificate's validity); null for a token that holds."""


class PdfSignatureVerdict(_Documented):
    """One signature of a verify report, checked and placed."""

    field: str
    """The signature field, or empty when no field links it any more."""
    sub_filter: str
    """The signature's format (/SubFilter), or empty."""
    byte_range: tuple[int, ...]
    """The integers of its /ByteRange."""
    value: Literal["valid", "invalid", "unchecked"]
    """The signature value under the signer's key."""
    value_detail: str | None
    """Why the value is unchecked, for a person; null for one that was checked."""
    digest_matches: bool
    """The file still hashes to what was signed."""
    certificate_matches: bool
    """The signed attributes name the signer's certificate."""
    covers_document: bool
    """Nothing was appended after it."""
    intact: bool
    """The digest, the binding and the value all hold, and either nothing follows the signature or its certification
    permits what does and every signature that relies on is itself intact. So a signature that was co-signed later reads
    false: `laterRevisions` says what followed. Always false when `certificationState` is `broken` or `changed`."""
    signer: PdfCertificateSummary | None
    """The signer's certificate; null when the signature names none that could be read."""
    signer_source: Literal["signature", "known"] | None
    """Where that certificate came from: `signature` (it carries it) or `known` (this server's)."""
    trust: Literal["site", "site_retired", "trusted", "self_signed", "unknown"]
    """Where the signer's chain stands; `unknown` for a signature that is not intact."""
    signed_document_id: str | None
    """The document key in the revision it signed."""
    reason: str | None
    """The signed revision's /Reason: the signer's claim."""
    location: str | None
    """The signed revision's /Location: the signer's claim."""
    name: str | None
    """The signed revision's /Name: the signer's claim."""
    signing_time: str | None
    """The signed revision's /M: the signer's own claim, never used for trust."""
    details: Literal["signed", "current"]
    """Where `reason`, `location`, `name`, `signingTime` and `certification` were read: `signed` (the revision this
    signature covers) or `current` (that revision could not be read)."""
    changed_after: dict[str, str | None]
    """The entries of the signature that a later update rewrote, each with its value now (null for one it removed);
    empty when none was."""
    trusted_at: datetime | None
    """The instant the chain to an anchor was judged at; null unless `trust` is `trusted`."""
    certification: str | None
    """What the signature certifies the file against: `noChanges`, `formFilling` or `annotations`; null for a signature
    that certifies nothing."""
    timestamp: PdfTimestampVerdict | None
    """Its RFC 3161 token, checked; null when it carries none."""
    later_revisions: PdfLaterRevisions | None
    """What the updates after the signature changed; null when it covers the whole file or they could not be judged."""
    later_signatures_hold: bool
    """Whether every later signature that the judgement of the changes rests on holds; true when there is none."""
    certification_state: Literal["kept", "allowed", "broken", "changed"] | None
    """Whether a certification still holds: `kept` (nothing follows it), `allowed` (it permits what follows), `broken`,
    or `changed` (what follows could not be judged, never a pass); null for a signature that certifies nothing."""
    commitment: PdfCommitment | None
    """The commitment its signed attributes state; null when they state none."""


class PdfVerifyReport(_Documented):
    """A verify report: the file's hash and size, each signature, the document key, the warnings, the policy."""

    sha256: str
    """The file's SHA-256, lowercase hex."""
    bytes: int
    """The file's size in bytes."""
    signatures: tuple[PdfSignatureVerdict, ...]
    """Each signature, in the file's order."""
    document_id: str | None
    """The document key an intact signature signed, else the file's current one."""
    document_id_source: Literal["signed", "current"] | None
    """Where `documentId` came from: `signed` or `current`; null without one."""
    warnings: tuple[str, ...]
    """The program's warnings, then the host's."""
    attachments: tuple[PdfAttachmentReport, ...]
    """The files embedded in the PDF."""
    trust_policy: PdfTrustPolicySummary
    """The policy the signers were placed under."""


class ProblemJSONResponse(JSONResponse):
    """The response class of a route in problem mode: only its media type is read, to document `problem+json`."""

    media_type = PROBLEM_JSON


# ---- tags --------------------------------------------------------------------------------------------------------
_TAG_DESCRIPTIONS: Final = {
    "forms": "Form definitions, their translations and their data sources.",
    "submissions": "Submit and validate a form's answers.",
    "ui": "The form builder's save routes.",
    "pdf": "Render, fill, sign and verify PDFs.",
    "tsa": "The RFC 3161 timestamp authority.",
    "webauthn": "The passkey ceremony for signed submissions.",
    "management": "Liveness, readiness, health and information about the running Datum.",
}


def openapi_tags(prefix: str = "datum-") -> list[dict[str, str]]:
    """Return the tag descriptions for `FastAPI(openapi_tags=...)`, named with `prefix` (the `tag_prefix` setting)."""
    return [{"name": f"{prefix}{name}", "description": text} for name, text in _TAG_DESCRIPTIONS.items()]


DATUM_OPENAPI_TAGS: Final = openapi_tags()
"""The tag descriptions under the default prefix; pass it as `FastAPI(openapi_tags=DATUM_OPENAPI_TAGS)`."""


# ---- what this binding documents beyond the catalog ----------------------------------------------------------------
_JUDGING_503: Final[Mapping[int, Mapping[str, Any]]] = {
    503: {
        "description": (
            "Service Unavailable: no verdict was reached (server.unavailable, server.busy, validator_unavailable, "
            "signing.not_set_up for a signed document). Only server.busy carries Retry-After. A run that failed "
            "(wasm.execution_error, outcome_too_large, definition.tooDeep of the registered form) answers with its "
            "own code, because the same run fails the same way."
        )
    }
}


@dataclass(frozen=True, slots=True)
class OperationDoc:
    """What this binding says about one operation beyond the catalog: its words, its bodies, its own additions.

    The statuses, their codes and headers, the method, the path and the tag are the catalog's
    (`datum_fastapi.endpoint_catalog`); `codes`, `headers` and `cache_control` add to them, never replace them.
    """

    summary: str
    description: str
    success: Mapping[str, Any]
    request: Mapping[str, Any] | None = None
    """The JSON schema of a raw request body, or `None` for a route that takes none or one that is not JSON."""
    if_match: bool = False
    """Whether the operation takes the catalog's `If-Match` header parameter (the two saves and their reads)."""
    parameters: tuple[Mapping[str, Any], ...] = ()
    """Parameters the route reads from the request itself, so FastAPI cannot see them in its signature."""
    request_content: Mapping[str, Any] | None = None
    """The whole `content` of a raw request body that is not JSON (the timestamp query, a PDF), replacing `request`."""
    replies: Mapping[int, Mapping[str, Any]] = field(default_factory=dict[int, Mapping[str, Any]])
    """Per-status words, header names and `content` that replace the generic entry (the timestamp server answers text
    and DER, not the JSON error body); `errors: True` keeps the JSON error model beside the given content."""
    raw: bool = False
    """Whether the route writes its own bytes (no JSON response class, no problem-details media type)."""
    body_defaults: bool = True
    """Whether a route the catalog says takes a body documents the catalog's body defaults (the timestamp server's
    refusals are its own, so it does not)."""
    codes: Mapping[int, tuple[str, ...]] = field(default_factory=dict[int, tuple[str, ...]])
    """Codes this binding answers beyond the catalog's, by status: added to the catalog's row, or to the default row of
    that status, which then takes its place among the catalog's rows."""
    headers: Mapping[int, tuple[str, ...]] = field(default_factory=dict[int, tuple[str, ...]])
    """Response headers this binding sends beyond the catalog's, by status, documented after them."""
    cache_control: frozenset[int] | Literal["listed"] = frozenset()
    """The statuses whose answers document `Cache-Control` (first); `listed` is every status the catalog lists."""
    success_model: type[DatumWireModel] | None = None
    """The model of the success body, registered under `components.schemas` (the verify report)."""

    def takes_body(self, endpoint: CatalogEndpoint) -> bool:
        """Whether the route documents the catalog's body defaults (and, as a POST, its `429`)."""
        return endpoint.body and self.body_defaults


_DEFINITION_BODY: Final = {JSON: {"schema": {"type": "object", "additionalProperties": True}}}
_TRANSLATIONS_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {
                "catalog": {
                    "type": "object",
                    "description": "By locale, then kind (`form`, `components`, ...), then owner.",
                    "additionalProperties": {
                        "type": "object",
                        "additionalProperties": {"type": "object", "additionalProperties": True},
                    },
                }
            },
            "required": ["catalog"],
        }
    }
}
_PUBLIC_PARAMETER: Final = {
    "name": "public",
    "in": "query",
    "required": False,
    "description": (
        "`true`, the default, is the public copy. `false` is the author's copy, which only the form builder's routes "
        "serve: without them it is 404. Anything else is 400 bad_request naming `public`."
    ),
    "schema": {"type": "boolean", "default": True},
}
_ITEMS_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {"items": {"type": "array", "items": {"type": "object", "additionalProperties": True}}},
            "required": ["items"],
        }
    }
}

_DOCUMENT_REQUEST: Final = {
    "type": "object",
    "description": (
        'The delivery: `{"document": envelope}`. A bare envelope, or any other member beside the document, is 400 '
        "bad_document."
    ),
    "properties": {
        "document": {"type": "object", "additionalProperties": True, "description": "The envelope the form emits."},
    },
    "required": ["document"],
    "additionalProperties": False,
}
_VALIDATE_REQUEST: Final = {
    "type": "object",
    "description": (
        "The check: the envelope under `document` and the `scope` of the check. A body that is the bare envelope, or "
        "has no `scope`, is 400 bad_document."
    ),
    "properties": {
        "document": {"type": "object", "additionalProperties": True, "description": "The envelope the form emits."},
        "scope": {"type": "string", "enum": ["journey", "page"], "description": "Required: what is checked."},
        "pageId": {"type": "string", "description": "The page to check: required with `page`, refused with `journey`."},
    },
    "required": ["document", "scope"],
    "additionalProperties": False,
}
_INSPECT_REQUEST: Final = {
    "type": "object",
    "properties": {
        "op": {"type": "string", "enum": ["public", "check", "inspect", "test"], "description": "What to ask."},
        "definition": {"type": "object", "additionalProperties": True, "description": "The definition to ask about."},
        "form": {"type": "string", "description": "The key of a registered form, in place of a definition."},
    },
    "required": ["op"],
    "oneOf": [{"required": ["definition"]}, {"required": ["form"]}],
    "additionalProperties": False,
}
_ERROR_ITEMS: Final = {"type": "array", "items": {"type": "object", "additionalProperties": True}}
_RECEIPT_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "reference": {"type": "string"},
                "status": {"type": "string", "enum": ["accepted"]},
                "digest": {"type": "string"},
                "receipt": {"type": "object", "additionalProperties": True},
                "warnings": _ERROR_ITEMS,
            },
            "required": ["id", "reference", "status", "digest"],
        }
    }
}
_CHECKED_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {
                "accepted": {"type": "boolean"},
                "errors": {
                    "type": "array",
                    "description": "The blocking errors only: `{field?, code, message?}`. Empty when accepted.",
                    "items": {"type": "object", "additionalProperties": True},
                },
                "notes": {
                    "type": "array",
                    "description": (
                        "The warnings and info items, never blocking: `{field?, code, severity, message?}` with "
                        "`severity` `warning` or `info`, and `message` only when the sandbox or a validator gave one. "
                        "The member is absent (never an empty list) when there are none."
                    ),
                    "items": {
                        "type": "object",
                        "properties": {
                            "field": {"type": "string"},
                            "code": {"type": "string"},
                            "severity": {"type": "string", "enum": ["warning", "info"]},
                            "message": {"type": "string", "description": "Text for a person; absent when none."},
                        },
                        "required": ["code", "severity"],
                    },
                },
            },
            "required": ["accepted", "errors"],
        }
    }
}


def _id_list(description: str) -> dict[str, object]:
    return {"type": "array", "items": {"type": "string"}, "description": description}


_FINDING: Final = {
    "type": "object",
    "description": "One finding of the run, with its severity.",
    "properties": {
        "field": {"type": ["string", "null"], "description": "The component id the finding names, or null."},
        "code": {"type": "string", "description": "The finding's stable code."},
        "message": {"type": ["string", "null"], "description": "The words for a person, or null when none was given."},
        "severity": {
            "type": "string",
            "description": "error blocks; warning and info do not. A finding with no severity is an error.",
        },
        "stage": {"type": ["string", "null"], "description": "Where the run found it, or null."},
        "source": {"type": ["string", "null"], "description": "What found it (the sandbox or the server), or null."},
    },
    "required": ["field", "code", "message", "severity", "stage", "source"],
}
_DRY_RUN_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "description": "The dry run's report: one flat object, the same on every Datum host.",
            "properties": {
                "outcome": {
                    "type": "string",
                    "enum": ["accepted", "rejected"],
                    "description": "Whether a delivery of the document would be accepted.",
                },
                "stage": {
                    "type": ["string", "null"],
                    "description": "Where a rejection happened (journey, sandbox or server); null when accepted.",
                },
                "errors": {
                    "type": "array",
                    "items": _FINDING,
                    "description": (
                        "Every finding, in the order found, with its severity: warnings and info sit beside the "
                        "blocking errors, and an accepted document can still list some."
                    ),
                },
                "sent": {
                    "type": "object",
                    "additionalProperties": True,
                    "description": "The answers as the caller sent them, before the run kept or dropped any.",
                },
                "values": {
                    "type": ["object", "null"],
                    "additionalProperties": True,
                    "description": "The answers the run kept, or null when it kept none.",
                },
                "clientDerived": _id_list("Components whose answers were worked out in the browser and kept as sent."),
                "clockDependent": _id_list("Components and pages whose rules read the clock."),
                "serverRules": _id_list("Components whose server or server-secret rules the run applied."),
                "visibilitySkipped": _id_list(
                    "Components whose own visibleWhen the server could not replay; treated as hidden for requiredness."
                ),
                "document": {
                    "type": ["string", "null"],
                    "description": "The canonical text of the document that was digested; null when no run happened.",
                },
                "digest": {
                    "type": ["string", "null"],
                    "description": "The SHA-256 of the canonical document, in hex; null when no run happened.",
                },
                "logs": {
                    "type": "array",
                    "items": {"type": "object", "additionalProperties": True},
                    "description": "The run's own log entries, empty when it logged none.",
                },
                "sandbox": {
                    "type": ["object", "null"],
                    "description": "How the run was set; null when no run happened.",
                    "properties": {
                        "elapsedMs": {"type": "number", "description": "The run's wall time in milliseconds."},
                        "rules": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "The ids of the server rule modules the run loaded.",
                        },
                        "unknownFields": {
                            "type": ["string", "null"],
                            "description": "What the run did with answers the form does not know.",
                        },
                        "logLevel": {"type": ["string", "null"], "description": "The run's log level."},
                    },
                    "required": ["elapsedMs", "rules", "unknownFields", "logLevel"],
                },
                "signature": {
                    "type": ["object", "null"],
                    "description": "The signature check's verdict (status and errors); null when no check ran.",
                    "additionalProperties": True,
                },
            },
            "required": [
                "outcome",
                "stage",
                "errors",
                "sent",
                "values",
                "clientDerived",
                "clockDependent",
                "serverRules",
                "visibilitySkipped",
                "document",
                "digest",
                "logs",
                "sandbox",
                "signature",
            ],
        }
    }
}
_INSPECT_BODY: Final = {JSON: {"schema": {"type": "object", "additionalProperties": True}}}
_FORM_DEFINITION_REQUEST: Final = {
    "type": "object",
    "description": "The form definition to store, its `id` the form's key.",
    "additionalProperties": True,
}
_CATALOG_REQUEST: Final = {
    "type": "object",
    "description": (
        "The translation catalog (locale, then kind, then owner, then property segments down to text), as "
        '`{"catalog": catalog}` or the catalog itself.'
    ),
    "additionalProperties": True,
}
_SAVED_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {
                "key": {"type": "string"},
                "version": {"type": ["string", "null"]},
                "sha256": {"type": "string"},
                "savedAt": {"type": "string", "format": "date-time"},
                "catalog": {"type": "object", "additionalProperties": True},
                "warnings": {"type": "array", "items": {"type": "string"}},
                "kernelWarnings": _ERROR_ITEMS,
                "removedLocales": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["key", "sha256", "savedAt", "catalog", "warnings", "kernelWarnings", "removedLocales"],
        }
    }
}
_CATALOG_SAVED_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {
                "catalog": {"type": "object", "additionalProperties": True},
                "savedAt": {"type": "string", "format": "date-time"},
            },
            "required": ["catalog", "savedAt"],
        }
    }
}
_BUILDER_WORDS: Final = "For the form builder: the application guards this route."

_BINARY: Final = {"type": "string", "format": "binary"}
_TEXT: Final = "text/plain"
_TEXT_BODY: Final = {_TEXT: {"schema": {"type": "string"}}}
_REPLY_BODY: Final = {REPLY_MEDIA_TYPE: {"schema": _BINARY}}
_QUERY_BODY: Final = {media_type: {"schema": _BINARY} for media_type in QUERY_MEDIA_TYPES}
_TSA_WORDS: Final = "Public: it has its own client-key rule, and no cookie, session or application state is read."
_SUCCESS_CACHE: Final = frozenset({200})
"""`Cache-Control` on the 200 alone (the timestamp certificates, the printed PDFs); the catalog lists it nowhere."""
_CERTIFICATE_CODES: Final = {503: ("server.unavailable",)}
"""The timestamp certificates' 503 is the started guard's `server.unavailable`, which the catalog's row leaves empty."""

_PDF_BODY: Final = {PDF_MEDIA_TYPE: {"schema": _BINARY}}
_PRINTED_DOCUMENT: Final[dict[str, Any]] = {
    "type": "object",
    "description": "The submission document (the envelope a delivery takes), judged as a delivery is.",
    "additionalProperties": True,
}
_PRINT_LOCALE: Final[dict[str, Any]] = {
    "type": ["string", "null"],
    "pattern": "^[A-Za-z0-9-]{1,32}$",
    "description": "The language to print in; absent or null prints in the document's own.",
}
_PRINT_OPTIONS: Final[dict[str, Any]] = {
    "type": ["object", "null"],
    "description": "How to print.",
    "properties": {
        "fonts": {
            "type": ["string", "null"],
            "enum": ["default", "standard", "all", None],
            "description": "The font pack; absent or null takes datum.pdf.fonts.",
        },
        "compact": {"type": ["boolean", "null"], "description": "Print with less space."},
        "tagged": {"type": ["boolean", "null"], "description": "Write the tags that assistive technology reads."},
        "pdfa": {
            "enum": ["2b", "2u", "2a", "3b", "3u", "3a", False, None],
            "description": "The PDF/A level to declare, or false for an ordinary PDF whatever the layout says.",
        },
    },
    "additionalProperties": False,
}
_PDF_REQUEST: Final[dict[str, Any]] = {
    "type": "object",
    "description": "The submission document to print and, optionally, how to print it.",
    "properties": {
        "document": _PRINTED_DOCUMENT,
        "layoutId": {
            "type": ["string", "null"],
            "minLength": 1,
            "maxLength": 128,
            "description": "The definition's layout to print; absent or null lets the definition choose, and `default` "
            "is the layout made for a form that declares none.",
        },
        "locale": _PRINT_LOCALE,
        "options": _PRINT_OPTIONS,
    },
    "required": ["document"],
    "additionalProperties": False,
}
_FILL_REQUEST: Final[dict[str, Any]] = {
    "type": "object",
    "description": "The submission document and the template layout to fill with its answers.",
    "properties": {
        "document": _PRINTED_DOCUMENT,
        "layoutId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 128,
            "description": "The template layout to fill.",
        },
        "locale": _PRINT_LOCALE,
        "options": _PRINT_OPTIONS,
    },
    "required": ["document", "layoutId"],
    "additionalProperties": False,
}
_CONTENT_DISPOSITION: Final = "Content-Disposition"
_PRINTED_HEADERS: Final = (
    _CONTENT_DISPOSITION,
    "X-Signed-By",
    "X-Signature-Field",
    "X-Timestamped",
    "X-Datum-Layout",
    "X-Datum-Pdf-Theme",
    "X-Datum-Seal-Note",
)
"""The headers the kit reads on a printed PDF beyond the catalog's `X-Page-Count` (the drift test's named allowance)."""
VERIFY_ADMISSION_ALLOWANCE: Final = ("bad_request",)
"""The one code beyond the catalog's on verifyPdf's 400: a `Content-Length` that is not a whole number is the
malformed-framing `bad_request` on every PDF operation, and the catalog's verify row does not list it (a named drift
allowance in the drift test; an owner item for the catalog)."""
_UNSUPPORTED: Final = {415: ("unsupported_media_type",)}
"""The code of a PDF route's 415, which the catalog's PDF rows leave empty."""
_PRINTED_CODES: Final = {**_UNSUPPORTED, 500: ("signature",)}
"""The printing routes' codes beyond the catalog's: the 415's, and the 500 `signature` beside `internal` (a seal not
made: no server key for a seal that needs one, a handoff the seal refuses, a signer that raised, the PDF program's own
signing refusal); like `internal`, no message."""
_PDF_422_WORDS: Final = (
    "The answers were refused (the form's error codes, or a pre-check's, a customizer's or a result validator's own), "
    "or the PDF program refused the definition or the answers (template, render_limit, unknown_component, conformance, "
    "attachment_budget)."
)
_PRINT_WORDS: Final = (
    "Takes `{document, layoutId?, locale?, options?}` as JSON; any other member is 400 bad_document. The document is "
    "judged as a delivery would be (the form's rules, the application's pre-checks and validators), with "
    "no handler, no stored record and no submission event; refused answers are not printed. The "
    "application guards this route."
)
_PRINTING_503: Final[Mapping[int, Mapping[str, Any]]] = {
    503: {
        "description": (
            f"{_JUDGING_503[503]['description']} A document signed with a passkey, which this server cannot check, is "
            "signing.not_set_up."
        )
    }
}
_PRINTED_CACHE: Final = {
    "Cache-Control": {"description": "Always no-store: the file carries the answers.", "schema": {"type": "string"}}
}
_REPORT_CACHE: Final = {
    "Cache-Control": {"description": "Always no-store.", "schema": {"type": "string"}},
}
_PEM_CACHE: Final = {
    "Cache-Control": {"description": "no-cache: the chain may be revalidated.", "schema": {"type": "string"}},
    _CONTENT_DISPOSITION: {
        "description": "The download's file name, server-certificate.pem.",
        "schema": {"type": "string"},
    },
}

OPERATIONS: Final[Mapping[str, OperationDoc]] = {
    "getFormDefinition": OperationDoc(
        summary="Read a form definition",
        description=(
            "Returns the form's public definition: server-secret rules are removed, and the application's "
            "customizers have run. `key` is the form id, or `id@version` for the current version. Answers 304 for a "
            "matching `If-None-Match`, and 409 `form.outdated` when `If-Match` names another copy than the current one."
        ),
        parameters=(_PUBLIC_PARAMETER,),
        if_match=True,
        success=_DEFINITION_BODY,
    ),
    "getFormTranslations": OperationDoc(
        summary="Read a form's translations",
        description=(
            "Returns the form's translations as `{catalog}` (locale, then kind, then owner, then property segments), "
            "with a strong ETag. `key` is the form's id alone. Answers 304 for a matching `If-None-Match`, and 409 "
            "`form.outdated` when `If-Match` names another catalog than the current one."
        ),
        if_match=True,
        success=_TRANSLATIONS_BODY,
    ),
    "getDataSourceItems": OperationDoc(
        summary="Read the items of a data source",
        description=(
            "Returns the items the application's data-source provider offers for the id, optionally for a locale "
            "and a form. Without a `locale`, or with one that is no locale code, the provider gets the negotiated "
            "language. The providers share one deadline (`datum.forms.data_sources.timeout`)."
        ),
        success=_ITEMS_BODY,
    ),
    "submitSubmission": OperationDoc(
        summary="Submit a form's answers",
        description=(
            "Judges a submission document, sent as `{document}`, as the form's rules say, and hands an accepted one "
            "to the application's handler. Answers the handler's receipt. Every delivery is judged and handled, a "
            "repeated one too: an application that keeps one record per submission de-duplicates in its handler. A "
            "run that fails is no verdict: 503 with the run's code."
        ),
        replies=_JUDGING_503,
        success=_RECEIPT_BODY,
        request=_DOCUMENT_REQUEST,
    ),
    "validateSubmission": OperationDoc(
        summary="Validate a form's answers",
        description=(
            "Judges a submission document as a delivery would and keeps nothing: `accepted`, the blocking `errors` "
            "and, when there are any, the non-blocking `notes`. The body is `{document, scope}` with `pageId` for a "
            "page check; `scope` is required. A verdict of not accepted is still a 200; a run that fails is no "
            "verdict: 503 with the run's code, as when the sandbox is busy or unavailable."
        ),
        replies=_JUDGING_503,
        success=_CHECKED_BODY,
        request=_VALIDATE_REQUEST,
    ),
    "testSubmission": OperationDoc(
        summary="Dry-run a submission",
        description=(
            "Runs every check as a delivery would, with no handler, no stored record and no event, and answers the "
            "verdict with the run's report. A run that fails is no verdict: 503 with the run's code. For authoring: "
            "the application guards this route."
        ),
        replies=_JUDGING_503,
        success=_DRY_RUN_BODY,
        request=_DOCUMENT_REQUEST,
    ),
    "inspectDefinition": OperationDoc(
        summary="Inspect a form definition",
        description=(
            "Asks the program a question (`op`: public, check, inspect or test) about the `definition` in the body, "
            "or about the current definition of the registered `form` it names, and answers the program's answer as "
            "it gave it: a request the program refuses is `{ok: false, error}` in the 200. A posted definition nested "
            "past the depth guard is refused before any run: 422 definition.tooDeep. A run that fails is the server's "
            "failure: 503 with the run's code. "
            "For authoring: the application guards this route."
        ),
        replies=_JUDGING_503,
        success=_INSPECT_BODY,
        request=_INSPECT_REQUEST,
    ),
    "createForm": OperationDoc(
        summary="Create a form",
        description=(
            "Stores a new form under the `id` its definition carries, after the host's shape rules, the "
            "application's hooks and the kernel's check. Takes no precondition. Answers 201 with the stored "
            f"version's `ETag` and the `Location` of its full definition. {_BUILDER_WORDS}"
        ),
        success=_SAVED_BODY,
        request=_FORM_DEFINITION_REQUEST,
    ),
    "saveForm": OperationDoc(
        summary="Save a form",
        description=(
            "Stores a new version of the form after the host's shape rules, the application's hooks and the "
            "kernel's check. `If-Match` names the version being replaced: a stale one answers 409 `form.outdated` "
            "with the current `ETag`. `X-Datum-Locale-Changes` moves the translation catalog with the save; the "
            f"locales it removed come back in `X-Datum-Removed-Locales`. {_BUILDER_WORDS}"
        ),
        success=_SAVED_BODY,
        request=_FORM_DEFINITION_REQUEST,
        if_match=True,
    ),
    "saveFormTranslations": OperationDoc(
        summary="Save a form's translations",
        description=(
            "Stores the form's translation catalog. `If-Match` names the catalog being replaced (the `ETag` of "
            f"the translations read): a stale one answers 409 `form.outdated` with the current `ETag`. {_BUILDER_WORDS}"
        ),
        success=_CATALOG_SAVED_BODY,
        request=_CATALOG_REQUEST,
        if_match=True,
    ),
    "issueTimestamp": OperationDoc(
        summary="Issue a timestamp token",
        description=(
            "Takes a DER `TimeStampReq` (RFC 3161) as `application/timestamp-query` and answers a DER `TimeStampResp` "
            "as `application/timestamp-reply`: 200 with the token, or 400 / 503 with a rejection whose failure info "
            "says why. Refusals before the service are plain text, in this order: a cookie (403), the media type "
            "(415), the client key (401, or 429 for too many wrong keys), the flood limit (429), the size (413). "
            f"{_TSA_WORDS}"
        ),
        success=_REPLY_BODY,
        request_content=_QUERY_BODY,
        raw=True,
        body_defaults=False,
        cache_control="listed",
        headers={401: ("WWW-Authenticate",)},
        replies={
            200: {"description": "The token: a DER TimeStampResp with PKIStatus granted.", "content": _REPLY_BODY},
            400: {
                "description": "Rejected: a DER TimeStampResp whose failure info names the fault.",
                "content": _REPLY_BODY,
            },
            401: {
                "description": f"No known client key. Challenge: {BASIC_CHALLENGE}.",
                "content": _TEXT_BODY,
            },
            403: {
                "description": (
                    "Refused: the request carries a cookie named by datum.tsa.session_cookies (by default any), "
                    "which no timestamp client sends; the application's session cookies are not accepted here."
                ),
                "content": _TEXT_BODY,
            },
            413: {"description": "The request is larger than datum.tsa.max_request_size.", "content": _TEXT_BODY},
            415: {
                "description": "The Content-Type is not application/timestamp-query or application/timestamp-request.",
                "content": _TEXT_BODY,
            },
            429: {
                "description": "Too many requests, or too many wrong client keys from this address; wait Retry-After.",
                "content": _TEXT_BODY,
            },
            503: {
                "description": (
                    "A DER rejection (time not available, system failure), or the JSON server.unavailable / "
                    "server.busy refusal; try again."
                ),
                "content": _REPLY_BODY,
                "errors": True,
            },
        },
    ),
    "getTimestampCertificate": OperationDoc(
        summary="Read the timestamp certificate",
        description=(
            "Answers the signing certificate chain, leaf first, as PEM; `?format=der` answers the leaf alone as "
            f"`application/pkix-cert`; any other value answers PEM. {_TSA_WORDS}"
        ),
        success={PEM_MEDIA_TYPE: {"schema": {"type": "string"}}, CERTIFICATE_DER_MEDIA_TYPE: {"schema": _BINARY}},
        raw=True,
        cache_control=_SUCCESS_CACHE,
        codes=_CERTIFICATE_CODES,
    ),
    "renderPdf": OperationDoc(
        summary="Print posted answers as a PDF",
        description=(
            f"{_PRINT_WORDS} Prints the layout named by `layoutId`, else the one the definition chooses. When "
            "datum.pdf.seal.enabled is on, the seal preset seals the file with a throwaway test certificate, or with "
            "the server's own key when datum.pdf.seal.posted_answers is on. A layout with a signature block of its own "
            "is sealed the same way on a server that has a key, whatever the preset says."
        ),
        success=_PDF_BODY,
        request=_PDF_REQUEST,
        raw=True,
        codes=_PRINTED_CODES,
        headers={200: _PRINTED_HEADERS},
        cache_control=_SUCCESS_CACHE,
        replies={200: {"headers": _PRINTED_CACHE}, 422: {"description": _PDF_422_WORDS}, **_PRINTING_503},
    ),
    "fillPdf": OperationDoc(
        summary="Fill a template layout with posted answers",
        description=(
            f"{_PRINT_WORDS} Fills the template layout `layoutId` names (a layout of another kind answers 400 "
            "layout.notTemplate, a template that cannot be used 422 template); sealed as the render route's files are."
        ),
        success=_PDF_BODY,
        request=_FILL_REQUEST,
        raw=True,
        codes=_PRINTED_CODES,
        headers={200: _PRINTED_HEADERS},
        cache_control=_SUCCESS_CACHE,
        replies={200: {"headers": _PRINTED_CACHE}, 422: {"description": _PDF_422_WORDS}, **_PRINTING_503},
    ),
    "signPdf": OperationDoc(
        summary="Print posted answers and sign them with the server's key",
        description=(
            f"{_PRINT_WORDS} Prints as the render route does and signs the file with the server's own key (503 "
            "server.unavailable while the server has none); `X-Signed-By` names the signer."
        ),
        success=_PDF_BODY,
        request=_PDF_REQUEST,
        raw=True,
        codes=_PRINTED_CODES,
        headers={200: _PRINTED_HEADERS},
        cache_control=_SUCCESS_CACHE,
        replies={200: {"headers": _PRINTED_CACHE}, 422: {"description": _PDF_422_WORDS}, **_PRINTING_503},
    ),
    "verifyPdf": OperationDoc(
        summary="Verify the signatures of a PDF",
        description=(
            "Takes the file as `application/pdf` (at most datum.runtime.verify_max_bytes) and answers a report of "
            "every signature: its value under the signer's key, whether it is intact, and where the signer's chain "
            "stands under the server's trust policy. Bytes that are not a PDF answer 400 pdf.notAPdf; a file the PDF "
            "program cannot read, 400 pdf.unreadable; a Content-Length that is not a whole number, 400 bad_request. "
            "Public: no dependency of the application runs."
        ),
        success={JSON: {"schema": {"$ref": "#/components/schemas/PdfVerifyReport"}}},
        request_content=_PDF_BODY,
        success_model=PdfVerifyReport,
        codes={**_UNSUPPORTED, 400: VERIFY_ADMISSION_ALLOWANCE},
        replies={200: {"headers": _REPORT_CACHE}, **_JUDGING_503},
    ),
    "serverCertificate": OperationDoc(
        summary="Read the server's signing certificate",
        description=(
            "Answers the certificate chain of the server's signing key, leaf first, as PEM; 404 certificate.notFound "
            "while the server has no key. Public: no dependency of the application runs."
        ),
        success={PEM_MEDIA_TYPE: {"schema": {"type": "string"}}},
        raw=True,
        replies={200: {"headers": _PEM_CACHE}},
    ),
    "getTimestampCertificates": OperationDoc(
        summary="Read every timestamp certificate",
        description=(
            "Answers the current chain and then the retired certificates (those of keys no longer used, which still "
            f"verify older tokens), as PEM. {_TSA_WORDS}"
        ),
        success={PEM_MEDIA_TYPE: {"schema": {"type": "string"}}},
        raw=True,
        cache_control=_SUCCESS_CACHE,
        codes=_CERTIFICATE_CODES,
    ),
}
"""The operations this binding serves, by operation id."""

_TIMESTAMP_CAPABILITY: Final = "timestamp"
_PDF_CAPABILITY: Final = "pdf"
_PROBLEM_503_NOTE: Final = " (application/problem+json when datum.web.api.problem_details is on)"
"""Appended in problem mode to the three timestamp routes' 503 and to every refusal of the PDF routes that write their
own bytes: their JSON refusals go out as problem details, documented under `application/json`."""

_HEADER_WORDS: Final = {
    "ETag": "The strong entity tag of the representation.",
    _RETRY_AFTER: "Seconds to wait before trying again. On a 503 only server.busy carries it.",
}
"""This binding's words for two of the catalog's headers; their schemas, and the other headers, are the catalog's."""
_PERCENT: Final = "Percent-encoded UTF-8 (a space is %20, a plus %2B), so a client reads it with a URL decoder."
_OWN_HEADERS: Final = {
    _CACHE_CONTROL: {
        "description": "Always no-store for a token and for a refusal; the certificates may be revalidated.",
        "schema": {"type": "string"},
    },
    "WWW-Authenticate": {
        "description": f"The challenge: {BASIC_CHALLENGE}.",
        "schema": {"type": "string"},
    },
    _CONTENT_DISPOSITION: {
        "description": (
            "The download's file name: `<form>-<layout>.pdf`, with `-filled` or `-signed` before the extension on "
            "those routes; letters, digits, `.`, `_` and `-` only."
        ),
        "schema": {"type": "string"},
    },
    "X-Signed-By": {
        "description": f"The signing certificate's common name (else its subject), when the file is signed. {_PERCENT}",
        "schema": {"type": "string"},
    },
    "X-Signature-Field": {
        "description": f"The signature field the file was signed into, when it is signed. {_PERCENT}",
        "schema": {"type": "string"},
    },
    "X-Timestamped": {
        "description": "Whether an RFC 3161 timestamp is in the signature, when the file is signed.",
        "schema": {"type": "string", "enum": ["true", "false"]},
    },
    "X-Datum-Seal-Note": {
        "description": (
            "What the seal lacks. On a signed file without a timestamp: timestamp.testSeal (a test certificate signed "
            "it), timestamp.off (the seal asks none), timestamp.notSetUp (no timestamp source), timestamp.unavailable "
            "(the source gave no token) or timestamp.unusable (its token does not hold). On an unsigned file: "
            "seal.missing (the layout asks for a signature)."
        ),
        "schema": {
            "type": "string",
            "enum": [
                "timestamp.testSeal",
                "timestamp.off",
                "timestamp.notSetUp",
                "timestamp.unavailable",
                "timestamp.unusable",
                "seal.missing",
            ],
        },
    },
    "X-Datum-Layout": {
        "description": (
            "The id of the layout printed: the one asked for, or the one the program chose when none was named. "
            f"{_PERCENT}"
        ),
        "schema": {"type": "string"},
    },
    "X-Datum-Pdf-Theme": {
        "description": f"The id of the PDF theme the form's binding suggests, when it suggests one. {_PERCENT}",
        "schema": {"type": "string"},
    },
}
"""The headers this binding documents that the catalog does not list (a route's `replies` may word one its own way)."""


def _catalog_header(header: CatalogHeader) -> dict[str, Any]:
    schema: dict[str, Any] = {"type": header.type}
    if header.minimum is not None:
        schema["minimum"] = header.minimum
    return {"description": _HEADER_WORDS.get(header.header, header.description), "schema": schema}


_HEADERS: Final = {**{item.header: _catalog_header(item) for item in _CATALOG.headers}, **_OWN_HEADERS}


@dataclass(frozen=True, slots=True)
class _Row:
    """One status an operation documents.

    Its codes, its response headers, and the codes that send `Retry-After` when not every code does.
    """

    status: int
    codes: tuple[str, ...]
    headers: tuple[str, ...] = ()
    retry_codes: tuple[str, ...] = ()


def _listed_row(item: CatalogStatus) -> _Row:
    """Return the row of a status the catalog lists on the operation."""
    return _Row(item.status, item.codes, item.headers, item.header_codes.get(_RETRY_AFTER, ()))


def _shared_row(response: CatalogResponse) -> _Row:
    """Return the row of a shared response the operation adds, naming the codes that send `Retry-After` last."""
    retry = response.retry_after_codes
    codes = (*(code for code in response.codes if code not in retry), *retry)
    return _Row(response.status, codes, (_RETRY_AFTER,) if response.retry_after else (), retry)


def _rows(doc: OperationDoc, endpoint: CatalogEndpoint) -> tuple[_Row, ...]:
    """Return the operation's rows: the catalog's statuses, then the shared defaults it does not list.

    The binding's own `codes` and `headers` are added to the row of their status; a status the binding adds codes to
    that the catalog does not list is the default row of that status, placed among the catalog's rows by status.
    """
    shared = _CATALOG.defaults_for(endpoint, body=doc.takes_body(endpoint))
    defaults = {item.status: _shared_row(item) for item in shared}
    listed = {item.status: _listed_row(item) for item in endpoint.statuses}
    own = {status: defaults.get(status, _Row(status, ())) for status in doc.codes if status not in listed}
    rows = [*sorted([*listed.values(), *own.values()], key=lambda row: row.status)]
    rows.extend(row for status, row in defaults.items() if status not in listed and status not in own)
    cached = set(listed) if doc.cache_control == "listed" else doc.cache_control
    return tuple(
        _Row(
            row.status,
            (*row.codes, *(code for code in doc.codes.get(row.status, ()) if code not in row.codes)),
            (
                *((_CACHE_CONTROL,) if row.status in cached else ()),
                *row.headers,
                *doc.headers.get(row.status, ()),
            ),
            row.retry_codes,
        )
        for row in rows
    )


def _description(row: _Row) -> str:
    if row.status == HTTPStatus.FORBIDDEN:
        return _REFUSED_BY_APPLICATION
    phrase = HTTPStatus(row.status).phrase
    text = f"{phrase} ({', '.join(row.codes)})." if row.codes else f"{phrase}."
    if row.retry_codes and set(row.retry_codes) != set(row.codes):
        text += f" Only {', '.join(row.retry_codes)} carries Retry-After."
    return text


def _entry(row: _Row, *, problem_details: bool) -> dict[str, Any]:
    entry: dict[str, Any] = {"description": _description(row)}
    if row.headers:
        entry["headers"] = {name: _HEADERS[name] for name in row.headers}
    if row.status >= HTTPStatus.BAD_REQUEST:
        entry["model"] = ProblemDetail if problem_details else ErrorsBody
    return entry


def _success_status(endpoint: CatalogEndpoint) -> int:
    """Return the operation's success status: the catalog's first status below 300 (200, or 201 for a create)."""
    return next(item.status for item in endpoint.statuses if item.status < HTTPStatus.MULTIPLE_CHOICES)


def responses_for(operation_id: str, *, problem_details: bool) -> dict[int | str, dict[str, Any]]:
    """Build the `responses=` dict of one operation: the catalog's statuses, the defaults, and the `default` entry."""
    doc = OPERATIONS[operation_id]
    endpoint = _CATALOG.endpoint(operation_id)
    responses: dict[int | str, dict[str, Any]] = {
        row.status: _entry(row, problem_details=problem_details) for row in _rows(doc, endpoint)
    }
    success = responses[_success_status(endpoint)]
    success["content"] = dict(doc.success)
    if doc.success_model is not None:
        success["model"] = doc.success_model
    for status, reply in doc.replies.items():
        entry = responses[status]
        if "content" in reply and not reply.get("errors", False):
            entry.pop("model", None)  # the given content replaces the JSON error body (the timestamp server's)
        entry["description"] = reply.get("description", entry["description"])
        if "content" in reply:
            entry["content"] = dict(reply["content"])
        if "headers" in reply:
            entry["headers"] = {**entry.get("headers", {}), **copy.deepcopy(dict(reply["headers"]))}
    if problem_details and endpoint.capability == _TIMESTAMP_CAPABILITY:
        responses[HTTPStatus.SERVICE_UNAVAILABLE]["description"] += _PROBLEM_503_NOTE
    if problem_details and doc.raw and endpoint.capability == _PDF_CAPABILITY:
        for code, refusal in responses.items():
            if isinstance(code, int) and code >= HTTPStatus.BAD_REQUEST:
                refusal["description"] += _PROBLEM_503_NOTE
    responses["default"] = {
        "description": DEFAULT_RESPONSE_DESCRIPTION,
        "model": ProblemDetail if problem_details else ErrorsBody,
    }
    return responses


def operation_options(datum: Datum, operation_id: str) -> dict[str, Any]:
    """Return the keywords a route passes to `add_api_route`: id, tag, words, responses, visibility, request body.

    The method and the path are the catalog's too: `catalog_route` (`datum_fastapi.routers`) passes them with these.
    """
    doc = OPERATIONS[operation_id]
    endpoint = _CATALOG.endpoint(operation_id)
    config = datum.config.web
    options: dict[str, Any] = {
        "operation_id": endpoint.operation_id,
        "tags": [f"{config.openapi.tag_prefix}{endpoint.tag.removeprefix(_CATALOG_TAG_PREFIX)}"],
        "summary": doc.summary,
        "description": doc.description,
        "responses": responses_for(operation_id, problem_details=config.api.problem_details),
        "include_in_schema": config.openapi.enabled,
    }
    success = _success_status(endpoint)
    if success != HTTPStatus.OK:
        options["status_code"] = success  # the documented success; the route writes its own response
    if doc.raw:
        options["response_class"] = Response  # no media type of its own: the documented content is the whole truth
    elif config.api.problem_details:
        options["response_class"] = ProblemJSONResponse
    if doc.request is not None:
        options["openapi_extra"] = openapi_extra(dict(doc.request))
    if doc.request_content is not None:
        options["openapi_extra"] = {
            "requestBody": {"required": True, "content": copy.deepcopy(dict(doc.request_content))}
        }
    parameters = (*doc.parameters, *((IF_MATCH_PARAMETER,) if doc.if_match else ()))
    if parameters:
        options.setdefault("openapi_extra", {})["parameters"] = [copy.deepcopy(dict(item)) for item in parameters]
    return options


# ---- the management routes --------------------------------------------------------------------------------------
_HEALTH_BODY: Final = {
    JSON: {
        "schema": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "enum": ["up", "down"]},
                "components": {"type": "object", "additionalProperties": {"type": "object"}},
            },
            "required": ["status", "components"],
        }
    }
}
_INFO_BODY: Final = {JSON: {"schema": {"type": "object", "additionalProperties": True}}}
_NO_BODY: Final = "No body."
MANAGEMENT: Final[Mapping[str, tuple[str, str, Mapping[int, tuple[str, Mapping[str, Any] | None]]]]] = {
    "datumLivez": (
        "Liveness",
        "Answers 200 with no body while the process answers. Public: it builds no report and asks no dependency.",
        {200: (_NO_BODY, None)},
    ),
    "datumReadyz": (
        "Readiness",
        (
            "Answers 200 with no body when the runtime is up and 503 until it probed. Reads the runtime alone, so "
            "another component's problem never fails it. Public."
        ),
        {200: (_NO_BODY, None), 503: (_NO_BODY, None)},
    ),
    "datumHealth": (
        "Health",
        "Answers the flat report `{status, components}`: 200 when every component is up, 503 when one is down.",
        {200: ("The report.", _HEALTH_BODY), 503: ("The report, with a component down.", _HEALTH_BODY)},
    ),
    "datumInfo": (
        "Information",
        (
            "Answers Datum's version, the ABIs, the build id, the engine and the capabilities in use, and under "
            "`settings` the sandbox's effective settings, each with its source (no host path)."
        ),
        {200: ("The information.", _INFO_BODY)},
    ),
    "datumRecheck": (
        "Recheck",
        (
            "Re-proves the sandbox (or builds a down runtime again) and answers the health report afterwards: 200 up, "
            "503 down."
        ),
        {200: ("The report.", _HEALTH_BODY), 503: ("The report, with a component down.", _HEALTH_BODY)},
    ),
}
"""The management routes by operation id: summary, description, and the responses (description, content)."""


def management_options(datum: Datum, operation_id: str) -> dict[str, Any]:
    """Return the keywords a management route passes to `@router.get(...)`; its ids are outside the catalog's."""
    summary, description, answers = MANAGEMENT[operation_id]
    responses: dict[int | str, dict[str, Any]] = {}
    for status, (words, content) in answers.items():
        responses[status] = {"description": words, **({"content": dict(content)} if content is not None else {})}
    return {
        "operation_id": operation_id,
        "summary": summary,
        "description": description,
        "responses": responses,
        "include_in_schema": datum.config.web.openapi.enabled,
    }


# ---- group documents ---------------------------------------------------------------------------------------------
def add_group_document(
    router: APIRouter,
    datum: Datum,
    *,
    prefix: str,
    factory: str,
    privileged: bool = False,
    dependencies: Sequence[params.Depends] = (),
) -> None:
    """Add `GET {prefix}/openapi/{factory}.json` to `router` when `datum.web.openapi.group_documents` is on.

    The document is `get_openapi(routes=...)` over the routes `router` holds, which it owns (its tag list holds only
    the tags those routes use); the route is hidden from the application's schema. Its paths are the factory's own
    `prefix` and ignore a prefix the application gives `include_router`. The factory runs before it knows the
    application, so the route answers the application's own 404 when `request.app.openapi_url` is `None`. A router
    with no route has no document. A `privileged` factory's document (builder, authoring) describes routes the
    application guards, so it answers `Cache-Control: no-store`; a public one is unchanged. `dependencies` are the
    document route's own, for a router whose dependencies sit on its routes rather than on the router (the PDF
    router: its document describes the printing routes the application guards and the two public ones, so the
    document route carries the guarded list).
    """
    web = datum.config.web
    if not web.openapi.group_documents or not router.routes:
        return
    documented = list(router.routes)
    used = {tag for route in documented for tag in getattr(route, "tags", None) or ()}
    tags = [tag for tag in openapi_tags(web.openapi.tag_prefix) if tag["name"] in used]

    @router.get(
        f"{prefix}/openapi/{factory}.json",
        include_in_schema=False,
        operation_id=f"get{factory.title()}OpenApiDocument",
        dependencies=list(dependencies),
    )
    async def group_document(request: Request) -> Response:
        if request.app.openapi_url is None:
            raise HTTPException(status_code=HTTPStatus.NOT_FOUND)
        document = get_openapi(
            title=f"Datum {factory}",
            version=core_version(),
            openapi_version=request.app.openapi_version,
            routes=documented,
            tags=tags,
        )
        return JSONResponse(document, headers={"Cache-Control": NO_STORE} if privileged else None)
