"""The seal : who signs what, and how.

`datum.pdf.seal.*` presets what the service signs. Which key:

- `render` and `fill` of POSTED answers (nothing stored): the throwaway "Datum test seal", made once when the seal is
  built, unless `posted_answers` is true; its reason is always `TEST_SEAL_REASON`;
- `render_submission` (an accepted submission): the server's key, never the test seal;
- `sign`: the server's key whatever `enabled` and `layouts` say ("keeps its explicit shape": the seal's settings, its
  own route).

What is sealed: the layouts the preset covers, and every layout with a `signature` block of its own, whatever `enabled`
and `layouts` say. The block's keys (`LAYOUT_KEYS`) win over the preset's, except `certify`: the stricter of the two is
used (`Certify.stricter`), so a layout may tighten the host's lock, never loosen it. The block asks a token with
`timestamp: true`, and its `false` does not switch off one the preset asks for.
On a server with no key a layout that asks for a signature is printed unsigned with a warning, and one that requires it
is the 503.

A server with no key seals nothing: every PDF it would have sealed is `PdfUnavailableError` (503
`server.unavailable`), before the program runs when the layout is known by then (`datum.W013` says so at start). The one
exception is asked for by name: an application that gives `TestSealSigner()` as its `pdf_signer` has its posted answers
sealed with that test certificate, for development; it is not a key of the server's, so `sign` and `render_submission`
stay the 503. `layouts` lists the sealed layouts (empty: every one). The settings reach the program as the
request's `signature` member: the certificates, `certify`, `reason`, `location`, `appearance` (`false` for
`visible=false`, the program's default drawing for `true`, the layout's choice when unset) and `timestamp`, true when a
token will be asked, so the placeholder has room. The program merges the layout's block under them, so a key the layout
has is left out of the request. The private key never leaves the signer: the seal hands it the
program's `toBeSigned` and takes a value back, held to the program's wire form (`wire_signature_value`) before
`complete`. Before the key signs, the handoff is tied to the prepared bytes (`_require_handoff_over`): the byte range
covers the file but for one gap, the digest is over those ranges, and `toBeSigned` is DER signed attributes whose one
`messageDigest` is that digest. A handoff refused there or for another algorithm than the signer's, a signer with no
certificate, a signer that raises and a value of no shape the program takes are the 500 `signature`
(`PdfSignatureError`); the signer's own exception stays in the log, never on the error or its chain.

The timestamp: the SHA-256 of the signature VALUE, asked of the `Timestamper` with channel `seal` and a
certificate requested; the whole `TimeStampResp` goes to `complete`, which checks it covers the value. A
`TimestampClientError` (a remote authority) or a `TimestampRefusedError` (the in-process one) is the
`sealing.timestamp` warning and the seal goes on without a token; so is a seal that asks a timestamp with no
timestamper, and a token the program refuses or does not embed. Any other raise is not swallowed. The throwaway test
seal is NEVER timestamped: it proves nothing about the server, so it burns no serial, makes no timestamp request and
warns of nothing missing; only the server's key carries a token. `Sealed.note` is the reason code of every seal that
carries none (`SealNote`).

Built on: the standard library (`dataclasses`, `hashlib`, `hmac`, `typing`), `cryptography` (the certificate's name),
`datum_core.pdf.signer` (`TestSealSigner`, `wire_signature_value`, `certificate_chain_pem`) and `datum_core.timestamp`
(`Timestamper`, `TimestampClient`, the two refusals, `signed_attributes_digest`) cover it. No library knows Datum's
seal preset or the order of a two-call signature with an optional token, so `PdfSeal` and its plan are written here;
the timestamper choice is a function.
"""

import hashlib
import hmac
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Final, Literal

from cryptography import x509
from cryptography.x509.oid import NameOID

from datum_core.config.models import Certify, Seal, TsaClientOptions
from datum_core.forms.translations import is_blank
from datum_core.hooks import HookProblem
from datum_core.loggers import PDF
from datum_core.pdf.outcomes import PdfSignatureError, PdfUnavailableError, SealNote, SealWord
from datum_core.pdf.protocols import PdfOperation, PdfSigner
from datum_core.pdf.request import b64
from datum_core.pdf.signer import TestSealSigner, certificate_chain_pem, wire_signature_value
from datum_core.timestamp.attributes import signed_attributes_digest
from datum_core.timestamp.client import TimestampClient, TimestampClientError
from datum_core.timestamp.protocols import Timestamper, TimestampRefusedError, TsaTransport
from datum_sandbox.json import JsonValue
from datum_sandbox.protocol import DatumError, PdfCompleted, PdfKernel, PdfKernelError, PdfSigningHandoff

