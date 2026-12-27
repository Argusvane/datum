/**
 * The submission signing provider over WebAuthn: the canonical
 * string the runtime hands over is hashed, the hash is the challenge, the person's passkey or
 * security key signs, and everything returned is archived on the `SignatureResult`. One
 * ceremony per submission — a passkey stands for the person, not for each declared
 * participant, so the result names the first participant (or "submitter").
 *
 * The other half, `verifyWebAuthnSubmission`, is what a server does with a delivered
 * document: recompute the scoped canonical string, hash it, and run the relying party's checks.
 *
 * `discoverable: true` signs with an empty `allowCredentials` when the page
 * knows no credential, so the browser offers any passkey the visitor has for the rpId; the
 * archived assertion names the credential chosen and its user handle, and the server looks
 * the key up by that id. WebAuthn does not say whether the visitor had no passkey or closed
 * the prompt (a privacy rule): both are `cancelled`, after which a host offers to create one.
 */
import { sha256 } from "../../core/crypto/sha256.js";
import {
  signatureFormatOf,
  signedCanonicalForSignature,
  type CanonicalSubmission
} from "../../core/submission/canonical-submission.js";
import {
  signingStatementOf,
  type SignatureResult,
  type SignedSubmissionDocument,
  type SigningProvider,
  type SigningRequest,
  type SubmissionSigningFormat,
  type SubmissionSigningScope
} from "../../core/submission/signing.js";
import { COSE_ALGORITHM, type WebAuthnAssertion } from "../../core/submission/webauthn-assertion.js";
import { isRecord } from "../../core/util/values.js";
import {
  requestAssertion,
  verifyAssertion,
  type AssertionVerdict,
  type WebAuthnCredentialReference
} from "./assertion.js";
import { WebAuthnError } from "./errors.js";

export const WEBAUTHN_SIGNING_PROVIDER_ID = "webauthn";

/** `webauthn-es256` / `webauthn-rs256`: what a `SignatureResult.algorithm` says for a WebAuthn signature. */
export function webAuthnAlgorithmName(algorithm: number): string {
  if (algorithm === COSE_ALGORITHM.RS256) {
    return "webauthn-rs256";
  }
  return algorithm === COSE_ALGORITHM.ES256 ? "webauthn-es256" : `webauthn-cose${algorithm}`;
}

export interface WebAuthnSigningProviderOptions {
  /** The provider id a button's `signature` option or `submit({ signWith })` names; `"webauthn"` unless told otherwise. */
  id?: string;
  rpId: string;
  /**
   * The credentials the person may sign with, read at each submission — a store's current
   * list. Required unless `discoverable`; an empty list without `discoverable` fails as
   * `no_credentials`.
   */
  credentials?: () => readonly WebAuthnCredentialReference[];
  /**
   * Sign with any discoverable passkey the visitor has for the rpId when `credentials` gives
   * none: `allowCredentials` is empty and the browser offers the choice. A listed
   * credential still narrows the prompt to the list. An assertion from a credential the list
   * does not name is archived with ES256 assumed and no public key: the verifier uses the key
   * it registered for that credential id, and that key's type says its algorithm.
   */
  discoverable?: boolean;
  userVerification?: UserVerificationRequirement;
  timeout?: number;
  /** The participant the signature is attributed to; the first declared one, else "submitter", when absent. */
  participantId?: string;
  credentialsContainer?: CredentialsContainer;
  now?: () => Date;
  /** Told what signed, so a store can record the use and the counter. */
  onSigned?: (assertion: WebAuthnAssertion, request: SigningRequest) => void;
}

export function createWebAuthnSigningProvider(options: WebAuthnSigningProviderOptions): SigningProvider {
  const now = options.now ?? (() => new Date());
  return {
    id: options.id ?? WEBAUTHN_SIGNING_PROVIDER_ID,
    async sign(request: SigningRequest): Promise<SignatureResult[]> {
      const credentials = options.credentials?.() ?? [];
      if (credentials.length === 0 && !options.discoverable) {
        throw new WebAuthnError("no_credentials", "No passkey or security key is registered to sign with.");
      }
      const challenge = sha256(new TextEncoder().encode(request.canonical));
      const assertion = await requestAssertion({
        challenge,
        rpId: options.rpId,
        allowCredentials: credentials,
        ...(options.userVerification ? { userVerification: options.userVerification } : {}),
        ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
        ...(options.credentialsContainer ? { credentials: options.credentialsContainer } : {}),
        now
      });
      options.onSigned?.(assertion, request);
      const statement = signingStatementOf(request.statement);
      return [
        {
          participantId: options.participantId ?? request.participants[0]?.id ?? "submitter",
          algorithm: webAuthnAlgorithmName(assertion.algorithm),
          signature: assertion.signature,
          signedAt: now().getTime(),
          format: request.format,
          ...(statement !== undefined ? { statement } : {}),
          webauthn: assertion
        }
      ];
    }
  };
}

