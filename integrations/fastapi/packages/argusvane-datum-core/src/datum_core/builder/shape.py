"""The host's own reading of a definition's shape (`DefinitionShape`): what the kernel would never be asked.

Run before any hook or guest, and again on what the customizers left. A value that is not an object is refused; then the
raw and component depth (`assert_shallow`, iterative); then the id, version and schemaVersion (each text that is not
blank), the version's length, the root, every component's id and type, and the sandbox ABI's floors: 10,000 components,
2000 options a component and 50,000 in all; last, the PDF layout ids. At most 200 problems are reported. The walk is
iterative and stops once a floor is passed, so a hostile tree costs one bounded pass.

A problem's message is a sentence for the author (`describe`, which words the kernel's findings too); its field is where
it is (`definition`, `definition.version`, `root`, or `root > slot > id` as the kernel writes a location, an id longer
than 64 characters named by its position).
"""

import re
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from typing import Final, cast

from datum_core.builder.outcomes import Refused
from datum_core.forms.translations import is_blank
from datum_core.hooks import HookProblem
from datum_sandbox.json import JsonValue
from datum_sandbox.protocol import MAX_COMPONENT_DEPTH, DefinitionTooDeepError, assert_shallow

__all__ = [
    "MAX_COMPONENTS",
    "MAX_OPTIONS",
    "MAX_OPTIONS_IN_ALL",
    "MAX_PROBLEMS",
    "MAX_VERSION_LENGTH",
    "describe",
    "read_shape",
    "too_deep",
    "unknown_types",
    "version_of",
]

MAX_COMPONENTS: Final = 10_000
"""The most components a definition holds below its root."""
MAX_OPTIONS: Final = 2000
"""The most options one component lists."""
MAX_OPTIONS_IN_ALL: Final = 50_000
"""The most options a definition lists in all."""
MAX_PROBLEMS: Final = 200
"""The most problems one refusal reports."""
MAX_VERSION_LENGTH: Final = 64
"""The longest version a definition carries."""

REFUSED: Final = "definition.refused"
TOO_DEEP: Final = "definition.tooDeep"
_WHOLE: Final = "definition"
_ID_LABEL: Final = 64
_SLOT_LABEL: Final = 32
_LAYOUT_ID: Final = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
"""A PDF layout id is part of its PDF's address (the layout a PDF request names), so it is a URL-safe word."""
_UNDRAWN_TYPES: Final = frozenset({"journey-field", "journey-value"})


def version_of(definition: Mapping[str, JsonValue] | object) -> str:
    """Return the version as text: a string as is, an integer written out, anything else (or none) empty."""
    held = cast("Mapping[str, object]", definition).get("version") if isinstance(definition, Mapping) else None
    if isinstance(held, str):
        return held
    if isinstance(held, int) and not isinstance(held, bool):
        return str(held)
    return ""


@dataclass(frozen=True, slots=True)
class _Component:
    """One component of the walk; its location is a parent link written out only for a component reported."""

    node: Mapping[str, object]
    level: int
    parent: "_Component | None"
    slot: str
    label: str

    def where(self) -> str:
        parts: list[str] = []
        at: _Component | None = self
        while at is not None:
            parts.append(at.label)
            if at.parent is not None:
                parts.append(at.slot)
            at = at.parent
        return " > ".join(reversed(parts))


def _refused(*problems: HookProblem) -> Refused:
    return Refused(REFUSED, problems[:MAX_PROBLEMS])


def describe(code: str, where: str, message: str = "") -> str:  # noqa: PLR0911 - one return per sentence
    """Word a finding for the author.

    The builder's own sentences for what the host reads itself and for the size limits; for any other code the kernel's
    message and where it is, so a code this host does not know never reads as nothing.
    """
    match code:
        case "definition.id.invalid" | "definition.version.invalid" | "definition.schemaVersion.invalid":
            return f'The definition needs a "{code.split(".")[1]}" string.'
        case "definition.version.tooLong":
            return f"The version may be at most {MAX_VERSION_LENGTH} characters."
        case "definition.root.type":
            return 'The root component must have type "form".'
        case "definition.tooDeep":
            return (
                f"Components nest more than {MAX_COMPONENT_DEPTH} levels deep (at {where}): the validator reads at most"
                f" {MAX_COMPONENT_DEPTH}."
            )
        case "definition.tooManyComponents":
            return (
                f"The definition has more than {MAX_COMPONENTS} components: a form may have at most {MAX_COMPONENTS}."
            )
        case "option.tooMany":
            return (
                f"The component at {where} has more than {MAX_OPTIONS} inline options: put long lists in a data source."
            )
        case "option.total.tooMany":
            return f"The definition has more than {MAX_OPTIONS_IN_ALL} inline options in all."
        case _:
            return f"{message or code} (at {where})" if where else message or code


def _problem(code: str, where: str) -> HookProblem:
    return HookProblem(where, code, describe(code, where))


def too_deep(error: DefinitionTooDeepError) -> Refused:
    """Refuse a definition nested too deeply, naming where; the guard's error is the cause."""
    if error.where == _WHOLE:
        problem = HookProblem(
            _WHOLE, TOO_DEEP, f"The definition is nested more than {error.limit} levels deep as JSON."
        )
    else:
        problem = _problem(TOO_DEEP, error.where)
    return Refused(TOO_DEEP, (problem,), error)


def unknown_types(definition: Mapping[str, object], known: Collection[str]) -> list[str]:
    """List, sorted, the component types a definition uses that are not in `known`.

    A journey page's own components count; its references (`journey-field`) and worked-out values (`journey-value`) draw
    no type of their own.
    """
    used: set[str] = set()
    root = definition.get("root")
    if isinstance(root, dict):
        used |= _types([cast("dict[str, object]", root)])
    used |= _types(_page_components(definition.get("journey"))) - _UNDRAWN_TYPES
    return sorted(used - set(known))