__all__ = ["TEST_SEAL_REASON", "PdfSeal", "SealPlan", "Sealed", "TimestampSource", "choose_timestamper"]

logger = logging.getLogger(PDF)

type TimestampSource = Literal["custom", "server", "site", "none"]
"""Where a seal's token comes from: the application's `Timestamper`, the client of `datum.pdf.signing.tsa.url`, the
in-process authority, or nowhere (the `info()` word)."""

TEST_SEAL_REASON: Final = "Test PDF, not a submission"
"""The reason a test seal gives, over the layout's and the preset's."""

LAYOUT_KEYS: Final = frozenset(
    {
        "subFilter",
        "field",
        "name",
        "reason",
        "location",
        "contactInfo",
        "appearance",
        "placeholderBytes",
        "commitment",
    }
)
"""The keys of a layout's `signature` block that win over the preset's (`certify` is `_certify_of`'s)."""

_COMMITMENT_TYPES: Final = frozenset({"approval", "origin", "receipt", "delivery", "sender", "creation"})
"""The commitment types the program knows."""

_TIMESTAMP_CODE: Final = "sealing.timestamp"
_NO_TIMESTAMPER: Final = "The seal asked for a timestamp and no timestamper is set up, so the PDF carries none."
_REFUSED: Final = "The timestamp authority did not issue a token, so the PDF carries none."
_UNUSABLE: Final = "The timestamp authority's token is not one for this signature, so the PDF carries none."
_UNUSABLE_REASONS: Final = frozenset({"imprint", "nonce", "policy", "token"})
"""The `TimestampClientError.reason`s of a token that came and does not hold; every other one is no token at all."""
_UNNAMED: Final = "unnamed signer"
_RANGE_LENGTH: Final = 4


def choose_timestamper(
    given: Timestamper | None,
    *,
    options: TsaClientOptions,
    transport: TsaTransport | None = None,
    authority: Timestamper | None = None,
) -> tuple[Timestamper | None, TimestampSource]:
    """Return the seal's timestamper and its word: the application's, else the URL's client, else the authority.

    `options` are `datum.pdf.signing.tsa`; `transport` the outbound POST the client uses (the default one when None);
    `authority` the in-process timestamp authority while `datum.tsa.enabled` (never counted as the application's).
    """
    if given is not None:
        return given, "custom"
    if options.url is not None:
        return TimestampClient(options, transport=transport), "server"
    if authority is not None:
        return authority, "site"
    return None, "none"


@dataclass(frozen=True, slots=True)
class SealPlan:
    """What one call's seal will do: the signer, its word, the program's `signature` settings, and the token asked."""

    signer: PdfSigner = field(repr=False)
    word: SealWord
    settings: Mapping[str, JsonValue]
    timestamp: bool
    """Ask a token (a timestamper exists and the preset asks one)."""
    timestamp_wanted: bool
    """A token is asked for, whether or not there is a timestamper (none: the `sealing.timestamp` warning)."""
    commitment: JsonValue = None
    """The layout's own commitment as the program signed it (`_commitment_of`), which `complete` must repeat."""

    def signature(self) -> dict[str, JsonValue]:
        """Return the request's `signature` member: the certificates (DER, base64, leaf first) and the settings."""
        member: dict[str, JsonValue] = {"certificates": [b64(der) for der in self.signer.certificates()]}
        member.update(self.settings)
        member["timestamp"] = self.timestamp
        return member


@dataclass(frozen=True, slots=True)
class Sealed:
    """A sealed file: its bytes, the signature's field, the signer's name, whether a token is in, the warnings.

    `note` says why no token is in, None when one is.
    """

    pdf: bytes = field(repr=False)
    field_name: str
    signed_by: str
    timestamped: bool
    warnings: tuple[HookProblem, ...] = ()
    note: SealNote | None = None


