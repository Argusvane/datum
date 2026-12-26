"""The one sentence a refusal carries for its status and code, the same on every host.

The table of site/docs/codes.md ("What a host says with a code"), which the Spring Boot host holds in `HostMessages`.
A sentence is fixed text, so nothing a caller sent is ever in it. A code that is not here has the words of the place
that refuses: the form's own, a hook's, the kernel's for an author.
"""

from collections.abc import Mapping
from types import MappingProxyType
from typing import Final

__all__ = ["HOST_MESSAGES", "host_message"]

_CANNOT_BE_CHECKED: Final = "Submissions cannot be checked right now. Try again later."

HOST_MESSAGES: Final[Mapping[tuple[int, str], str]] = MappingProxyType(
    {
        (400, "layout.notTemplate"): "The layout to fill is not a template layout.",
        (400, "pdf.notAPdf"): "The file is not a PDF.",
        (400, "pdf.unreadable"): "The PDF cannot be read for verification.",
        (403, "access.denied"): "You may not do this.",
        (404, "form.notFound"): "There is no such form.",
        (404, "layout.notFound"): "The form has no such PDF layout.",
        (404, "data_source.notFound"): "There is no such data source.",
        (404, "certificate.notFound"): "This server has no PDF signing certificate.",
        (409, "form.exists"): (
            "A form with this id exists already: open it to change it, or give this one another id."
        ),
        (413, "bad_document"): "The body is larger than the limit.",
        (415, "unsupported_media_type"): "The Content-Type is not supported.",
        (429, "flood"): "Too many requests. Try again later.",
        (503, "server.busy"): "The site is busy checking other submissions. Try again in a moment.",
        (503, "server.unavailable"): _CANNOT_BE_CHECKED,
        (503, "validator_unavailable"): _CANNOT_BE_CHECKED,
        (503, "data_source.unavailable"): "The data source is not available right now.",
        (503, "signing.not_set_up"): "Passkeys are not set up on this site.",
        (503, "wasm.execution_error"): "The form could not be processed: the run did not finish.",
        (503, "outcome_too_large"): "The form could not be processed: its result is too large.",
        (503, "definition.tooDeep"): "The form could not be processed: it is nested too deep.",
    }
)
"""The sentences, by status and code (this host answers no passkey route, so it has none of those routes' 404s)."""


def host_message(status: int, code: str) -> str | None:
    """Return the sentence for a status and a code, or None for a pair that has none."""
    return HOST_MESSAGES.get((status, code))