def _types(starts: Iterable[Mapping[str, object]]) -> set[str]:
    found: set[str] = set()
    stack = [_Component(start, 1, None, "", "") for start in starts]
    while stack:
        top = stack.pop()
        held = top.node.get("type")
        if isinstance(held, str):
            found.add(held)
        stack.extend(_children(top))
    return found


def _members(value: object, name: str) -> list[dict[str, object]]:
    """List the objects of the list `value[name]`; empty when it is no such list."""
    listed = cast("dict[str, object]", value).get(name) if isinstance(value, dict) else None
    if not isinstance(listed, list):
        return []
    return [cast("dict[str, object]", item) for item in cast("list[object]", listed) if isinstance(item, dict)]


def _page_components(journey: object) -> list[dict[str, object]]:
    return [
        component
        for one in _members(journey, "journeys")
        for page in _members(one, "pages")
        for component in _members(page, "components")
    ]


def read_shape(value: object) -> Refused | None:
    """Refuse a definition whose shape the host reads as wrong, or answer None (the kernel judges the rest).

    `value` is strict JSON (`read_tree` found no fault). A tree nested too deep is `definition.tooDeep` with the depth
    guard's error as its cause; every other problem is one error of a `definition.refused`.
    """
    if not isinstance(value, dict):
        return _refused(HookProblem(_WHOLE, "definition.notRecord", "A form definition is a JSON object."))
    definition = cast("dict[str, JsonValue]", value)
    try:
        assert_shallow(definition)
    except DefinitionTooDeepError as error:
        return too_deep(error)
    problems: list[HookProblem] = []
    for name in ("id", "version", "schemaVersion"):
        held = definition.get(name)
        if not isinstance(held, str) or is_blank(held):
            problems.append(_problem(f"{_WHOLE}.{name}.invalid", f"{_WHOLE}.{name}"))
    version = definition.get("version")
    if isinstance(version, str) and len(version) > MAX_VERSION_LENGTH:
        problems.append(_problem("definition.version.tooLong", "definition.version"))
    root = definition.get("root")
    if not isinstance(root, dict):
        problems.append(HookProblem(_WHOLE, "definition.root.missing", 'The definition needs a "root" component.'))
    elif root.get("type") != "form":
        problems.append(_problem("definition.root.type", "root"))
    else:
        problems.extend(_components(cast("Mapping[str, object]", root)))
    problems.extend(_layouts(definition.get("pdf")))
    return _refused(*problems) if problems else None


def _layouts(pdf: object) -> list[HookProblem]:
    """List the PDF layout ids that cannot be part of an address; the kernel names a layout that has no id."""
    problems: list[HookProblem] = []
    for layout in _members(pdf, "layouts"):
        layout_id = layout.get("id")
        if not isinstance(layout_id, str) or not layout_id or _LAYOUT_ID.fullmatch(layout_id):
            continue
        message = (
            f'The PDF layout id "{layout_id[:_ID_LABEL]}" may hold only letters, digits, "_", ".", ":" and "-", at most'
            " 128: it is part of the PDF's address."
        )
        problems.append(HookProblem("pdf", "pdf.layout.invalid", message))
        if len(problems) == MAX_PROBLEMS:
            break
    return problems


def _components(root: Mapping[str, object]) -> list[HookProblem]:
    """Walk the component tree from the root: ids, types, the component (the root is not counted) and option floors."""
    problems: list[HookProblem] = []
    count = 0
    options_in_all = 0
    stack = [_Component(root, 1, None, "", "root")]
    while stack and len(problems) < MAX_PROBLEMS:
        top = stack.pop()
        if top.parent is not None:
            count += 1
        if count > MAX_COMPONENTS:
            problems.append(_problem("definition.tooManyComponents", _WHOLE))
            break
        node = top.node
        component_id, component_type = node.get("id"), node.get("type")
        if not isinstance(component_id, str) or not component_id:
            at = top.where()
            problems.append(HookProblem(at, "component.id.invalid", f"A component at {at} has no id."))
        if not isinstance(component_type, str) or not component_type:
            at = top.where()
            problems.append(HookProblem(at, "component.type.invalid", f"A component at {at} has no type."))
        configuration = node.get("configuration")
        options = cast("dict[str, object]", configuration).get("options") if isinstance(configuration, dict) else None
        if isinstance(options, list):
            listed = len(cast("list[object]", options))
            options_in_all += listed
            if listed > MAX_OPTIONS:
                problems.append(_problem("option.tooMany", top.where()))
            if options_in_all > MAX_OPTIONS_IN_ALL:
                problems.append(_problem("option.total.tooMany", _WHOLE))
                break
        stack.extend(_children(top))
    return problems


def _children(parent: _Component) -> list[_Component]:
    """List the object members of each list slot of `children`, the last first so the walk reads them in order."""
    slots = parent.node.get("children")
    if not isinstance(slots, dict):
        return []
    found: list[_Component] = []
    for slot, members in cast("dict[str, object]", slots).items():
        if not isinstance(members, list):
            continue
        slot_label = slot if len(slot) <= _SLOT_LABEL else "?"
        for index, member in enumerate(cast("list[object]", members)):
            if isinstance(member, dict):
                child = cast("dict[str, object]", member)
                child_id = child.get("id")
                label = child_id if isinstance(child_id, str) and 0 < len(child_id) <= _ID_LABEL else f"#{index}"
                found.append(_Component(child, parent.level + 1, parent, slot_label, label))
    found.reverse()
    return found
