"""The verify report: values, tokens, trust.

The program is the authority on a file's structure: it reports each signature's byte range, `digestMatches`,
`certificateMatches`, `coversDocument`, the later revisions and whether a certification permits them, the token's
facts, `toBeVerified` and the signer's certificate. It verifies no signature value. This module does what is left, and
fails closed on everything it cannot judge:

- the VALUE of every signature (`toBeVerified` under the signer's key, RSA PKCS#1 v1.5 or ECDSA over SHA-256, SHA-384
  or SHA-512, with `cryptography`): `valid`, `invalid`, or `unchecked` when the report names no signer, an algorithm
  outside that list, no `publicKey` or one that is not the certificate's (strict base64), or bytes that do not decode.
  A key the named algorithm is not for (an RSA algorithm over an EC key) makes it `invalid`: no signature under that key
  says this. `value_detail` says why a value is `unchecked`;
- `intact`: the value is valid, the digest and the binding hold, and either nothing follows the signature or its
  certification is not `broken`, the program says the changes that follow are permitted (`permitted` the boolean true)
  and every signature they rely on (matched by field AND byte range) is itself intact; a missing or unreadable list of
  them is not intact;
- `later_revisions` and `certification_state`: what the program found the updates after a signature changed, and
  whether a certification still holds for the file as it is, in the words every host uses. They say why a signature
  with a sound digest, binding and value reads not intact (one co-signed later, say); neither makes one intact, and
  bytes after `noChanges` break it even when they change no object;
- the token: `timestamped` only when every fact the program reports holds
  (`coversSignature`, `messageDigestMatches`, `certificateMatches`, `contentTypeMatches`) AND
  `TimestampToken.verify_over(value, known)` finds nothing, the certificate the program names as the token's signer is
  the one that check found, and the signature itself is intact (a token over a broken signature proves nothing); any
  disagreement reads not timestamped, with a warning. `timestamp` tells of the token alone, whatever the signature
  under it: whether it holds, the first problem found when it does not, and where its authority stands;
- trust, through the `PdfTrustPolicy`, for an intact signature only (one that is not intact vouches for no one and
  reads `unknown`); under `SIGNING_TIME` a token moves the judging instant only when it is timestamped and its
  authority reads `site` or `trusted` now. The policy's `reason` (a proven time later than now was not used) rides in
  the verdict as `trust_reason`. The signature's own `/M` is reported, never used. `known_certificates` is the set the
  program was given (capped at 64 certificates of 16 KiB), so the host finds no signer the program could not.

Libraries: `cryptography` verifies the values (no other library is a dependency of the `pdf` extra);
`datum_core.timestamp.TimestampToken` checks a token without PDF code; `datum_core.pdf.trust.PdfTrustPolicy` builds
paths. pyHanko validates whole PDFs but is a test-scope cross-check only and would parse the file the
program already read. The report records are frozen slotted dataclasses (the catalog's `PdfVerifyReport` and
`PdfSignatureVerdict` shapes); nothing standard models them.
"""

import base64
import binascii
import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal, cast

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa

from datum_core.pdf._certificates import CertificateSummary, summary_of
from datum_core.pdf.protocols import PdfTrustVerdict, PdfTrustWord, PdfValidationTime, PdfValueVerdict
from datum_core.pdf.trust import PdfTrustPolicy, PdfTrustPolicySummary
from datum_core.timestamp import _der
from datum_core.timestamp.token import TimestampToken
from datum_sandbox.json import JsonValue
from datum_sandbox.protocol import PdfVerified

__all__ = [
    "AttachmentReport",
    "CertificationState",
    "Commitment",
    "LaterRevisions",
    "PdfVerifyReport",
    "ReliedOnSignature",
    "RevisionChange",
    "SignatureVerdict",
    "TimestampProblem",
    "TimestampVerdict",
    "assemble_report",
]

type CertificationState = Literal["kept", "allowed", "broken", "changed"]
"""Whether a certification still holds for the file as it is.

`kept`: nothing follows it. `allowed`: its permissions allow what follows. `broken`: they do not, or a later signature
it rests on does not hold. `changed`: something follows and the program could not judge it, which is never a pass.
"""

