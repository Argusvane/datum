"""A sourced choice prints its label: the PDF request's `optionSnapshot`, by component id.

The PDF program never asks a data source. The host gives it the items of each choice that names one
(`configuration.data.sourceId`), under the component's id, where the validation run's snapshot is by source id. Posted
answers print the items their dry run was held to, so each source is asked once; `render_submission` has no dry run and
asks the application's providers itself, and a source that fails or is late leaves its answers printed as stored. The
last tests (marker `runtime`) read the words back from PDFs the real program made.
"""

import io
import json
import logging
import re
import threading
from collections.abc import Callable, Generator, Iterator, Mapping
from typing import Any

import pytest
from pdf_support import accepted_submission, pdf_definition, started_pdf, template_layout
from submissions_support import Repository, ThreadLoopAwaiter, bus, envelope

from datum_core import Datum, DatumConfig
from datum_core.forms import DataSourceRequest, DataSourceService
from datum_core.hooks import HookProblem, HookRefusedError, HookRefusedKind
from datum_core.pdf.outcomes import LayoutNotFound, Printed
from datum_core.pdf.request import font_resources, option_snapshot
from datum_core.submissions import FormRef
from datum_sandbox.checks import DatumConfigurationError

NO_SEAL = {"pdf": {"seal": {"enabled": False}}}


def choice(component: str, source: str, type_: str = "select") -> dict[str, Any]:
    return {"id": component, "type": type_, "configuration": {"label": component, "data": {"sourceId": source}}}


CONTENT: list[dict[str, Any]] = [
    {
        "id": "where",
        "type": "fieldset",
        "configuration": {"legend": "Where"},
        "children": {"content": [choice("country", "countries")]},
    },
    choice("origin", "countries", "gcds-select"),
    {
        "id": "bags",
        "type": "dataGrid",
        "configuration": {"label": "Bags"},
        "collection": {"collectionPath": "bags", "itemFields": ["size"]},
        "children": {"content": [choice("size", "sizes")]},
    },
]
FORM: dict[str, Any] = {
    "id": "contact",
    "version": "1",
    "kinds": {"gcds-select": "select"},
    "root": {"id": "root", "type": "form", "configuration": {}, "children": {"content": CONTENT}},
}
ITEMS: dict[str, list[dict[str, Any]]] = {
    "countries": [
        {"value": "ca", "label": {"default": "Canada", "locales": {"de": "Kanada"}}},
        {"value": "fr", "label": {"default": "France", "locales": {"de": "Frankreich"}}},
    ],
    "sizes": [{"value": "s1", "label": "Cabin bag"}, {"value": "s2", "label": "Trunk"}],
}
BY_COMPONENT = {"country": ITEMS["countries"], "origin": ITEMS["countries"], "size": ITEMS["sizes"]}
VALUES = {"country": "ca", "origin": "fr", "bags[0].size": "s1", "bags[1].size": "s2"}


class Lists:
    """The application's provider: the lists above, each request kept; a source in `broken` raises what it holds."""

    def __init__(self, broken: Mapping[str, Exception] | None = None) -> None:
        self.broken: Mapping[str, Exception] = broken or {}
        self.asked: list[DataSourceRequest] = []

    def exists(self, source_id: str) -> bool:
        return source_id in ITEMS

    def items(self, request: DataSourceRequest) -> list[dict[str, Any]]:
        self.asked.append(request)
        if request.source_id in self.broken:
            raise self.broken[request.source_id]
        return ITEMS[request.source_id]


class AsyncLists(Lists):
    async def exists(self, source_id: str) -> bool:  # type: ignore[override]
        return super().exists(source_id)

    async def items(self, request: DataSourceRequest) -> list[dict[str, Any]]:  # type: ignore[override]
        return super().items(request)


def template_form() -> dict[str, Any]:
    return {**FORM, "pdf": pdf_definition(template_layout("t1"))["pdf"]}