export interface VerifyWebAuthnSubmissionOptions {
  /** The origins the client may have written into the assertion; the page's own for a page verifying itself. */
  expectedOrigins: readonly string[];
  rpId: string;
  /**
   * The registered public key (SPKI DER base64) for a credential id, and its COSE algorithm
   * (absent: the key's type says, RSA RS256 and EC ES256). A credential it returns nothing for
   * is not registered: its signature is invalid, whatever key the assertion carries. Left out,
   * each signature is checked with the key archived in it, which proves only that the signer
   * holds that key.
   */
  publicKeyFor?: (credentialId: string) => { publicKey: string; algorithm?: number } | undefined;
  requireUserVerification?: boolean;
  /**
   * The scope (or scopes) a signature must have been made under; default `"envelope"`, the scope
   * that covers the whole document. A signature under another scope is invalid (`checks.scope`
   * false): a `"values"` signature covers the form and the answers but not, say, the locale they
   * were given in, so a document changed there would still verify.
   */
  expectedScope?: SubmissionSigningScope | readonly SubmissionSigningScope[];
  /**
   * The signing statement every signature must cover, word for word. Left out, any statement (or
   * none) is accepted and reported in `statement` for the caller to judge.
   */
  expectedStatement?: string;
  subtle?: SubtleCrypto;
}

/** One WebAuthn signature on a delivered document, verified. */
export interface WebAuthnSubmissionVerdict extends AssertionVerdict {
  /**
   * Where the signature sits in the document's `signatures` list. A caller pairs a verdict with
   * its signature by this index, never by `participantId` or `credentialId`: those are labels
   * the signature does not cover, so a copy can repeat them.
   */
  signatureIndex: number;
  participantId: string;
  credentialId: string;
  algorithm: string;
  /**
   * The key the signature was checked with: `"registered"`, what `publicKeyFor` returned, or
   * `"archived"`, the one the assertion carries (only when `publicKeyFor` is left out). Absent
   * when no key was at hand. A host that trusts only its own keys requires `"registered"`.
   */
  key?: "registered" | "archived";
  /** The format the signature was checked under: its own, else the wrapper's; absent when neither is readable (the verdict is then invalid). */
  format?: SubmissionSigningFormat;
  /** The signing statement the signature covers, when it has one. */
  statement?: string;
  /**
   * The assertion's checks, and two of the document's: `scope`, whether the signature was made
   * under a scope `expectedScope` allows, and `statement`, whether it covers `expectedStatement`
   * (true when none is expected). `participantId`, `algorithm` and the signature's `signedAt` are
   * labels the signature does not cover.
   */
  checks: AssertionVerdict["checks"] & { scope: boolean; statement: boolean };
}

/** The scopes a verifier allows: `envelope` when none is named. */
function scopesOf(
  given: SubmissionSigningScope | readonly SubmissionSigningScope[] | undefined
): readonly SubmissionSigningScope[] {
  if (given === undefined) {
    return ["envelope"];
  }
  return typeof given === "string" ? [given] : given;
}

/** The reason on a signature with no key at hand: no lookup, and none archived in it. */
const NO_KEY = "no public key is known for this credential";

/** The verdict on a signature no check could run on: every check failed, no flags read. */
function unreadVerdict(reason: string): AssertionVerdict {
  return {
    valid: false,
    checks: {
      type: false,
      challenge: false,
      origin: false,
      crossOrigin: false,
      rpId: false,
      userPresent: false,
      userVerified: false,
      backupState: false,
      publicKey: false,
      signature: false
    },
    flags: {
      userPresent: false,
      userVerified: false,
      backupEligible: false,
      backedUp: false,
      attestedCredentialData: false,
      extensionData: false
    },
    signCount: 0,
    reason
  };
}

/** The reason on a signature whose format is unreadable ({@link signatureFormatOf}). */
export const UNREADABLE_FORMAT =
  'the signature names no signing format this engine signs under (a known scope, canonicalization "jcs")';

