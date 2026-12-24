#!/usr/bin/env python3
"""
datum-piv-agent — signs a Datum PDF with the certificate on a YubiKey's PIV applet,
or with a certificate file on this computer.

A browser cannot talk to a smart card, so this small process runs on the person's own
computer, bound to the loopback interface, and does the one thing the page cannot: it holds
the PIV session, asks for the PIN in a native dialog, and signs the bytes the PDF kernel hands
over. The page never sees the PIN and the agent never sees the PDF — only the DER signed
attributes (`toBeSigned`) travel over 127.0.0.1, and the value comes back. The agent checks
that they are signed attributes, and shows the PDF digest they carry, before it asks the PIN.

The same holds for a certificate the person keeps in a file — a PKCS#12 (`.p12` / `.pfx`) as
a CA, Keychain or Windows export it, or a PEM key with its PEM certificate: the key is used
inside this process, never in the page; it is read from the file, decrypted and dropped for
each signature, never held between two; and the same native dialog asks for the passphrase,
or for a plain confirmation when the file has none, before anything is signed.

Threat model, in one breath: only listed web origins may talk to the agent (the `Origin`
header is checked on every request, including preflights); it listens on 127.0.0.1 only;
it signs only a CMS SignedAttributes set carrying a contentType of id-data and the PDF's
messageDigest, and refuses any other bytes before the PIN is asked, so an allowed page (or a
script injected into one) cannot turn the key into a general signing oracle; one signature at
a time; the dialog shows the origin, the certificate and the PDF digest it read out of the
signed attributes, and labels the page's title and statement as the page's own words; the
PIN or passphrase is never stored or logged.

Runs on Yubico's own `yubikey-manager` package (`pip install yubikey-manager`) and nothing else
outside the standard library. A certificate file alone needs only PyCA `cryptography`, which
`yubikey-manager` already brings.

    python piv_agent.py --allow-origin https://forms.example --verbose
    python piv_agent.py --p12 ~/Desktop/signer.p12 --allow-origin https://forms.example

HTTP API (JSON, bytes as base64):

    GET  /health        -> { agent, version, slot }
    GET  /certificates  -> { agent, devices: [...], certificates: [...] }
    POST /sign          -> { slot, algorithm, keyType, value }
                            body: { slot, algorithm, toBeSigned, context: { title?, documentId?, field?, reason? } }

`slot` is a PIV slot (`9c`) for the token, or `file` for the certificate file.

Errors are `{ "error": { "code", "message", "attemptsRemaining"? } }` with a matching status.
"""

from __future__ import annotations

import argparse
import base64
import getpass
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Protocol
from urllib.parse import urlsplit

AGENT_NAME = "datum-piv-agent"
AGENT_VERSION = "0.1.0"
DEFAULT_PORT = 7391
# The Vite dev server's origins: allowed only when --dev says so; a page's origin is otherwise always named with --allow-origin.
DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]
DEFAULT_SLOT = "9c"
# The pseudo-slot a certificate file is listed under; a PIV slot is two hex digits, so no clash.
FILE_SLOT = "file"
MAX_BODY = 64 * 1024
# How much of a refused request's unread body is read and dropped before the connection closes, and for how long.
DRAIN_BYTES = 1024 * 1024
DRAIN_SECONDS = 2.0
DIALOG_TITLE = "Sign with your YubiKey"
FILE_DIALOG_TITLE = "Sign with your certificate"

# PIV key types -> the algorithm ids the PDF kernel derives from the certificate.
KERNEL_ALGORITHMS = {
    "RSA2048": "RSASSA-PKCS1-v1_5-SHA256",
    "RSA3072": "RSASSA-PKCS1-v1_5-SHA256",
    "RSA4096": "RSASSA-PKCS1-v1_5-SHA256",
    "ECCP256": "ECDSA-P256-SHA256",
    "ECCP384": "ECDSA-P384-SHA256",
}
UNUSABLE = {
    "RSA1024": "RSA-1024: the PDF kernel refuses signature values under 128 bytes",
    "ED25519": "Ed25519 is not a signature algorithm the PDF kernel supports",
    "X25519": "X25519 is a key-agreement key, not a signing key",
}
SLOT_NAMES = {
    "9a": "AUTHENTICATION",
    "9c": "SIGNATURE",
    "9d": "KEY_MANAGEMENT",
    "9e": "CARD_AUTH",
    **{"%02x" % code: "RETIRED%d" % (code - 0x81) for code in range(0x82, 0x96)},
    FILE_SLOT: "FILE",
}


class AgentError(Exception):
    """An error the HTTP layer turns into a JSON body; `code` is what the page switches on."""

    STATUS = {
        "bad_request": 400,
        "origin_denied": 403,
        "no_certificate": 404,
        "unusable_key": 422,
        "algorithm_mismatch": 409,
        "pin_invalid": 401,
        "pin_blocked": 401,
        "pin_cancelled": 409,
        "touch_timeout": 408,
        "busy": 423,
        "no_device": 503,
        "device_error": 500,
        "too_large": 413,
        "not_found": 404,
    }

    def __init__(self, code: str, message: str, **extra: Any) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = self.STATUS.get(code, 500)
        self.extra = extra

    def body(self) -> dict:
        error: dict = {"code": self.code, "message": self.message}
        error.update(self.extra)
        return {"error": error}


# --- certificates ------------------------------------------------------------------------------


def key_type_of(public_key: Any) -> str:
    """The PIV key type name of a certificate's public key, by inspection — no yubikit needed."""
    from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa, x25519

    if isinstance(public_key, rsa.RSAPublicKey):
        return "RSA%d" % public_key.key_size
    if isinstance(public_key, ec.EllipticCurvePublicKey):
        return {"secp256r1": "ECCP256", "secp384r1": "ECCP384"}.get(
            public_key.curve.name, "EC-" + public_key.curve.name
        )
    if isinstance(public_key, ed25519.Ed25519PublicKey):
        return "ED25519"
    if isinstance(public_key, x25519.X25519PublicKey):
        return "X25519"
    return type(public_key).__name__


def describe_certificate(slot: str, cert: Any, metadata: dict | None, chain: list[bytes]) -> dict:
    """The `/certificates` entry for one slot: what the page shows, and what the kernel needs."""
    from cryptography.x509.oid import NameOID

    key_type = key_type_of(cert.public_key())
    algorithm = KERNEL_ALGORITHMS.get(key_type)
    reason = UNUSABLE.get(key_type) or (
        None if algorithm else "%s is not a key type the PDF kernel signs with" % key_type
    )
    common_names = cert.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    entry = {
        "slot": slot,
        "slotName": SLOT_NAMES.get(slot, slot.upper()),
        "subject": cert.subject.rfc4514_string(),
        "subjectCommonName": common_names[0].value if common_names else None,
        "issuer": cert.issuer.rfc4514_string(),
        "serialNumber": "%x" % cert.serial_number,
        "notBefore": cert.not_valid_before_utc.isoformat().replace("+00:00", "Z"),
        "notAfter": cert.not_valid_after_utc.isoformat().replace("+00:00", "Z"),
        "keyType": key_type,
        "algorithm": algorithm,
        "pinPolicy": (metadata or {}).get("pinPolicy"),
        "touchPolicy": (metadata or {}).get("touchPolicy"),
        "usable": reason is None,
        "certificates": [b64(cert.public_bytes(_der_encoding()))] + [b64(der) for der in chain],
    }
    if reason:
        entry["unusableReason"] = reason
    return entry


def _der_encoding() -> Any:
    from cryptography.hazmat.primitives.serialization import Encoding

    return Encoding.DER


def load_chain(path: str | None) -> list[bytes]:
    """The issuer certificates (PEM, any number) the token does not carry, DER, in file order."""
    if not path:
        return []
    from cryptography import x509

    return [cert.public_bytes(_der_encoding()) for cert in x509.load_pem_x509_certificates(read_file(path))]


