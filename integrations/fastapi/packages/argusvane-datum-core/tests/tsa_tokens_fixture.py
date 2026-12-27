"""Writes `integrations/shared/fixtures/timestamp-tokens.json`: timestamp tokens and the problem every host must name.

    uv run --directory integrations/fastapi python packages/argusvane-datum-core/tests/tsa_tokens_fixture.py

- `cases`: whole tokens assembled here byte by byte, signed by throwaway keys, one per rule. Each problem is written by
  hand in `CASES`.
- `flips`: sound tokens with, for every byte, the problem of the token with each one of its eight bits flipped (the
  lowest bit first), as this package's reader names it when the file is written. The letters are in `letters`.

Every host's tests read the file, so two readers that judge a token differently cannot both pass. The keys are new on
every run: rewrite the file only when a rule changes.
"""

import base64
import hashlib
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from cryptography.x509.oid import NameOID
from tsa_der import (
    OID_CONTENT_TYPE,
    OID_ECDSA_SHA256,
    OID_ESS_CERT_ID_V2,
    OID_MESSAGE_DIGEST,
    OID_RSA_SHA256,
    OID_SIGNED_DATA,
    OID_SIGNING_TIME,
    OID_TST_INFO,
    SHA1,
    SHA256,
    SHA384,
    der_int,
    der_oid,
    parse,
    seq,
    tlv,
)

from datum_core.testing.tsa_pki import PrivateKey, make_leaf, make_root, unique_identifier
from datum_core.timestamp import TimestampToken

FIXTURE: Final = Path(__file__).resolve().parents[4] / "shared" / "fixtures" / "timestamp-tokens.json"
LETTERS: Final = {
    ".": None,
    "u": "unreadable",
    "i": "imprint",
    "s": "signature",
    "b": "binding",
    "t": "time",
}
"""The letters of `flips`; `.` is a token that holds."""

DATA: Final = b"a signature value"
NULL: Final = b"\x05\x00"
RSA_ENCRYPTION: Final = "1.2.840.113549.1.1.1"
RSA_PSS: Final = "1.2.840.113549.1.1.10"
ECDSA_SHA1: Final = "1.2.840.10045.4.1"
ECDSA_SHA384: Final = "1.2.840.10045.4.3.3"
EC_PUBLIC_KEY: Final = "1.2.840.10045.2.1"
UNKNOWN: Final = "1.2.840.10045.4.3.127"
"""An algorithm nobody has assigned, one arc away from ecdsa-with-SHA256."""

EC_ROOT_KEY: Final = ec.generate_private_key(ec.SECP256R1())
EC_ROOT: Final = make_root("Test root", EC_ROOT_KEY)
EC_KEY: Final = ec.generate_private_key(ec.SECP256R1())
RSA_KEY: Final = rsa.generate_private_key(65537, 2048)


def der_of(certificate: x509.Certificate) -> bytes:
    return certificate.public_bytes(serialization.Encoding.DER)


def leaf(name: str, key: PrivateKey, **options: Any) -> bytes:
    return der_of(make_leaf(name, key, EC_ROOT, EC_ROOT_KEY, **options))


EC_LEAF: Final = leaf("Test EC TSA", EC_KEY, serial=0x1234)
EC_TWIN: Final = leaf("Test EC twin", EC_KEY, serial=0x1234)
"""The same key, issuer and serial as `EC_LEAF`, another subject: found as the signer, not the one ESSCertID names."""
EC_OTHER: Final = leaf("Test EC other", EC_KEY, serial=0x4321)
"""The same key under another serial: the SignerInfo does not name it."""
RSA_LEAF: Final = leaf("Test RSA TSA", RSA_KEY, serial=0x5678)
SHORT_LEAF: Final = leaf(
    "Test EC short",
    EC_KEY,
    serial=0x9ABC,
    not_before=datetime(2026, 6, 1, tzinfo=UTC),
    not_after=datetime(2026, 10, 20, 12, tzinfo=UTC),
)
"""Valid until the second every token here tells."""
NO_NAME: Final = x509.Name([])
MAILBOX: Final = (x509.RFC822Name("tsa@example.org"),)
NAMELESS_LEAF: Final = leaf("", EC_KEY, serial=0x2345, subject=NO_NAME, alternative_names=MAILBOX)
"""No subject: a critical subjectAltName names it (RFC 5280 section 4.1.2.6)."""
UNNAMED_LEAF: Final = leaf("", EC_KEY, serial=0x3456, subject=NO_NAME)
"""No subject, and nothing that names it."""
BITS_LEAF: Final = leaf(
    "",
    EC_KEY,
    serial=0x4567,
    subject=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test bits"), unique_identifier(b"\x00\x12")]),
)
"""A subject with an x500UniqueIdentifier, whose type is BIT STRING."""


