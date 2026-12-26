"""The TEST-ONLY data sources of the host kit (cases DAT-01 to DAT-04)."""

from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from datum_core.forms import DataSourceRequest
    from datum_sandbox.json import JsonValue

ECHO_SOURCE: Final = "datum-tck-echo"
"""The source that answers what the provider was told: one item each for `locale`, `form` and `q`."""
FAILING_SOURCE: Final = "datum-tck-fails"
"""The source that always fails."""
SOURCE_MARKER: Final = "ZZSOURCEZZ"
"""The text of the failing source's error, which no reply may carry."""


class ContractDataSources:
    """Answers the contract cases' two sources: TEST-ONLY, never wire it into a real application."""

    def exists(self, source_id: str) -> bool:
        """Say whether the id is one of the two contract sources."""
        return source_id in (ECHO_SOURCE, FAILING_SOURCE)

    def items(self, request: "DataSourceRequest") -> "Sequence[Mapping[str, JsonValue]]":
        """Answer what the request said, its name as the value and the text as the label, or fail."""
        if request.source_id == FAILING_SOURCE:
            raise RuntimeError(SOURCE_MARKER)
        told = {"locale": request.locale, "form": request.form_key or "", "q": request.query.get("q", "")}
        return [{"value": name, "label": text} for name, text in told.items()]