def read_file(path: str) -> bytes:
    with open(path, "rb") as handle:
        return handle.read()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def unb64(text: Any, what: str) -> bytes:
    if not isinstance(text, str) or not text:
        raise AgentError("bad_request", "%s must be a base64 string" % what)
    try:
        return base64.b64decode(text, validate=True)
    except Exception:
        raise AgentError("bad_request", "%s is not valid base64" % what)


# --- what the agent agrees to sign ---------------------------------------------------------------
#
# The agent signs only a CMS `SignedAttributes` set (RFC 5652 §5.4): the bytes the PDF kernel
# hands over are `SET OF Attribute`, re-tagged from the SignerInfo's `[0] IMPLICIT`, carrying the
# PDF's digest in `messageDigest`. Anything else — a raw hash, a JWT, a TLS handshake, another
# CMS content type — is refused before the PIN is asked, so an allowed page (or a script injected
# into one) cannot use the key as a general signing oracle. The reader below is a strict DER
# reader for exactly that shape; the attribute values other than contentType and messageDigest
# are checked only for being well-formed TLVs.

OID_CONTENT_TYPE = "1.2.840.113549.1.9.3"
OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4"
OID_DATA = "1.2.840.113549.1.7.1"
# messageDigest lengths -> the digest they are; and the digest an algorithm id names -> its length.
DIGEST_NAMES = {32: "SHA-256", 48: "SHA-384", 64: "SHA-512"}
ALGORITHM_DIGEST_LENGTHS = {"SHA256": 32, "SHA384": 48, "SHA512": 64}
TAG_OCTET_STRING = 0x04
TAG_OID = 0x06
TAG_SEQUENCE = 0x30
TAG_SET = 0x31


class DerError(ValueError):
    """`toBeSigned` is not strict DER of the shape the agent signs."""


def _der_tlv(data: bytes, offset: int, end: int) -> tuple[int, int, int]:
    """`(tag, content_start, content_end)` of the TLV at `offset`: a one-byte tag, a definite
    length in its shortest form, the content inside `end`."""
    if offset >= end:
        raise DerError("it ends where a tag should be")
    tag = data[offset]
    if tag & 0x1F == 0x1F:
        raise DerError("it uses a multi-byte tag")
    if offset + 1 >= end:
        raise DerError("it ends where a length should be")
    first = data[offset + 1]
    position = offset + 2
    if first < 0x80:
        length = first
    elif first == 0x80:
        raise DerError("it uses an indefinite length, which DER forbids")
    else:
        count = first & 0x7F
        if count > 4 or position + count > end:
            raise DerError("a length runs past the data")
        length_bytes = data[position : position + count]
        length = int.from_bytes(length_bytes, "big")
        if length_bytes[0] == 0 or length < 0x80:
            raise DerError("a length is not in its shortest form, which DER requires")
        position += count
    if length > end - position:
        raise DerError("a length runs past the data")
    return tag, position, position + length


def _der_children(data: bytes, start: int, end: int) -> list[tuple[int, int, int, int]]:
    """Every TLV between `start` and `end`, back to back, as `(tag, content_start, content_end, tlv_start)`."""
    found = []
    offset = start
    while offset < end:
        tag, content_start, content_end = _der_tlv(data, offset, end)
        found.append((tag, content_start, content_end, offset))
        offset = content_end
    return found


def _der_oid(content: bytes) -> str:
    """An OBJECT IDENTIFIER's content as dotted text; refuses an empty, cut or padded one."""
    if not content or content[-1] & 0x80:
        raise DerError("an object identifier is cut short")
    parts: list[int] = []
    value = 0
    fresh = True
    for byte in content:
        if fresh and byte == 0x80:
            raise DerError("an object identifier is not in its shortest form")
        value = (value << 7) | (byte & 0x7F)
        fresh = not byte & 0x80
        if fresh:
            parts.append(value)
            value = 0
    first = parts[0]
    head = [0, first] if first < 40 else [1, first - 40] if first < 80 else [2, first - 80]
    return ".".join(str(part) for part in head + parts[1:])


@dataclass(frozen=True)
class SignedAttributesView:
    """What the agent read out of `toBeSigned`: the PDF's digest, and the attribute types present."""

    message_digest: bytes
    attribute_types: tuple[str, ...]

    @property
    def digest_name(self) -> str:
        return DIGEST_NAMES[len(self.message_digest)]


def parse_signed_attributes(data: bytes) -> SignedAttributesView:
    """
    `toBeSigned` as CMS `SignedAttributes`, or `bad_request`: one DER `SET` (0x31) and nothing
    after it; each element `Attribute ::= SEQUENCE { attrType OID, attrValues SET OF value }`
    with at least one value; no attribute type twice; exactly one contentType, whose one value
    is id-data (a PDF signature's detached content), and exactly one messageDigest, whose one
    value is an OCTET STRING of 32, 48 or 64 bytes (SHA-256, -384, -512). Other attributes
    (signing-certificate-v2, signingTime, commitment-type, …) are allowed.
    """
    try:
        return _parse_signed_attributes(data)
    except DerError as error:
        raise AgentError(
            "bad_request",
            "toBeSigned is not the CMS signed attributes of a PDF signature (%s); the agent signs nothing else" % error,
        )


def _parse_signed_attributes(data: bytes) -> SignedAttributesView:
    tag, start, end = _der_tlv(data, 0, len(data))
    if tag != TAG_SET:
        raise DerError("it is not a DER SET (tag 0x31) of attributes")
    if end != len(data):
        raise DerError("bytes follow the SET")
    values_by_type: dict[str, list[tuple[int, int, int]]] = {}
    order: list[str] = []
    for element_tag, element_start, element_end, _ in _der_children(data, start, end):
        if element_tag != TAG_SEQUENCE:
            raise DerError("an element of the SET is not an Attribute SEQUENCE")
        fields = _der_children(data, element_start, element_end)
        if len(fields) != 2 or fields[0][0] != TAG_OID or fields[1][0] != TAG_SET:
            raise DerError("an Attribute is not SEQUENCE { OBJECT IDENTIFIER, SET OF value }")
        attr_type = _der_oid(data[fields[0][1] : fields[0][2]])
        if attr_type in values_by_type:
            raise DerError("the attribute %s appears twice" % attr_type)
        values = [
            (value_tag, value_start, value_end)
            for value_tag, value_start, value_end, _ in _der_children(data, fields[1][1], fields[1][2])
        ]
        if not values:
            raise DerError("the attribute %s has no value" % attr_type)
        values_by_type[attr_type] = values
        order.append(attr_type)

    content_type = values_by_type.get(OID_CONTENT_TYPE)
    if content_type is None:
        raise DerError("it has no contentType attribute")
    if len(content_type) != 1 or content_type[0][0] != TAG_OID:
        raise DerError("its contentType is not one object identifier")
    content_type_oid = _der_oid(data[content_type[0][1] : content_type[0][2]])
    if content_type_oid != OID_DATA:
        raise DerError("its contentType is %s, not id-data (%s)" % (content_type_oid, OID_DATA))

    message_digest = values_by_type.get(OID_MESSAGE_DIGEST)
    if message_digest is None:
        raise DerError("it has no messageDigest attribute")
    if len(message_digest) != 1 or message_digest[0][0] != TAG_OCTET_STRING:
        raise DerError("its messageDigest is not one OCTET STRING")
    digest = data[message_digest[0][1] : message_digest[0][2]]
    if len(digest) not in DIGEST_NAMES:
        raise DerError(
            "its messageDigest is %d bytes, not a SHA-256, SHA-384 or SHA-512 digest (32, 48 or 64)" % len(digest)
        )
    return SignedAttributesView(message_digest=bytes(digest), attribute_types=tuple(order))


