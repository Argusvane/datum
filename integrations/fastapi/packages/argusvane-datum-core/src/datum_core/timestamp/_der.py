"""The one module that touches asn1crypto: the readers, the rejection, the build-once parts and the read-back check.

Requests and replies are read with asn1crypto (`tsp`, `cms`, `core`). A token and a certificate are read element by
element here, by the rules the Java library's reader has too, so both hosts refuse the same ones for the same reason;
signatures are checked with `cryptography`. The rest of `datum_core.timestamp` sees plain records and bytes from here,
never an asn1crypto object.

Cost rule: asn1crypto 1.5.1 treats a header whose last byte is 0x80 as indefinite and re-encodes the whole
element on `dump()`, so an element whose content is exactly 128 octets (`81 80`) costs 30 to 100 times more to dump. So:

- the parts that do not change between tokens (the algorithm identifiers, the ESS attribute naming the certificate,
  the algorithm-protection attribute, the signer identifier, the certificate set, the TSA name) are built ONCE, when the
  authority is made, and kept as bytes (`FixedParts`);
- the variable outer shapes (TSTInfo, the signed-attribute SET, SignerInfo, SignedData, ContentInfo, the reply) are
  written as raw DER by the TLV helpers below around those bytes, so no asn1crypto `dump()` runs while issuing;
- a reader never calls `dump()` on a parsed element: an element's own encoding is sliced from its parent's content
  octets (`split_tlvs`).

The sites that can reach 128 octets with a real certificate are ESSCertIDv2, the ESS attribute and the TSA name; the
TSTInfo itself would need a name far longer than any real one before its content is exactly 128 octets (a TSTInfo with
a policy, an imprint, a serial, a time and a TSA name of a few attributes is already longer), so it is not a practical
site; the signed-attribute SET (five attributes) and a certificate (over 200 octets) never are.

`TimeStampRespOpt` exists because stock `tsp.TimeStampResp` makes the token mandatory (asn1crypto issue #286) and
cannot load a rejection; every reply, granted or rejected, is read and every rejection built through it.

OID cost and structural DER: asn1crypto works out an OBJECT IDENTIFIER's dotted form in time
quadratic in its length (a 256,000-octet policy OID took 12.8 s), and it reads BER lengths. So `read_token`,
`read_reply` and `read_certificate` first run one raw, iterative pre-walk over the bytes (and over the TSTInfo inside
the token's eContent) that refuses, before asn1crypto sees anything:

- an OBJECT IDENTIFIER (universal 6, RELATIVE-OID 13, or a GeneralName `registeredID` `[8]`) of more than 64 content
  octets;
- an indefinite length, and a length not in its shortest form (`81 xx` under 128, a leading zero octet);
- nesting deeper than 64 constructed elements, an element running past its parent, and bytes after the element.

What stays accepted is content-level leniency the
readers already take and DER would not: a non-minimal INTEGER (a request's nonce `02 03 00 00 05`, read by value), a
BOOLEAN other than `FF` (a certificate's `critical` written `01`, as the test PKI's BER leaf has it), and a DEFAULT
value written out (an ESSCertIDv2 naming SHA-256). The pre-walk also takes a constructed form of a primitive type: it
descends into any element whose constructed bit is set, whatever its universal type, and measures the OID cap on
primitive OBJECT IDENTIFIERs only, so a constructed OBJECT IDENTIFIER (`26 ..`) is walked as nested elements and is
not capped; what the typed readers that follow make of it is theirs to refuse. The request reader keeps its own bounds
(`read_request`).

Every reader raises its `ValueError` after its `except` block, so no asn1crypto exception (whose words can quote the
input's structure) stays reachable through `__context__`.
"""

import hashlib
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final, Literal

from asn1crypto import algos as _algos  # type: ignore[import-untyped, unused-ignore]  # pyright: ignore[reportMissingTypeStubs]
from asn1crypto import cms as _cms  # type: ignore[import-untyped, unused-ignore]  # pyright: ignore[reportMissingTypeStubs]
from asn1crypto import core as _core  # type: ignore[import-untyped, unused-ignore]  # pyright: ignore[reportMissingTypeStubs]
from asn1crypto import tsp as _tsp  # type: ignore[import-untyped, unused-ignore]  # pyright: ignore[reportMissingTypeStubs]
from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from cryptography.hazmat.primitives.asymmetric.types import PublicKeyTypes

__all__ = [
    "DIGESTS",
    "KEY_ALGORITHMS",
    "OID_SHA256",
    "OID_SHA384",
    "OID_SHA512",
    "OID_TST_INFO",
    "CertificateFields",
    "EssId",
    "FixedParts",
    "ReplyFields",
    "RequestFields",
    "TimeStampRespOpt",
    "TokenFields",
    "check_issued",
    "fixed_parts",
    "generalized_time",
    "granted_reply",
    "integer",
    "message_imprint",
    "name_texts",
    "oid",
    "public_key_of",
    "read_certificate",
    "read_reply",
    "read_request",
    "read_token",
    "rejection",
    "require_der",
    "signed_attributes",
    "split_tlvs",
    "tlv",
    "tst_info",
    "verify_signature",
]

# asn1crypto ships no type information: the modules are used as `Any` here, and only here.
algos: Any = _algos
cms: Any = _cms
core: Any = _core
tsp: Any = _tsp

OID_SIGNED_DATA: Final = "1.2.840.113549.1.7.2"
OID_TST_INFO: Final = "1.2.840.113549.1.9.16.1.4"
OID_CONTENT_TYPE: Final = "1.2.840.113549.1.9.3"
OID_MESSAGE_DIGEST: Final = "1.2.840.113549.1.9.4"
OID_SIGNING_TIME: Final = "1.2.840.113549.1.9.5"
OID_SIGNING_CERTIFICATE: Final = "1.2.840.113549.1.9.16.2.12"
OID_SIGNING_CERTIFICATE_V2: Final = "1.2.840.113549.1.9.16.2.47"
OID_ALGORITHM_PROTECTION: Final = "1.2.840.113549.1.9.52"
OID_SHA1: Final = "1.3.14.3.2.26"
OID_SHA256: Final = "2.16.840.1.101.3.4.2.1"
OID_SHA384: Final = "2.16.840.1.101.3.4.2.2"
OID_SHA512: Final = "2.16.840.1.101.3.4.2.3"
OID_RSA: Final = "1.2.840.113549.1.1.1"
OID_EC: Final = "1.2.840.10045.2.1"
OID_DIFFIE_HELLMAN: Final = "1.2.840.113549.1.3.1"
OID_RSA_SHA256: Final = "1.2.840.113549.1.1.11"
OID_RSA_SHA384: Final = "1.2.840.113549.1.1.12"
OID_RSA_SHA512: Final = "1.2.840.113549.1.1.13"
OID_ECDSA_SHA256: Final = "1.2.840.10045.4.3.2"
OID_ECDSA_SHA384: Final = "1.2.840.10045.4.3.3"
OID_ECDSA_SHA512: Final = "1.2.840.10045.4.3.4"

DIGESTS: Final[dict[str, str]] = {OID_SHA256: "sha256", OID_SHA384: "sha384", OID_SHA512: "sha512", OID_SHA1: "sha1"}
"""Digest OIDs a token may name, by hashlib name (SHA-1 only for reading an old ESSCertID)."""

KEY_ALGORITHMS: Final = frozenset({OID_RSA, OID_EC})
"""The keys a token's signature is checked under: RSA (not a key for RSASSA-PSS alone) and elliptic curves."""

_RSA_SIGNATURES: Final[dict[str, str | None]] = {
    OID_RSA: None,  # the digest is the SignerInfo's digestAlgorithm
    OID_RSA_SHA256: "sha256",
    OID_RSA_SHA384: "sha384",
    OID_RSA_SHA512: "sha512",
}
_ECDSA_SIGNATURES: Final[dict[str, str]] = {
    OID_ECDSA_SHA256: "sha256",
    OID_ECDSA_SHA384: "sha384",
    OID_ECDSA_SHA512: "sha512",
}
_HASHES: Final[dict[str, type[hashes.HashAlgorithm]]] = {
    "sha256": hashes.SHA256,
    "sha384": hashes.SHA384,
    "sha512": hashes.SHA512,
}