def attribute(oid: str, *values: bytes) -> bytes:
    return seq(der_oid(oid), tlv(0x31, b"".join(values)))


def names_of(certificate: bytes) -> bytes:
    """Return the certificate's IssuerAndSerialNumber."""
    tbs = parse(certificate).children[0]
    return seq(tbs.children[3].raw, tbs.children[1].raw)


def key_identifier(certificate: bytes) -> bytes:
    read = x509.load_der_x509_certificate(certificate)
    return read.extensions.get_extension_for_class(x509.SubjectKeyIdentifier).value.digest


def token(
    *,
    certificate: bytes = EC_LEAF,
    key: PrivateKey = EC_KEY,
    algorithm: str = OID_ECDSA_SHA256,
    parameters: bytes = b"",
    signed_with: hashes.HashAlgorithm | None = None,
    digest: str = SHA256,
    time: bytes = b"20261020120000Z",
    imprint: bytes | None = None,
    imprint_algorithm: str = SHA256,
    sid: bytes | None = None,
    carried: tuple[bytes, ...] | None = None,
    ess: bytes | None = None,
    extra: tuple[bytes, ...] = (),
    signers: int = 1,
    unsigned_attributes: bool = False,
    broken: bool = False,
) -> bytes:
    """Assemble a token; the defaults are a sound one over `DATA`, and each argument changes one part before signing."""
    covered = hashlib.sha256(DATA).digest() if imprint is None else imprint
    tst = seq(
        der_int(1),
        der_oid("1.3.6.1.4.1.99999.1"),
        seq(seq(der_oid(imprint_algorithm), NULL), tlv(0x04, covered)),
        der_int(7),
        tlv(0x18, time),
    )
    named = seq(seq(seq(tlv(0x04, hashlib.sha256(certificate).digest())))) if ess is None else ess
    message_digest = hashlib.new({SHA256: "sha256", SHA384: "sha384", SHA1: "sha1"}[digest], tst).digest()
    attributes = [
        attribute(OID_CONTENT_TYPE, der_oid(OID_TST_INFO)),
        attribute(OID_MESSAGE_DIGEST, tlv(0x04, message_digest)),
        *([attribute(OID_ESS_CERT_ID_V2, named)] if named else []),
        *extra,
    ]
    content = b"".join(sorted(attributes))
    signed = tlv(0x31, content)
    used = signed_with or hashes.SHA256()
    if isinstance(key, rsa.RSAPrivateKey):
        signature = key.sign(signed, padding.PKCS1v15(), used)
    else:
        signature = key.sign(signed, ec.ECDSA(used))
    if broken:
        signature = signature[:-1] + bytes([signature[-1] ^ 1])
    signer = seq(
        der_int(1 if sid is None else 3),
        names_of(certificate) if sid is None else sid,
        seq(der_oid(digest)),
        b"" if unsigned_attributes else tlv(0xA0, content),
        seq(der_oid(algorithm), parameters),
        tlv(0x04, signature),
    )
    certificates = (certificate,) if carried is None else carried
    signed_data = seq(
        der_int(3),
        tlv(0x31, seq(der_oid(digest))),
        seq(der_oid(OID_TST_INFO), tlv(0xA0, tlv(0x04, tst))),
        tlv(0xA0, b"".join(certificates)) if certificates else b"",
        tlv(0x31, signer * signers),
    )
    return seq(der_oid(OID_SIGNED_DATA), tlv(0xA0, signed_data))


def spoiled(certificate: bytes) -> bytes:
    """Return `certificate` with its first signature algorithm an unknown one: the two it states no longer agree."""
    return certificate.replace(der_oid(ECDSA_SHA384), der_oid(UNKNOWN), 1)  # what `make_leaf` signs with


def common_name_of_bits(certificate: bytes) -> bytes:
    """Return `certificate` with its unique identifier's type a common name's: bits under a type that has text."""
    return certificate.replace(der_oid("2.5.4.45"), der_oid("2.5.4.3"), 1)