# -- the request -------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("op", ["render", "fill", "render_submission"])
def test_every_print_carries_the_items_by_component_id_and_asks_each_source_once(op: str) -> None:
    lists = Lists()
    with started_pdf(NO_SEAL, form=template_form(), data_sources=[lists]) as rig:
        calls: dict[str, Callable[[], Any]] = {
            "render": lambda: rig.render(envelope(locale="de")),
            "fill": lambda: rig.fill("t1", envelope(locale="de")),
            "render_submission": lambda: rig.render_submission(accepted_submission(locale="de")),
        }
        assert isinstance(calls[op](), Printed)
        (request,) = rig.runtime.requests("document")
    assert request["optionSnapshot"] == BY_COMPONENT
    assert sorted((ask.source_id, ask.form_key, ask.locale) for ask in lists.asked) == [
        ("countries", "contact", "de"),
        ("sizes", "contact", "de"),
    ]


@pytest.mark.parametrize("op", ["render", "render_submission"])
def test_a_source_is_asked_for_the_person_whose_answers_are_printed(op: str) -> None:
    lists = Lists()
    with started_pdf(NO_SEAL, form=FORM, data_sources=[lists]) as rig:
        if op == "render":
            rig.render(context=bus(principal="ada"))
        else:
            rig.render_submission(accepted_submission(principal="ada"))
    assert [(ask.source_id, ask.principal) for ask in lists.asked] == [("countries", "ada"), ("sizes", "ada")]


def test_a_signed_print_carries_them_too(tsa_pki: Any) -> None:
    with started_pdf(form=FORM, data_sources=[Lists()], signer=tsa_pki.rsa) as rig:
        rig.sign()
        assert rig.runtime.requests("document")[0]["optionSnapshot"] == BY_COMPONENT


def test_an_accepted_submission_prints_when_a_source_fails_whatever_it_raises_and_the_failure_is_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    refusal = HookRefusedError(HookRefusedKind.FORBIDDEN, (HookProblem(None, "directory.closed", "Not for you."),))
    for error in (RuntimeError("password=ZZSECRETZZ"), refusal):
        caplog.clear()
        with (
            caplog.at_level(logging.WARNING, logger="datum.forms"),
            started_pdf(NO_SEAL, form=FORM, data_sources=[Lists({"countries": error})]) as rig,
        ):
            caplog.clear()  # what the start logged
            assert isinstance(rig.render_submission(), Printed)
            (request,) = rig.runtime.requests("document")
        assert request["optionSnapshot"] == {"size": ITEMS["sizes"]}
        assert [record.getMessage() for record in caplog.records] == [
            f"Data source 'countries' failed ({type(error).__name__})."
        ]


def test_posted_answers_are_still_refused_when_a_source_the_check_needs_fails() -> None:
    with started_pdf(NO_SEAL, form=FORM, data_sources=[Lists({"sizes": RuntimeError("down")})]) as rig:
        assert getattr(rig.render(), "code", None) == "server.unavailable"


def test_async_providers_are_asked_through_the_awaiter_and_a_print_without_one_goes_on_without_labels() -> None:
    awaiter = ThreadLoopAwaiter()
    try:
        with started_pdf(NO_SEAL, form=FORM, awaiter=awaiter, data_sources=[AsyncLists()]) as rig:
            rig.render_submission()
            assert rig.runtime.requests("document")[0]["optionSnapshot"] == BY_COMPONENT
    finally:
        awaiter.close()
    with started_pdf(NO_SEAL, form=FORM, data_sources=[AsyncLists()]) as rig:
        assert isinstance(rig.render_submission(), Printed)
        assert "optionSnapshot" not in rig.runtime.requests("document")[0]


def test_a_form_with_no_sourced_choice_or_a_host_with_no_source_sends_no_snapshot() -> None:
    lists = Lists()
    with started_pdf(NO_SEAL, data_sources=[lists]) as rig:
        rig.render()
        rig.render_submission()
        assert ["optionSnapshot" in request for request in rig.runtime.requests("document")] == [False, False]
    assert lists.asked == []
    with started_pdf(NO_SEAL, form=FORM) as rig:
        rig.render_submission()
        assert "optionSnapshot" not in rig.runtime.requests("document")[0]