def check_digest_matches_algorithm(view: SignedAttributesView, algorithm: str) -> None:
    """The messageDigest must be as long as the digest the signature algorithm names (`…-SHA256` → 32 bytes)."""
    expected = ALGORITHM_DIGEST_LENGTHS.get(algorithm.rsplit("-", 1)[-1])
    if expected is not None and len(view.message_digest) != expected:
        raise AgentError(
            "bad_request",
            "toBeSigned carries a %d-byte messageDigest, but %s digests with %s (%d bytes)"
            % (len(view.message_digest), algorithm, DIGEST_NAMES[expected], expected),
        )


# --- the PIN prompt ------------------------------------------------------------------------------


class Prompter(Protocol):
    def ask_pin(self, text: str, title: str = DIALOG_TITLE) -> str | None: ...

    def confirm(self, text: str, title: str = DIALOG_TITLE) -> bool: ...

    def notify(self, title: str, text: str) -> None: ...


def is_file_entry(entry: dict) -> bool:
    return entry.get("source") == "file"


def needs_secret(entry: dict) -> bool:
    """Whether signing with this entry asks for a PIN or passphrase, or only for a confirmation."""
    return not (is_file_entry(entry) and entry.get("pinPolicy") == "never")


def dialog_title(entry: dict) -> str:
    return FILE_DIALOG_TITLE if is_file_entry(entry) else DIALOG_TITLE


def grouped_hex(data: bytes, group: int = 4, per_line: int = 4) -> list[str]:
    """`data` as hex in groups of `group` bytes, `per_line` groups a line — easy to read out and compare."""
    text = data.hex()
    groups = [text[i : i + group * 2] for i in range(0, len(text), group * 2)]
    return [" ".join(groups[i : i + per_line]) for i in range(0, len(groups), per_line)]


# Code points that draw nothing, or a blank glyph, without being whitespace or a control (category C):
# Default_Ignorable_Code_Point (Unicode DerivedCoreProperties: the soft hyphen, the combining grapheme joiner, the Hangul
# fillers U+115F U+1160 U+3164 U+FFA0, the Khmer inherent vowels, the Mongolian selectors and vowel separator, the
# variation selectors, the Khitan filler, the tag characters), and the braille blank U+2800. A page could pad its words
# with them so that a wrapping dialog starts its text on what looks like a line of the agent's own.
_BLANK_RANGES: tuple[tuple[int, int], ...] = (
    (0x00AD, 0x00AD),
    (0x034F, 0x034F),
    (0x061C, 0x061C),
    (0x115F, 0x1160),
    (0x17B4, 0x17B5),
    (0x180B, 0x180F),
    (0x200B, 0x200F),
    (0x202A, 0x202E),
    (0x2060, 0x206F),
    (0x2800, 0x2800),
    (0x3164, 0x3164),
    (0xFE00, 0xFE0F),
    (0xFEFF, 0xFEFF),
    (0xFFA0, 0xFFA0),
    (0xFFF0, 0xFFF8),
    (0x16FE4, 0x16FE4),
    (0x1BCA0, 0x1BCA3),
    (0x1D173, 0x1D17A),
    (0xE0000, 0xE0FFF),
)


def _blank(ch: str) -> bool:
    """Whether a character shows as nothing or as blank space: whitespace, a control or format character, or one of `_BLANK_RANGES`."""
    if ch.isspace() or unicodedata.category(ch).startswith("C"):
        return True
    point = ord(ch)
    return any(low <= point <= high for low, high in _BLANK_RANGES)


# Most combining marks kept on one base character: enough for any script's real text, too few to stack ink
# upward over the lines the agent wrote.
_MAX_MARKS = 2


def _fewer_marks(text: str) -> str:
    """`text` with each run of combining marks (category M*) cut to its first _MAX_MARKS."""
    out = []
    run = 0
    for ch in text:
        if unicodedata.category(ch).startswith("M"):
            run += 1
            if run > _MAX_MARKS:
                continue
        else:
            run = 0
        out.append(ch)
    return "".join(out)


def one_line(value: Any, limit: int) -> str | None:
    """A page-supplied string flattened to one line — control characters, bidi overrides, line
    breaks and every character that renders blank become spaces, and runs of spaces one — so it
    cannot draw lines of its own into the dialog, nor pad itself onto what looks like one."""
    if not isinstance(value, str):
        return None
    flat = "".join(" " if _blank(ch) else ch for ch in value)
    flat = _fewer_marks(" ".join(flat.split()))
    if not flat:
        return None
    return flat if len(flat) <= limit else flat[: limit - 1] + "…"


# Curly and other quotation marks, and the characters drawn like them, a page could close the dialog's quote with
# (a pair of single ones reads as a double one): each double becomes a straight double quote, each single a straight
# apostrophe.
_QUOTES = str.maketrans(
    {
        **dict.fromkeys(
            "\u201c\u201d\u201e\u201f\u2033\u301d\u301e\u301f\uff02\u02ba\u02dd\u02ee\u05f4\u275d\u275e\u2e42\u3003",
            '"',
        ),
        **dict.fromkeys(
            "\u2018\u2019\u201a\u201b\u02bc\u05f3\u275b\u275c\uff07\u0060\u00b4",
            "'",
        ),
    }
)


def prompt_text(origin: str, context: dict, entry: dict, signed: SignedAttributesView) -> str:
    """
    What the dialog says. The agent vouches for the origin, the certificate and the PDF digest it
    read out of the signed attributes; the title, id, field and statement are the page's own words,
    shown under a heading that says so.
    """
    who = origin or "A page on this computer"
    lines = ["%s asks you to sign a PDF." % who, ""]
    lines.append("PDF digest (%s) — what this signature covers:" % signed.digest_name)
    lines.extend("    %s" % line for line in grouped_hex(signed.message_digest))
    lines.append("")
    name = entry.get("subjectCommonName") or entry.get("subject")
    if is_file_entry(entry):
        file_name = entry.get("file") or "the certificate file"
        lines.append("Certificate: %s (file %s)" % (name, file_name))
    else:
        lines.append("Certificate: %s (slot %s)" % (name, entry["slot"]))
    supplied = [
        (label, one_line(context.get(key), limit))
        for label, key, limit in [
            ("Document", "title", 200),
            ("Id", "documentId", 200),
            ("Signature field", "field", 200),
            # What the page says the person is affirming — the signature's reason or commitment statement.
            ("Statement", "reason", 500),
        ]
    ]
    shown = [(label, value) for label, value in supplied if value]
    if shown:
        lines.extend(["", "As described by %s (not checked by the agent):" % (origin or "the page")])
        # Each value in quotation marks, so where the page's words end is plain; a quotation mark of the page's own
        # becomes a straight one, so it cannot close the quote early.
        lines.extend("    %s: \u201c%s\u201d" % (label, value.translate(_QUOTES)) for label, value in shown)
    if is_file_entry(entry):
        if needs_secret(entry):
            lines.extend(["", "Enter the passphrase of %s to sign." % file_name])
        else:
            lines.extend(["", "Click Sign to sign with %s." % file_name])
    else:
        lines.extend(["", "Enter the PIV PIN to sign."])
    return "\n".join(lines)


# The AppleScript takes its text as arguments (`on run argv`): `system attribute` would decode an environment variable
# as MacRoman, garbling every character outside ASCII.
MAC_DIALOG_SCRIPT = """
on run argv
    set promptText to item 1 of argv
    set titleText to item 2 of argv
    tell me to activate
    set answer to display dialog promptText with title titleText default answer "" with hidden answer buttons {"Cancel", "Sign"} default button "Sign" with icon caution
    return text returned of answer
end run
"""

MAC_CONFIRM_SCRIPT = """
on run argv
    set promptText to item 1 of argv
    set titleText to item 2 of argv
    tell me to activate
    display dialog promptText with title titleText buttons {"Cancel", "Sign"} default button "Sign" cancel button "Cancel" with icon caution
    return "sign"
end run
"""