type TimestampProblem = Literal["unreadable", "imprint", "signature", "binding", "time"]
"""Why a token does not hold, the first of these: it (or a certificate it carries) does not read, it covers another
value, its authority's signature does not verify under the certificate it names its signer by (none found, or an
algorithm that is not listed or does not fit the key or the digest), its signed attributes name another certificate, or
its time is outside that certificate's validity."""

_RSA_HASHES: Final[Mapping[str, tuple[type[hashes.HashAlgorithm], ...]]] = {
    # rsaEncryption names no digest (RFC 3370 section 3.2, what `openssl cms` writes), and the report does not carry
    # the signer's digest algorithm: it is one of these, and each is tried
    "1.2.840.113549.1.1.1": (hashes.SHA256, hashes.SHA384, hashes.SHA512),
    "1.2.840.113549.1.1.11": (hashes.SHA256,),  # sha256WithRSAEncryption
    "1.2.840.113549.1.1.12": (hashes.SHA384,),
    "1.2.840.113549.1.1.13": (hashes.SHA512,),
}
_ECDSA_HASHES: Final[Mapping[str, type[hashes.HashAlgorithm]]] = {
    "1.2.840.10045.4.3.2": hashes.SHA256,  # ecdsa-with-SHA256
    "1.2.840.10045.4.3.3": hashes.SHA384,
    "1.2.840.10045.4.3.4": hashes.SHA512,
}
_TOKEN_PROBLEMS: Final[Mapping[TimestampProblem, str]] = {
    "unreadable": "the token cannot be read",
    "imprint": "the token is over another value",
    "signature": "its authority's signature does not verify",
    "binding": "the token names another certificate than its signer's",
    "time": "its time is outside its signer's validity",
}
_SIGNER_SOURCES: Final[tuple[Literal["signature", "known"], ...]] = ("signature", "known")
_TOKEN_SIGNER_SOURCES: Final[tuple[Literal["token", "known"], ...]] = ("token", "known")
_PROVING_WORDS: Final[frozenset[PdfTrustWord]] = frozenset({"site", "trusted"})
_BYTE_RANGE_LENGTH: Final = 4
_UNKNOWN: Final = PdfTrustVerdict("unknown")
_NO_CERTIFICATE: Final = "The signature carries no signer certificate."
_NO_SIGNED_ATTRIBUTES: Final = "The signature has no signed attributes to check."
_OTHER_KEY: Final = "The program's public key of the signer is not its certificate's."


@dataclass(frozen=True, slots=True)
class RevisionChange:
    """One object a later update added, changed or freed: its reference, its kind and the program's short detail."""

    ref: str
    kind: str
    detail: str | None = None


@dataclass(frozen=True, slots=True)
class ReliedOnSignature:
    """A later signature the program relied on, by field and byte range (empty for what could not be read)."""

    field: str
    byte_range: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class LaterRevisions:
    """What the updates after a signature changed.

    `permitted` is whether the certification's permissions allow every change, None for an approval signature.
    `relied_on_signatures` is None when the program names none.
    """

    revisions: int
    changes: tuple[RevisionChange, ...]
    permitted: bool | None
    relied_on_signatures: tuple[ReliedOnSignature, ...] | None


@dataclass(frozen=True, slots=True)
class TimestampVerdict:
    """The RFC 3161 token of a signature, checked for itself (the catalog's `PdfTimestampVerdict`).

    `time` is the time the program read ("" when it could not). `verified` says the token holds over this signature's
    value, `problem` why it does not. `trust` places its authority now, `invalid` for a token that does not hold.
    `signer` is the authority's certificate, None when no certificate is found that signed the token.
    """

    time: str
    tsa: str | None
    covers_signature: bool
    verified: bool
    trust: Literal["site", "trusted", "unknown", "invalid"]
    signer: CertificateSummary | None = None
    signer_source: Literal["token", "known"] | None = None
    problem: TimestampProblem | None = None


