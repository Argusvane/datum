import { bytesToBase64Url, signatureFormatOf, signingStatementOf } from "@argusvane/datum-engine";

import {
  SubmissionServiceError,
  type DeliveredDocument,
  type FormSigningSettings,
  type SignatureErrorCode
} from "../types.js";
import {
  DEFAULT_SIGNING_WINDOW_SECONDS,
  isObject,
  registeredPasskey,
  signatureEntryProblem,
  type EnvelopeSignatureReport,
  type EnvelopeSignatureVerdict,
  type EnvelopeVerifierDeps,
  type RegisteredPasskey
} from "./envelope.js";

/**
 * What a form asks of a delivery's signature, in the order the Spring Boot host asks it
 * (`PasskeySignatureCheck` and `SubmissionSignatureVerifier`): whether the form takes one, whether the sender may sign,
 * how many there are, whether a passkey made it, whether its format can be read, whether its two signing times agree,
 * whether it covers the form's scope and statement, whether the rest of it can be read, whether its passkey is known and
 * may sign this, whether it verifies, and whether it was made inside the signing window.
 */

/** How far apart a signature's two signing times may be: the Spring Boot host's default (`datum.webauthn.signed-at-skew`). */
const SIGNED_AT_SKEW_SECONDS = 60;

/** The date and time the engine writes (`toISOString`), with any offset. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/** An ISO 8601 date and time in whole seconds since 1970; `NaN` for anything else. */
const isoSeconds = (value: unknown): number =>
  typeof value === "string" && ISO.test(value) ? Math.floor(Date.parse(value) / 1000) : NaN;

/**
 * Whether a signature's `signedAt` and its assertion's name the same moment. Neither is in the signed text, so one
 * changed later shows only beside the other. True when either is absent.
 */
function signingTimesAgree(outer: unknown, inner: unknown): boolean {
  if (outer === undefined || outer === null || inner === undefined || inner === null) {
    return true;
  }
  const seconds = typeof outer === "number" ? outer / 1000 : isoSeconds(outer);
  return Math.abs(seconds - isoSeconds(inner)) <= SIGNED_AT_SKEW_SECONDS;
}

/** When a signature says it was made, in whole seconds since 1970, as its assertion or else its own `signedAt` says. */
function signedAtSeconds(document: DeliveredDocument): number {
  const signature = document.signatures?.[0];
  const inner = isoSeconds(signature?.webauthn?.signedAt);
  return Number.isNaN(inner) ? Math.floor((signature?.signedAt ?? NaN) / 1000) : inner;
}

const refusal = (code: SignatureErrorCode, message: string): SubmissionServiceError =>
  new SubmissionServiceError(code, message);

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? (value as unknown[]) : []);

/** Whether a document is signed: a wrapper is, whatever its list holds; an envelope is when its own list is not empty. */
export function isSigned(document: object): boolean {
  return "payload" in document || listOf((document as { signatures?: unknown }).signatures).length > 0;
}

/** Who sends a delivery, and what their browser said of itself. */
export interface Sender {
  /** The person's stable id, as `RegisteredPasskey.owner` names them; none for a visitor. */
  person: string | undefined;
  /** Whether they may sign: a person may, a visitor only on a service that lets visitors. */
  maySign: boolean;
  /** The browser said it has no passkeys. */
  passkeysUnavailable: boolean;
}

/**
 * Refuses to start with settings that would judge signatures by no rule: an `anonymousSigning` that is no boolean, a
 * window that is not a whole number of seconds from 1 up.
 */
export function checkSigningSettings(settings: {
  anonymousSigning?: unknown;
  envelopeVerifier?: { windowSeconds?: unknown } | undefined;
}): void {
  const { anonymousSigning } = settings;
  const windowSeconds = settings.envelopeVerifier?.windowSeconds;
  if (anonymousSigning !== undefined && typeof anonymousSigning !== "boolean") {
    throw new TypeError(`anonymousSigning is true or false, not ${String(anonymousSigning)}`);
  }
  if (windowSeconds !== undefined && !(Number.isSafeInteger(windowSeconds) && (windowSeconds as number) > 0)) {
    throw new RangeError(
      `envelopeVerifier.windowSeconds must be a positive whole number of seconds, not ${String(windowSeconds)}`
    );
  }
}

/** Whether a form's signer must be verified: yes unless its settings say `"preferred"`. */
export function requiresUserVerification(signing: FormSigningSettings | undefined): boolean {
  return signing?.userVerification !== "preferred";
}

/**
 * Refuses a delivery whose signature this form does not take, before anything is verified. An unsigned one passes
 * unless the form requires a signature, and a form that does may take one where there are no passkeys:
 * `"unavailable"` says it was taken so. `verifier` is the service's `envelopeVerifier`, when it has one.
 */