MAC_NOTIFY_SCRIPT = """
on run argv
    display notification (item 1 of argv) with title (item 2 of argv)
end run
"""

WINDOWS_DIALOG_SCRIPT = r"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = $env:DATUM_PIN_TITLE
$form.TopMost = $true
$form.StartPosition = 'CenterScreen'
$form.Width = 560
$form.Height = 440
$form.FormBorderStyle = 'FixedDialog'
$label = New-Object System.Windows.Forms.Label
$label.Text = $env:DATUM_PIN_PROMPT
$label.Left = 16
$label.Top = 12
$label.Width = 520
$label.Height = 300
$box = New-Object System.Windows.Forms.TextBox
$box.UseSystemPasswordChar = $true
$box.Left = 16
$box.Top = 318
$box.Width = 520
$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'Sign'
$ok.Left = 360
$ok.Top = 356
$ok.DialogResult = 'OK'
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'
$cancel.Left = 450
$cancel.Top = 356
$cancel.DialogResult = 'Cancel'
$form.Controls.AddRange(@($label, $box, $ok, $cancel))
$form.AcceptButton = $ok
$form.CancelButton = $cancel
if ($form.ShowDialog() -eq 'OK') { [Console]::Out.Write($box.Text); exit 0 } else { exit 1 }
"""

WINDOWS_CONFIRM_SCRIPT = r"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = $env:DATUM_PIN_TITLE
$form.TopMost = $true
$form.StartPosition = 'CenterScreen'
$form.Width = 560
$form.Height = 410
$form.FormBorderStyle = 'FixedDialog'
$label = New-Object System.Windows.Forms.Label
$label.Text = $env:DATUM_PIN_PROMPT
$label.Left = 16
$label.Top = 12
$label.Width = 520
$label.Height = 300
$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'Sign'
$ok.Left = 360
$ok.Top = 324
$ok.DialogResult = 'OK'
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'
$cancel.Left = 450
$cancel.Top = 324
$cancel.DialogResult = 'Cancel'
$form.Controls.AddRange(@($label, $ok, $cancel))
$form.AcceptButton = $ok
$form.CancelButton = $cancel
if ($form.ShowDialog() -eq 'OK') { exit 0 } else { exit 1 }
"""

WINDOWS_TOAST_SCRIPT = r"""
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
  $nodes = $xml.GetElementsByTagName('text')
  $nodes.Item(0).AppendChild($xml.CreateTextNode($env:DATUM_NOTE_TITLE)) | Out-Null
  $nodes.Item(1).AppendChild($xml.CreateTextNode($env:DATUM_NOTE)) | Out-Null
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Datum').Show([Windows.UI.Notifications.ToastNotification]::new($xml))
} catch { }
"""


class NativePrompter:
    """
    The OS's own password dialog, so the PIN never crosses a terminal or a web page. The text is
    handed to the dialog through arguments, environment variables or stdin — never spliced into a
    script — and escaped for a program that would decode it. Without a graphical prompt the agent
    falls back to the terminal, after a notification.
    """

    def __init__(self, terminal_only: bool = False, log: Callable[[str], None] = lambda _: None) -> None:
        self.terminal_only = terminal_only
        self.log = log

    def ask_pin(self, text: str, title: str = DIALOG_TITLE) -> str | None:
        if not self.terminal_only:
            asker = self._native_asker()
            if asker:
                try:
                    return asker(text, title)
                except FileNotFoundError:
                    pass
        return self._terminal(text)

    def confirm(self, text: str, title: str = DIALOG_TITLE) -> bool:
        """Sign / Cancel with nothing to type — for a certificate file without a passphrase."""
        if not self.terminal_only:
            confirmer = self._native_confirmer()
            if confirmer:
                try:
                    return confirmer(text, title)
                except FileNotFoundError:
                    pass
        return self._terminal_confirm(text)

    def notify(self, title: str, text: str) -> None:
        try:
            if sys.platform == "darwin":
                self._osascript(MAC_NOTIFY_SCRIPT, text, title)
            elif sys.platform.startswith("win"):
                self._run(
                    ["powershell", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_TOAST_SCRIPT],
                    {"DATUM_NOTE": text, "DATUM_NOTE_TITLE": title},
                )
            elif shutil.which("notify-send"):
                self._run(["notify-send", title, text], {})
        except Exception as error:  # a banner is a courtesy, never a failure
            self.log("notification failed: %s" % error)

    def _native_asker(self) -> Callable[[str, str], str | None] | None:
        if sys.platform == "darwin":
            return self._mac
        if sys.platform.startswith("win"):
            return self._windows
        if shutil.which("zenity"):
            return self._zenity
        if shutil.which("kdialog"):
            return self._kdialog
        if shutil.which("pinentry"):
            return self._pinentry
        return None

    def _native_confirmer(self) -> Callable[[str, str], bool] | None:
        if sys.platform == "darwin":
            return self._mac_confirm
        if sys.platform.startswith("win"):
            return self._windows_confirm
        if shutil.which("zenity"):
            return self._zenity_confirm
        if shutil.which("kdialog"):
            return self._kdialog_confirm
        if shutil.which("pinentry"):
            return self._pinentry_confirm
        return None

    def _run(self, argv: list[str], env: dict, stdin: str | None = None) -> subprocess.CompletedProcess:
        return subprocess.run(argv, input=stdin, capture_output=True, text=True, env={**os.environ, **env}, timeout=600)

    def _osascript(self, script: str, *arguments: str) -> subprocess.CompletedProcess:
        # "--" ends osascript's own options, so no text is read as one.
        return self._run(["osascript", "-e", script, "--", *arguments], {})

    def _mac(self, text: str, title: str) -> str | None:
        done = self._osascript(MAC_DIALOG_SCRIPT, text, title)
        return done.stdout.rstrip("\n") if done.returncode == 0 else None

    def _mac_confirm(self, text: str, title: str) -> bool:
        # osascript exits non-zero when the person cancels the dialog ("User canceled", -128).
        done = self._osascript(MAC_CONFIRM_SCRIPT, text, title)
        return done.returncode == 0 and done.stdout.strip() == "sign"

    def _windows(self, text: str, title: str) -> str | None:
        done = self._run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_DIALOG_SCRIPT],
            {"DATUM_PIN_PROMPT": text, "DATUM_PIN_TITLE": title},
        )
        return done.stdout if done.returncode == 0 else None

    def _windows_confirm(self, text: str, title: str) -> bool:
        done = self._run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_CONFIRM_SCRIPT],
            {"DATUM_PIN_PROMPT": text, "DATUM_PIN_TITLE": title},
        )
        return done.returncode == 0

    # zenity and kdialog decode backslash escapes in the text they are given: doubling each backslash keeps a page's
    # "\n" from drawing a line of its own.

    def _zenity(self, text: str, title: str) -> str | None:
        # The entry label also takes "_" for a mnemonic mark; "__" shows one.
        label = text.replace("\\", "\\\\").replace("_", "__")
        done = self._run(["zenity", "--entry", "--hide-text", "--title", title, "--text", label], {})
        return done.stdout.rstrip("\n") if done.returncode == 0 else None

    def _zenity_confirm(self, text: str, title: str) -> bool:
        done = self._run(
            [
                "zenity",
                "--question",
                # Plain text: otherwise "&" or "<" is read as markup. zenity then decodes no escapes either.
                "--no-markup",
                "--title",
                title,
                "--text",
                text,
                "--ok-label",
                "Sign",
                "--cancel-label",
                "Cancel",
            ],
            {},
        )
        return done.returncode == 0

    def _kdialog(self, text: str, title: str) -> str | None:
        done = self._run(["kdialog", "--title", title, "--password", self._kdialog_text(text)], {})
        return done.stdout.rstrip("\n") if done.returncode == 0 else None

    def _kdialog_confirm(self, text: str, title: str) -> bool:
        done = self._run(
            [
                "kdialog",
                "--title",
                title,
                "--yes-label",
                "Sign",
                "--no-label",
                "Cancel",
                "--yesno",
                self._kdialog_text(text),
            ],
            {},
        )
        return done.returncode == 0

    @staticmethod
    def _kdialog_text(value: str) -> str:
        return value.replace("\\", "\\\\")

    @staticmethod
    def _assuan(value: str) -> str:
        return value.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")

    def _pinentry(self, text: str, title: str) -> str | None:
        script = "SETTITLE %s\nSETDESC %s\nSETPROMPT PIN\nGETPIN\nBYE\n" % (self._assuan(title), self._assuan(text))
        done = self._run(["pinentry"], {}, stdin=script)
        for line in done.stdout.splitlines():
            if line.startswith("D "):
                return line[2:].replace("%0A", "\n").replace("%0D", "\r").replace("%25", "%")
        return None

    def _pinentry_confirm(self, text: str, title: str) -> bool:
        # CONFIRM answers OK, or ERR when the person cancels; every earlier command answers OK too.
        script = "SETTITLE %s\nSETDESC %s\nSETOK Sign\nSETCANCEL Cancel\nCONFIRM\nBYE\n" % (
            self._assuan(title),
            self._assuan(text),
        )
        done = self._run(["pinentry"], {}, stdin=script)
        answers = [line for line in done.stdout.splitlines() if line.startswith("OK") or line.startswith("ERR")]
        return done.returncode == 0 and len(answers) >= 6 and answers[5].startswith("OK")

    def _terminal(self, text: str) -> str | None:
        if not sys.stdin.isatty():
            return None
        self.notify("Datum", "A page is waiting for your PIN or passphrase in the agent's terminal.")
        print("\n" + text, file=sys.stderr)
        try:
            return getpass.getpass("PIN or passphrase: ")
        except (EOFError, KeyboardInterrupt):
            return None

    def _terminal_confirm(self, text: str) -> bool:
        if not sys.stdin.isatty():
            return False
        self.notify("Datum", "A page is waiting for your confirmation in the agent's terminal.")
        print("\n" + text, file=sys.stderr)
        try:
            return input("Sign? [y/N] ").strip().lower() in ("y", "yes")
        except (EOFError, KeyboardInterrupt):
            return False