@dataclass(frozen=True, slots=True)
class Commitment:
    """What a signature says it commits its signer to: a known type's name, else its OID, and the signer's statement."""

    type: str
    statement: str | None


@dataclass(frozen=True, slots=True)
class AttachmentReport:
    """An embedded file: its name, the SHA-256 of its bytes (base64), its size and its relationship to the document."""

    name: str
    sha256: str
    size: int
    relationship: str | None


@dataclass(frozen=True, slots=True)
class SignatureVerdict:
    """One signature, checked and placed (the catalog's `PdfSignatureVerdict`).

    `value`, `intact`, `trust` and `trusted_at` are the host's; `digest_matches`, `certificate_matches` and
    `covers_document` the program's facts as reported (a missing or non-boolean fact reads false). `reason`, `location`,
    `name`, `signing_time` (`/M`) and `certification` (what the signature certifies the file against, None for an
    approval signature) are the signed revision's, or the file's current ones when `details` is `current`; each is the
    signer's own claim, never used. `changed_after` holds the entries a later update rewrote, with their latest value.
    `signer` is the certificate the signature is checked under and `signer_source` where it came from. `timestamped`
    and `timestamp_time` (the token's genTime) are set only for a token both the program and the host accept, and only
    on an intact signature; `timestamp` is the token's own verdict, None for a signature without one.
    `later_signatures_hold` says whether the later signatures this one's changes rest on hold.
    `trust_reason` is the policy's note when the chain was not judged as asked (a proven time later than now was not
    used); None otherwise. It is the report's own member: no event carries it. `later_revisions` is what the updates
    after the signature changed, None when it covers the file or they could not be read; `certification_state` whether a
    certification still holds, None for an approval signature.
    """

    field: str
    sub_filter: str
    byte_range: tuple[int, ...]
    value: PdfValueVerdict
    value_detail: str | None
    digest_matches: bool
    certificate_matches: bool
    covers_document: bool
    intact: bool
    trust: PdfTrustWord
    details: Literal["signed", "current"]
    changed_after: Mapping[str, str | None]
    later_signatures_hold: bool
    signer: CertificateSummary | None = None
    signer_source: Literal["signature", "known"] | None = None
    trusted_at: datetime | None = None
    signed_document_id: str | None = None
    reason: str | None = None
    location: str | None = None
    name: str | None = None
    signing_time: str | None = None
    commitment: Commitment | None = None
    timestamped: bool = False
    timestamp_time: datetime | None = None
    timestamp: TimestampVerdict | None = None
    certification: str | None = None
    trust_reason: str | None = None
    later_revisions: LaterRevisions | None = None
    certification_state: CertificationState | None = None


@dataclass(frozen=True, slots=True)
class PdfVerifyReport:
    """What `PdfService.verify` reports of a file (the catalog's `PdfVerifyReport`); never the file itself.

    `sha256` (lowercase hex) and `size` name the file. `document_id` is the `signedDocumentId` of the first intact
    signature that carries one (`document_id_source` `signed`), else the file's current claim (`current`), else None.
    `warnings` are the program's messages, then the host's (a timestamp not counted). `attachments` are the files
    embedded in it. `trust_policy` summarises the policy the signers were placed under.
    """

    sha256: str
    size: int
    signatures: tuple[SignatureVerdict, ...]
    document_id: str | None
    document_id_source: Literal["signed", "current"] | None
    warnings: tuple[str, ...]
    attachments: tuple[AttachmentReport, ...]
    trust_policy: PdfTrustPolicySummary


@dataclass(frozen=True, slots=True)
class _Facts:
    """What one report says before the relied-on signatures are followed."""

    field: str
    byte_range: tuple[int, ...] | None
    value: PdfValueVerdict
    value_detail: str | None
    digest_matches: bool
    certificate_matches: bool
    covers_document: bool
    later: LaterRevisions | None


@dataclass(frozen=True, slots=True)
class _Stamp:
    """A token both sides accepted: its time and where its authority stands now."""

    gen_time: datetime
    authority: PdfTrustWord


