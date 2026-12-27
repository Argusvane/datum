"""A signer's certificate as a verify report writes it, in the words and formats every host uses.

A name is its attributes as `KEY=value` joined by ", ", in the reverse of their DER order (the order RFC 4514 writes a
name in, the most specific first) with openssl's short labels, a dotted OID where there is none. `cryptography`'s
`rfc4514_string` escapes and labels names another way, so the text is built here.
"""

import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from datum_core.timestamp import _der

__all__ = ["CertificateSummary", "summary_of"]

_COMMON_NAME: Final = "2.5.4.3"
_LABELS: Final[Mapping[str, str]] = {
    _COMMON_NAME: "CN",
    "2.5.4.6": "C",
    "2.5.4.7": "L",
    "2.5.4.8": "ST",
    "2.5.4.10": "O",
    "2.5.4.11": "OU",
    "2.5.4.5": "serialNumber",
    "1.2.840.113549.1.9.1": "emailAddress",
    "2.5.4.4": "SN",
    "2.5.4.42": "GN",
    "2.5.4.12": "title",
    "0.9.2342.19200300.100.1.25": "DC",
    "0.9.2342.19200300.100.1.1": "UID",
    "2.5.4.97": "organizationIdentifier",
}


@dataclass(frozen=True, slots=True)
class CertificateSummary:
    """Who a certificate names: its names, serial (upper-case hex), validity (Unix seconds) and SHA-256 fingerprint."""

    subject: str
    issuer: str
    common_name: str
    serial: str
    not_before: int
    not_after: int
    fingerprint: str


def summary_of(der: bytes | None) -> CertificateSummary | None:
    """Return the summary of the DER certificate `der`, or None when it is not one, read as a token's are."""
    if der is None:
        return None
    try:
        read = _der.read_certificate(der)
    except ValueError:
        return None
    subject_parts = _der.name_texts(read.subject)
    subject = _joined(subject_parts)
    common_names = [text for part in subject_parts for kind, text in part if kind == _COMMON_NAME]
    serial = f"{abs(read.serial):X}"
    return CertificateSummary(
        subject=subject,
        issuer=_joined(_der.name_texts(read.issuer)),
        # the last one in DER order, the most specific
        common_name=(common_names[-1] if common_names else "") or subject,
        serial=("-" if read.serial < 0 else "") + serial.zfill(len(serial) + len(serial) % 2),
        not_before=int(read.not_before.timestamp()),
        not_after=int(read.not_after.timestamp()),
        fingerprint=hashlib.sha256(der).hexdigest(),
    )


def _joined(name: Sequence[Sequence[tuple[str, str]]]) -> str:
    """Write a name's attributes, the most specific first."""
    return ", ".join(f"{_LABELS.get(kind, kind)}={text}" for part in reversed(name) for kind, text in part)