def test_a_customizer_is_not_told_of_the_options_and_cannot_change_them() -> None:
    seen: list[list[str]] = []

    def customize(draft: Any) -> None:
        seen.append([name for name in type(draft).__slots__ if "option" in name])
        draft.options["optionSnapshot"] = {}

    with started_pdf(NO_SEAL, form=FORM, data_sources=[Lists()], pdf_request_customizers=[customize]) as rig:
        rig.render_submission()
        assert rig.runtime.requests("document")[0]["optionSnapshot"] == BY_COMPONENT
    assert seen == [["options"]]


def test_an_item_is_sent_as_the_program_takes_it() -> None:
    form: dict[str, Any] = {"root": {"children": {"content": [choice("a", "one"), choice("b", "gone")]}}}
    rows: list[Any] = [
        {"value": "x"},
        {"value": 7.0, "label": "Seven", "description": "the number", "extra": object()},
        {"value": "y", "label": {"default": "Why", "locales": {"de": "Warum", "fr": 3}}},
        {"value": True, "label": "no text"},
        {"label": "no value"},
        {"value": "blank", "label": "", "description": " "},
        {"value": "half", "label": {"default": " ", "locales": {"de": "Halb", "fr": ""}}},
        {"value": 10**400, "label": "no number"},
        {"value": "\ud800", "label": "no Unicode"},
        {"value": "torn", "label": "E\ud800x"},
    ]
    assert option_snapshot(form, {"one": rows, "unused": rows}, {}) == {
        "a": [
            {"value": "x", "label": "x"},
            {"value": "7", "label": "Seven", "description": "the number"},
            {"value": "y", "label": {"default": "Why", "locales": {"de": "Warum"}}},
            {"value": "blank", "label": "blank"},
            {"value": "half", "label": {"default": "half", "locales": {"de": "Halb"}}},
            {"value": "torn", "label": "E\ufffdx"},
        ]
    }


def towns(count: int) -> list[dict[str, Any]]:
    return [{"value": f"t{number}", "label": f"Town {number}"} for number in range(count)]


def test_of_a_long_list_only_the_options_the_choices_own_answers_name_are_sent_in_the_lists_order() -> None:
    listed = towns(6000)
    renamed = choice("home", "towns")
    renamed["configuration"]["dataKey"] = "from"
    grid = {"id": "stops", "type": "dataGrid", "children": {"content": [choice("stop", "towns")]}}
    content = [choice("town", "towns"), renamed, choice("seen", "towns", "checkboxes"), grid, choice("empty", "towns")]
    form: dict[str, Any] = {"root": {"children": {"content": content}}}
    snapshot = option_snapshot(
        form,
        {"towns": listed},
        {
            "town": "t5500",
            "from": "t7",
            "seen": {"t5999": True, "t12": True},
            "stops[0].stop": "t5501",
            "stops[1].stop": ["t3", 10**400, None],
        },
    )
    assert snapshot == {
        "town": [listed[5500]],
        "home": [listed[7]],
        "seen": [listed[12], listed[5999]],
        "stop": [listed[3], listed[5501]],
        "empty": [],
    }


def test_the_options_of_one_print_stay_within_a_size_the_chosen_ones_first(caplog: pytest.LogCaptureFixture) -> None:
    ids = [f"c{number}" for number in range(80)]
    form: dict[str, Any] = {"root": {"children": {"content": [choice(name, "towns") for name in ids]}}}
    with caplog.at_level(logging.WARNING, logger="datum.pdf"):
        snapshot: Any = option_snapshot(form, {"towns": towns(500)}, dict.fromkeys(ids, "t499"))
    assert len(json.dumps(snapshot)) < 1024 * 1024
    assert len(snapshot["c0"]) == 500
    assert snapshot["c79"] == [{"value": "t499", "label": "Town 499"}]
    cut = sum(len(items) == 1 for items in snapshot.values())
    (record,) = caplog.records
    assert record.getMessage() == (
        f"The form's option lists are too long together for one PDF; {cut} of its choices list only the chosen "
        "options, or print as stored."
    )


