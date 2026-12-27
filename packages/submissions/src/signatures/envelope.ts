import {
  DEFAULT_SUBMISSION_SIGNING_FORMAT,
  UNREADABLE_FORMAT,
  canonicalizeJcs,
  sha256,
  signatureFormatOf,
  signedCanonicalForSignature,
  signingStatementOf,
  SUBMISSION_SIGNING_SCOPES,
  verifyWebAuthnSubmission,
  type AssertionVerdict,
  type AuthenticatorFlags,
  type SignatureResult,
  type SubmissionSigningFormat,
  type WebAuthnSubmissionVerdict
} from "@argusvane/datum-engine";

import { bytesToHex } from "../digest.js";
import {
  HostContextError,
  type DeliveredDocument,
  type SignatureStatus,
  type SignatureStatusSummary
} from "../types.js";
import { counterWentBack, keySha256Of, signedDigestOf, type SignatureUseStore } from "./use-store.js";

/**
 * A passkey as the host registered it. Who it belongs to, the form it signs and whether it was revoked
 * have no default: only the host knows them, so a passkey looked up without one of them stops the call
 * ({@link HostContextError}, a 503) and never signs.
 */
export interface RegisteredPasskey {
  /** The registered public key (SPKI), base64 or base64url. */
  publicKey: string;
  /** Its COSE algorithm; read from the key when absent. */
  algorithm?: number;
  name?: string;
  /** The person it belongs to, the id `receive`'s `person` gives them; `null` for one a visitor made. It signs for nobody else. */
  owner: string | null;
  /** The id of the one form it signs; `null` when it signs every form. */
  formId: string | null;
  /** Whether it was revoked, or removed and kept for the submissions it signed: it signs nothing more. */
  revoked: boolean;
  /**
   * The user handle it was registered under, as text or as the base64url the browser was given; `null` when none was
   * kept. A signature that names another is refused.
   */
  userHandle: string | null;
}

/**
 * The passkey a host registered under a credential id, held to what its rules need.
 *
 * @throws HostContextError when the host's answer leaves out who owns it, its form, whether it was revoked or its user handle
 */
export function registeredPasskey(deps: EnvelopeVerifierDeps, credentialId: string): RegisteredPasskey | undefined {
  const passkey: unknown = deps.credentials(credentialId);
  if (passkey === undefined || passkey === null) {
    return undefined;
  }
  const { owner, formId, revoked, userHandle } = passkey as Record<string, unknown>;
  for (const [name, value] of Object.entries({ owner, formId, userHandle })) {
    if (value !== null && (typeof value !== "string" || value === "")) {
      throw new HostContextError(
        `envelopeVerifier.credentials: a passkey's ${name} is text that is not empty, or null`
      );
    }
  }
  if (typeof revoked !== "boolean") {
    throw new HostContextError("envelopeVerifier.credentials: a passkey's revoked is true or false");
  }
  return passkey as RegisteredPasskey;
}

/**
 * Whether the signatures on a delivered envelope hold, attribute by attribute: a
 * WebAuthn signature is checked the way a relying party checks it — the scoped canonical
 * recomputed from the document, hashed, compared with the archived challenge, then origin,
 * relying party, presence, verification and the signature itself — and every check is
 * reported, not folded into one boolean. A signature no verifier here can check (the demo
 * stand-in, an unknown algorithm) is `unverifiable`, which is not `invalid`: nothing was found
 * wrong, nothing could be found right. Each signature is rebuilt under its own format — its
 * scope, in RFC 8785 — and its own signing statement. A signature whose format is
 * unreadable (none, another canonicalization than `"jcs"`, an unknown scope) is `invalid`,
 * whatever its provider: no verifier can rebuild what it covers.
 */
export interface EnvelopeVerifierDeps {
  /** The passkey registered under a credential id — a relying party's store. Nothing means the credential is not known here. */
  credentials: (credentialId: string) => RegisteredPasskey | undefined;
  /** The origins the signing page may have had. */
  expectedOrigins: readonly string[];
  rpId: string;
  /**
   * How far from now, in whole seconds, the time a signature says it was made may be, before or after;
   * {@link DEFAULT_SIGNING_WINDOW_SECONDS} when absent. That time is the page's claim, outside what is signed.
   */
  windowSeconds?: number;
  subtle?: SubtleCrypto;
}

/** The default for {@link EnvelopeVerifierDeps.windowSeconds}: ten minutes. */
export const DEFAULT_SIGNING_WINDOW_SECONDS = 600;

export type EnvelopeSignatureProvider = "webauthn" | "demo" | "unknown";