class PdfSeal:
    """The seal preset over the server's signer, the test seal and the timestamper (see the module text)."""

    __slots__ = ("_settings", "_signer", "_test_seal", "_timestamp_source", "_timestamper")

    def __init__(
        self,
        settings: Seal,
        *,
        signer: PdfSigner | None,
        timestamper: Timestamper | None,
        timestamp_source: TimestampSource | None = None,
        now: Callable[[], datetime] | None = None,
        test_seal: PdfSigner | None = None,
    ) -> None:
        """Keep the preset; make the test seal now when posted answers are sealed with one and none is given.

        `signer` is the server's key (`KeyFilePdfSigner` or the application's `pdf_signer`; a `TestSealSigner` here is
        not a key of the server's: it is the test seal posted answers get). `timestamp_source` defaults to `custom` for
        a given timestamper and `none` else.
        """
        self._settings = settings
        self._signer = None if signer is None or isinstance(signer, TestSealSigner) else signer
        self._timestamper = timestamper
        self._timestamp_source: TimestampSource = timestamp_source or ("none" if timestamper is None else "custom")
        if test_seal is None and isinstance(signer, TestSealSigner):
            test_seal = signer
        if test_seal is None and self._signer is not None and not settings.posted_answers:
            test_seal = TestSealSigner(now=now() if now else None)
        self._test_seal = test_seal

    def __repr__(self) -> str:
        """Name the preset's switches only."""
        return f"PdfSeal(enabled={self._settings.enabled}, server_key={self._signer is not None})"

    @property
    def settings(self) -> Seal:
        """The preset (`datum.pdf.seal`)."""
        return self._settings

    @property
    def server_signer(self) -> PdfSigner | None:
        """The server's key, or None (the test seal is never the server's)."""
        return self._signer

    @property
    def timestamp_source(self) -> TimestampSource:
        """Where tokens come from (`custom`, `server`, `site`, `none`)."""
        return self._timestamp_source

    def certificate_chain(self) -> str | None:
        """Return the server's certificate chain as PEM (leaf first), or None without a key."""
        return None if self._signer is None else certificate_chain_pem(self._signer.certificates())

    # -- the plan ----------------------------------------------------------------------------------------------------

    def covers(self, op: PdfOperation, layout_id: str | None) -> bool | None:
        """Say whether the preset seals a PDF of `op` printed with `layout_id`; None while the layout is unknown."""
        if op == "sign":
            return True
        if not self._settings.enabled:
            return False
        if not self._settings.layouts:
            return True
        if layout_id is None:
            return None
        return layout_id in self._settings.layouts

    def can_sign(self, op: PdfOperation) -> bool:
        """Say whether there is a key for a PDF of `op`: the server's, or the test seal for posted answers."""
        return self._key_of(op)[0] is not None

    def plan(self, op: PdfOperation, layout_id: str | None, block: Mapping[str, JsonValue] | None) -> SealPlan | None:
        """Return how a PDF of `op` printed with `layout_id` is signed, or None for one that is not.

        `block` is the layout's own `signature` block. `PdfUnavailableError` when the preset or a `required` block asks
        for a signature and the server has no key for it.
        """
        covered = bool(self.covers(op, layout_id))
        if not covered and block is None:
            return None
        signer, word = self._key_of(op)
        declared = block or {}
        if signer is None:
            if not covered and declared.get("required") is not True:
                return None
            why = "a PDF was to be sealed" if covered else "a layout requires a signature"
            logger.warning("%s (%s) and the server has no signing key (datum.pdf.signing)", why, op)
            raise PdfUnavailableError("the PDF is to be sealed and the server has no signing key")
        settings = self._signature_settings() if covered else {}
        settings = {key: value for key, value in settings.items() if key not in declared or key not in LAYOUT_KEYS}
        own = _certify_of(declared)
        if own is None:
            settings.pop("certify", None)  # no level is known to be as strict as the word asks
        elif covered:
            settings["certify"] = self._settings.certify.stricter(own).program_word
        if word == "test":
            settings["reason"] = TEST_SEAL_REASON
        # the preset decides: a layout may ask for a token, and its false does not switch off the preset's
        asked = (covered and self._settings.timestamp) or declared.get("timestamp") is True
        wanted = asked and word == "server"  # the test seal proves nothing: no token, no serial
        return SealPlan(
            signer=signer,
            word=word,
            settings=settings,
            timestamp=wanted and self._timestamper is not None,
            timestamp_wanted=wanted,
            commitment=_commitment_of(declared.get("commitment")),
        )

    def _key_of(self, op: PdfOperation) -> tuple[PdfSigner | None, SealWord]:
        if op not in {"sign", "render_submission"} and not (self._settings.posted_answers and self._signer is not None):
            return self._test_seal, "test"
        return self._signer, "server"

    def _signature_settings(self) -> dict[str, JsonValue]:
        preset = self._settings
        settings: dict[str, JsonValue] = {}
        if preset.reason is not None:
            settings["reason"] = preset.reason
        if preset.location is not None:
            settings["location"] = preset.location
        if preset.visible is False:
            settings["appearance"] = False
        elif preset.visible is True:
            settings["appearance"] = {}
        return settings

    # -- the signature -----------------------------------------------------------------------------------------------

    def seal(
        self,
        kernel: PdfKernel,
        plan: SealPlan,
        prepared: bytes,
        handoff: PdfSigningHandoff,
        *,
        open_: Callable[[], bool],
    ) -> Sealed:
        """Sign `handoff` with the plan's signer, ask the token, and have the program embed both into `prepared`.

        `open_` is the stop gate, asked before the key is used: a closed gate is `PdfUnavailableError` (the service
        answers `Unavailable` 503, as for every call after the owner's stop) and nothing is signed.
        """
        signer = plan.signer
        certificates = signer.certificates()
        if not certificates:
            raise PdfSignatureError("the signer names no certificate")
        if handoff.signature_algorithm != signer.algorithm:
            logger.error(
                "the program asked for a %s signature and the signer signs %s",
                handoff.signature_algorithm,
                signer.algorithm,
            )
            raise PdfSignatureError("the program's handoff names another algorithm than the signer's")
        _require_handoff_over(prepared, handoff)
        if not open_():
            raise PdfUnavailableError("the PDF service has stopped; nothing was signed")
        try:
            answered = signer.sign(handoff.to_be_signed)
        except DatumError:
            raise  # a signer that answers in Datum's own terms (unavailable, refused) keeps that answer
        except Exception as error:  # any failure of the application's signer is a seal not made
            # the type only, no traceback: a key store's words may name the key; they go to the debug line
            logger.error("the signer raised %s while signing; nothing was embedded", type(error).__name__)  # noqa: TRY400
            logger.debug("the signer's words: %s", error)
            raise PdfSignatureError("the signer could not sign the handoff") from None
        try:
            value = wire_signature_value(answered, algorithm=handoff.signature_algorithm, certificate=certificates[0])
        except ValueError as error:
            logger.error("the signer's value was refused before complete: %s", error)  # noqa: TRY400 - its words suffice
            raise PdfSignatureError("the signer's value has no shape the program takes") from None
        signing: dict[str, JsonValue] = {
            "certificates": [b64(der) for der in certificates],
            **plan.settings,
            "value": b64(value),
            "toBeSignedDigest": b64(handoff.to_be_signed_digest),
        }
        if plan.commitment is not None:
            signing["commitment"] = plan.commitment
        warnings: list[HookProblem] = []
        token, note = self._token(value, plan, warnings)
        completed = _complete(kernel, prepared, signing, token)
        if token is not None and not completed.timestamped:
            warnings.append(HookProblem(None, _TIMESTAMP_CODE, _UNUSABLE))
            note = "timestamp.unusable"
        return Sealed(
            pdf=completed.pdf,
            field_name=completed.field_name,
            signed_by=signer_name(certificates[0]),
            timestamped=completed.timestamped,
            warnings=tuple(warnings),
            note=note,
        )

    def _token(self, value: bytes, plan: SealPlan, warnings: list[HookProblem]) -> tuple[bytes | None, SealNote | None]:
        """Ask a token over SHA-256 of the value (channel `seal`), or say why there is none.

        One that was asked for and did not come is the `sealing.timestamp` warning too.
        """
        if plan.word == "test":
            return None, "timestamp.testSeal"
        if not plan.timestamp_wanted:
            return None, "timestamp.off"
        timestamper = self._timestamper
        if not plan.timestamp or timestamper is None:
            warnings.append(HookProblem(None, _TIMESTAMP_CODE, _NO_TIMESTAMPER))
            return None, "timestamp.notSetUp"
        try:
            grant = timestamper.request(hashlib.sha256(value).digest(), "sha256", cert_req=True, channel="seal")
        except (TimestampClientError, TimestampRefusedError) as error:
            logger.warning("the seal's timestamp was refused (%s); the PDF carries none", _refusal_word(error))
            unusable = isinstance(error, TimestampClientError) and error.reason in _UNUSABLE_REASONS
            warnings.append(HookProblem(None, _TIMESTAMP_CODE, _UNUSABLE if unusable else _REFUSED))
            return None, "timestamp.unusable" if unusable else "timestamp.unavailable"
        return bytes(grant.response), None