@dataclass(frozen=True, slots=True)
class _Token:
    """A signature's token, checked: its verdict, the accepted token, and why it is not accepted (for a warning)."""

    verdict: TimestampVerdict
    stamp: _Stamp | None = None
    problem: str | None = None


@dataclass(frozen=True, slots=True)
class _Details:
    """A signature dictionary's entries, from the revision that was signed when the program could read it."""

    source: Literal["signed", "current"]
    reason: str | None
    location: str | None
    name: str | None
    signing_time: str | None
    certification: str | None
    changed_after: Mapping[str, str | None]


def assemble_report(
    data: bytes,
    verified: PdfVerified,
    *,
    policy: PdfTrustPolicy,
    now: datetime,
    known_certificates: Sequence[bytes] = (),
) -> PdfVerifyReport:
    """Return the report of `data` from the program's `verified` answer, judged at `now` under `policy`.

    `known_certificates` are the DER certificates the program was given (knowing is not trusting): a token's signer is
    looked for among them as well as among the ones it carries.
    """
    reports = tuple(verified.signatures)
    facts = tuple(_facts_of(report) for report in reports)
    followed = tuple(
        _details_of(report, covers_document=fact.covers_document) for report, fact in zip(reports, facts, strict=True)
    )
    states: tuple[CertificationState | None, ...] = tuple(
        _certification_state(details, fact, facts) for details, fact in zip(followed, facts, strict=True)
    )
    intact = _intact_all(facts, states)
    warnings: list[str] = [warning.message for warning in verified.warnings]
    verdicts: list[SignatureVerdict] = []
    known = tuple(known_certificates)
    for report, fact, details, state, whole in zip(reports, facts, followed, states, intact, strict=True):
        token = _token_of(report, known, policy, now)
        # a token over a broken signature proves nothing: only an intact signature is timestamped
        stamp = token.stamp if token is not None and whole else None
        if whole and token is not None and token.problem is not None:
            warnings.append(
                f"The timestamp of the signature {fact.field or '(unnamed)'} is not counted: {token.problem}."
            )
        trust = _trust_of(report, policy, now, stamp) if whole else _UNKNOWN
        signer = summary_of(_signer_certificate(report))
        verdicts.append(
            SignatureVerdict(
                field=fact.field,
                sub_filter=_text(report.get("subFilter")) or "",
                byte_range=fact.byte_range or (),
                value=fact.value,
                value_detail=fact.value_detail,
                digest_matches=fact.digest_matches,
                certificate_matches=fact.certificate_matches,
                covers_document=fact.covers_document,
                intact=whole,
                trust=trust.word,
                details=details.source,
                later_signatures_hold=_later_signatures_hold(fact, facts),
                signer=signer,
                signer_source=_one_of(report.get("signerSource"), _SIGNER_SOURCES) if signer is not None else None,
                trusted_at=trust.trusted_at,
                signed_document_id=_text(report.get("signedDocumentId")),
                reason=details.reason,
                location=details.location,
                name=details.name,
                signing_time=details.signing_time,
                changed_after=details.changed_after,
                commitment=_commitment(report.get("commitment")),
                timestamped=stamp is not None,
                timestamp_time=stamp.gen_time if stamp is not None else None,
                timestamp=token.verdict if token is not None else None,
                certification=details.certification,
                trust_reason=trust.reason,
                later_revisions=fact.later,
                certification_state=state,
            )
        )
    document_id, source = _document_id(reports, intact, verified.document_id)
    return PdfVerifyReport(
        sha256=hashlib.sha256(data).hexdigest(),
        size=len(data),
        signatures=tuple(verdicts),
        document_id=document_id,
        document_id_source=source,
        warnings=tuple(warnings),
        attachments=_attachments(verified.attachments),
        trust_policy=policy.summary(),
    )


# -- the value ---------------------------------------------------------------------------------------------------------


def _decoded(value: object) -> bytes | None:
    """Return the bytes of a non-empty strict base64 text, else None."""
    if not isinstance(value, str) or not value:
        return None
    try:
        data = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        return None
    return data or None


