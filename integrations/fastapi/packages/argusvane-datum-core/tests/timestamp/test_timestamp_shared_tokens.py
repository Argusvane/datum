"""The shared tokens (`integrations/shared/fixtures/timestamp-tokens.json`), read as every host reads them.

Each token names the problem every host must report for it. `tsa_tokens_fixture` writes the file.
"""

import base64
import json
from typing import Any, Final

import pytest
from tsa_tokens_fixture import FIXTURE

from datum_core.timestamp import TimestampToken

SHARED: Final[dict[str, Any]] = json.loads(FIXTURE.read_text(encoding="utf-8"))
DATA: Final = base64.b64decode(SHARED["data"])


def problem_of(der: bytes, known: list[bytes]) -> str | None:
    try:
        token = TimestampToken.parse(der)
    except ValueError:
        return "unreadable"
    return next(iter(token.verify_over(DATA, known)), None)


@pytest.mark.parametrize("case", SHARED["cases"], ids=lambda case: case["name"])
def test_every_case_names_the_shared_problem(case: dict[str, Any]) -> None:
    known = [base64.b64decode(item) for item in case["known"]]
    assert problem_of(base64.b64decode(case["token"]), known) == case["problem"]


@pytest.mark.parametrize("flip", SHARED["flips"], ids=lambda flip: flip["name"])
def test_every_flipped_bit_names_the_shared_problem(flip: dict[str, Any]) -> None:
    der = base64.b64decode(flip["token"])
    assert problem_of(der, []) is None
    assert len(flip["problems"]) == len(der) * 8
    differs: list[tuple[int, int, str | None, str | None]] = []
    for index, letter in enumerate(flip["problems"]):
        changed = bytearray(der)
        changed[index // 8] ^= 1 << (index % 8)
        expected, found = SHARED["letters"][letter], problem_of(bytes(changed), [])
        if found != expected:
            differs.append((index // 8, index % 8, expected, found))
    assert differs == []