_CURVES: Final = (ec.SECP256R1, ec.SECP384R1, ec.SECP521R1)

_BOOLEAN: Final = 0x01
_INTEGER: Final = 0x02
_BIT_STRING: Final = 0x03
_OCTET_STRING: Final = 0x04
_OID: Final = 0x06
_UTC_TIME: Final = 0x17
_GENERALIZED_TIME: Final = 0x18
_SEQUENCE: Final = 0x30
_SET: Final = 0x31
_NULL: Final = b"\x05\x00"
_POINTS: Final[Mapping[str, int]] = {
    "1.2.840.10045.3.1.7": 65,
    "1.3.132.0.33": 57,
    "1.3.132.0.34": 97,
    "1.3.132.0.35": 133,
    "1.3.132.0.10": 65,
    "1.3.36.3.3.2.8.1.1.7": 65,
    "1.3.36.3.3.2.8.1.1.11": 97,
    "1.3.36.3.3.2.8.1.1.13": 129,
}
"""The curves a key is read on, each with the length of a point written `04`, x, y."""
_DIRECTORY_NAME: Final = 0xA4
"""A GeneralName's `directoryName`."""
_TEXTS: Final[Mapping[int, str]] = {
    0x0C: "utf-8",
    0x12: "ascii",
    0x13: "ascii",
    0x14: "latin-1",  # a TeletexString: whatever its octets are
    0x16: "ascii",
    0x1A: "ascii",
    0x1C: "utf-32-be",
    0x1E: "utf-16-be",
}
"""The string types a name part has, with the encoding its octets must hold."""
_OID_UNIQUE_IDENTIFIER: Final = "2.5.4.45"
"""x500UniqueIdentifier, the one name part that is a BIT STRING (X.520)."""
_TIMES: Final[Mapping[int, re.Pattern[bytes]]] = {
    _UTC_TIME: re.compile(rb"(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z"),
    _GENERALIZED_TIME: re.compile(rb"(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z"),
}
_GEN_TIME: Final = re.compile(rb"(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:\.(\d+))?Z")

_SHORT_FORM: Final = 0x80
_OID_CONTENT_CAP: Final = 64
"""Content octets of an OBJECT IDENTIFIER Datum reads; a 64-character dotted OID needs far fewer."""
_OID_TAGS: Final = frozenset({0x06, 0x0D, 0x88})
"""OBJECT IDENTIFIER, RELATIVE-OID and a GeneralName's `registeredID` (`[8] IMPLICIT OBJECT IDENTIFIER`)."""
_ARC_OCTETS_CAP: Final = 20
"""Octets of one arc: 140 bits, room for a 2.25 UUID arc."""
_DEPTH_CAP: Final = 64
"""Constructed elements nested inside each other; a token carrying certificates needs about 20."""
_LENGTH_OCTETS_CAP: Final = 4
"""Octets of a long-form length (up to 4 GiB; every input is far smaller)."""
_TAG_OCTETS_CAP: Final = 4
"""Octets of a high tag number."""
_HIGH_TAG: Final = 0x1F
"""The low five bits of an identifier octet that say a high tag number follows."""
_OID_SKI: Final = "2.5.29.14"
_OID_KEY_USAGE: Final = "2.5.29.15"
_OID_SUBJECT_ALT_NAME: Final = "2.5.29.17"
_OID_BASIC_CONSTRAINTS: Final = "2.5.29.19"
_OID_NAME_CONSTRAINTS: Final = "2.5.29.30"
_OID_INHIBIT_ANY_POLICY: Final = "2.5.29.54"
_GENERAL_NAMES: Final = frozenset({0xA0, 0x81, 0x82, 0xA3, 0xA4, 0xA5, 0x86, 0x87, 0x88})
"""The tags of a GeneralName."""
_IP_ADDRESSES: Final = frozenset({4, 8, 16, 32})
"""The octets of an address, and of one with its mask."""
_CRL_EXTENSIONS: Final = frozenset({"2.5.29.20", "2.5.29.21", "2.5.29.24", "2.5.29.27", "2.5.29.28", "2.5.29.29"})
"""The extensions of a revocation list, which no certificate has."""
_LIST_EXTENSIONS: Final[Mapping[str, Literal["general name", "choice", "sequence", "policy", "mapping", "oid"]]] = {
    _OID_SUBJECT_ALT_NAME: "general name",  # the subject's and the issuer's other names
    "2.5.29.18": "general name",
    "2.5.29.31": "sequence",  # where revocation lists are
    "2.5.29.46": "sequence",
    "2.5.29.32": "policy",  # the policies, their mappings and constraints
    "2.5.29.33": "mapping",
    "2.5.29.36": "choice",
    "2.5.29.37": "oid",  # the extended key usage
}
"""The extensions that are a list, with what each element of it has to be."""
_READ_EXTENSIONS: Final = frozenset(
    {
        _OID_SKI,
        _OID_KEY_USAGE,
        _OID_BASIC_CONSTRAINTS,
        _OID_NAME_CONSTRAINTS,
        _OID_INHIBIT_ANY_POLICY,
        *_LIST_EXTENSIONS,
    }
)
"""The extensions whose value a certificate's reader reads; any other is carried as it is."""

_FAIL_INFO_NAMES: Final[dict[int, str]] = {
    0: "bad_alg",
    2: "bad_request",
    5: "bad_data_format",
    14: "time_not_available",
    15: "unaccepted_policy",
    16: "unaccepted_extensions",
    25: "system_failure",
}
"""asn1crypto's names of the PKIFailureInfo bits Datum answers with (bit 16 is plural there)."""


class TimeStampRespOpt(core.Sequence):  # type: ignore[misc]  # pyright: ignore[reportUntypedBaseClass]
    """A `TimeStampResp` whose token is optional, so a rejection loads and builds (RFC 3161 section 2.4.2)."""

    _fields = [  # noqa: RUF012 - asn1crypto's own class attribute
        ("status", tsp.PKIStatusInfo),
        ("time_stamp_token", cms.ContentInfo, {"optional": True}),
    ]


# -- the writer --------------------------------------------------------------------------------------------------------