def test_items_no_snapshot_can_be_made_from_never_stop_the_print(caplog: pytest.LogCaptureFixture) -> None:
    class Odd(dict[str, Any]):
        def get(self, key: str, default: Any = None) -> Any:
            raise RuntimeError("password=ZZSECRETZZ")

    class OddRows(DataSourceService):
        def available(self, *_args: Any, **_more: Any) -> Any:
            return {"countries": [Odd()]}

    with started_pdf(NO_SEAL, form=FORM) as rig, caplog.at_level(logging.WARNING, logger="datum.pdf"):
        caplog.clear()  # what the start logged
        rig.service._data_sources = OddRows()
        assert isinstance(rig.render_submission(), Printed)
        assert "optionSnapshot" not in rig.runtime.requests("document")[0]
    assert [record.getMessage() for record in caplog.records] == [
        "a PDF is printed without its option labels (RuntimeError)"
    ]


def test_a_layout_the_form_lacks_is_refused_before_any_source_is_asked() -> None:
    lists = Lists()
    with started_pdf(NO_SEAL, form=FORM, data_sources=[lists]) as rig:
        assert isinstance(rig.render_submission(layout_id="nowhere"), LayoutNotFound)
    assert lists.asked == []


# -- the sources of a print --------------------------------------------------------------------------------------------
@pytest.fixture(params=["pool", "awaiter"])
def service_of(request: pytest.FixtureRequest) -> Iterator[Callable[..., DataSourceService]]:
    awaiter = ThreadLoopAwaiter() if request.param == "awaiter" else None
    made: list[DataSourceService] = []

    def make(provider: Any, **more: Any) -> DataSourceService:
        made.append(DataSourceService([provider], awaiter=awaiter, **more))
        return made[-1]

    yield make
    for service in made:
        service.close()
    if awaiter is not None:
        awaiter.close()


def test_the_sources_of_a_print_share_one_deadline_and_a_late_one_is_left_out(
    service_of: Callable[..., DataSourceService], caplog: pytest.LogCaptureFixture
) -> None:
    release = threading.Event()

    class Hung(Lists):
        def items(self, request: DataSourceRequest) -> list[dict[str, Any]]:
            if request.source_id == "sizes":
                release.wait(30)
            return super().items(request)

    with caplog.at_level(logging.WARNING, logger="datum.forms"):
        found = service_of(Hung(), timeout=0.5).available(
            ["sizes", "countries", "nobody"], form_key="contact", locale="en"
        )
    release.set()
    assert found == {"countries": ITEMS["countries"]}
    assert [record.getMessage() for record in caplog.records] == ["Data source 'sizes' ran past its deadline."]


def test_a_provider_whose_own_call_times_out_has_failed_and_is_not_late(
    service_of: Callable[..., DataSourceService], caplog: pytest.LogCaptureFixture
) -> None:
    lists = Lists({"sizes": TimeoutError("connect timed out")})
    with caplog.at_level(logging.WARNING, logger="datum.forms"):
        service_of(lists, timeout=30).available(["sizes"], form_key=None, locale="en")
    assert [record.getMessage() for record in caplog.records] == ["Data source 'sizes' failed (TimeoutError)."]


def test_a_provider_that_is_not_set_up_never_stops_a_print(service_of: Callable[..., DataSourceService]) -> None:
    lists = Lists({"sizes": DatumConfigurationError("the provider is not set up")})
    found = service_of(lists).available(["sizes", "countries"], form_key=None, locale="en")
    assert found == {"countries": ITEMS["countries"]}


# -- the real program --------------------------------------------------------------------------------------------------
def words_of(data: bytes) -> str:
    """Return the text a PDF of the program draws: the glyphs it shows, read through its fonts' ToUnicode maps."""
    reader = pytest.importorskip("pyhanko.pdf_utils.reader")
    words: list[str] = []
    for kid in reader.PdfFileReader(io.BytesIO(data)).root["/Pages"]["/Kids"]:
        page = kid.get_object()
        maps: dict[str, dict[str, str]] = {}
        for name, font in page["/Resources"]["/Font"].items():
            table = font.get_object()["/ToUnicode"].data.decode("latin-1")
            maps[name] = {
                code.lower(): bytes.fromhex(text).decode("utf-16-be")
                for code, text in re.findall(r"<(\w+)>\s*<(\w+)>", table)
            }
        content = "\n".join(part.get_object().data.decode("latin-1") for part in page["/Contents"])
        shown_in: dict[str, str] = {}
        for name, shown in re.findall(r"(/\S+) [\d.]+ Tf|<(\w+)> Tj", content):
            if name:
                shown_in = maps[name]
            else:
                words.append("".join(shown_in.get(code, "?") for code in re.findall("....", shown.lower())))
    return " ".join(words)