def _flag(report: Mapping[str, JsonValue], key: str) -> bool:
    return report.get(key) is True


def _byte_range(value: object) -> tuple[int, ...] | None:
    if not isinstance(value, list) or len(cast("list[object]", value)) != _BYTE_RANGE_LENGTH:
        return None
    items = cast("list[object]", value)
    if not all(isinstance(item, int) and not isinstance(item, bool) for item in items):
        return None
    return tuple(cast("list[int]", items))


def _facts_of(report: Mapping[str, JsonValue]) -> _Facts:
    value, detail = _value_of(report)
    covers_document = _flag(report, "coversDocument")
    return _Facts(
        field=_text(report.get("field")) or "",
        byte_range=_byte_range(report.get("byteRange")),
        value=value,
        value_detail=detail,
        digest_matches=_flag(report, "digestMatches"),
        certificate_matches=_flag(report, "certificateMatches"),
        covers_document=covers_document,
        later=None if covers_document else _later_revisions(report.get("laterRevisions")),
    )


def _signer_certificate(report: Mapping[str, JsonValue]) -> bytes | None:
    """Return the DER of the certificate the program names as the signer's, or None."""
    signer = report.get("signer")
    return _decoded(signer.get("certificate")) if isinstance(signer, dict) else None


def _value_of(  # noqa: PLR0911 - one answer per refusal
    report: Mapping[str, JsonValue],
) -> tuple[PdfValueVerdict, str | None]:
    """Check `toBeVerified` under the key of the signer's certificate; `unchecked`, with why, when it cannot be."""
    signer, certificate = report.get("signer"), _signer_certificate(report)
    if not isinstance(signer, dict) or certificate is None:
        return "unchecked", _NO_CERTIFICATE
    try:
        spki = _der.read_certificate(certificate).spki
    except ValueError:
        return "unchecked", _NO_CERTIFICATE
    to_be_verified, value = _decoded(report.get("toBeVerified")), _decoded(report.get("signature"))
    if to_be_verified is None or value is None:
        return "unchecked", _NO_SIGNED_ATTRIBUTES
    algorithm = _text(report.get("signatureAlgorithm")) or ""
    rsa_hashes, ec_hash = _RSA_HASHES.get(algorithm), _ECDSA_HASHES.get(algorithm)
    if rsa_hashes is None and ec_hash is None:
        return "unchecked", f"The signature algorithm {algorithm or '?'} is not checked here."
    # `publicKey` is required by the ABI: a missing or unreadable one, or one that is not the certificate's, leaves no
    # one key to check under
    if _decoded(signer.get("publicKey")) != spki:
        return "unchecked", _OTHER_KEY
    try:
        key = _der.public_key_of(spki)
    except ValueError:
        return "invalid", None  # a key no algorithm of the list is for
    try:
        if rsa_hashes is not None and isinstance(key, rsa.RSAPublicKey):
            return ("valid" if _rsa_holds(key, value, to_be_verified, rsa_hashes) else "invalid"), None
        if ec_hash is not None and isinstance(key, ec.EllipticCurvePublicKey):
            key.verify(value, to_be_verified, ec.ECDSA(ec_hash()))
            return "valid", None
    except (InvalidSignature, ValueError, TypeError, UnsupportedAlgorithm):
        return "invalid", None
    return "invalid", None  # an RSA algorithm over an EC key, or the reverse


def _rsa_holds(
    key: rsa.RSAPublicKey, value: bytes, signed: bytes, digests: Sequence[type[hashes.HashAlgorithm]]
) -> bool:
    """Say whether `value` is a PKCS#1 v1.5 signature of `signed` under `key`, over one of `digests`."""
    for digest in digests:
        try:
            key.verify(value, signed, padding.PKCS1v15(), digest())
        except InvalidSignature:
            continue
        return True
    return False


# -- intact ------------------------------------------------------------------------------------------------------------


