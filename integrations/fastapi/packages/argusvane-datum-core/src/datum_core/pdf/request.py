"""The pieces of a PDF program request the service writes (`datum.pdf.fonts`, the verify caps).

`PdfService` stamps nothing here: the kernel service adds `abi` and `op`. This module answers the parts that are the
host's to supply and that no customizer chooses for it:

- the font faces of `datum.pdf.fonts`, read once from `argusvane-datum-programs` (`default`: DejaVu Sans and Sans Bold;
  `standard`: those, Sans Oblique, Serif and Serif Bold; `all`: those and Sans Mono, Mono Bold), each held to its
  SHA-256 in the package's `programs.json`; the ids, families, weights, styles and coverage are the PDF kernel's own
  font pack's;
- the document's identity and time (`env`): a fresh `secrets.token_hex(16)` for posted answers, the
  submission's digest for an accepted one; `createdAt` the clock's instant in UTC;
- the layouts of a definition;
- the option snapshot: the labels of the choices that name a data source, by component id, within a size;
- the known certificates of a verify request, within the program's caps (at most 64, each at most 16 KiB of DER);
- the program's warnings as `HookProblem`s.

Libraries: the standard library (`importlib.resources`, `hashlib`, `secrets`, `base64`, `json`, `functools`)
covers all of it; no class is written here.
"""

import base64
import functools
import hashlib
import importlib.resources
import importlib.util
import json
import logging
import math
import secrets
from collections.abc import Iterable, Iterator, Mapping, Sequence
from datetime import UTC, datetime
from importlib.resources.abc import Traversable
from typing import Final, cast

from datum_core.canonical.jcs import format_number
from datum_core.config.models import PdfFonts
from datum_core.forms.sources import sourced_components
from datum_core.hooks import HookProblem
from datum_core.loggers import PDF
from datum_sandbox.checks import DatumConfigurationError
from datum_sandbox.json import JsonValue
from datum_sandbox.protocol import PdfWarning

__all__ = [
    "KNOWN_CERTIFICATE_BYTES",
    "KNOWN_CERTIFICATE_COUNT",
    "b64",
    "find_layout",
    "font_resources",
    "iso_instant",
    "known_certificates",
    "layout_signature",
    "likely_layout",
    "new_document_id",
    "option_snapshot",
    "problems_of",
]

logger = logging.getLogger(PDF)

KNOWN_CERTIFICATE_COUNT: Final = 64
"""The most certificates a verify request may name (the program refuses more)."""
KNOWN_CERTIFICATE_BYTES: Final = 16 * 1024
"""The largest DER certificate a verify request may name (the program refuses larger)."""

_WHOLE_LIST_ITEMS: Final = 500
"""The longest option list sent whole; of a longer one, only the options the choice's own answers name."""
_SNAPSHOT_CHARS: Final = 1024 * 1024
"""The most text the options of one print hold in all: every choice carries its own copy of its list."""
_ITEM_CHARS: Final = 40
"""What an option weighs beside its texts: its keys and punctuation."""

_PROGRAMS: Final = "datum_programs"
_RESOURCES: Final = "resources"
_PROGRAM_LIST: Final = "programs.json"
_FACES: Final[tuple[tuple[str, str, int, str, str, tuple[str, ...]], ...]] = (
    ("dejavu-sans", "sans-serif", 400, "normal", "DejaVuSans.ttf", ("Latn", "Grek", "Cyrl", "Arab", "Hebr")),
    ("dejavu-sans-bold", "sans-serif", 700, "normal", "DejaVuSans-Bold.ttf", ("Latn", "Grek", "Cyrl", "Arab", "Hebr")),
    ("dejavu-sans-oblique", "sans-serif", 400, "italic", "DejaVuSans-Oblique.ttf", ("Latn", "Grek", "Cyrl")),
    ("dejavu-serif", "serif", 400, "normal", "DejaVuSerif.ttf", ("Latn", "Grek", "Cyrl")),
    ("dejavu-serif-bold", "serif", 700, "normal", "DejaVuSerif-Bold.ttf", ("Latn", "Grek", "Cyrl")),
    ("dejavu-mono", "monospace", 400, "normal", "DejaVuSansMono.ttf", ("Latn", "Grek", "Cyrl")),
    ("dejavu-mono-bold", "monospace", 700, "normal", "DejaVuSansMono-Bold.ttf", ("Latn", "Grek", "Cyrl")),
)
_FACE_COUNT: Final[Mapping[PdfFonts, int]] = {PdfFonts.DEFAULT: 2, PdfFonts.STANDARD: 5, PdfFonts.ALL: 7}
_WARNING_CODE: Final = "pdf.warning"