# --- the YubiKey ---------------------------------------------------------------------------------


class Backend(Protocol):
    """What holds the certificates: a YubiKey, a certificate file, or both together."""

    def inventory(self) -> dict: ...

    def pin_attempts(self, slot: str) -> int | None: ...

    def sign(self, slot: str, key_type: str, message: bytes, pin: str | None) -> bytes: ...


class YubiKeyBackend:
    """PIV over PC/SC through Yubico's yubikit; every call opens its own connection."""

    def __init__(
        self,
        serial: int | None = None,
        chain: list[bytes] | None = None,
        log: Callable[[str], None] = lambda _: None,
    ) -> None:
        self.serial = serial
        self.chain = chain or []
        self.log = log
        # Deferred so the module (and its tests) import without a YubiKey stack.
        from ykman.device import list_all_devices
        from yubikit.core import NotSupportedError
        from yubikit.core.smartcard import SW, ApduError, SmartCardConnection
        from yubikit.piv import KEY_TYPE, SLOT, InvalidPinError, PivSession

        self._list_all_devices = list_all_devices
        self._NotSupportedError = NotSupportedError
        self._ApduError = ApduError
        self._SW = SW
        self._SmartCardConnection = SmartCardConnection
        self._KEY_TYPE = KEY_TYPE
        self._SLOT = SLOT
        self._InvalidPinError = InvalidPinError
        self._PivSession = PivSession

    def _device(self) -> tuple:
        try:
            devices = self._list_all_devices()
        except Exception as error:
            raise AgentError(
                "no_device", "Could not enumerate YubiKeys (is the smart card service running?): %s" % error
            )
        for device, info in devices:
            if self.serial is None or info.serial == self.serial:
                return device, info
        if self.serial is not None:
            raise AgentError("no_device", "No YubiKey with serial %d is plugged in" % self.serial)
        raise AgentError("no_device", "No YubiKey is plugged in")

    def _device_entry(self, info: Any) -> dict:
        return {
            "serial": info.serial,
            "name": (getattr(info, "form_factor", None) and str(info.form_factor)) or "YubiKey",
            "version": str(info.version) if getattr(info, "version", None) else None,
        }

    def inventory(self) -> dict:
        device, info = self._device()
        certificates = []
        with device.open_connection(self._SmartCardConnection) as connection:
            session = self._PivSession(connection)
            for code in [0x9A, 0x9C, 0x9D, 0x9E, *range(0x82, 0x96)]:
                slot = self._SLOT(code)
                try:
                    cert = session.get_certificate(slot)
                except self._ApduError as error:
                    if error.sw == self._SW.FILE_NOT_FOUND:
                        continue
                    self.log("slot %02x: %s" % (code, error))
                    continue
                except Exception as error:
                    self.log("slot %02x: %s" % (code, error))
                    continue
                metadata = None
                try:
                    meta = session.get_slot_metadata(slot)
                    metadata = {
                        "pinPolicy": meta.pin_policy.name.lower(),
                        "touchPolicy": meta.touch_policy.name.lower(),
                    }
                except self._NotSupportedError:
                    pass
                except Exception as error:
                    self.log("slot %02x metadata: %s" % (code, error))
                entry = describe_certificate("%02x" % code, cert, metadata, self.chain)
                entry["source"] = "yubikey"
                certificates.append(entry)
        return {"devices": [self._device_entry(info)], "certificates": certificates}

    def owns(self, slot: str) -> bool:
        return slot != FILE_SLOT and slot in SLOT_NAMES

    def pin_attempts(self, slot: str) -> int | None:
        device, _info = self._device()
        with device.open_connection(self._SmartCardConnection) as connection:
            try:
                return self._PivSession(connection).get_pin_attempts()
            except Exception as error:
                self.log("pin attempts: %s" % error)
                return None

    def sign(self, slot: str, key_type: str, message: bytes, pin: str | None) -> bytes:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding

        device, _info = self._device()
        piv_slot = self._SLOT(int(slot, 16))
        piv_key_type = self._KEY_TYPE[key_type]
        with device.open_connection(self._SmartCardConnection) as connection:
            session = self._PivSession(connection)
            try:
                session.verify_pin(pin)
            except self._InvalidPinError as error:
                remaining = getattr(error, "attempts_remaining", None)
                if remaining == 0:
                    raise AgentError(
                        "pin_blocked",
                        "The PIN is blocked; unblock it with the PUK (ykman piv access unblock-pin)",
                        attemptsRemaining=0,
                    )
                raise AgentError("pin_invalid", "Wrong PIN", attemptsRemaining=remaining)
            try:
                if key_type.startswith("RSA"):
                    return session.sign(piv_slot, piv_key_type, message, hashes.SHA256(), padding.PKCS1v15())
                return session.sign(piv_slot, piv_key_type, message, hashes.SHA256())
            except self._ApduError as error:
                if error.sw == self._SW.SECURITY_CONDITION_NOT_SATISFIED:
                    raise AgentError("touch_timeout", "The YubiKey was not touched in time")
                raise AgentError("device_error", "The YubiKey refused to sign: %s" % error)


# --- a certificate file ----------------------------------------------------------------------------


def _is_key_of(key: Any, cert: Any) -> bool:
    """Whether the private key is the one whose public half the certificate holds."""
    return key.public_key().public_bytes(_encoding("PEM"), _spki()) == cert.public_key().public_bytes(
        _encoding("PEM"), _spki()
    )


