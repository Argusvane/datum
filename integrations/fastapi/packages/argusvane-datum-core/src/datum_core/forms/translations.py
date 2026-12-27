"""`TranslationService`: the translations read, `{"catalog": catalog}`: no customizer, the ETag is the store's own.

The builder writes the catalog back with `If-Match` against that ETag (a later phase adds the write half). `is_blank`
is the engine's reading of a text with nothing in it.
"""

from typing import Final

from datum_core.canonical import canonical_bytes
from datum_core.forms.keys import parse_form_key
from datum_core.forms.outcomes import NotFound, TranslationsOutcome, TranslationsServed
from datum_core.forms.protocols import FormDefinitionRepository, TranslationCatalogStore
from datum_core.stores import CatalogView, catalog_etag

__all__ = ["TranslationService", "is_blank"]

_BLANK: Final = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000\ufeff"
)
"""The white space JavaScript's `trim` removes."""


def is_blank(text: str) -> bool:
    """Whether a text is blank as the engine reads it: nothing is left of it after JavaScript's `trim`."""
    return not text.strip(_BLANK)


def _body(catalog: CatalogView) -> bytes:
    """Write the answer: the shape the builder page reads and sends back."""
    return canonical_bytes({"catalog": catalog})


class TranslationService:
    """Read the translation catalog of a form that exists; a form with no catalog yet has the empty one."""

    def __init__(self, *, repository: FormDefinitionRepository, store: TranslationCatalogStore) -> None:
        """Keep the repository (does the form exist) and the catalog store."""
        self.repository = repository
        self.store = store

    def read(self, key: str) -> TranslationsOutcome:
        """Return the catalog and its ETag, or NotFound for a key that is no form's id.

        A catalog belongs to the form, not to a version of it, so `id@version` names none.
        """
        parsed = parse_form_key(key)
        if parsed is None:
            return NotFound()
        form_id, version = parsed
        if version is not None or self.repository.current(form_id) is None:
            return NotFound()
        stored = self.store.read(form_id)
        if stored is None:
            return TranslationsServed({}, _body({}), catalog_etag({}))
        return TranslationsServed(stored.catalog, _body(stored.catalog), stored.etag)