def tlv(tag: int, content: bytes) -> bytes:
    """Return one DER TLV: `tag`, the definite length in its shortest form, `content`."""
    size = len(content)
    if size < _SHORT_FORM:
        return bytes((tag, size)) + content
    length = size.to_bytes((size.bit_length() + 7) // 8, "big")
    return bytes((tag, 0x80 | len(length))) + length + content


def integer(value: int) -> bytes:
    """Return a non-negative INTEGER in its minimal form (a nonce read as `00 00 05` is written `02 01 05`).

    Every INTEGER Datum writes (versions, serials, nonces, accuracy) is non-negative; a negative one is a `ValueError`
    (the length rule below would write -128 as `FF 80`, which is not minimal).
    """
    if value < 0:
        raise ValueError("Datum writes no negative INTEGER")
    return tlv(0x02, value.to_bytes(value.bit_length() // 8 + 1, "big", signed=True))


def oid(dotted: str) -> bytes:
    """Return an OBJECT IDENTIFIER (built by asn1crypto; called for fixed parts only, never per token)."""
    return bytes(core.ObjectIdentifier(dotted).dump())


def _set_of(parts: Iterable[bytes]) -> bytes:
    """Return the content of a DER SET OF: the encodings in ascending order as octet strings (X.690 11.6)."""
    return b"".join(sorted(parts))


def generalized_time(instant: datetime, *, millis: bool) -> bytes:
    """Return a GeneralizedTime in UTC: whole seconds, or with milliseconds (trailing zeros dropped, as DER asks)."""
    utc = instant.astimezone(UTC)
    text = utc.strftime("%Y%m%d%H%M%S")
    if millis:
        fraction = f"{utc.microsecond // 1000:03d}".rstrip("0")
        if fraction:
            text += "." + fraction
    return tlv(0x18, (text + "Z").encode("ascii"))


def _signing_time(instant: datetime) -> bytes:
    """Return the CMS `Time` of `instant`: UTCTime from 1950 to 2049, else GeneralizedTime (RFC 5652 section 11.3)."""
    utc = instant.astimezone(UTC)
    if 1950 <= utc.year <= 2049:  # noqa: PLR2004 - the RFC's own years
        return tlv(0x17, utc.strftime("%y%m%d%H%M%SZ").encode("ascii"))
    return generalized_time(utc, millis=False)


_ALGORITHM_IDS: Final[dict[tuple[str, bool], bytes]] = {}


def _algorithm_id(dotted: str, *, null: bool) -> bytes:
    """Return an AlgorithmIdentifier with NULL or absent parameters (cached: a handful exist)."""
    found = _ALGORITHM_IDS.get((dotted, null))
    if found is None:
        found = tlv(0x30, oid(dotted) + (b"\x05\x00" if null else b""))
        _ALGORITHM_IDS[(dotted, null)] = found
    return found


def message_imprint(algorithm_oid: str, digest: bytes, *, null_parameters: bool) -> bytes:
    """Return a MessageImprint: the hash AlgorithmIdentifier (parameters as the request sent them) and the digest."""
    return tlv(0x30, _algorithm_id(algorithm_oid, null=null_parameters) + tlv(0x04, digest))


def rejection(bit: int, text: str) -> bytes:
    """Return a rejected `TimeStampResp`: PKIStatus 2, one failure bit and `text`, built through TimeStampRespOpt."""
    status = {"status": "rejection", "status_string": [text], "fail_info": {_FAIL_INFO_NAMES[bit]}}
    return bytes(TimeStampRespOpt({"status": status}).dump())


# -- reading -----------------------------------------------------------------------------------------------------------


def _structural_problem(der: bytes) -> str | None:  # noqa: C901, PLR0911, PLR0912, PLR0915 - one pass, one reason each
    """Walk `der` as one DER element without asn1crypto; return what breaks structural DER or the OID cap, or None.

    Iterative (a stack of the open elements' ends), so no nesting reaches Python's recursion limit; linear in the input.
    """
    total = len(der)
    if total == 0:
        return "no element"
    ends = [total]
    at = 0
    top_level = 0
    while ends:
        if at == ends[-1]:
            ends.pop()
            continue
        if len(ends) == 1:
            top_level += 1
            if top_level > 1:
                return "bytes after the element"
        limit = ends[-1]
        if at + 2 > limit:
            return "a truncated element"
        first = der[at]
        at += 1
        tag = first
        if first & _HIGH_TAG == _HIGH_TAG:  # a high tag number: base-128 octets, the first one never 0x80
            count = 0
            while True:
                if at >= limit or count >= _TAG_OCTETS_CAP:
                    return "a tag that is too long"
                octet = der[at]
                if count == 0 and octet == 0x80:  # noqa: PLR2004 - a leading zero group
                    return "a tag number not in its shortest form"
                at += 1
                count += 1
                if not octet & 0x80:
                    break
            tag = -1  # never an OID tag
        if at >= limit:
            return "a truncated element"
        head = der[at]
        at += 1
        if head < _SHORT_FORM:
            size = head
        elif head == _SHORT_FORM:
            return "an indefinite length"
        else:
            count = head & 0x7F
            if count > _LENGTH_OCTETS_CAP or at + count > limit:
                return "a length that is too long"
            octets = der[at : at + count]
            at += count
            if octets[0] == 0:
                return "a length not in its shortest form"
            size = int.from_bytes(octets, "big")
            if size < _SHORT_FORM:
                return "a length not in its shortest form"
        end = at + size
        if end > limit:
            return "an element runs past its parent"
        if first & 0x20:
            if len(ends) > _DEPTH_CAP:
                return "elements nested too deep"
            ends.append(end)
            continue
        if tag in _OID_TAGS and size > _OID_CONTENT_CAP:
            return "an OBJECT IDENTIFIER longer than any Datum reads"
        at = end
    return None


def require_der(der: bytes) -> None:
    """Raise `ValueError` when `der` breaks structural DER or the OID cap: the pre-walk every reader runs first."""
    _require_der(der)


def _require_der(der: bytes) -> None:
    """Raise `ValueError` when `der` breaks structural DER or the OID cap (see the module text)."""
    problem = _structural_problem(der)
    if problem is not None:
        raise ValueError(problem)


def split_tlvs(content: bytes) -> list[bytes]:
    """Split content octets into the exact encodings of their TLVs (definite lengths only; a bad length raises).

    It reads bytes the pre-walk has already passed (or that Datum itself built), never raw input: it checks nothing the
    pre-walk checks (shortest-form lengths, depth, the OID cap), and refuses a tag of more than one octet, which no
    structure read here has.
    """
    found: list[bytes] = []
    at = 0
    while at < len(content):
        if at + 2 > len(content):
            raise ValueError("a truncated element")
        if content[at] & _HIGH_TAG == _HIGH_TAG:
            raise ValueError("a tag of more than one octet")
        first = content[at + 1]
        start = at + 2
        if first < _SHORT_FORM:
            size = first
        elif first == _SHORT_FORM:
            raise ValueError("an indefinite length")
        else:
            count = first & 0x7F
            size = int.from_bytes(content[start : start + count], "big")
            start += count
        end = start + size
        if end > len(content):
            raise ValueError("an element runs past its parent")
        found.append(content[at:end])
        at = end
    return found


def _absent(value: Any) -> bool:  # noqa: ANN401 - an asn1crypto value
    return isinstance(value, core.Void)


def _int_of(value: Any) -> int:  # noqa: ANN401 - an asn1crypto INTEGER
    return int.from_bytes(bytes(value.contents), "big", signed=True)


def _dotted(value: Any) -> str | None:  # noqa: ANN401 - an asn1crypto OBJECT IDENTIFIER
    """Return the dotted form, or None when the OID is longer than any Datum reads (computing it would cost)."""
    if len(value.contents) > _OID_CONTENT_CAP:
        return None
    return str(value.dotted)


@dataclass(frozen=True, slots=True)
class RequestFields:
    """A TimeStampReq as read, before Datum's rules: the query module judges these."""

    version: int
    algorithm: str | None
    """The hash algorithm OID, dotted; None when it is longer than any Datum reads."""
    parameters: Literal["absent", "null", "other"]
    imprint: bytes
    policy: str | None
    policy_too_long: bool
    nonce: bytes | None
    """The nonce INTEGER's content octets as sent (a non-minimal form included)."""
    cert_req: bool
    extensions: bool


def read_request(der: bytes) -> RequestFields:
    """Read a TimeStampReq (DER, nothing after it); raise `ValueError` naming no request byte when it is not one.

    Hash parameters other than NULL or absent read as `parameters="other"` when asn1crypto lets them through (for the
    SHA-2 OIDs it refuses them itself, so they read as no request): either way the answer is `badDataFormat`, where
    openssl's own TSA answers `badAlg` ("superfluous message digest parameter"); Datum keeps its own.
    """
    fields: RequestFields | None = None
    try:
        request = tsp.TimeStampReq.load(der, strict=True)
        imprint = request["message_imprint"]
        algorithm = imprint["hash_algorithm"]
        # The AlgorithmIdentifier is read as raw TLVs and none of its children is touched: asn1crypto works out the
        # OID's dotted form itself once parameters follow it, in time quadratic in the OID's length.
        head = split_tlvs(bytes(algorithm.contents))
        if not head or head[0][0] != 0x06 or len(head) > 2:  # noqa: PLR2004 - OID and parameters
            raise ValueError("not an AlgorithmIdentifier")  # noqa: TRY301
        long_oid = len(head[0]) > _OID_CONTENT_CAP + 2
        algorithm_dotted = None if long_oid else str(core.ObjectIdentifier.load(head[0]).dotted)
        if len(head) == 1:
            shape: Literal["absent", "null", "other"] = "absent"
        else:
            shape = "null" if head[1] == b"\x05\x00" else "other"
        policy = request["req_policy"]
        policy_dotted = None if _absent(policy) else _dotted(policy)
        nonce = request["nonce"]
        digest = imprint["hashed_message"].native
        fields = RequestFields(
            version=_int_of(request["version"]),
            algorithm=algorithm_dotted,
            parameters=shape,
            imprint=bytes(digest),
            policy=policy_dotted,
            policy_too_long=not _absent(policy) and policy_dotted is None,
            nonce=None if _absent(nonce) else bytes(nonce.contents),
            cert_req=bool(request["cert_req"].native),
            extensions=not _absent(request["extensions"]),
        )
        nodes: tuple[Any, Any] = (request, imprint)
        for node in nodes:  # an element the structure does not define is refused, never dropped
            declared: Any = node._fields
            if len(node.children) != len(declared):
                raise ValueError("an element the structure does not define")  # noqa: TRY301
    except Exception:  # asn1crypto raises ValueError, TypeError, KeyError and more: none escapes
        fields = None
    if fields is None:
        raise ValueError("not a TimeStampReq")  # after the except block: no asn1crypto error in __context__
    return fields


class _Fields:
    """The elements inside one constructed element, taken in order; a missing, misplaced or extra one is a `ValueError`.

    Its elements are exact encodings, so what is read is what the bytes say and nothing is encoded again.
    """

    def __init__(self, element: bytes, tag: int = _SEQUENCE) -> None:
        if element[0] != tag:
            raise ValueError("another element than the structure defines")
        self._parts = _content_tlvs(element)
        self._at = 0

    def optional(self, tag: int) -> bytes | None:
        """Take the next element when it has `tag`."""
        if self._at < len(self._parts) and self._parts[self._at][0] == tag:
            self._at += 1
            return self._parts[self._at - 1]
        return None

    def take(self, tag: int) -> bytes:
        """Take the next element, which must have `tag`."""
        found = self.optional(tag)
        if found is None:
            raise ValueError("an element the structure asks for is missing")
        return found

    def any(self) -> bytes | None:
        """Take the next element whatever its tag."""
        self._at += 1
        return self._parts[self._at - 1] if self._at <= len(self._parts) else None

    def rest(self) -> list[bytes]:
        """Take every element left."""
        left, self._at = self._parts[self._at :], len(self._parts)
        return left

    def end(self) -> None:
        """Say that nothing is left."""
        if self._at < len(self._parts):
            raise ValueError("an element the structure does not define")


def _only(element: bytes, tag: int, inner: int) -> bytes:
    """Return the one element of `element`, whose tag is `tag`; the inner one's must be `inner`."""
    fields = _Fields(element, tag)
    found = fields.take(inner)
    fields.end()
    return found


def _several(element: bytes, tag: int, inner: int) -> list[bytes]:
    """Return the elements of a SET OF or SEQUENCE OF: one or more, all of the tag `inner`."""
    found = _Fields(element, tag).rest()
    if not found or any(item[0] != inner for item in found):
        raise ValueError("not a list of what the structure defines")
    return found


def _dotted_of(element: bytes) -> str:
    """Return an OBJECT IDENTIFIER's dotted form; `ValueError` for one that is malformed or has an arc over the cap."""
    content = _content_of(element)
    if element[0] != _OID or not content or content[-1] & 0x80 or len(content) > _OID_CONTENT_CAP:
        raise ValueError("not an OBJECT IDENTIFIER")
    arcs: list[int] = []
    value = octets = 0
    for octet in content:
        if octets == 0 and octet == 0x80:  # noqa: PLR2004 - a leading zero group
            raise ValueError("an arc not in its shortest form")
        value = value << 7 | octet & 0x7F
        octets += 1
        if octets > _ARC_OCTETS_CAP:
            raise ValueError("an arc longer than any Datum reads")
        if not octet & 0x80:
            arcs.append(value)
            value = octets = 0
    first = min(arcs[0] // 40, 2)
    return ".".join(str(arc) for arc in (first, arcs[0] - 40 * first, *arcs[1:]))


def _number(element: bytes) -> int:
    """Return the value of an INTEGER (under any tag); a non-minimal form is read by value."""
    content = _content_of(element)
    if not content:
        raise ValueError("an INTEGER without a value")
    return int.from_bytes(content, "big", signed=True)


def _shortest(element: bytes) -> int:
    """Return the value of an INTEGER; `ValueError` for one written with a zero octet it does not need."""
    content = _content_of(element)
    if len(content) > 1 and content[0] == 0 and content[1] < 0x80:  # noqa: PLR2004 - the sign bit
        raise ValueError("an INTEGER not in its shortest form")
    return _number(element)


def _instant(element: bytes | None) -> datetime:
    """Return a certificate's or an attribute's Time: UTCTime or GeneralizedTime, whole seconds and `Z` (RFC 5280)."""
    match = None if element is None or element[0] not in _TIMES else _TIMES[element[0]].fullmatch(_content_of(element))
    if element is None or match is None:
        raise ValueError("not a time")
    year, *rest = (int(part) for part in match.groups())
    if element[0] == _UTC_TIME:
        year += 2000 if year < 50 else 1900  # noqa: PLR2004 - RFC 5280 section 4.1.2.5.1
    month, day, hour, minute, second = rest
    return datetime(year, month, day, hour, minute, second, tzinfo=UTC)


@dataclass(frozen=True, slots=True)
class _Algorithm:
    """An AlgorithmIdentifier: its OID, and whether its parameters are what a digest or a signature has (none, NULL)."""

    oid: str
    plain: bool


def _algorithm(element: bytes) -> _Algorithm:
    fields = _Fields(element)
    dotted = _dotted_of(fields.take(_OID))
    parameters = fields.any()
    fields.end()
    return _Algorithm(dotted, plain=parameters in {None, _NULL})


def _bits(element: bytes) -> bytes:
    """Return the octets of a BIT STRING that holds whole octets."""
    content = _content_of(element)
    if len(content) < 2 or content[0] != 0:  # noqa: PLR2004 - the unused-bits octet and one more
        raise ValueError("a BIT STRING that is not whole octets")
    return content[1:]


def _is_bit_string(content: bytes) -> bool:
    """Whether `content` is a BIT STRING's: how many bits of the last octet are unused, then the octets."""
    return content != b"" and content[0] < 8 and (len(content) > 1 or content[0] == 0)  # noqa: PLR2004 - an octet's bits


def name_texts(name: bytes) -> list[list[tuple[str, str]]]:
    """Return a Name's parts in their DER order, each a list of types (OIDs) and texts; `ValueError` for no Name.

    An empty Name has no parts. The bits of an x500UniqueIdentifier are `#` and the hexadecimal of their encoding, as
    RFC 4514 section 2.4 writes a value that is no text.
    """
    parts: list[list[tuple[str, str]]] = []
    for rdn in _Fields(name).rest():
        found: list[tuple[str, str]] = []
        parts.append(found)
        for attribute in _several(rdn, _SET, _SEQUENCE):
            fields = _Fields(attribute)
            kind = _dotted_of(fields.take(_OID))
            value = fields.any()
            fields.end()
            if kind == _OID_UNIQUE_IDENTIFIER and value is not None and value[0] == _BIT_STRING:
                if not _is_bit_string(_content_of(value)):
                    raise ValueError("a BIT STRING that is not one")
                found.append((kind, f"#{value.hex().upper()}"))
                continue
            if value is None or value[0] not in _TEXTS:
                raise ValueError("a name part that is no text")
            found.append((kind, _content_of(value).decode(_TEXTS[value[0]])))
    return parts


@dataclass(frozen=True, slots=True)
class CertificateFields:
    """What a token check needs from a certificate: its own bytes, names, serial, validity and public key."""

    der: bytes
    issuer: bytes
    subject: bytes
    serial: int
    not_before: datetime
    not_after: datetime
    spki: bytes
    key_algorithm: str
    key_identifier: bytes | None


def read_certificate(der: bytes) -> CertificateFields:
    """Read a certificate; `ValueError` if it is not one.

    Structural DER is required (the pre-walk), and the structure RFC 5280 gives a certificate: the two signature
    algorithms the same, names of text, both times whole, the key and the extensions a path is judged by as they are
    defined, each extension once. An x500UniqueIdentifier in a name is bits, and a subject may be empty when a critical
    subjectAltName names it. Content-level BER (a BOOLEAN written `01`) is tolerated. The Java
    library's reader (`CertificateFields`) refuses the same certificates, so both hosts say the same of a
    token or a signature that carries one.
    """
    fields: CertificateFields | None = None
    try:
        fields = _read_certificate(der)
    except Exception:  # whatever hostile bytes raise is one refusal
        fields = None
    if fields is None:
        raise ValueError("not a certificate")
    return fields


def _read_certificate(der: bytes) -> CertificateFields:
    _require_der(der)
    outer = _Fields(der)
    tbs = _Fields(outer.take(_SEQUENCE))
    algorithm = outer.take(_SEQUENCE)
    _bits(outer.take(_BIT_STRING))
    outer.end()
    explicit = tbs.optional(0xA0)
    version = 0 if explicit is None else _number(_only(explicit, 0xA0, _INTEGER))
    serial = tbs.take(_INTEGER)
    if tbs.take(_SEQUENCE) != algorithm:
        raise ValueError("two signature algorithms")
    _algorithm(algorithm)
    issuer = tbs.take(_SEQUENCE)
    if not name_texts(issuer):
        raise ValueError("an issuer without a name")
    validity = _Fields(tbs.take(_SEQUENCE))
    not_before, not_after = _instant(validity.any()), _instant(validity.any())
    validity.end()
    subject = tbs.take(_SEQUENCE)
    nameless = not name_texts(subject)
    spki = tbs.take(_SEQUENCE)
    tbs.optional(0x81)  # the unique identifiers, which nothing here reads
    tbs.optional(0x82)
    extensions = tbs.optional(0xA3)
    tbs.end()
    # Version 1 is the default, and only version 3 has extensions.
    if version not in {0, 1, 2} or (extensions is not None and version != 2):  # noqa: PLR2004 - v3 is written 2
        raise ValueError("a version without those fields")
    key_identifier, names_subject = (
        (None, False) if extensions is None else _read_extensions(_only(extensions, 0xA3, _SEQUENCE))
    )
    if nameless and not names_subject:
        raise ValueError("a subject without a name")
    return CertificateFields(
        der=der,
        issuer=issuer,
        subject=subject,
        serial=_shortest(serial),
        not_before=not_before,
        not_after=not_after,
        spki=spki,
        key_algorithm=_key_algorithm(spki),
        key_identifier=key_identifier,
    )


def _key_algorithm(spki: bytes) -> str:
    """Return a SubjectPublicKeyInfo's algorithm; `ValueError` for a key that does not read.

    An RSA key is its two numbers, an elliptic curve key an uncompressed point of its curve's length. A key of another
    kind is taken as it is, but for a Diffie-Hellman one, which signs nothing.
    """
    fields = _Fields(spki)
    algorithm = _Fields(fields.take(_SEQUENCE))
    bits = _bits(fields.take(_BIT_STRING))
    fields.end()
    kind = _dotted_of(algorithm.take(_OID))
    parameters = algorithm.any()
    algorithm.end()
    if kind == OID_RSA:
        _require_der(bits)
        numbers = _Fields(bits)
        for _ in range(2):
            _shortest(numbers.take(_INTEGER))
        numbers.end()
        reads = parameters == _NULL
    elif kind == OID_EC:
        reads = parameters is not None and bits[0] == 0x04 and _POINTS.get(_dotted_of(parameters)) == len(bits)  # noqa: PLR2004 - uncompressed
    else:
        reads = kind != OID_DIFFIE_HELLMAN
    if not reads:
        raise ValueError("a key that is not one")
    return kind


def _check_list(value: bytes, element: str) -> None:
    """Raise `ValueError` for an extension that is no list of what its type lists (`_LIST_EXTENSIONS`)."""
    found = _Fields(value).rest()
    if not found:
        raise ValueError("an extension that lists nothing")
    for item in found:
        if element == "general name":
            _check_general_name(item)
        elif element == "choice":
            if item[0] < 0x80:  # noqa: PLR2004 - a context tag
                raise ValueError("an extension that is not what its type says")
        elif element == "oid":
            _dotted_of(item)
        else:
            fields = _Fields(item)
            for _ in range({"policy": 1, "mapping": 2}.get(element, 0)):
                _dotted_of(fields.take(_OID))
            if element == "mapping":
                fields.end()


def _check_general_name(name: bytes | None) -> None:
    if name is None or name[0] not in _GENERAL_NAMES:
        raise ValueError("a general name that is not one")
    if name[0] == _DIRECTORY_NAME:
        name_texts(_only(name, _DIRECTORY_NAME, _SEQUENCE))
    elif name[0] == 0xA0:  # noqa: PLR2004 - an otherName: a type and its value
        other = _Fields(name, 0xA0)
        _dotted_of(other.take(_OID))
        other.take(0xA0)
        other.end()
    elif name[0] == 0xA5:  # noqa: PLR2004 - an ediPartyName: who assigned it, maybe, and the party
        party = _Fields(name, 0xA5)
        party.optional(0xA0)
        party.take(0xA1)
        party.end()
    elif name[0] == 0x87:  # noqa: PLR2004 - an iPAddress
        if len(_content_of(name)) not in _IP_ADDRESSES:
            raise ValueError("an address that is not one")
    elif name[0] == 0x88:  # noqa: PLR2004 - a registeredID: an OBJECT IDENTIFIER under another tag
        _dotted_of(tlv(_OID, _content_of(name)))


def _check_name_constraints(value: bytes) -> None:
    """Raise `ValueError` for a NameConstraints that is not: what is permitted and what is excluded, by a name each."""
    fields = _Fields(value)
    for tag in (0xA0, 0xA1):
        subtrees = fields.optional(tag)
        for subtree in () if subtrees is None else _several(subtrees, tag, _SEQUENCE):
            _check_general_name(_Fields(subtree).any())
    fields.end()


def _check_extension(kind: str, value: bytes) -> None:
    """Raise `ValueError` when the value of an extension that is read here is not what its type says."""
    content = _content_of(value)
    if kind in _LIST_EXTENSIONS:
        _check_list(value, _LIST_EXTENSIONS[kind])
        return
    if kind == _OID_NAME_CONSTRAINTS:
        _check_name_constraints(value)
        return
    if kind == _OID_BASIC_CONSTRAINTS:
        constraints = _Fields(value)
        authority = constraints.optional(_BOOLEAN)
        path = constraints.optional(_INTEGER)
        constraints.end()
        reads = (authority is None or len(_content_of(authority)) == 1) and (path is None or _number(path) >= 0)
    elif kind == _OID_KEY_USAGE:
        reads = value[0] == _BIT_STRING and _is_bit_string(content)
    else:
        reads = value[0] == (_OCTET_STRING if kind == _OID_SKI else _INTEGER) and (kind == _OID_SKI or content != b"")
    if not reads:
        raise ValueError("an extension that is not what its type says")


def _read_extensions(extensions: bytes) -> tuple[bytes | None, bool]:
    """Return the SubjectKeyIdentifier of the Extensions, or None without one; check the ones that are read here.

    With it, whether there is a critical subjectAltName, which names a subject that is empty (RFC 5280 4.1.2.6).
    """
    seen: set[str] = set()
    key_identifier = None
    names_subject = False
    for extension in _several(extensions, _SEQUENCE, _SEQUENCE):
        fields = _Fields(extension)
        kind = _dotted_of(fields.take(_OID))
        critical = fields.optional(_BOOLEAN)
        value = _content_of(fields.take(_OCTET_STRING))
        fields.end()
        if kind in seen or kind in _CRL_EXTENSIONS or (critical is not None and len(_content_of(critical)) != 1):
            raise ValueError("an extension that is not one")
        seen.add(kind)
        if kind in _READ_EXTENSIONS:
            _require_der(value)
            _check_extension(kind, value)
        if kind == _OID_SKI:
            key_identifier = _content_of(value)
        elif kind == _OID_SUBJECT_ALT_NAME:
            names_subject = critical is not None and _content_of(critical) != b"\x00"
    return key_identifier, names_subject


@dataclass(frozen=True, slots=True)
class EssId:
    """One ESSCertID(v2): the hash algorithm (hashlib name), the certificate hash, the issuer names and serial."""

    hash_algorithm: str
    cert_hash: bytes
    issuers: tuple[bytes, ...]
    serial: int | None


@dataclass(frozen=True, slots=True)
class TokenFields:
    """A timestamp token as read: the TSTInfo fields, the carried certificates and the one SignerInfo."""

    econtent_type: str
    tst_der: bytes
    version: int
    policy: str
    imprint_oid: str
    imprint: bytes
    serial: int
    gen_time: datetime
    accuracy: tuple[int, int, int] | None
    nonce: int | None
    tsa_name: bytes | None
    certificates: tuple[bytes, ...]
    sid_issuer: bytes | None
    sid_serial: int | None
    sid_key_id: bytes | None
    digest_oid: str
    signature_oid: str
    plain_algorithms: bool
    """The digest and the signature algorithm carry no parameters, or NULL: all the ones read here have."""
    signature: bytes
    signed_attributes: bytes
    """The signed attributes as the signature covers them: the SET OF tag and the content as carried."""
    content_type_attribute: str | None
    message_digest_attribute: bytes | None
    ess: tuple[EssId, ...]
    signing_time_attribute: datetime | None = None
    """The signingTime attribute (timezone-aware), when the signer wrote one."""


def read_token(der: bytes) -> TokenFields:
    """Read a timestamp token (a ContentInfo of SignedData over a TSTInfo); `ValueError` when it is not one.

    Every element is in its place and none is left over, the signer is one, and each signed attribute has one value and
    comes once. What a carried certificate says is not read here (`read_certificate`).
    """
    fields: TokenFields | None = None
    try:
        fields = _read_token(der)
    except Exception:  # whatever hostile bytes raise is one refusal
        fields = None
    if fields is None:
        raise ValueError("not a timestamp token")
    return fields


def _read_token(der: bytes) -> TokenFields:
    _require_der(der)
    content_info = _Fields(der)
    if _dotted_of(content_info.take(_OID)) != OID_SIGNED_DATA:
        raise ValueError("not SignedData")
    signed = _Fields(_only(content_info.take(0xA0), 0xA0, _SEQUENCE))
    content_info.end()
    _number(signed.take(_INTEGER))
    for algorithm in _Fields(signed.take(_SET), _SET).rest():
        _algorithm(algorithm)
    encapsulated = _Fields(signed.take(_SEQUENCE))
    if _dotted_of(encapsulated.take(_OID)) != OID_TST_INFO:
        raise ValueError("not a TSTInfo")
    tst_der = _content_of(_only(encapsulated.take(0xA0), 0xA0, _OCTET_STRING))
    encapsulated.end()
    certificates = signed.optional(0xA0)
    signed.optional(0xA1)  # the revocation lists, which nothing here reads
    signer = _Fields(_only(signed.take(_SET), _SET, _SEQUENCE))
    signed.end()
    carried = () if certificates is None else tuple(_certificates_of(certificates))
    _number(signer.take(_INTEGER))
    sid_issuer = sid_serial = sid_key_id = None
    sid = signer.optional(0x80)
    if sid is not None:
        sid_key_id = _content_of(sid)
    else:
        named = _Fields(signer.take(_SEQUENCE))
        sid_issuer = named.take(_SEQUENCE)
        sid_serial = _number(named.take(_INTEGER))
        named.end()
    digest_algorithm = _algorithm(signer.take(_SEQUENCE))
    attributes = signer.take(0xA0)
    signature_algorithm = _algorithm(signer.take(_SEQUENCE))
    signature = _content_of(signer.take(_OCTET_STRING))
    signer.optional(0xA1)  # the unsigned attributes, which nothing covers
    signer.end()
    content_type, digest, signing_time, ess = _read_attributes(attributes)
    _require_der(tst_der)
    tst = _read_tst_info(tst_der)
    return TokenFields(
        econtent_type=OID_TST_INFO,
        tst_der=tst_der,
        version=tst.version,
        policy=tst.policy,
        imprint_oid=tst.imprint_oid,
        imprint=tst.imprint,
        serial=tst.serial,
        gen_time=tst.gen_time,
        accuracy=tst.accuracy,
        nonce=tst.nonce,
        tsa_name=tst.tsa_name,
        certificates=carried,
        sid_issuer=sid_issuer,
        sid_serial=sid_serial,
        sid_key_id=sid_key_id,
        digest_oid=digest_algorithm.oid,
        signature_oid=signature_algorithm.oid,
        plain_algorithms=digest_algorithm.plain and signature_algorithm.plain,
        signature=signature,
        # signed as a SET OF: the [0] IMPLICIT tag is replaced by SET's
        signed_attributes=bytes((_SET,)) + attributes[1:],
        content_type_attribute=content_type,
        message_digest_attribute=digest,
        ess=ess,
        signing_time_attribute=signing_time,
    )


def _certificates_of(element: bytes) -> Iterable[bytes]:
    """Yield the X.509 certificates of a CertificateSet; its other choices (`[0]` to `[3]`) are passed over."""
    for certificate in _Fields(element, 0xA0).rest():
        if certificate[0] == _SEQUENCE:
            yield certificate
        elif certificate[0] not in {0xA0, 0xA1, 0xA2, 0xA3}:
            raise ValueError("not a certificate")


@dataclass(frozen=True, slots=True)
class _TstInfo:
    version: int
    policy: str
    imprint_oid: str
    imprint: bytes
    serial: int
    gen_time: datetime
    accuracy: tuple[int, int, int] | None
    nonce: int | None
    tsa_name: bytes | None


def _read_tst_info(der: bytes) -> _TstInfo:
    tst = _Fields(der)
    version = _number(tst.take(_INTEGER))
    policy = _dotted_of(tst.take(_OID))
    imprint = _Fields(tst.take(_SEQUENCE))
    imprint_oid = _algorithm(imprint.take(_SEQUENCE)).oid
    hashed = _content_of(imprint.take(_OCTET_STRING))
    imprint.end()
    serial = _number(tst.take(_INTEGER))
    match = _GEN_TIME.fullmatch(_content_of(tst.take(_GENERALIZED_TIME)))
    if match is None:
        raise ValueError("a genTime that is not UTC")
    *whole, fraction = match.groups()
    year, month, day, hour, minute, second = (int(part) for part in whole)
    micros = int((fraction or b"")[:6].ljust(6, b"0"))
    gen_time = datetime(year, month, day, hour, minute, second, micros, tzinfo=UTC)
    accuracy = tst.optional(_SEQUENCE)
    ordering = tst.optional(_BOOLEAN)
    nonce = tst.optional(_INTEGER)
    tsa = tst.optional(0xA0)
    tst.optional(0xA1)  # the extensions, which nothing here reads
    tst.end()
    if ordering is not None and len(_content_of(ordering)) != 1:
        raise ValueError("not a BOOLEAN")
    return _TstInfo(
        version=version,
        policy=policy,
        imprint_oid=imprint_oid,
        imprint=hashed,
        serial=serial,
        gen_time=gen_time,
        accuracy=None if accuracy is None else _accuracy_of(accuracy),
        nonce=None if nonce is None else _number(nonce),
        tsa_name=None if tsa is None else _tsa_name(tsa),
    )


def _accuracy_of(accuracy: bytes) -> tuple[int, int, int]:
    fields = _Fields(accuracy)
    found = [fields.optional(tag) for tag in (_INTEGER, 0x80, 0x81)]
    fields.end()
    seconds, millis, micros = (0 if part is None else _number(part) for part in found)
    return seconds, millis, micros


def _tsa_name(tsa: bytes) -> bytes | None:
    """Return the authority's Name from its `[0]` GeneralName, or None for a GeneralName of another kind."""
    names = _Fields(tsa, 0xA0)
    name = names.any()
    names.end()
    if name is None:
        raise ValueError("no name")
    return _only(name, _DIRECTORY_NAME, _SEQUENCE) if name[0] == _DIRECTORY_NAME else None


def _read_attributes(attributes: bytes) -> tuple[str | None, bytes | None, datetime | None, tuple[EssId, ...]]:
    found: dict[str, bytes] = {}
    for attribute in _several(attributes, 0xA0, _SEQUENCE):
        fields = _Fields(attribute)
        kind = _dotted_of(fields.take(_OID))
        values = _Fields(fields.take(_SET), _SET)
        fields.end()
        value = values.any()
        values.end()
        if value is None or kind in found:
            raise ValueError("a signed attribute holds one value and comes once")
        found[kind] = value
    content_type = found.get(OID_CONTENT_TYPE)
    digest = found.get(OID_MESSAGE_DIGEST)
    signing_time = found.get(OID_SIGNING_TIME)
    if digest is not None and digest[0] != _OCTET_STRING:
        raise ValueError("a messageDigest is an OCTET STRING")
    ess = {
        kind: tuple(_ess_ids(found[kind], v2=kind == OID_SIGNING_CERTIFICATE_V2))
        for kind in (OID_SIGNING_CERTIFICATE_V2, OID_SIGNING_CERTIFICATE)
        if kind in found
    }
    return (
        None if content_type is None else _dotted_of(content_type),
        None if digest is None else _content_of(digest),
        None if signing_time is None else _instant(signing_time),
        next(iter(ess.values()), ()),
    )


def _ess_ids(value: bytes, *, v2: bool) -> Iterable[EssId]:
    """Yield the ESSCertID(v2)s of a SigningCertificate(V2) value; the first one names the signer (RFC 2634)."""
    fields = _Fields(value)
    certificates = _several(fields.take(_SEQUENCE), _SEQUENCE, _SEQUENCE)
    fields.optional(_SEQUENCE)  # the policies, which nothing here reads
    fields.end()
    for item in certificates:
        parts = _Fields(item)
        named = parts.optional(_SEQUENCE) if v2 else None
        cert_hash = _content_of(parts.take(_OCTET_STRING))
        issuer_serial = parts.optional(_SEQUENCE)
        parts.end()
        algorithm = "sha256" if v2 else "sha1"
        if named is not None:
            algorithm = DIGESTS.get(_algorithm(named).oid, "unknown")
        issuers: tuple[bytes, ...] = ()
        serial = None
        if issuer_serial is not None:
            pair = _Fields(issuer_serial)
            names = _Fields(pair.take(_SEQUENCE)).rest()
            serial = _number(pair.take(_INTEGER))
            pair.end()
            issuers = tuple(_only(name, _DIRECTORY_NAME, _SEQUENCE) for name in names if name[0] == _DIRECTORY_NAME)
        yield EssId(algorithm, cert_hash, issuers, serial)


@dataclass(frozen=True, slots=True)
class ReplyFields:
    """A TimeStampResp as read: PKIStatus, the status texts, the failure bits and the token's own bytes (if any)."""

    status: int
    texts: tuple[str, ...]
    fail_bits: frozenset[int]
    token: bytes | None


def read_reply(der: bytes) -> ReplyFields:
    """Read a TimeStampResp, a rejection included, through `TimeStampRespOpt`; `ValueError` when it is not one.

    The pre-walk covers the whole reply, the token inside it included (its TSTInfo is walked by `read_token`).
    """
    fields: ReplyFields | None = None
    try:
        _require_der(der)
        reply = TimeStampRespOpt.load(der, strict=True)
        status = reply["status"]
        texts = status["status_string"]
        fail_info = status["fail_info"]
        bits = frozenset[int]() if _absent(fail_info) else _bits_of(bytes(fail_info.contents))
        parts = split_tlvs(bytes(reply.contents))
        fields = ReplyFields(
            status=_int_of(status["status"]),
            texts=() if _absent(texts) else tuple(str(text.native) for text in texts),
            fail_bits=bits,
            token=parts[1] if len(parts) > 1 else None,
        )
    except Exception:  # asn1crypto's exceptions never escape
        fields = None
    if fields is None:
        raise ValueError("not a TimeStampResp")  # after the except block: no asn1crypto error in __context__
    return fields


# -- signatures --------------------------------------------------------------------------------------------------------


def _bits_of(content: bytes) -> frozenset[int]:
    """Return the indexes of the set bits of a BIT STRING's content octets (the first octet counts the unused bits)."""
    if not content:
        raise ValueError("a BIT STRING without its unused-bits octet")
    body = content[1:]
    total = len(body) * 8 - content[0]
    return frozenset(index for index in range(total) if body[index // 8] & (0x80 >> (index % 8)))


def public_key_of(spki: bytes) -> PublicKeyTypes:
    """Load a SubjectPublicKeyInfo (taken out of its certificate, so BER elsewhere in that does not matter).

    Raise `ValueError` when the key cannot be loaded (an unknown algorithm included).
    """
    try:
        return serialization.load_der_public_key(spki)
    except (ValueError, UnsupportedAlgorithm):
        raise ValueError("an unusable public key") from None


def verify_signature(
    public_key: PublicKeyTypes, *, signature_oid: str, digest_oid: str, signature: bytes, data: bytes
) -> bool:
    """Say whether `signature` over `data` verifies under `public_key` with the SignerInfo's algorithms.

    Never for an algorithm that is not listed here, one the key is not for, one that names another digest than the
    SignerInfo does, or a key on a curve other than P-256, P-384 and P-521.
    """
    digest_name = DIGESTS.get(digest_oid)
    if signature_oid in _RSA_SIGNATURES:
        algorithm = _HASHES.get(digest_name or "") if _RSA_SIGNATURES[signature_oid] in {None, digest_name} else None
        if algorithm is None or not isinstance(public_key, rsa.RSAPublicKey):
            return False
        try:
            public_key.verify(signature, data, padding.PKCS1v15(), algorithm())
        except (InvalidSignature, ValueError):
            return False
        return True
    algorithm = _HASHES.get(digest_name or "") if _ECDSA_SIGNATURES.get(signature_oid) == digest_name else None
    if (
        algorithm is None
        or not isinstance(public_key, ec.EllipticCurvePublicKey)
        or not isinstance(public_key.curve, _CURVES)
    ):
        return False
    try:
        public_key.verify(signature, data, ec.ECDSA(algorithm()))
    except (InvalidSignature, ValueError):
        return False
    return True


# -- the parts built once ----------------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class FixedParts:
    """Everything of a token that depends only on the key material, as bytes built once."""

    signer: CertificateFields
    public_key: PublicKeyTypes
    signature_oid: str
    content_type_attribute: bytes
    ess_attribute: bytes
    protection_attribute: bytes
    signer_identifier: bytes
    digest_algorithm: bytes
    signature_algorithm: bytes
    certificate_set: bytes
    """`[0] IMPLICIT SET OF` the chain's certificates, each byte for byte, in DER SET order."""
    tsa: bytes
    """`[0]` GeneralName `[4]` directoryName holding the signer certificate's subject as it is encoded there."""


def fixed_parts(chain: Sequence[bytes], algorithm: Literal["rsa-sha256", "ecdsa-sha256"]) -> FixedParts:
    """Build the parts every token over this chain shares; `ValueError` when the chain cannot sign with `algorithm`."""
    if not chain:
        raise ValueError("the key material carries no certificate")
    signer = read_certificate(chain[0])
    public_key = public_key_of(signer.spki)
    if algorithm == "rsa-sha256":
        if not isinstance(public_key, rsa.RSAPublicKey):
            raise ValueError("the signing certificate does not hold an RSA key")
        signature_oid, null = OID_RSA_SHA256, True  # RFC 8017: NULL parameters
    else:
        if not isinstance(public_key, ec.EllipticCurvePublicKey):
            raise ValueError("the signing certificate does not hold an EC key")
        signature_oid, null = OID_ECDSA_SHA256, False  # RFC 5758: absent parameters
    signature_algorithm = _algorithm_id(signature_oid, null=null)
    digest_algorithm = _algorithm_id(OID_SHA256, null=False)  # RFC 5754: absent parameters
    # ESSCertIDv2 omits hashAlgorithm: SHA-256 is its DEFAULT and DER leaves a default out (RFC 5035).
    issuer_serial = tlv(0x30, tlv(0x30, tlv(0xA4, signer.issuer)) + integer(signer.serial))
    ess_cert_id = tlv(0x30, tlv(0x04, hashlib.sha256(chain[0]).digest()) + issuer_serial)
    signing_certificate = tlv(0x30, tlv(0x30, ess_cert_id))
    protection = bytes(
        cms.CMSAlgorithmProtection(
            {
                "digest_algorithm": algos.DigestAlgorithm.load(digest_algorithm),
                "signature_algorithm": algos.SignedDigestAlgorithm.load(signature_algorithm),
            }
        ).dump()
    )
    return FixedParts(
        signer=signer,
        public_key=public_key,
        signature_oid=signature_oid,
        content_type_attribute=_attribute(OID_CONTENT_TYPE, oid(OID_TST_INFO)),
        ess_attribute=_attribute(OID_SIGNING_CERTIFICATE_V2, signing_certificate),
        protection_attribute=_attribute(OID_ALGORITHM_PROTECTION, protection),
        signer_identifier=tlv(0x30, signer.issuer + integer(signer.serial)),
        digest_algorithm=digest_algorithm,
        signature_algorithm=signature_algorithm,
        certificate_set=tlv(0xA0, _set_of(chain)),
        tsa=tlv(0xA0, tlv(0xA4, signer.subject)),
    )


_OID_MESSAGE_DIGEST_DER: Final = oid(OID_MESSAGE_DIGEST)
_OID_SIGNING_TIME_DER: Final = oid(OID_SIGNING_TIME)
_OID_TST_INFO_DER: Final = oid(OID_TST_INFO)
_OID_SIGNED_DATA_DER: Final = oid(OID_SIGNED_DATA)
_VERSION_1: Final = integer(1)
_VERSION_3: Final = integer(3)
_GRANTED: Final = tlv(0x30, integer(0))


def _attribute(type_oid: str, value: bytes) -> bytes:
    return tlv(0x30, oid(type_oid) + tlv(0x31, value))


# -- the variable shapes, written by hand ------------------------------------------------------------------------------


def tst_info(
    *,
    policy: bytes,
    imprint: bytes,
    serial: int,
    gen_time: datetime,
    accuracy_millis: int,
    nonce: int | None,
    tsa: bytes,
) -> bytes:
    """Return a TSTInfo: version 1, the policy OID, the imprint as sent, the serial, genTime, accuracy, nonce, tsa.

    `accuracy_millis` is the stated accuracy in whole milliseconds (0: none stated); genTime carries milliseconds only
    when it is under one second.
    """
    parts = [_VERSION_1, policy, imprint, integer(serial)]
    parts.append(generalized_time(gen_time, millis=0 < accuracy_millis < 1000))  # noqa: PLR2004 - a second
    if accuracy_millis:
        seconds, millis = divmod(accuracy_millis, 1000)
        stated = (integer(seconds) if seconds else b"") + (tlv(0x80, integer(millis)[2:]) if millis else b"")
        parts.append(tlv(0x30, stated))
    if nonce is not None:
        parts.append(integer(nonce))
    parts.append(tsa)
    return tlv(0x30, b"".join(parts))


def signed_attributes(fixed: FixedParts, *, tst_der: bytes, signing_time: datetime) -> bytes:
    """Return the signed attributes as signed: a DER SET OF (tag 0x31) in DER order."""
    attributes = (
        fixed.content_type_attribute,
        tlv(0x30, _OID_SIGNING_TIME_DER + tlv(0x31, _signing_time(signing_time))),
        tlv(0x30, _OID_MESSAGE_DIGEST_DER + tlv(0x31, tlv(0x04, hashlib.sha256(tst_der).digest()))),
        fixed.ess_attribute,
        fixed.protection_attribute,
    )
    return tlv(0x31, _set_of(attributes))


def granted_reply(
    fixed: FixedParts, *, tst_der: bytes, attributes: bytes, signature: bytes, cert_req: bool
) -> tuple[bytes, bytes]:
    """Return the granted `TimeStampResp` and the token inside it (`SEQ{SEQ{0}, token}`)."""
    signer_info = tlv(
        0x30,
        _VERSION_1
        + fixed.signer_identifier
        + fixed.digest_algorithm
        + b"\xa0"
        + attributes[1:]  # [0] IMPLICIT: the SET OF signed, re-tagged
        + fixed.signature_algorithm
        + tlv(0x04, signature),
    )
    encapsulated = tlv(0x30, _OID_TST_INFO_DER + tlv(0xA0, tlv(0x04, tst_der)))
    signed_data = tlv(
        0x30,
        _VERSION_3
        + tlv(0x31, fixed.digest_algorithm)
        + encapsulated
        + (fixed.certificate_set if cert_req else b"")
        + tlv(0x31, signer_info),
    )
    token = tlv(0x30, _OID_SIGNED_DATA_DER + tlv(0xA0, signed_data))
    return tlv(0x30, _GRANTED + token), token


def _content_of(element: bytes) -> bytes:
    """Return the content octets of one TLV (a one-octet tag, a definite length).

    Like `split_tlvs`, it reads pre-walked bytes only: it trusts the length octets and checks nothing.
    """
    first = element[1]
    return element[2 if first < _SHORT_FORM else 2 + (first & 0x7F) :]


def _content_tlvs(element: bytes) -> list[bytes]:
    """Split the content octets of one TLV into the exact encodings of its children."""
    return split_tlvs(_content_of(element))


# -- the read-back -----------------------------------------------------------------------------------------------------


def check_issued(
    reply: bytes,
    fixed: FixedParts,
    *,
    chain: Sequence[bytes],
    cert_req: bool,
    serial: int,
    policy: str,
    imprint_oid: str,
    imprint: bytes,
    imprint_der: bytes,
    nonce: int | None,
    gen_time: datetime,
    accuracy_millis: int,
) -> None:
    """Read `reply` back as a client would before it leaves; raise `ValueError` naming the first thing that is wrong.

    Checked: PKIStatus granted; SignedData over a TSTInfo; the TSTInfo's version, policy, imprint as sent (byte for
    byte, parameters included), serial, genTime, the accuracy stated (`accuracy_millis`, 0: none) and nonce echoed by
    value; the signingTime attribute is genTime (to the second: a UTCTime has no fraction); the TSA name is the
    certificate's subject; the certificates carried byte for byte only when asked; the signer named by issuer and
    serial; contentType and messageDigest; ESSCertIDv2 over the certificate's own bytes; and the signature, under the
    certificate's own public key.
    """
    read = read_reply(reply)
    if read.status != 0 or read.token is None:
        raise ValueError("the reply is not granted")
    token = read_token(read.token)
    expected_time = gen_time.astimezone(UTC)
    seconds, millis = divmod(accuracy_millis, 1000)
    expected_accuracy = (seconds, millis, 0) if accuracy_millis else None
    checks = (
        (token.econtent_type == OID_TST_INFO, "the content is not a TSTInfo"),
        (token.version == 1, "the TSTInfo is not version 1"),
        (token.policy == policy, "the policy is not the one issued under"),
        (token.imprint_oid == imprint_oid and token.imprint == imprint, "the imprint is not as sent"),
        (_content_tlvs(token.tst_der)[2] == imprint_der, "the imprint is not as sent"),
        (token.serial == serial, "the serial is not the one allocated"),
        (token.gen_time == expected_time, "genTime is not the time read"),
        (token.accuracy == expected_accuracy, "the accuracy is not the one stated"),
        (token.nonce == nonce, "the nonce is not echoed"),
        (token.tsa_name == fixed.signer.subject, "the TSA name is not the certificate's subject"),
        (sorted(token.certificates) == (sorted(chain) if cert_req else []), "the certificates are not as carried"),
        (
            token.sid_issuer == fixed.signer.issuer and token.sid_serial == fixed.signer.serial,
            "the signer is not named by the certificate's issuer and serial",
        ),
        (token.content_type_attribute == OID_TST_INFO, "the contentType attribute is not TSTInfo"),
        (token.signing_time_attribute == expected_time.replace(microsecond=0), "the signingTime is not genTime"),
        (
            token.message_digest_attribute == hashlib.sha256(token.tst_der).digest(),
            "the messageDigest does not cover the TSTInfo",
        ),
        (
            len(token.ess) >= 1
            and token.ess[0].hash_algorithm == "sha256"
            and token.ess[0].cert_hash == hashlib.sha256(chain[0]).digest(),
            "the ESSCertIDv2 does not name the certificate",
        ),
    )
    for holds, problem in checks:
        if not holds:
            raise ValueError(problem)
    if not token.plain_algorithms or not verify_signature(
        fixed.public_key,
        signature_oid=token.signature_oid,
        digest_oid=token.digest_oid,
        signature=token.signature,
        data=token.signed_attributes,
    ):
        raise ValueError("the signature does not verify under the certificate's key")