export interface EnvelopeSignatureVerdict {
  participantId: string;
  algorithm: string;
  /** ISO 8601, from the signature's `signedAt`; empty for an entry of the wrong shape (the status is then `invalid`). */
  signedAt: string;
  provider: EnvelopeSignatureProvider;
  status: Exclude<SignatureStatus, "none">;
  /** Why the status is what it is, when not every check passed. */
  reason?: string;
  /** The format the signature was checked under; absent when it is unreadable (the status is then `invalid`). */
  format?: SubmissionSigningFormat;
  /** The signing statement the signature covers with the document, when it has one. */
  statement?: string;
  /** The WebAuthn checks, each on its own. */
  checks?: AssertionVerdict["checks"];
  flags?: AuthenticatorFlags;
  signCount?: number;
  credential?: { id: string; name?: string; registered: boolean };
}

export interface EnvelopeSignatureReport {
  placement: "embedded" | "wrapper" | "none";
  format: SubmissionSigningFormat;
  /**
   * SHA-256 hex of the bytes the (first) signature covers: its format's scope, the form's id
   * and version, and its statement, in RFC 8785; for an unsigned envelope, or a first signature whose format is unreadable,
   * the whole envelope in RFC 8785.
   */
  scopedDigest: string;
  signatures: EnvelopeSignatureVerdict[];
  summary: SignatureStatusSummary;
}

