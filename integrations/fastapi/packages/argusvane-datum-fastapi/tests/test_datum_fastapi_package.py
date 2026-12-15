"""Smoke test: the member imports, is typed and carries the workspace version."""

import json
from importlib import metadata, resources

from catalog_support import CATALOG_PATH

import datum_fastapi
from datum_fastapi.endpoint_catalog import CATALOG_FILE, endpoint_catalog


def test_distribution_version() -> None:
    assert metadata.version("argusvane-datum-fastapi") == "0.3.0"  # datum:release-version


def test_typed_marker() -> None:
    assert resources.files(datum_fastapi.__name__).joinpath("py.typed").is_file()


def test_build_record_ships_and_matches_the_wheel_version() -> None:
    record = resources.files(datum_fastapi.__name__).joinpath("datum-build.json")
    assert record.is_file()
    assert json.loads(record.read_text(encoding="utf-8"))["version"] == metadata.version("argusvane-datum-fastapi")


def test_the_endpoint_catalog_ships_as_the_shared_catalog_byte_for_byte() -> None:
    """The asset build copies `integrations/shared/endpoint-catalog.json`; a stale copy fails here."""
    shipped = resources.files(datum_fastapi.__name__).joinpath(CATALOG_FILE)
    assert shipped.is_file()
    assert shipped.read_bytes() == CATALOG_PATH.read_bytes()


def test_the_shipped_catalog_reads_into_the_typed_records() -> None:
    catalog = endpoint_catalog()
    assert catalog is endpoint_catalog()  # read once
    assert len(catalog.endpoints) == len(json.loads(CATALOG_PATH.read_text(encoding="utf-8"))["endpoints"])
    assert catalog.endpoint("saveForm").method == "PUT"
    assert catalog.parameter("IfMatch").name == "If-Match"
    assert catalog.header("Retry-After").minimum == 0
    assert [item.status for item in catalog.defaults_for(catalog.endpoint("saveForm"), body=True)] == [
        400,
        413,
        415,
        422,
        500,
        503,
    ]