class FileBackend:
    """
    A certificate the person keeps in a file on this computer: a PKCS#12 bundle
    (`.p12` / `.pfx`, key and certificates together) or a PEM private key beside a PEM
    certificate file. The certificates are read once, at startup; the key is read from the file,
    decrypted with the passphrase the dialog just asked for, used, and dropped — for every
    signature, so the process never holds it between two. An encrypted PKCS#12 keeps its
    certificate behind the passphrase too, so that one is asked once at startup to read it.
    """

    def __init__(
        self,
        p12: str | None = None,
        key: str | None = None,
        cert: str | None = None,
        chain: list[bytes] | None = None,
        prompter: Prompter | None = None,
        log: Callable[[str], None] = lambda _: None,
    ) -> None:
        if bool(p12) == bool(key):
            raise ValueError("give either a PKCS#12 file (--p12) or a PEM key with its certificate (--key and --cert)")
        if key and not cert:
            raise ValueError("--key needs the certificate that goes with it (--cert)")
        self.p12_path = p12
        self.key_path = key
        self.cert_path = cert
        self.name = os.path.basename(p12 or key or "")
        self.extra_chain = chain or []
        self.log = log
        # `None` = the key opens with no passphrase at all; `b""` = with an empty one (PKCS#12
        # exports do that); `True` = a real passphrase, asked per signature.
        self._password: Any = None
        self.encrypted = False
        self._cert, self._issuers = self._read_certificates(prompter)

    # -- reading --

    def _read_certificates(self, prompter: Prompter | None) -> tuple[Any, list[bytes]]:
        from cryptography import x509
        from cryptography.hazmat.primitives.serialization import load_pem_private_key

        if self.p12_path:
            data = read_file(self.p12_path)
            for password in (None, b""):
                loaded = self._open_p12(data, password)
                if loaded is not None:
                    self._password = password
                    break
            else:
                self.encrypted = True
                if prompter is None:
                    raise AgentError(
                        "pin_cancelled", "%s is protected by a passphrase and there is no way to ask for it" % self.name
                    )
                passphrase = prompter.ask_pin(
                    "Enter the passphrase of %s to read its certificate.\nIt will be asked again for each signature."
                    % self.name,
                    FILE_DIALOG_TITLE,
                )
                if not passphrase:
                    raise AgentError("pin_cancelled", "No passphrase was given for %s" % self.name)
                try:
                    loaded = self._open_p12(data, passphrase.encode("utf-8"))
                finally:
                    del passphrase
                if loaded is None:
                    raise AgentError("pin_invalid", "That is not the passphrase of %s" % self.name)
            key, cert, extra = loaded
            del key
            if cert is None:
                raise ValueError("%s holds no certificate" % self.name)
            return cert, [item.public_bytes(_der_encoding()) for item in extra]

        certificates = x509.load_pem_x509_certificates(read_file(self.cert_path or ""))
        if not certificates:
            raise ValueError("%s holds no certificate" % os.path.basename(self.cert_path or ""))
        cert, issuers = certificates[0], certificates[1:]
        key_data = read_file(self.key_path or "")
        try:
            key = load_pem_private_key(key_data, None)
        except TypeError:
            self.encrypted = True  # "Password was not given but private key is encrypted"
        else:
            try:
                if not _is_key_of(key, cert):
                    raise ValueError(self._not_the_key())
            finally:
                del key
        return cert, [issuer.public_bytes(_der_encoding()) for issuer in issuers]

    @staticmethod
    def _open_p12(data: bytes, password: bytes | None) -> tuple | None:
        from cryptography.hazmat.primitives.serialization import pkcs12

        try:
            key, cert, extra = pkcs12.load_key_and_certificates(data, password)
        except ValueError:
            return None
        return key, cert, extra or []

    def _load_key(self, pin: str | None) -> Any:
        from cryptography.hazmat.primitives.serialization import load_pem_private_key

        password: bytes | None = pin.encode("utf-8") if self.encrypted and pin is not None else self._password
        try:
            if self.p12_path:
                loaded = self._open_p12(read_file(self.p12_path), password)
                if loaded is None:
                    raise ValueError("bad passphrase")
                key = loaded[0]
            else:
                key = load_pem_private_key(read_file(self.key_path or ""), password)
        except (ValueError, TypeError):
            raise AgentError("pin_invalid", "Wrong passphrase for %s" % self.name)
        finally:
            del password
        if key is None:
            raise AgentError("device_error", "%s holds no private key" % self.name)
        # Against the certificate the dialog named: an encrypted key is first seen here, and the file is read anew.
        if not _is_key_of(key, self._cert):
            raise AgentError("device_error", self._not_the_key())
        return key

    def _not_the_key(self) -> str:
        cert_name = os.path.basename(self.cert_path or self.p12_path or "")
        return "%s is not the key of the certificate in %s" % (self.name, cert_name)

    # -- the Backend protocol --

    def inventory(self) -> dict:
        policy = {"pinPolicy": "passphrase" if self.encrypted else "never", "touchPolicy": "never"}
        entry = describe_certificate(FILE_SLOT, self._cert, policy, self._issuers + self.extra_chain)
        entry["source"] = "file"
        entry["file"] = self.name
        return {"devices": [{"serial": None, "name": self.name, "version": None}], "certificates": [entry]}

    def owns(self, slot: str) -> bool:
        return slot == FILE_SLOT

    def pin_attempts(self, slot: str) -> int | None:
        return None

    def sign(self, slot: str, key_type: str, message: bytes, pin: str | None) -> bytes:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec, padding

        key = self._load_key(pin)
        try:
            if key_type.startswith("RSA"):
                return key.sign(message, padding.PKCS1v15(), hashes.SHA256())
            return key.sign(message, ec.ECDSA(hashes.SHA256()))
        finally:
            del key


def _encoding(name: str) -> Any:
    from cryptography.hazmat.primitives.serialization import Encoding

    return getattr(Encoding, name)


def _spki() -> Any:
    from cryptography.hazmat.primitives.serialization import PublicFormat

    return PublicFormat.SubjectPublicKeyInfo


class CompositeBackend:
    """A YubiKey and a certificate file served together; each slot belongs to one of them."""

    def __init__(self, backends: list[Any], log: Callable[[str], None] = lambda _: None) -> None:
        self.backends = backends
        self.log = log

    def inventory(self) -> dict:
        devices: list[dict] = []
        certificates: list[dict] = []
        for backend in self.backends:
            try:
                found = backend.inventory()
            except AgentError as error:
                if error.code != "no_device":
                    raise
                self.log("%s: %s" % (type(backend).__name__, error.message))  # a token unplugged does not hide the file
                continue
            devices.extend(found.get("devices", []))
            certificates.extend(found.get("certificates", []))
        return {"devices": devices, "certificates": certificates}

    def _owner(self, slot: str) -> Any:
        for backend in self.backends:
            owns = getattr(backend, "owns", None)
            if owns is not None and owns(slot):
                return backend
        for backend in self.backends:
            if not hasattr(backend, "owns"):
                try:
                    if any(entry.get("slot") == slot for entry in backend.inventory().get("certificates", [])):
                        return backend
                except AgentError:
                    continue
        raise AgentError("no_certificate", "Slot %s holds no certificate" % slot)

    def pin_attempts(self, slot: str) -> int | None:
        return self._owner(slot).pin_attempts(slot)

    def sign(self, slot: str, key_type: str, message: bytes, pin: str | None) -> bytes:
        return self._owner(slot).sign(slot, key_type, message, pin)


# --- the HTTP agent ------------------------------------------------------------------------------


@dataclass
class Config:
    port: int = DEFAULT_PORT
    origins: list[str] = field(default_factory=list)
    slot: str = DEFAULT_SLOT
    allow_no_origin: bool = False
    verbose: bool = False