OTHER_IMPRINT: Final = hashlib.sha256(b"another value").digest()
LATE: Final = b"20261020120001Z"
"""One second after `SHORT_LEAF` ends."""

type Case = tuple[str, str | None, Callable[[], bytes], tuple[bytes, ...]]
CASES: Final[tuple[Case, ...]] = (
    # what holds
    ("an ECDSA token", None, token, ()),
    ("ECDSA with NULL parameters", None, lambda: token(parameters=NULL), ()),
    (
        "ecdsa-with-SHA384 over a SHA-384 digest",
        None,
        lambda: token(algorithm=ECDSA_SHA384, digest=SHA384, signed_with=hashes.SHA384()),
        (),
    ),
    (
        "sha256WithRSAEncryption",
        None,
        lambda: token(certificate=RSA_LEAF, key=RSA_KEY, algorithm=OID_RSA_SHA256, parameters=NULL),
        (),
    ),
    (
        "rsaEncryption, which leaves the digest to the SignerInfo",
        None,
        lambda: token(certificate=RSA_LEAF, key=RSA_KEY, algorithm=RSA_ENCRYPTION, parameters=NULL),
        (),
    ),
    ("a signer named by its key identifier", None, lambda: token(sid=tlv(0x80, key_identifier(EC_LEAF))), ()),
    ("a signer only the host knows", None, lambda: token(carried=()), (EC_LEAF,)),
    ("a time on the last second of the certificate", None, lambda: token(certificate=SHORT_LEAF), ()),
    ("a signer without a subject, named by its subjectAltName", None, lambda: token(certificate=NAMELESS_LEAF), ()),
    ("a signer with a unique identifier of bits", None, lambda: token(certificate=BITS_LEAF), ()),
    # unreadable
    ("a signer without a subject, that nothing names", "unreadable", lambda: token(certificate=UNNAMED_LEAF), ()),
    (
        "a signer whose common name is bits",
        "unreadable",
        lambda: token(certificate=common_name_of_bits(BITS_LEAF)),
        (),
    ),
    ("bytes after the token", "unreadable", lambda: token() + b"\x00", ()),
    ("two signers", "unreadable", lambda: token(signers=2), ()),
    ("no signer", "unreadable", lambda: token(signers=0), ()),
    ("no signed attributes", "unreadable", lambda: token(unsigned_attributes=True), ()),
    (
        "a signed attribute twice",
        "unreadable",
        lambda: token(extra=(attribute(OID_CONTENT_TYPE, der_oid(OID_TST_INFO)),)),
        (),
    ),
    (
        "a signing time that does not read",
        "unreadable",
        lambda: token(extra=(attribute(OID_SIGNING_TIME, tlv(0x17, b"261320120000Z")),)),
        (),
    ),
    ("a time on a day the calendar does not have", "unreadable", lambda: token(time=b"20260230120000Z"), ()),
    ("a time with an offset", "unreadable", lambda: token(time=b"20261020120000+0000"), ()),
    (
        "a carried certificate that does not read, beside the signer's",
        "unreadable",
        lambda: token(carried=(EC_LEAF, spoiled(RSA_LEAF))),
        (),
    ),
    (
        "a carried certificate that does not read and another value",
        "unreadable",
        lambda: token(carried=(spoiled(EC_LEAF),), imprint=OTHER_IMPRINT),
        (),
    ),
    # imprint
    ("another value", "imprint", lambda: token(imprint=OTHER_IMPRINT), ()),
    ("another value and a broken signature", "imprint", lambda: token(imprint=OTHER_IMPRINT, broken=True), ()),
    (
        "a SHA-1 imprint",
        "imprint",
        lambda: token(imprint=hashlib.sha1(DATA, usedforsecurity=False).digest(), imprint_algorithm=SHA1),
        (),
    ),
    ("an imprint by an unknown digest", "imprint", lambda: token(imprint_algorithm="2.16.840.1.101.3.4.2.127"), ()),
    # signature
    ("a broken signature", "signature", lambda: token(broken=True), ()),
    ("an unknown signature algorithm", "signature", lambda: token(algorithm=UNKNOWN), ()),
    ("the key's own algorithm for a signature algorithm", "signature", lambda: token(algorithm=EC_PUBLIC_KEY), ()),
    ("ecdsa-with-SHA1", "signature", lambda: token(algorithm=ECDSA_SHA1, signed_with=hashes.SHA1()), ()),  # noqa: S303
    (
        "SHA-1 throughout",
        "signature",
        lambda: token(algorithm=ECDSA_SHA1, digest=SHA1, signed_with=hashes.SHA1()),  # noqa: S303
        (),
    ),
    ("an RSA algorithm for an EC key", "signature", lambda: token(algorithm=OID_RSA_SHA256, parameters=NULL), ()),
    (
        "an ECDSA algorithm for an RSA key",
        "signature",
        lambda: token(certificate=RSA_LEAF, key=RSA_KEY, algorithm=OID_ECDSA_SHA256),
        (),
    ),
    (
        "RSASSA-PSS",
        "signature",
        lambda: token(certificate=RSA_LEAF, key=RSA_KEY, algorithm=RSA_PSS, parameters=seq()),
        (),
    ),
    (
        "ecdsa-with-SHA384 over a SHA-256 digest",
        "signature",
        lambda: token(algorithm=ECDSA_SHA384, signed_with=hashes.SHA384()),
        (),
    ),
    ("ECDSA with parameters", "signature", lambda: token(parameters=der_int(1)), ()),
    ("a signer nobody has the certificate of", "signature", lambda: token(carried=()), ()),
    (
        "the signer's key under a serial the token does not name",
        "signature",
        lambda: token(carried=(EC_OTHER,)),
        (EC_OTHER,),
    ),
    (
        "a key identifier no certificate has",
        "signature",
        lambda: token(sid=tlv(0x80, bytes(20))),
        (EC_LEAF,),
    ),
    (
        "a broken signature by a certificate the token does not name, out of its time",
        "signature",
        lambda: token(broken=True, ess=b"", time=b"20250101000000Z"),
        (),
    ),
    # binding
    ("no signing certificate named", "binding", lambda: token(ess=b""), ()),
    ("another certificate of the same name and serial", "binding", lambda: token(carried=()), (EC_TWIN,)),
    (
        "another certificate named, out of its time",
        "binding",
        lambda: token(certificate=SHORT_LEAF, ess=seq(seq(seq(tlv(0x04, bytes(32))))), time=LATE),
        (),
    ),
    # time
    ("a time one second after the certificate", "time", lambda: token(certificate=SHORT_LEAF, time=LATE), ()),
    (
        "a time a tenth of a second after the certificate",
        "time",
        lambda: token(certificate=SHORT_LEAF, time=b"20261020120000.1Z"),
        (),
    ),
    ("a time before the certificate", "time", lambda: token(time=b"20251231235959Z"), ()),
)