def _intact_all(facts: Sequence[_Facts], states: Sequence[CertificationState | None]) -> tuple[bool, ...]:
    """Whether each signature holds, each one judged once.

    The relied-on signatures form a graph the file chooses. A depth-first walk keeps every answer it reaches and the
    signatures on its current path: reaching one on the path is a cycle, which reads not intact, and reaching one
    already judged reads its answer. The verdicts are those of following every path (a signature in a cycle, or
    relying on one, is not intact; one two paths reach is not a cycle), in time linear in the signatures and their
    relied-on entries.
    """
    # a signature whose certification is broken is not intact, whatever it relies on
    judged = {index: False for index, state in enumerate(states) if state == "broken"}
    path: set[int] = set()
    for index in range(len(facts)):
        _intact(index, facts, judged, path)
    return tuple(judged[index] for index in range(len(facts)))


def _intact(index: int, facts: Sequence[_Facts], judged: dict[int, bool], path: set[int]) -> bool:
    """Whether signature `index` holds, following the signatures its permitted later changes rely on."""
    known = judged.get(index)
    if known is not None:
        return known
    path.add(index)
    try:
        whole = _holds(index, facts, judged, path)
    finally:
        path.discard(index)
    judged[index] = whole
    return whole


def _holds(  # noqa: PLR0911 - one answer per refusal
    index: int, facts: Sequence[_Facts], judged: dict[int, bool], path: set[int]
) -> bool:
    fact = facts[index]
    if not _sound(fact):
        return False
    if fact.covers_document:
        return True
    later = fact.later
    if later is None or later.permitted is not True or later.relied_on_signatures is None:
        # nothing tells what followed, the certification does not permit it, or the signatures it relies on (required by
        # the ABI) are not named
        return False
    for entry in later.relied_on_signatures:
        if not entry.field:
            return False  # an entry the program could not match counts as an invalid signature
        matches = [
            other
            for other, candidate in enumerate(facts)
            if other != index and candidate.field == entry.field and candidate.byte_range == entry.byte_range
        ]
        if not matches or any(other in path for other in matches):
            return False  # unmatched, or a signature on the current path: a cycle
        if not all(_intact(other, facts, judged, path) for other in matches):
            return False
    return True


def _sound(fact: _Facts) -> bool:
    """Whether the digest, the binding and the value hold, whatever follows the signature."""
    return fact.value == "valid" and fact.digest_matches and fact.certificate_matches


# -- what follows a signature ------------------------------------------------------------------------------------------


def _later_revisions(value: object) -> LaterRevisions | None:
    """Read the program's `laterRevisions`; None when it is no such record."""
    if not isinstance(value, dict):
        return None
    record = cast("dict[str, object]", value)
    revisions = record.get("revisions")
    if not isinstance(revisions, int) or isinstance(revisions, bool):
        return None
    relied, permitted = record.get("reliedOnSignatures"), record.get("permitted")
    return LaterRevisions(
        revisions=revisions,
        changes=tuple(
            RevisionChange(ref=_text(change.get("ref")) or "", kind=kind, detail=_text(change.get("detail")))
            for change in _records(record.get("changes"))
            if (kind := _text(change.get("kind"))) is not None
        ),
        permitted=permitted if isinstance(permitted, bool) else None,
        relied_on_signatures=tuple(map(_relied_on, _list(cast("object", relied))))
        if isinstance(relied, list)
        else None,
    )


def _relied_on(entry: object) -> ReliedOnSignature:
    """Read one `reliedOnSignatures` entry; one that cannot be read names no signature."""
    record = cast("dict[str, object]", entry) if isinstance(entry, dict) else {}
    return ReliedOnSignature(_text(record.get("field")) or "", _byte_range(record.get("byteRange")) or ())


def _records(value: object) -> list[dict[str, object]]:
    return [cast("dict[str, object]", item) for item in _list(value) if isinstance(item, dict)]


def _text(value: object) -> str | None:
    return value if isinstance(value, str) else None


def _one_of[Word: str](value: object, words: Sequence[Word]) -> Word | None:
    return next((word for word in words if word == value), None)