class Agent:
    """Everything above the socket: origin policy, the routes, the one-at-a-time signing flow."""

    def __init__(
        self, config: Config, backend: Backend, prompter: Prompter, log: Callable[[str], None] = lambda _: None
    ) -> None:
        self.config = config
        self.backend = backend
        self.prompter = prompter
        self.log = log
        self.signing = threading.Lock()
        self.origins = {normalize_origin(origin) for origin in config.origins}

    def origin_allowed(self, origin: str | None) -> bool:
        if origin is None:
            return self.config.allow_no_origin
        return normalize_origin(origin) in self.origins

    def about(self) -> dict:
        return {"name": AGENT_NAME, "version": AGENT_VERSION}

    def health(self) -> dict:
        return {"agent": AGENT_NAME, "version": AGENT_VERSION, "slot": self.config.slot}

    def certificates(self) -> dict:
        found = self.backend.inventory()
        return {
            "agent": self.about(),
            "devices": found.get("devices", []),
            "certificates": found.get("certificates", []),
        }

    def sign(self, body: Any, origin: str) -> dict:
        if not isinstance(body, dict):
            raise AgentError("bad_request", "The body must be a JSON object")
        slot = body.get("slot") or self.config.slot
        if not isinstance(slot, str) or not slot.strip() or slot.lower() not in SLOT_NAMES:
            raise AgentError(
                "bad_request", 'slot must be a PIV slot such as "9c", or "%s" for a certificate file' % FILE_SLOT
            )
        slot = slot.lower()
        message = unb64(body.get("toBeSigned"), "toBeSigned")
        # Before the card is touched or the PIN asked: the agent signs CMS signed attributes, nothing else.
        signed = parse_signed_attributes(message)
        context = body.get("context") if isinstance(body.get("context"), dict) else {}
        entry = next((item for item in self.backend.inventory().get("certificates", []) if item["slot"] == slot), None)
        if entry is None:
            raise AgentError("no_certificate", "Slot %s holds no certificate" % slot)
        if not entry.get("usable") or not entry.get("algorithm"):
            raise AgentError(
                "unusable_key", entry.get("unusableReason") or "The key in slot %s cannot sign a PDF" % slot
            )
        algorithm = body.get("algorithm")
        if algorithm is not None and algorithm != entry["algorithm"]:
            raise AgentError(
                "algorithm_mismatch",
                "The certificate in slot %s signs with %s, not %s" % (slot, entry["algorithm"], algorithm),
            )
        check_digest_matches_algorithm(signed, entry["algorithm"])
        if not self.signing.acquire(blocking=False):
            raise AgentError("busy", "Another signature is waiting for the PIN; finish or cancel it first")
        try:
            attempts = self.backend.pin_attempts(slot)
            if attempts == 0:
                raise AgentError(
                    "pin_blocked",
                    "The PIN is blocked; unblock it with the PUK (ykman piv access unblock-pin)",
                    attemptsRemaining=0,
                )
            text = prompt_text(origin, context, entry, signed)
            title = dialog_title(entry)
            # The dialog is the consent boundary for every signature: a PIN or passphrase when the
            # key has one, a plain Sign / Cancel when a certificate file has none.
            pin: str | None
            if needs_secret(entry):
                pin = self.prompter.ask_pin(text, title)
                if not pin:
                    raise AgentError("pin_cancelled", "The PIN prompt was cancelled")
            else:
                if not self.prompter.confirm(text, title):
                    raise AgentError("pin_cancelled", "The signing prompt was cancelled")
                pin = None
            try:
                if entry.get("touchPolicy") != "never":
                    self.prompter.notify("Datum", "Touch your YubiKey if it blinks.")
                value = self.backend.sign(slot, entry["keyType"], message, pin)
            finally:
                del pin
        finally:
            self.signing.release()
        return {"slot": slot, "algorithm": entry["algorithm"], "keyType": entry["keyType"], "value": b64(value)}


def normalize_origin(origin: str) -> str:
    try:
        parts = urlsplit(origin.strip())
        port = parts.port
    except ValueError:  # a malformed host or port: matches no allowed origin
        return origin.strip().lower().rstrip("/")
    if not parts.scheme or not parts.netloc:
        return origin.strip().lower().rstrip("/")
    host = parts.hostname or ""
    default = {"http": 80, "https": 443}.get(parts.scheme)
    return "%s://%s%s" % (parts.scheme.lower(), host.lower(), "" if port is None or port == default else ":%d" % port)


def parse_allowed_origin(value: str) -> str:
    """An `--allow-origin` value: a web origin, `http(s)://host[:port]`, with no path, query, fragment or credentials.

    The browser sends exactly that form in `Origin`, so anything else (an empty value, the opaque origin `null`,
    a URL with a path) could never match a real page, or would match more than the person meant.
    """
    text = value.strip()
    if text != value or not text or any(ch.isspace() for ch in text):
        raise argparse.ArgumentTypeError(
            "%r is not an origin: give http(s)://host[:port], for example https://forms.example" % value
        )
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        raise argparse.ArgumentTypeError(
            "%r is not an origin: give http(s)://host[:port], for example https://forms.example" % value
        ) from None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        raise argparse.ArgumentTypeError(
            "%r is not an origin: give http(s)://host[:port], for example https://forms.example" % value
        )
    if (
        parts.username is not None
        or parts.password is not None
        or parts.path
        or parts.query
        or parts.fragment
        or text.endswith(("/", "?", "#"))
    ):
        raise argparse.ArgumentTypeError(
            "%r is not an origin: it has a path, query, fragment or credentials; give only http(s)://host[:port]"
            % value
        )
    if port == 0:
        raise argparse.ArgumentTypeError("%r is not an origin: port 0 is not a port a page is served from" % value)
    return text