def problem_of(der: bytes, known: tuple[bytes, ...] = ()) -> str | None:
    """Return the first problem of `der` over `DATA`, or None: the word a verify report carries."""
    try:
        read = TimestampToken.parse(der)
    except ValueError:
        return "unreadable"
    return next(iter(read.verify_over(DATA, known)), None)


def flipped(der: bytes) -> str:
    """Return the letter of every one-bit change of `der`, byte by byte and the lowest bit first."""
    letter_of = {problem: letter for letter, problem in LETTERS.items()}
    letters: list[str] = []
    for index in range(len(der)):
        for bit in range(8):
            changed = bytearray(der)
            changed[index] ^= 1 << bit
            letters.append(letter_of[problem_of(bytes(changed))])
    return "".join(letters)


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def fixture() -> dict[str, Any]:
    cases = [
        {"name": name, "problem": problem, "token": b64(make()), "known": [b64(item) for item in known]}
        for name, problem, make, known in CASES
    ]
    rsa_token = token(certificate=RSA_LEAF, key=RSA_KEY, algorithm=RSA_ENCRYPTION, parameters=NULL)
    flips = [
        {"name": name, "token": b64(der), "problems": flipped(der)}
        for name, der in (
            ("an ECDSA token", token()),
            ("an RSA token", rsa_token),
            ("a token of a signer without a subject", token(certificate=NAMELESS_LEAF)),
            ("a token of a signer with a unique identifier of bits", token(certificate=BITS_LEAF)),
        )
    ]
    return {"data": b64(DATA), "letters": LETTERS, "cases": cases, "flips": flips}


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(fixture(), indent=2) + "\n", encoding="utf-8")
    print(f"timestamp-tokens: wrote {FIXTURE.name} ({len(CASES)} cases)")  # noqa: T201 - a command's answer