/**
 * Verifies every WebAuthn signature on a delivered document — an envelope with embedded
 * `signatures`, or a wrapper document — the way a server would: the scoped canonical string is
 * recomputed from the document, hashed, and compared to the archived challenge; then origin,
 * rpId, presence, verification and the signature itself. Each signature is rebuilt under its
 * own format (its scope, in RFC 8785) and with its own statement. A signature whose format is
 * unreadable — none, another canonicalization than `"jcs"`, an unknown scope — is invalid: its
 * challenge check fails, since no text can be rebuilt to compare it with. A signature that
 * cannot be read (its client data or authenticator data), or that has no key at hand, is an
 * invalid verdict with the reason, and the others are still checked. Signatures from other
 * providers (and entries that are not objects) are left out of the list, so each verdict names
 * its signature by `signatureIndex`. Throws only when there is no WebCrypto.
 */
export async function verifyWebAuthnSubmission(
  document: CanonicalSubmission | SignedSubmissionDocument,
  options: VerifyWebAuthnSubmissionOptions
): Promise<WebAuthnSubmissionVerdict[]> {
  const signatures = "payload" in document ? document.signatures : (document.signatures ?? []);
  const verdicts: WebAuthnSubmissionVerdict[] = [];
  const expectedScopes = scopesOf(options.expectedScope);
  for (const [signatureIndex, signature] of signatures.entries()) {
    // An entry that is not an object, or carries no WebAuthn assertion object, is another provider's or no signature.
    if (!isRecord(signature) || !isRecord(signature.webauthn)) {
      continue;
    }
    const subtle = options.subtle ?? (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
    if (!subtle) {
      throw new WebAuthnError("unsupported", "WebCrypto is not available here; give the verifier a SubtleCrypto.");
    }
    const format = signatureFormatOf(document, signature);
    const canonical = signedCanonicalForSignature(document, signature);
    const known = options.publicKeyFor?.(signature.webauthn.credentialId);
    let key: "registered" | "archived" | undefined;
    if (known) {
      key = "registered";
    } else if (options.publicKeyFor === undefined && signature.webauthn.publicKey) {
      key = "archived";
    }
    let checked: AssertionVerdict;
    // A lookup that knows no key for the credential leaves it unregistered; the archived key never stands in.
    let lookedUp: { publicKey?: string | null } = {};
    if (known) {
      lookedUp = { publicKey: known.publicKey };
    } else if (options.publicKeyFor) {
      lookedUp = { publicKey: null };
    }
    try {
      checked = await verifyAssertion(signature.webauthn, {
        expectedChallenge: canonical === undefined ? new Uint8Array(0) : sha256(new TextEncoder().encode(canonical)),
        expectedOrigins: options.expectedOrigins,
        rpId: options.rpId,
        ...lookedUp,
        ...(known?.algorithm !== undefined ? { algorithm: known.algorithm } : {}),
        ...(options.requireUserVerification !== undefined
          ? { requireUserVerification: options.requireUserVerification }
          : {}),
        subtle
      });
    } catch (error) {
      if (!(error instanceof WebAuthnError) || (error.code !== "protocol" && error.code !== "no_credentials")) {
        throw error;
      }
      checked = unreadVerdict(
        error.code === "no_credentials" ? NO_KEY : `the signature could not be read: ${error.message}`
      );
    }
    const verdict: AssertionVerdict =
      canonical === undefined
        ? { ...checked, valid: false, checks: { ...checked.checks, challenge: false }, reason: UNREADABLE_FORMAT }
        : checked;
    const statement = signingStatementOf(signature.statement);
    const scopeHolds = format !== undefined && expectedScopes.includes(format.scope);
    const statementHolds = options.expectedStatement === undefined || statement === options.expectedStatement;
    const scopeReason = `the signature was made under scope "${format?.scope ?? "unknown"}", not ${expectedScopes.map((entry) => `"${entry}"`).join(" or ")}`;
    // The first check that failed names the reason; an assertion already invalid keeps its own.
    const docReason = scopeHolds ? "the signature covers another signing statement than the one expected" : scopeReason;
    const held: AssertionVerdict =
      scopeHolds && statementHolds
        ? verdict
        : { ...verdict, valid: false, ...(verdict.valid ? { reason: docReason } : {}) };
    verdicts.push({
      ...held,
      checks: { ...held.checks, scope: scopeHolds, statement: statementHolds },
      signatureIndex,
      participantId: signature.participantId,
      credentialId: signature.webauthn.credentialId,
      algorithm: signature.algorithm,
      ...(key !== undefined ? { key } : {}),
      ...(format !== undefined ? { format } : {}),
      ...(statement !== undefined ? { statement } : {})
    });
  }
  return verdicts;
}