export function requireFormSigning(
  document: DeliveredDocument,
  signing: FormSigningSettings | undefined,
  verifier: EnvelopeVerifierDeps | undefined,
  sender: Sender
): "unavailable" | undefined {
  const mode = signing?.mode ?? "off";
  const signed = isSigned(document);
  if (signing === undefined || mode === "off") {
    if (signed) {
      throw refusal("signature.invalid", "The form takes no signature, and the submission is signed.");
    }
    return undefined;
  }
  if (!signed && mode !== "required") {
    return undefined;
  }
  if (!sender.maySign) {
    throw refusal(
      "signature.sign_in",
      "Only people who are signed in can sign, and the submission came from a visitor."
    );
  }
  if (!signed) {
    if (signing.unavailable === "accept" && (sender.passkeysUnavailable || verifier === undefined)) {
      return "unavailable";
    }
    throw verifier !== undefined
      ? refusal("signature.required", "The form must be signed with a passkey, and the submission is not signed.")
      : refusal(
          "signature.unavailable",
          "The form must be signed with a passkey, and this service has no envelopeVerifier to check signatures with."
        );
  }
  // Every entry counts, a wrapped envelope's own list too: the signed text leaves that list out, so an entry
  // in it would be kept beside the signature with nothing said of it.
  const listed = listOf(document.signatures);
  const inner = "payload" in document ? listOf(document.payload.signatures) : [];
  if (listed.length + inner.length > 1) {
    throw refusal("signature.invalid", "A submission carries one signature, and this one carries more.");
  }
  if (listed.length === 0) {
    throw refusal("signature.invalid", "The submission is a signed document with no signature on it.");
  }
  const signature = document.signatures![0]!;
  const problem = signatureEntryProblem(signature);
  const unreadable = (): SubmissionServiceError =>
    refusal("signature.invalid", `The submission's signature cannot be read: ${problem}.`);
  if (!isObject(signature) || !isObject(signature.webauthn)) {
    throw problem !== undefined
      ? unreadable()
      : refusal("signature.invalid", "The submission's signature was not made by a passkey.");
  }
  const format = signatureFormatOf(document, signature);
  if (format === undefined) {
    throw refusal("signature.stale", "The submission's signature is in a signing format this form does not use.");
  }
  const statement: unknown = signature.statement;
  if (statement !== undefined && statement !== null && typeof statement !== "string") {
    throw unreadable();
  }
  if (!signingTimesAgree(signature.signedAt, signature.webauthn.signedAt)) {
    throw refusal(
      "signature.invalid",
      "The submission's signature gives two signing times that disagree, so it was changed after it was made."
    );
  }
  if (format.scope !== (signing.scope ?? "envelope")) {
    throw refusal("signature.stale", "The submission's signature covers another part of it than this form asks for.");
  }
  if (signingStatementOf(statement) !== signingStatementOf(signing.statement)) {
    throw refusal("signature.stale", "The submission's signature is over another statement than this form's.");
  }
  if (problem !== undefined) {
    throw unreadable();
  }
  return undefined;
}

/** Whether the handle a signature carries, base64url as the browser gives it, is the one its passkey was registered under. */
function namesHandle(handle: string, registered: string): boolean {
  return handle === registered || handle === bytesToBase64Url(new TextEncoder().encode(registered));
}

/** Why a registered passkey may not sign this form for this person; `undefined` when it may. */
function unusableReason(
  passkey: RegisteredPasskey,
  handle: string | null | undefined,
  formId: string,
  person: string | undefined
): string | undefined {
  if (passkey.revoked) {
    return "it was revoked";
  }
  if (passkey.formId !== null && passkey.formId !== formId) {
    return "it was made for another form";
  }
  if (passkey.owner !== null && passkey.owner !== person) {
    return "it belongs to someone else";
  }
  // An authenticator may give no handle; the key still has to verify.
  if (handle && passkey.userHandle !== null && !namesHandle(handle, passkey.userHandle)) {
    return "it answered with another user handle";
  }
  return undefined;
}

const unusable = (reason: string): SubmissionServiceError =>
  refusal("signature.unusable", `The submission's passkey cannot sign it: ${reason}.`);

/** Refuses a signed document whose passkey is not registered here, or may not sign this form for this person. */
export function requireUsablePasskey(
  document: DeliveredDocument,
  verifier: EnvelopeVerifierDeps | undefined,
  formId: string,
  person: string | undefined
): void {
  const assertion = isSigned(document) ? document.signatures?.[0]?.webauthn : undefined;
  if (assertion === undefined || verifier === undefined) {
    return;
  }
  const passkey = registeredPasskey(verifier, assertion.credentialId);
  if (passkey === undefined) {
    throw refusal("signature.unknown", "The submission's passkey is not registered here.");
  }
  const reason = unusableReason(passkey, assertion.userHandle, formId, person);
  if (reason !== undefined) {
    throw unusable(reason);
  }
}

/** Refuses a signature whose passkey was revoked, or removed, since it was judged: asked just before its use is recorded. */
export function requireStillRegistered(verifier: EnvelopeVerifierDeps | undefined, credentialId: string): void {
  if (verifier === undefined || registeredPasskey(verifier, credentialId)?.revoked !== false) {
    throw unusable("it was revoked");
  }
}

/** Refuses a signed document whose signature says it was made too long before now, or too long after. */
export function requireSigningWindow(
  document: DeliveredDocument,
  verifier: EnvelopeVerifierDeps | undefined,
  now: Date
): void {
  if (!isSigned(document)) {
    return;
  }
  const away = Math.abs(Math.floor(now.getTime() / 1000) - signedAtSeconds(document));
  // Written so that a time nobody can read is outside too.
  if (!(away <= (verifier?.windowSeconds ?? DEFAULT_SIGNING_WINDOW_SECONDS))) {
    throw refusal(
      "signature.invalid",
      "The submission's signature is invalid: its signing time is outside the window this service allows."
    );
  }
}

/** Refuses a signed document whose one signature did not verify. */
export function requireValidSignature(document: DeliveredDocument, report: EnvelopeSignatureReport): void {
  if (!isSigned(document) || report.summary.status === "valid") {
    return;
  }
  const failed: EnvelopeSignatureVerdict | undefined = report.signatures[0];
  throw refusal(
    failed?.credential?.registered === false ? "signature.unknown" : "signature.invalid",
    `The submission's signature is ${failed?.status ?? "missing"}: ${failed?.reason ?? "a check failed"}.`
  );
}