def _permissions(certification: object) -> str | None:
    """Return the DocMDP permissions of a `certification` record, or None."""
    return (
        _text(cast("dict[str, object]", certification).get("permissions")) if isinstance(certification, dict) else None
    )


def _details_of(report: Mapping[str, JsonValue], *, covers_document: bool) -> _Details:
    """Return the signature's own entries as they were signed, and the ones a later update rewrote.

    A later update may define the signature's dictionary again: what was signed is the program's `signedRevision`.
    """
    signed = report.get("details") != "current"  # `current`: the signed revision could not be read
    entries: Mapping[str, JsonValue] = report
    revision = report.get("signedRevision")
    if signed and not covers_document and isinstance(revision, dict):
        entries = revision
    changed = report.get("changedAfter")
    return _Details(
        source="signed" if signed else "current",
        reason=_text(entries.get("reason")),
        location=_text(entries.get("location")),
        name=_text(entries.get("name")),
        signing_time=_text(entries.get("signingTime")),
        certification=_permissions(entries.get("certification")),
        changed_after={
            key: _permissions(now) if isinstance(now, dict) else _text(now)
            for key, now in (changed.items() if signed and isinstance(changed, dict) else ())
        },
    )


def _commitment(value: object) -> Commitment | None:
    if not isinstance(value, dict):
        return None
    record = cast("dict[str, object]", value)
    return Commitment(_text(record.get("type")) or "", _text(record.get("statement")))


def _attachments(reports: Sequence[Mapping[str, JsonValue]]) -> tuple[AttachmentReport, ...]:
    """Read the program's `attachments`; an entry of another shape is not reported rather than reported wrong."""
    found: list[AttachmentReport] = []
    for report in reports:
        name, sha256, size = report.get("name"), report.get("sha256"), report.get("size")
        if isinstance(name, str) and isinstance(sha256, str) and isinstance(size, int) and not isinstance(size, bool):
            found.append(AttachmentReport(name, sha256, size, _text(report.get("relationship"))))
    return tuple(found)


def _certification_state(details: _Details, fact: _Facts, facts: Sequence[_Facts]) -> CertificationState | None:
    """Whether a certification still holds (ISO 32000-1 section 12.8.2.2, DocMDP); None for an approval signature."""
    if details.certification is None:
        return None
    if fact.covers_document:
        return "kept"
    if details.changed_after or details.certification == "noChanges" or not _later_signatures_hold(fact, facts):
        return "broken"
    later = fact.later
    if later is None:
        return "changed"
    if later.permitted is False or any(change.kind == "signature-dictionary" for change in later.changes):
        return "broken"
    return "allowed" if later.permitted else "changed"


def _later_signatures_hold(fact: _Facts, facts: Sequence[_Facts]) -> bool:
    """Whether the digest, the binding and the value of every later signature this one's changes rest on hold.

    Those are the ones the program names; when it names none, every signature whose `/Contents` starts after the end of
    this one's signed revision.
    """
    if fact.later is not None and fact.later.relied_on_signatures is not None:
        for entry in fact.later.relied_on_signatures:
            found = [other for other in facts if other.byte_range is not None and other.byte_range == entry.byte_range]
            if not found or not all(map(_sound, found)):
                return False
        return True
    if fact.byte_range is None:
        return True
    end = fact.byte_range[2] + fact.byte_range[3]
    return all(_sound(other) for other in facts if other.byte_range is not None and other.byte_range[1] >= end)


# -- the token ---------------------------------------------------------------------------------------------------------