def b64(data: bytes) -> str:
    """Return the base64 text of `data`."""
    return base64.b64encode(data).decode("ascii")


def iso_instant(moment: datetime) -> str:
    """Return `moment` in UTC as ISO 8601 with a `Z` (a naive instant is read as UTC)."""
    aware = moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)
    return aware.astimezone(UTC).isoformat().replace("+00:00", "Z")


def new_document_id() -> str:
    """Return the identity of a document printed from posted answers: 32 random hex digits."""
    return secrets.token_hex(16)


# -- fonts -------------------------------------------------------------------------------------------------------------


def font_resources(choice: PdfFonts | str) -> tuple[Mapping[str, JsonValue], ...]:
    """Return the font resources of `datum.pdf.fonts` (read once per choice); each request gets its own list of them."""
    return _fonts(PdfFonts(choice))


@functools.cache
def _fonts(choice: PdfFonts) -> tuple[Mapping[str, JsonValue], ...]:
    listed = _listed_files()
    resources: list[Mapping[str, JsonValue]] = []
    for face_id, family, weight, style, file, coverage in _FACES[: _FACE_COUNT[choice]]:
        name = f"fonts/{file}"
        data = (_resources() / name).read_bytes()
        digest = listed.get(name)
        if not isinstance(digest, str) or hashlib.sha256(data).hexdigest() != digest.lower():
            raise DatumConfigurationError(
                f"argusvane-datum-programs' {name} does not match its digest in {_PROGRAM_LIST}",
                hint="reinstall argusvane-datum-programs",
            )
        resources.append(
            {
                "id": face_id,
                "family": family,
                "weight": weight,
                "style": style,
                "data": b64(data),
                "coverage": list(coverage),
            }
        )
    return tuple(resources)


def _resources() -> Traversable:
    if importlib.util.find_spec(_PROGRAMS) is None:
        raise DatumConfigurationError(
            "the argusvane-datum-programs distribution is not installed; PDFs need its fonts",
            hint="install argusvane-datum-programs at the version of argusvane-datum-core",
        )
    return importlib.resources.files(_PROGRAMS) / _RESOURCES


