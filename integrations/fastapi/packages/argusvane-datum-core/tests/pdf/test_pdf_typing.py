"""Typing for the PDF capability: mypy and pyright, both strict, accept the hook, signer, checker,
kernel-middleware, event, outcome and `Datum` shapes and reject the wrong ones.

The accepted file is `hooks_pdf_good.py`; the rejected ones are kept as `.py.txt` so the project's own type run never
sees them. Each rejected case asserts the one error, its line and its code. The bad cases include the PDF keywords of
`Datum` (a wrong shape, and a misspelt name), a signer without `sign`, a checker that answers a bool or any `str` or
takes no archive keywords, a customizer that answers a value, a customizer that rebinds a field of its draft (the
record is frozen, so it can never rebind the operation) and a trust policy that is frozen too.
"""

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

CASES = Path(__file__).parents[1] / "typing_cases"
GOOD = CASES / "hooks_pdf_good.py"

# (case, the line, mypy's error code, pyright's rule)
BAD_CASES = [
    ("pdf_bad_customizer", 7, "assignment", "reportAssignmentType"),
    ("pdf_bad_validator", 8, "assignment", "reportAssignmentType"),
    ("pdf_bad_signer", 13, "assignment", "reportAssignmentType"),
    ("pdf_bad_checker", 14, "assignment", "reportAssignmentType"),
    ("pdf_bad_checker_str", 14, "assignment", "reportAssignmentType"),
    ("pdf_bad_checker_narrow", 12, "assignment", "reportAssignmentType"),
    ("pdf_bad_customizer_value", 8, "assignment", "reportAssignmentType"),
    ("pdf_bad_draft_op", 5, "misc", "reportAttributeAccessIssue"),
    ("pdf_bad_kernel_middleware", 8, "assignment", "reportAssignmentType"),
    ("pdf_bad_rendered_listener", 7, "arg-type", "reportArgumentType"),
    ("pdf_bad_verified_listener", 7, "arg-type", "reportArgumentType"),
    ("pdf_bad_keyword_name", 3, "call-arg", "reportCallIssue"),
    ("pdf_bad_signer_keyword", 3, "arg-type", "reportArgumentType"),
    ("pdf_bad_middleware_keyword", 10, "list-item", "reportArgumentType"),
    ("pdf_bad_trust_policy", 4, "misc", "reportAttributeAccessIssue"),
]
NO_PYRIGHT = shutil.which("node") is None and shutil.which("pyright") is None


def run(*command: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [sys.executable, "-m", *command], capture_output=True, text=True, check=False, timeout=600
    )


def test_mypy_strict_accepts_the_pdf_hooks_signers_events_outcomes_and_datum_keywords() -> None:
    result = run("mypy", "--config-file", str(CASES / "mypy.ini"), "--no-incremental", str(GOOD))
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.skipif(NO_PYRIGHT, reason="pyright needs node or its wrapper")
def test_pyright_strict_accepts_the_same_shapes() -> None:
    result = run("pyright", "--project", str(CASES), "--pythonpath", sys.executable, str(GOOD))
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize(("case", "line", "mypy_code", "pyright_rule"), BAD_CASES, ids=[c[0] for c in BAD_CASES])
def test_both_checkers_reject_the_wrong_forms(
    case: str, line: int, mypy_code: str, pyright_rule: str, tmp_path: Path
) -> None:
    target = tmp_path / f"{case}.py"
    shutil.copy(CASES / f"{case}.py.txt", target)
    shutil.copy(CASES / "mypy.ini", tmp_path / "mypy.ini")
    shutil.copy(CASES / "pyrightconfig.json", tmp_path / "pyrightconfig.json")
    mypy = run("mypy", "--config-file", str(tmp_path / "mypy.ini"), "--no-incremental", str(target))
    assert mypy.returncode == 1, mypy.stdout + mypy.stderr
    mypy_errors = [row for row in mypy.stdout.splitlines() if ": error: " in row]
    assert len(mypy_errors) == 1, mypy.stdout
    assert mypy_errors[0].startswith(f"{target}:{line}: error: "), mypy.stdout
    assert mypy_errors[0].endswith(f"[{mypy_code}]"), mypy.stdout
    if NO_PYRIGHT:
        return
    pyright = run("pyright", "--project", str(tmp_path), "--pythonpath", sys.executable, str(target))
    assert pyright.returncode == 1, pyright.stdout + pyright.stderr
    pyright_errors = [row.strip() for row in pyright.stdout.splitlines() if " - error: " in row]
    assert len(pyright_errors) == 1, pyright.stdout
    assert pyright_errors[0].startswith(f"{target}:{line}:"), pyright.stdout
    assert f"({pyright_rule})" in pyright.stdout, pyright.stdout