def build_server(
    config: Config, backend: Backend, prompter: Prompter, log: Callable[[str], None] = lambda _: None
) -> ThreadingHTTPServer:
    """A server on 127.0.0.1 only. `port` 0 picks a free port (tests)."""
    agent = Agent(config, backend, prompter, log)

    class Handler(BaseHTTPRequestHandler):
        server_version = "%s/%s" % (AGENT_NAME, AGENT_VERSION)
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # the default writes every request to stderr
            pass

        # -- plumbing --

        _drain = False

        def finish(self) -> None:
            super().finish()
            if self._drain:
                self._drop_unread()

        def _drop_unread(self) -> None:
            """Read and drop what the client still sends: closing on unread bytes can reset the reply away."""
            deadline = time.monotonic() + DRAIN_SECONDS
            dropped = 0
            try:
                self.connection.shutdown(socket.SHUT_WR)
                while dropped < DRAIN_BYTES and (remaining := deadline - time.monotonic()) > 0:
                    self.connection.settimeout(remaining)
                    chunk = self.connection.recv(65536)
                    if not chunk:
                        break
                    dropped += len(chunk)
            except OSError:  # the client is gone, or sent nothing more in time
                pass

        def _origin(self) -> str | None:
            return self.headers.get("Origin")

        def _cors(self, origin: str) -> None:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            # For a browser that still sends the Private Network Access preflight; Chrome now asks
            # the person for its loopback permission instead and ignores this header.
            if self.headers.get("Access-Control-Request-Private-Network", "").lower() == "true":
                self.send_header("Access-Control-Allow-Private-Network", "true")

        def _send(self, status: int, payload: dict | None, origin: str | None) -> None:
            data = json.dumps(payload).encode("utf-8") if payload is not None else b""
            self.send_response(status)
            self.send_header("Cache-Control", "no-store")
            if payload is not None:
                self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            if origin is not None and agent.origin_allowed(origin):
                self._cors(origin)
            if status >= 400:
                # A refusal may leave the body unread; on a connection kept open it would be parsed as a request.
                self.send_header("Connection", "close")
                self._drain = True
            self.end_headers()
            if data:
                self.wfile.write(data)

        def _guard(self) -> str | None:
            """The Origin the reply may echo, or an `origin_denied` error already sent."""
            origin = self._origin()
            if not agent.origin_allowed(origin):
                raise AgentError(
                    "origin_denied",
                    "Origin %s is not in the agent's allowlist (start it with --allow-origin %s)"
                    % (origin or "(none)", origin or "<origin>"),
                )
            return origin

        def _handle(self, route: Callable[[], tuple[int, dict | None]]) -> None:
            started = time.monotonic()
            origin = self._origin()
            status = 500
            try:
                self._guard()
                status, payload = route()
                self._send(status, payload, origin)
            except AgentError as error:
                status = error.status
                self._send(status, error.body(), origin)
            except Exception as error:  # never let a traceback leak the request
                status = 500
                self._send(status, AgentError("device_error", "%s: %s" % (type(error).__name__, error)).body(), origin)
            finally:
                log(
                    "%s %s origin=%s -> %d (%.0f ms)"
                    % (self.command, self.path, origin or "-", status, (time.monotonic() - started) * 1000)
                )

        def _read_body(self) -> Any:
            declared = self.headers.get("Content-Length") or "0"
            if not (declared.isascii() and declared.isdigit()):
                raise AgentError("bad_request", "The Content-Length is not a whole number")
            length = int(declared) if len(declared) <= 18 else MAX_BODY + 1
            if length > MAX_BODY:
                raise AgentError("too_large", "The request body is over %d bytes" % MAX_BODY)
            raw = self.rfile.read(length) if length else b""
            try:
                return json.loads(raw.decode("utf-8")) if raw else None
            except Exception:
                raise AgentError("bad_request", "The body is not JSON")

        def _not_found(self, path: str) -> tuple[int, dict | None]:
            raise AgentError("not_found", "No such route: %s" % path)

        # -- routes --

        def do_OPTIONS(self) -> None:
            self._handle(lambda: (204, None))

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/health":
                self._handle(lambda: (200, agent.health()))
            elif path == "/certificates":
                self._handle(lambda: (200, agent.certificates()))
            else:
                self._handle(lambda: self._not_found(path))

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            if path == "/sign":
                self._handle(lambda: (200, agent.sign(self._read_body(), self._origin() or "")))
            else:
                self._handle(lambda: self._not_found(path))

    server = ThreadingHTTPServer(("127.0.0.1", config.port), Handler)
    server.daemon_threads = True
    return server


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog=AGENT_NAME,
        description="Signs Datum PDFs with the certificate on a YubiKey's PIV applet, or with a certificate file on this computer, for a page on this computer.",
    )
    parser.add_argument(
        "--port", type=int, default=DEFAULT_PORT, help="TCP port on 127.0.0.1 (default %d)" % DEFAULT_PORT
    )
    parser.add_argument(
        "--allow-origin",
        action="append",
        default=None,
        type=parse_allowed_origin,
        metavar="ORIGIN",
        help="a web origin, http(s)://host[:port] with no path, that may use the agent; repeat for several (required, unless --dev)",
    )
    parser.add_argument(
        "--dev",
        action="store_true",
        help="also allow the Vite dev origins (%s), for working on a page here" % ", ".join(DEV_ORIGINS),
    )
    parser.add_argument(
        "--slot",
        default=None,
        help="the slot a request without one signs with (default 9c, Digital Signature; %s when a certificate file is given)"
        % FILE_SLOT,
    )
    parser.add_argument(
        "--serial", type=int, default=None, help="use the YubiKey with this serial number when several are plugged in"
    )
    parser.add_argument(
        "--chain", default=None, metavar="PEM", help="issuer certificates to send with the leaf (PEM file, any number)"
    )
    parser.add_argument(
        "--p12",
        default=None,
        metavar="FILE",
        help="a PKCS#12 certificate file (.p12 / .pfx) on this computer to sign with, beside or instead of a YubiKey",
    )
    parser.add_argument(
        "--key", default=None, metavar="PEM", help="a PEM private key on this computer to sign with (with --cert)"
    )
    parser.add_argument(
        "--cert",
        default=None,
        metavar="PEM",
        help="the PEM certificate of --key, the leaf first and any issuers after it",
    )
    parser.add_argument(
        "--allow-no-origin", action="store_true", help="answer requests without an Origin header too (curl, scripts)"
    )
    parser.add_argument(
        "--terminal-pin",
        action="store_true",
        help="ask for the PIN or passphrase in this terminal instead of a native dialog",
    )
    parser.add_argument(
        "--verbose",
        "-v",
        action="store_true",
        help="log every request to stderr (never the PIN, the passphrase or the bytes)",
    )
    args = parser.parse_args(argv)

    def log(line: str) -> None:
        if args.verbose:
            print("[%s] %s" % (AGENT_NAME, line), file=sys.stderr, flush=True)

    if args.p12 and args.key:
        parser.error("--p12 and --key are two ways to give one certificate file; use one of them")
    if bool(args.key) != bool(args.cert):
        parser.error("--key and --cert go together")
    if not args.allow_origin and not args.dev:
        parser.error(
            "name the page that may use the agent with --allow-origin ORIGIN (repeat it for several), or use --dev for the Vite dev origins"
        )
    has_file = bool(args.p12 or args.key)
    slot = (args.slot or (FILE_SLOT if has_file else DEFAULT_SLOT)).lower()
    config = Config(
        port=args.port,
        origins=[*(args.allow_origin or []), *(DEV_ORIGINS if args.dev else [])],
        slot=slot,
        allow_no_origin=args.allow_no_origin,
        verbose=args.verbose,
    )
    if config.slot not in SLOT_NAMES:
        parser.error("--slot must be a PIV slot such as 9c, or %s" % FILE_SLOT)
    prompter = NativePrompter(terminal_only=args.terminal_pin, log=log)
    try:
        chain = load_chain(args.chain)
    except ImportError as error:
        print(
            "%s: %s\nInstall PyCA cryptography first: pip install cryptography" % (AGENT_NAME, error),
            file=sys.stderr,
        )
        return 2
    except (ValueError, OSError) as error:
        print("%s: --chain: %s" % (AGENT_NAME, error), file=sys.stderr)
        return 2
    backends: list[Any] = []
    try:
        backends.append(YubiKeyBackend(serial=args.serial, chain=chain, log=log))
    except ImportError as error:
        if not has_file:
            print(
                "%s: %s\nInstall Yubico's package first: pip install yubikey-manager" % (AGENT_NAME, error),
                file=sys.stderr,
            )
            return 2
        log("no YubiKey support (%s); serving the certificate file only" % error)
    if has_file:
        try:
            backends.append(
                FileBackend(p12=args.p12, key=args.key, cert=args.cert, chain=chain, prompter=prompter, log=log)
            )
        except ImportError as error:
            print(
                "%s: %s\nInstall PyCA cryptography first: pip install cryptography" % (AGENT_NAME, error),
                file=sys.stderr,
            )
            return 2
        except (AgentError, ValueError, OSError) as error:
            print("%s: %s" % (AGENT_NAME, getattr(error, "message", None) or error), file=sys.stderr)
            return 2
    backend: Backend = backends[0] if len(backends) == 1 else CompositeBackend(backends, log)
    server = build_server(config, backend, prompter, log)
    served = ", ".join(
        ["YubiKey PIV"] * (1 if isinstance(backends[0], YubiKeyBackend) else 0)
        + ["file %s" % os.path.basename(args.p12 or args.key)] * (1 if has_file else 0)
    )
    print(
        "%s %s listening on http://127.0.0.1:%d for %s (%s; default slot %s)"
        % (AGENT_NAME, AGENT_VERSION, server.server_address[1], ", ".join(config.origins), served, config.slot),
        file=sys.stderr,
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