def _certify_of(block: Mapping[str, JsonValue]) -> Certify | None:
    """Return a layout's `certify` as the program reads it, or None for a word it does not know.

    Absent, null, `false` and `""` (the designer's approval signature) name no certification. The program does not use a
    layout with a word it does not know, or, when the block is on the layout's root, refuses to sign it.
    """
    word = block.get("certify")
    if word is None or word is False or word == "":
        return Certify.NONE
    return next((level for level in Certify if isinstance(word, str) and level.program_word == word), None)


def _commitment_of(value: JsonValue) -> dict[str, JsonValue] | None:
    """Return a layout's commitment as the program reads it: a type it knows, and a statement that says something.

    The program prepares the signature with this reading and rebuilds the signed attributes in `complete`, which refuses
    any other: a statement that is blank or no text is none, and a commitment of no known type is no commitment.
    """
    if not isinstance(value, dict):
        return None
    kind, statement = value.get("type"), value.get("statement")
    if not isinstance(kind, str) or kind not in _COMMITMENT_TYPES:
        return None
    if isinstance(statement, str) and not is_blank(statement):
        return {"type": kind, "statement": statement}
    return {"type": kind}


def _complete(kernel: PdfKernel, prepared: bytes, signing: dict[str, JsonValue], token: bytes | None) -> PdfCompleted:
    """Embed the signature and its token; a token the program refuses costs the timestamp, not the seal."""
    pdf: dict[str, JsonValue] = {"data": b64(prepared)}
    if token is None:
        return kernel.complete({"pdf": pdf, "signing": signing})
    try:
        return kernel.complete({"pdf": pdf, "signing": {**signing, "timestamp": {"token": b64(token)}}})
    except PdfKernelError as error:
        logger.warning("the PDF program refused the seal's timestamp (%s); the PDF carries none", error.code)
    return kernel.complete({"pdf": pdf, "signing": signing})


