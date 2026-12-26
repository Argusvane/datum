"""A signer's certificate as a verify report writes it, in the words and formats every host uses.

A name is its attributes as `KEY=value` joined by ", ", in the reverse of their DER order (the order RFC 4514 writes a
name in, the most specific first) with openssl's short labels, a dotted OID where there is none. `cryptography`'s
`rfc4514_string` escapes and labels names another way, so the text is built here.
"""

import binascii
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final

from cryptography import x509
from cryptography.hazmat.primitives import hashes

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
    """Return the summary of the DER certificate `der`, or None when it is not one."""
    if der is None:
        return None
    try:
        certificate = x509.load_der_x509_certificate(der)
        subject = _name(certificate.subject)
        serial = f"{certificate.serial_number:X}"
        return CertificateSummary(
            subject=subject,
            issuer=_name(certificate.issuer),
            common_name=_common_name(certificate.subject) or subject,
            serial=serial.zfill(len(serial) + len(serial) % 2),
            not_before=int(certificate.not_valid_before_utc.timestamp()),
            not_after=int(certificate.not_valid_after_utc.timestamp()),
            fingerprint=certificate.fingerprint(hashes.SHA256()).hex(),
        )
    except (ValueError, TypeError):
        return None


def _name(name: x509.Name) -> str:
    return ", ".join(
        f"{_LABELS.get(attribute.oid.dotted_string, attribute.oid.dotted_string)}={_value(attribute)}"
        for rdn in reversed(name.rdns)
        for attribute in rdn
    )


def _value(attribute: "x509.NameAttribute[str | bytes]") -> str:
    value = attribute.value
    return value if isinstance(value, str) else f"#{binascii.hexlify(value).decode('ascii').upper()}"


def _common_name(name: x509.Name) -> str | None:
    """Return the last common name in DER order, the most specific one."""
    found = [_value(attribute) for attribute in name if attribute.oid.dotted_string == _COMMON_NAME]
    return found[-1] if found else None