def _token_of(
    report: Mapping[str, JsonValue], known: Sequence[bytes], policy: PdfTrustPolicy, now: datetime
) -> _Token | None:
    """Return the signature's token, checked for itself; None for a signature without one.

    The program's facts and the host's own check must agree. The problems are looked for in the order of
    `TimestampProblem`, and the first is the one told: every host reports the same one.
    """
    timestamp = report.get("timestamp")
    if timestamp is None:
        return None
    entries = timestamp if isinstance(timestamp, dict) else {}
    covers = _flag(entries, "coversSignature")
    time = _text(entries.get("time")) or ""
    tsa = _text(entries.get("tsa"))
    source = _one_of(entries.get("signerSource"), _TOKEN_SIGNER_SOURCES)

    def failed(problem: TimestampProblem, signer: CertificateSummary | None = None) -> _Token:
        verdict = TimestampVerdict(time, tsa, covers, False, "invalid", signer, source, problem)
        return _Token(verdict, problem=_TOKEN_PROBLEMS[problem])

    token_der, value = _decoded(entries.get("token")), _decoded(report.get("signature"))
    # without the authority's signed attributes and signature the program could not read who signed the token
    unread = not _decoded(entries.get("toBeVerified")) or not _decoded(entries.get("signature"))
    if not token_der or not value or unread or not _is_instant(time):
        return failed("unreadable")
    try:
        token = TimestampToken.parse(token_der)
    except ValueError:
        return failed("unreadable")
    found = token.verify_over(value, known)
    leaf = token.signer_certificate(known)  # the certificate `verify_over` judged the token under
    signed = (
        "signature" not in found
        and leaf is not None
        and _flag(entries, "messageDigestMatches")
        and _flag(entries, "contentTypeMatches")
    )
    signer = summary_of(leaf) if signed else None
    problem: TimestampProblem | None = None
    if not covers or "imprint" in found:
        problem = "imprint"
    elif not signed:
        problem = "signature"
    elif not _flag(entries, "certificateMatches") or "binding" in found or _signer_certificate(entries) != leaf:
        problem = "binding"
    elif "time" in found:
        problem = "time"
    if problem is not None or leaf is None:
        return failed(problem or "signature", signer)
    carried = [item for item in map(_decoded, _list(entries.get("certificates"))) if item is not None]
    authority = policy.judge_authority(_chain(leaf, [*carried, *token.certificates, *known]), now=now).word
    placed = authority if authority == "site" or authority == "trusted" else "unknown"  # noqa: PLR1714 - narrows the type
    return _Token(TimestampVerdict(time, tsa, covers, True, placed, signer, source), _Stamp(token.gen_time, authority))


def _is_instant(text: str) -> bool:
    """Whether `text` reads as an ISO 8601 instant, zone included."""
    try:
        return datetime.fromisoformat(text).tzinfo is not None
    except ValueError:
        return False


def _list(value: object) -> list[object]:
    return cast("list[object]", value) if isinstance(value, list) else []


def _chain(leaf: bytes, others: Sequence[bytes]) -> tuple[bytes, ...]:
    """Return `leaf` then the other certificates, each once."""
    seen = {leaf}
    chain = [leaf]
    for item in others:
        if item not in seen:
            seen.add(item)
            chain.append(item)
    return tuple(chain)


# -- trust -------------------------------------------------------------------------------------------------------------


def _trust_of(
    report: Mapping[str, JsonValue], policy: PdfTrustPolicy, now: datetime, stamp: _Stamp | None
) -> PdfTrustVerdict:
    """Judge the signer's chain (the program's signer certificate, then the carried ones) under `policy`."""
    leaf = _signer_certificate(report)
    if leaf is None:
        return _UNKNOWN
    carried = [item for item in map(_decoded, _list(report.get("certificates"))) if item is not None]
    proven: datetime | None = None
    if (
        stamp is not None
        and policy.validation_time is PdfValidationTime.SIGNING_TIME
        and stamp.authority in _PROVING_WORDS
    ):
        proven = stamp.gen_time
    return policy.judge(_chain(leaf, carried), now=now, proven_time=proven)


# -- the document id ---------------------------------------------------------------------------------------------------


def _document_id(
    reports: Sequence[Mapping[str, JsonValue]], intact: Sequence[bool], current: str | None
) -> tuple[str | None, Literal["signed", "current"] | None]:
    for report, whole in zip(reports, intact, strict=True):
        signed = report.get("signedDocumentId")
        if whole and isinstance(signed, str) and signed:
            return signed, "signed"
    if current is not None:
        return current, "current"
    return None, None