@pytest.fixture(scope="module")
def real(request: pytest.FixtureRequest) -> Generator[tuple[Datum, Lists]]:
    if hasattr(request.config, "workerinput"):
        pytest.skip("tests marked runtime never run under xdist: run them in one process")
    lists = Lists()
    datum = Datum(
        config=DatumConfig.model_validate({"runtime": {"warm_up_runs": 1}, **NO_SEAL}),
        form_repository=Repository([], FORM),
        data_sources=[lists],
    )
    datum.start()
    try:
        yield datum, lists
    finally:
        datum.stop()


@pytest.mark.runtime
@pytest.mark.parametrize(
    ("locale", "labels"),
    [("en", ["Canada", "France", "Cabin bag", "Trunk"]), ("de", ["Kanada", "Frankreich", "Cabin bag", "Trunk"])],
)
def test_the_real_program_prints_the_labels_in_the_pdfs_locale(
    real: tuple[Datum, Lists], locale: str, labels: list[str]
) -> None:
    datum, _lists = real
    service = datum.pdf_service
    assert service is not None
    posted = service.render(FormRef.from_document(), envelope(values=VALUES, locale=locale), bus())
    accepted = service.render_submission(accepted_submission(values=VALUES, locale=locale))
    for printed in (posted, accepted):
        assert isinstance(printed, Printed), printed
        words = words_of(printed.data)
        for label in labels:
            assert label in words
        assert re.search(r"\b(ca|fr|s1|s2)\b", words) is None
        assert printed.warnings == ()


@pytest.mark.runtime
def test_the_real_program_prints_the_stored_answer_of_a_source_that_fails(real: tuple[Datum, Lists]) -> None:
    datum, lists = real
    service = datum.pdf_service
    assert service is not None
    lists.broken = {"countries": RuntimeError("the directory is down")}
    try:
        printed = service.render_submission(accepted_submission(values=VALUES))
    finally:
        lists.broken = {}
    assert isinstance(printed, Printed)
    words = words_of(printed.data)
    assert re.search(r"\bca\b", words)
    assert "Canada" not in words
    assert "Cabin bag" in words


@pytest.mark.runtime
def test_the_real_program_prints_an_answer_far_down_a_long_list_and_many_choices_on_one(
    real: tuple[Datum, Lists], monkeypatch: pytest.MonkeyPatch
) -> None:
    datum, _lists = real
    service = datum.pdf_service
    assert service is not None
    ids = [f"c{number}" for number in range(100)]
    form = {**FORM, "root": {**FORM["root"], "children": {"content": [choice(name, "sizes") for name in ids]}}}
    monkeypatch.setattr(service, "_repository", Repository([], form))
    monkeypatch.setitem(ITEMS, "sizes", towns(6000))
    printed = service.render_submission(accepted_submission(values=dict.fromkeys(ids, "t5500")))
    assert isinstance(printed, Printed), printed
    assert words_of(printed.data).count("Town 5500") == len(ids)
    assert printed.warnings == ()


@pytest.mark.runtime
def test_the_real_program_reads_a_list_longer_than_the_engine_offers(real: tuple[Datum, Lists]) -> None:
    datum, _lists = real
    service = datum.pdf_service
    assert service is not None
    request: dict[str, Any] = {
        "form": {**FORM["root"], "children": {"content": [choice("town", "towns")]}},
        "values": {"town": "t77"},
        "locale": "en",
        "env": {"documentId": "d", "createdAt": "2026-01-01T00:00:00Z"},
        "fonts": list(font_resources("default")),
        "optionSnapshot": {"town": towns(6000)},
    }
    produced = service._kernel().document(request)
    assert "Town 77" in words_of(produced.pdf)
    assert produced.warnings == ()