def _require_handoff_over(prepared: bytes, handoff: PdfSigningHandoff) -> None:
    """Raise `PdfSignatureError` unless `handoff` is over `prepared`; asked before the key signs anything.

    `complete` re-derives it all from the bytes, but only after the key has made a value, so the key would otherwise
    sign what the sandboxed program handed out. The byte range is `[0, a, b, c]` with `a < b` and `b + c` the file's
    length (one gap, reaching the end, as `complete` requires); `digest` is the SHA-256 over those ranges;
    `to_be_signed_digest` is the SHA-256 of `to_be_signed`; and `to_be_signed` is DER signed attributes holding
    exactly one `messageDigest` whose one value is that digest. So a program answer shaped otherwise (a bug reachable
    from answer values or a template) cannot make the key sign attributes of anything but the file delivered.
    """
    problem = _handoff_problem(prepared, handoff)
    if problem is not None:
        logger.error("the program's signing handoff was refused before signing: %s", problem)
        raise PdfSignatureError("the program's signing handoff is not over the prepared file")


def _handoff_problem(prepared: bytes, handoff: PdfSigningHandoff) -> str | None:
    offsets: tuple[object, ...] = handoff.byte_range  # a kernel middleware may hand over any shape
    if len(offsets) != _RANGE_LENGTH or not all(type(offset) is int and offset >= 0 for offset in offsets):
        return "the byte range is not four offsets"
    start, gap, resume, tail = handoff.byte_range
    if start != 0 or gap >= resume or resume + tail != len(prepared):
        return "the byte range does not cover the prepared file but for one gap"
    digest = hashlib.sha256(prepared[:gap] + prepared[resume:]).digest()
    if not hmac.compare_digest(digest, handoff.digest):
        return "the digest is not the digest of the prepared file"
    if not hmac.compare_digest(hashlib.sha256(handoff.to_be_signed).digest(), handoff.to_be_signed_digest):
        return "the toBeSignedDigest is not the digest of what it handed out to sign"
    in_attributes = signed_attributes_digest(handoff.to_be_signed)
    if in_attributes is None or not hmac.compare_digest(digest, in_attributes):
        return "the signed attributes it handed out are not over the prepared file"
    return None


def _refusal_word(error: TimestampClientError | TimestampRefusedError) -> str:
    return error.failure if isinstance(error, TimestampRefusedError) else error.reason


def signer_name(certificate: bytes) -> str:
    """Return a certificate's common name, else its RFC 4514 subject (the signer a printed PDF names)."""
    try:
        subject = x509.load_der_x509_certificate(certificate).subject
    except ValueError:
        return _UNNAMED
    names = subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    if names:
        value = names[0].value
        return value if isinstance(value, str) else value.decode("utf-8", "replace")
    return subject.rfc4514_string() or _UNNAMED