def _listed_files() -> Mapping[str, object]:
    try:
        listed: object = json.loads((_resources() / _PROGRAM_LIST).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise DatumConfigurationError(
            f"argusvane-datum-programs' {_PROGRAM_LIST} cannot be read ({type(error).__name__})",
            hint="reinstall argusvane-datum-programs",
        ) from error
    files = cast("Mapping[str, object]", listed).get("files") if isinstance(listed, dict) else None
    return cast("Mapping[str, object]", files) if isinstance(files, dict) else {}


# -- layouts -----------------------------------------------------------------------------------------------------------


def find_layout(definition: Mapping[str, JsonValue], layout_id: str) -> Mapping[str, JsonValue] | None:
    """Return the layout of `definition`'s `pdf` block whose `id` is `layout_id`, or None."""
    block = definition.get("pdf")
    layouts = block.get("layouts") if isinstance(block, dict) else None
    if not isinstance(layouts, list):
        return None
    for layout in layouts:
        if isinstance(layout, dict) and layout.get("id") == layout_id:
            return layout
    return None


def likely_layout(definition: Mapping[str, JsonValue]) -> str | None:
    """Return the layout the program is likeliest to print when none is asked for: the default, else the first."""
    block = definition.get("pdf")
    if not isinstance(block, dict):
        return None
    default = block.get("defaultLayoutId")
    if isinstance(default, str) and default:
        return default
    layouts = block.get("layouts")
    declared = [layout.get("id") for layout in layouts if isinstance(layout, dict)] if isinstance(layouts, list) else []
    return next((name for name in declared if isinstance(name, str) and name), None)


def layout_signature(definition: Mapping[str, JsonValue], layout_id: str | None) -> Mapping[str, JsonValue] | None:
    """Return the `signature` block of the layout `layout_id`, or None, read where the program reads it.

    On the layout when the key is there, whatever its value, else, for a generated layout, on its root's
    `configuration`, where the builder writes it.
    """
    layout = None if layout_id is None else find_layout(definition, layout_id)
    if layout is None:
        return None
    if "signature" not in layout and layout.get("kind") == "generated":
        root = layout.get("root")
        configuration = root.get("configuration") if isinstance(root, dict) else None
        layout = configuration if isinstance(configuration, dict) else {}
    block = layout.get("signature")
    return block if isinstance(block, dict) else None


# -- the options of sourced choices ------------------------------------------------------------------------------------


type _Item = dict[str, JsonValue]


def option_snapshot(
    definition: Mapping[str, JsonValue],
    source_items: Mapping[str, Sequence[Mapping[str, JsonValue]]],
    values: Mapping[str, JsonValue],
) -> dict[str, JsonValue]:
    """Return the program's `optionSnapshot`: `source_items` (by source id) by the id of each choice naming one.

    A choice whose source is not among them is left out, and its answer prints as stored. A list of up to
    `_WHOLE_LIST_ITEMS` is sent whole; of a longer one only the options the choice's answers in `values` name, which
    also keeps them from the engine's own cut of a long list. All of them together stay within `_SNAPSHOT_CHARS`: the
    options the answers name go first, then whole lists in tree order while there is room (logged when there is not).
    """
    lists: dict[str, _SourceList] = {}
    answers = _texts_by_key(values)
    sent: dict[str, list[_Item]] = {}
    whole: list[tuple[str, _SourceList, int]] = []
    cut: set[str] = set()
    room = _SNAPSHOT_CHARS
    for component, data_key, source in sourced_components(definition):
        if component is None or component in sent or source not in source_items:
            continue
        if source not in lists:
            lists[source] = _SourceList(source_items[source])
        options = lists[source]
        picked = options.named([*answers.get(component, ()), *answers.get(data_key or "", ())])
        size = _size(picked)
        if size > room:
            cut.add(component)
            continue
        room -= size
        sent[component] = picked
        if len(options.items) <= _WHOLE_LIST_ITEMS:
            whole.append((component, options, size))
    for component, options, size in whole:
        more = options.size - size
        if more > room:
            cut.add(component)
            continue
        room -= more
        sent[component] = options.items
    if cut:
        logger.warning(
            "The form's option lists are too long together for one PDF; %d of its choices list only the chosen "
            "options, or print as stored.",
            len(cut),
        )
    return cast("dict[str, JsonValue]", sent)


class _SourceList:
    """The options of a source as the program takes them, and where each value first stands."""

    __slots__ = ("items", "positions", "size")

    def __init__(self, rows: Sequence[Mapping[str, JsonValue]]) -> None:
        self.items = [item for row in rows if (item := _printable(row)) is not None]
        self.size = _size(self.items)
        self.positions: dict[JsonValue, int] = {}
        for index, item in enumerate(self.items):
            self.positions.setdefault(item["value"], index)

    def named(self, texts: Iterable[str]) -> list[_Item]:
        """Return the options `texts` name, in the list's order."""
        return [self.items[at] for at in sorted({self.positions[text] for text in texts if text in self.positions})]


def _size(items: Iterable[_Item]) -> int:
    return sum(_ITEM_CHARS + sum(_length(text) for text in item.values()) for item in items)


def _length(text: JsonValue) -> int:
    if isinstance(text, dict):
        return sum(len(key) + _length(words) for key, words in text.items())
    return len(text) if isinstance(text, str) else 0


def _texts_by_key(values: Mapping[str, JsonValue]) -> dict[str, set[str]]:
    """Return the answers' texts by the key they are stored under: the last segment of the path (`bags[0].size`)."""
    by_key: dict[str, set[str]] = {}
    for path, answer in values.items():
        key = path.rpartition(".")[2].partition("[")[0]
        by_key.setdefault(key, set()).update(_texts(answer))
    return by_key


def _texts(answer: JsonValue) -> Iterator[str]:
    """Yield the texts an answer can pick an option with: a scalar's, those of a list, a checkboxes object's keys."""
    if isinstance(answer, dict):
        yield from answer
    for entry in answer if isinstance(answer, list) else (answer,):
        text = _scalar_text(entry)
        if text is not None:
            yield text


def _scalar_text(value: JsonValue) -> str | None:
    """Return the text the program compares a value by, or None when it has none."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        try:
            return format_number(value) if math.isfinite(value) else None
        except OverflowError:  # an integer no double holds
            return None
    return value if isinstance(value, str) else None


def _printable(row: Mapping[str, JsonValue]) -> _Item | None:
    """Shape an item as the program takes it: a text value, a label (the value when it has none), a description."""
    given = row.get("value")
    value = None if isinstance(given, bool) else _scalar_text(given)
    if value is None or _encodable(value) != value:  # no answer holds a text that is not Unicode
        return None
    item: _Item = {"value": value, "label": _words(row.get("label"), value) or value}
    description = _words(row.get("description"), "")
    if description is not None:
        item["description"] = description
    return item


def _words(text: JsonValue, blank: str) -> JsonValue:
    """Return an item's text: a string, or `{default, locales}`, which the program reads in the PDF's locale.

    None when it is no text, or a blank string; a blank `default` beside `locales` reads as `blank`.
    """
    if isinstance(text, str):
        return _encodable(text) if text.strip() else None
    if not isinstance(text, dict):
        return None
    default, locales = text.get("default"), text.get("locales")
    if not isinstance(default, str):
        return None
    known = cast("Mapping[object, object]", locales).items() if isinstance(locales, dict) else ()
    return {
        "default": _encodable(default) if default.strip() else blank,
        "locales": {
            _encodable(tag): _encodable(words)
            for tag, words in known
            if isinstance(tag, str) and isinstance(words, str) and words.strip()
        },
    }


def _encodable(text: str) -> str:
    """Return `text` with each lone surrogate, which no JSON request can carry, as U+FFFD."""
    try:
        text.encode()
    except UnicodeEncodeError:
        return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
    return text


# -- verify ------------------------------------------------------------------------------------------------------------


def known_certificates(groups: Iterable[Iterable[bytes]]) -> list[str]:
    """Return the DER certificates of `groups`, in order, each once, within the program's caps, as base64.

    The first group's certificates come first, so the server's own chain is never the one cut; a certificate over
    16 KiB is left out.
    """
    seen: set[bytes] = set()
    kept: list[str] = []
    for group in groups:
        for der in group:
            item = bytes(der)
            if item in seen or not item or len(item) > KNOWN_CERTIFICATE_BYTES:
                continue
            seen.add(item)
            kept.append(b64(item))
            if len(kept) == KNOWN_CERTIFICATE_COUNT:
                return kept
    return kept


# -- warnings ----------------------------------------------------------------------------------------------------------


def problems_of(warnings: Sequence[PdfWarning]) -> tuple[HookProblem, ...]:
    """Return the program's warnings as findings: the component (else the block) as the field, the code and message.

    A code outside the hook alphabet reads `pdf.warning`.
    """
    found: list[HookProblem] = []
    for warning in warnings:
        place = warning.component_id or warning.block_id
        try:
            found.append(HookProblem(place, warning.code, warning.message))
        except ValueError:
            found.append(HookProblem(place, _WARNING_CODE, warning.message))
    return tuple(found)