function signaturesOf(document: DeliveredDocument): SignatureResult[] {
  const listed: unknown = document.signatures;
  return Array.isArray(listed) ? (listed as SignatureResult[]) : [];
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalText(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

/**
 * What is wrong with a signature entry's shape, worded; `undefined` when it is a
 * `SignatureResult` the verifiers can read: an object with text `participantId`, `algorithm` and
 * `signature`, a `signedAt` time in milliseconds, a `format` object and a text `statement` when
 * present (`null` is read as absent), and, when present, a `webauthn` object whose `credentialId`, `authenticatorData`,
 * `clientDataJSON` and `signature` are text (and `publicKey` and `userHandle`, when present).
 */
export function signatureEntryProblem(entry: unknown): string | undefined {
  if (!isObject(entry)) {
    return "a signature is an object";
  }
  for (const key of ["participantId", "algorithm", "signature"] as const) {
    if (typeof entry[key] !== "string") {
      return `a signature's ${key} is text`;
    }
  }
  const signedAt = entry.signedAt;
  if (typeof signedAt !== "number" || !Number.isFinite(signedAt) || Number.isNaN(new Date(signedAt).getTime())) {
    return "a signature's signedAt is a time in milliseconds";
  }
  if (entry.format !== undefined && entry.format !== null && !isObject(entry.format)) {
    return "a signature's format is an object";
  }
  if (!optionalText(entry.statement)) {
    return "a signature's statement is text";
  }
  const webauthn = entry.webauthn;
  if (webauthn !== undefined) {
    if (!isObject(webauthn)) {
      return "a signature's webauthn is an object";
    }
    for (const key of ["credentialId", "authenticatorData", "clientDataJSON", "signature"] as const) {
      if (typeof webauthn[key] !== "string") {
        return `a signature's webauthn.${key} is text`;
      }
    }
    if (!optionalText(webauthn.publicKey) || !optionalText(webauthn.userHandle)) {
      return "a signature's webauthn.publicKey and userHandle are text";
    }
  }
  return undefined;
}

function providerOf(signature: SignatureResult): EnvelopeSignatureProvider {
  if (signature.webauthn) {
    return "webauthn";
  }
  return signature.algorithm === "demo-none" ? "demo" : "unknown";
}

/** One status for a set: any `invalid` wins, else any `unverifiable`, else `valid`; no signatures is `none`. */
export function summarize(statuses: readonly SignatureStatus[]): SignatureStatusSummary {
  const count = statuses.length;
  if (count === 0) {
    return { count, status: "none" };
  }
  if (statuses.includes("invalid")) {
    return { count, status: "invalid" };
  }
  if (statuses.includes("unverifiable")) {
    return { count, status: "unverifiable" };
  }
  return { count, status: "valid" };
}

function narrowestScope(scopes: readonly SubmissionSigningFormat["scope"][]): "envelope" | "submission" | "values" {
  if (scopes.includes("values")) {
    return "values";
  }
  return scopes.includes("submission") ? "submission" : "envelope";
}

/**
 * The verdict on each signature, by itself: not whether the form takes it, nor whether its passkey was revoked since or
 * who sent it. `requireUserVerification` is `false` when absent, as a form's setting is `"preferred"`: a signature made
 * with a touch alone holds, and its `flags.userVerified` says so (`checks.userVerified` is `true` where it is not asked).
 */
export async function inspectEnvelopeSignatures(
  document: DeliveredDocument,
  deps: EnvelopeVerifierDeps,
  options: { requireUserVerification?: boolean } = {}
): Promise<EnvelopeSignatureReport> {
  const signatures = signaturesOf(document);
  const problems = signatures.map((signature) => signatureEntryProblem(signature));
  // The first signature names the report's format and digest only when it is one the verifiers can read.
  const first = problems[0] === undefined ? signatures[0] : undefined;
  let placement: "wrapper" | "embedded" | "none" = "none";
  if ("payload" in document) {
    placement = "wrapper";
  } else if (signatures.length > 0) {
    placement = "embedded";
  }
  let read: SubmissionSigningFormat | undefined;
  if ("payload" in document) {
    read = signatureFormatOf(document, undefined);
  } else if (first) {
    read = signatureFormatOf(document, first);
  }
  const format: SubmissionSigningFormat = read ?? {
    ...DEFAULT_SUBMISSION_SIGNING_FORMAT,
    ...(placement === "wrapper" ? { placement } : {})
  };
  const covered = signedCanonicalForSignature(document, first ?? {});
  const { signatures: _signatures, ...unsigned } = "payload" in document ? document.payload : document;
  const scopedDigest = bytesToHex(sha256(new TextEncoder().encode(covered ?? canonicalizeJcs(unsigned))));

  let verdicts: WebAuthnSubmissionVerdict[] = [];
  let archivedVerdicts: WebAuthnSubmissionVerdict[] = [];
  let verifierError: string | undefined;
  if (signatures.some((signature, index) => problems[index] === undefined && signature.webauthn)) {
    const common = {
      expectedOrigins: deps.expectedOrigins,
      rpId: deps.rpId,
      requireUserVerification: options.requireUserVerification ?? false,
      // An inspection reports every scope (and the narrowest one signed, `scope`) for the caller to judge.
      expectedScope: SUBMISSION_SIGNING_SCOPES,
      ...(deps.subtle ? { subtle: deps.subtle } : {})
    };
    try {
      verdicts = await verifyWebAuthnSubmission(document, {
        ...common,
        publicKeyFor: (id) => {
          const known = registeredPasskey(deps, id);
          return known
            ? { publicKey: known.publicKey, ...(known.algorithm !== undefined ? { algorithm: known.algorithm } : {}) }
            : undefined;
        }
      });
      // A credential not registered here is checked against the key its assertion carries, to
      // itemise the checks; the result is reported unverifiable, never valid.
      if (
        signatures.some(
          (signature, index) =>
            problems[index] === undefined &&
            signature.webauthn &&
            registeredPasskey(deps, signature.webauthn.credentialId) === undefined
        )
      ) {
        archivedVerdicts = await verifyWebAuthnSubmission(document, common);
      }
    } catch (error) {
      verifierError = error instanceof Error ? error.message : String(error);
    }
  }

  const results = signatures.map((signature, index): EnvelopeSignatureVerdict => {
    const problem = problems[index];
    if (problem !== undefined) {
      const entry: Record<string, unknown> = isObject(signature) ? signature : {};
      return {
        participantId: typeof entry.participantId === "string" ? entry.participantId : "",
        algorithm: typeof entry.algorithm === "string" ? entry.algorithm : "",
        signedAt: "",
        provider: isObject(entry.webauthn) ? "webauthn" : "unknown",
        status: "invalid",
        reason: `the signature entry cannot be read: ${problem}`
      };
    }
    const provider = providerOf(signature);
    const statement = signingStatementOf(signature.statement);
    const signed = signatureFormatOf(document, signature);
    const base = {
      participantId: signature.participantId,
      algorithm: signature.algorithm,
      signedAt: new Date(signature.signedAt).toISOString(),
      provider,
      ...(signed !== undefined ? { format: signed } : {}),
      ...(statement !== undefined ? { statement } : {})
    };
    if (signed === undefined) {
      return { ...base, status: "invalid", reason: UNREADABLE_FORMAT };
    }
    if (provider === "demo") {
      return { ...base, status: "unverifiable", reason: "demo provider, no cryptographic signature" };
    }
    if (provider === "unknown" || !signature.webauthn) {
      return { ...base, status: "unverifiable", reason: `algorithm "${signature.algorithm}" has no verifier here` };
    }
    const credentialId = signature.webauthn.credentialId;
    const known = registeredPasskey(deps, credentialId);
    const credential = {
      id: credentialId,
      ...(known?.name ? { name: known.name } : {}),
      registered: known !== undefined
    };
    if (verifierError !== undefined) {
      return { ...base, status: "unverifiable", reason: `could not verify: ${verifierError}`, credential };
    }
    // Paired by position: credentialId and participantId are labels a copied signature repeats.
    const verdict = (known ? verdicts : archivedVerdicts).find((entry) => entry.signatureIndex === index);
    if (!verdict) {
      return {
        ...base,
        status: "unverifiable",
        reason: "the verifier returned no verdict for this signature",
        credential
      };
    }
    if (!known && verdict.key === undefined) {
      return {
        ...base,
        status: "unverifiable",
        reason: "the credential is not registered here, and the assertion carries no key to check it with",
        credential
      };
    }
    const detail = { checks: verdict.checks, flags: verdict.flags, signCount: verdict.signCount, credential };
    if (!verdict.valid) {
      return { ...base, status: "invalid", reason: verdict.reason ?? "a check failed", ...detail };
    }
    if (!known) {
      // Every check passed against the key the assertion carries — which the signer chose. A
      // relying party trusts only a key it registered, so this says "consistent", not "valid".
      return {
        ...base,
        status: "unverifiable",
        reason: "the credential is not registered here; the checks used the key the assertion carries",
        ...detail
      };
    }
    return { ...base, status: "valid", ...detail };
  });

  return { placement, format, scopedDigest, signatures: results, summary: summaryOf(results) };
}

function summaryOf(results: readonly EnvelopeSignatureVerdict[]): SignatureStatusSummary {
  return {
    ...summarize(results.map((entry) => entry.status)),
    ...(results.length > 0
      ? { scope: narrowestScope(results.flatMap((entry) => (entry.format ? [entry.format.scope] : []))) }
      : {})
  };
}

/** The reason on a signature whose key signed the same text before, on another record: `replay`. */
export const REPLAY_REASON = "replay: this passkey signed this same document before, so it was already sent";
/** The reason on a signature whose counter did not go up: `counter`. */
export const COUNTER_REASON = "counter: the signature counter did not go up, so the passkey may have been copied";

/** A valid signature's use, still to be recorded with the record it is stored with. */
export interface PendingSignatureUse {
  /** Where the signature sits in the document's `signatures` list (and in the report's). */
  index: number;
  keySha256: string;
  digest: string;
  credentialId: string;
  signCount: number;
}

/**
 * The replay guard over a report {@link inspectEnvelopeSignatures} made: each valid signature
 * of a registered credential whose key signed the same text before (on a record other than
 * `record`) is made `invalid` with {@link REPLAY_REASON}; with `counter`, one whose counter is
 * at or below the key's last recorded one (either not 0) is made `invalid` with
 * {@link COUNTER_REASON}. The signatures still valid and not yet recorded come back as `pending`,
 * for the caller to {@link SignatureUseStore.record} in the step that stores the record.
 */
export async function guardSignatureUses(
  document: DeliveredDocument,
  report: EnvelopeSignatureReport,
  deps: EnvelopeVerifierDeps,
  uses: SignatureUseStore,
  options: { record?: string; counter: boolean }
): Promise<{ report: EnvelopeSignatureReport; pending: PendingSignatureUse[] }> {
  const signatures = signaturesOf(document);
  const pending: PendingSignatureUse[] = [];
  const results: EnvelopeSignatureVerdict[] = [];
  for (const [index, verdict] of report.signatures.entries()) {
    const signature = signatures[index];
    const credentialId = verdict.credential?.id;
    const known = credentialId === undefined ? undefined : registeredPasskey(deps, credentialId);
    const text = signature === undefined ? undefined : signedCanonicalForSignature(document, signature);
    if (
      verdict.status !== "valid" ||
      verdict.provider !== "webauthn" ||
      credentialId === undefined ||
      known === undefined ||
      text === undefined
    ) {
      results.push(verdict);
      continue;
    }
    const keySha256 = keySha256Of(known.publicKey);
    const digest = signedDigestOf(text);
    const signCount = verdict.signCount ?? 0;
    const found = await uses.find(keySha256, digest);
    if (found !== undefined && found.submission !== options.record) {
      results.push({ ...verdict, status: "invalid", reason: REPLAY_REASON });
    } else if (found === undefined && options.counter && counterWentBack(signCount, await uses.counter(keySha256))) {
      results.push({ ...verdict, status: "invalid", reason: COUNTER_REASON });
    } else {
      results.push(verdict);
      if (found === undefined) {
        pending.push({ index, keySha256, digest, credentialId, signCount });
      }
    }
  }
  return { report: withVerdicts(report, results), pending };
}

/** The report with its verdicts replaced, and its summary worked out again. */
export function withVerdicts(
  report: EnvelopeSignatureReport,
  results: readonly EnvelopeSignatureVerdict[]
): EnvelopeSignatureReport {
  return { ...report, signatures: [...results], summary: summaryOf(results) };
}
