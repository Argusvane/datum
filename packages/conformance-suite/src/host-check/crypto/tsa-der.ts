import { randomBytes } from "node:crypto";

// The kernel's DER module, reached by a path through node_modules/@argusvane/datum-pdf-kernel: that package exports only its root
// (the whole PDF program) and has no subpath export for der.ts, so this import bypasses its exports map and relies on
// the file: link layout (a deviation from the suite's other imports, which use package specifiers; a './signature/der'
// subpath export from the pdf-kernel owner would remove it). The host check wants just the reader and writer the PAdES
// timestamp code already uses (reused, never re-implemented).
import {
  NULL,
  boolean,
  children,
  content as contentOf,
  integer,
  oid,
  octetString,
  read,
  readOid,
  readSmallInteger,
  sequence
} from "../../../node_modules/@argusvane/datum-pdf-kernel/src/kernel/signature/der.js";

/**
 * The little DER the TSA cases need (the Java kit's Der.java): write an RFC 3161 TimeStampReq over a SHA-256 digest
 * with a nonce, read the PKIStatus of the TimeStampResp, find bytes in it, and check that a body is one DER element.
 * The writing and reading come from the PDF kernel's DER module. The token itself is not parsed further:
 * the Java contract looks for the digest and the nonce as byte strings in the reply, and so does this port.
 */
const SHA256_OID = "2.16.840.1.101.3.4.2.1";

/** The MessageImprint of a SHA-256 digest, as the request sends it and the token's TSTInfo repeats it. */
const messageImprint = (sha256: Uint8Array): Uint8Array =>
  sequence(sequence(oid(SHA256_OID), NULL), octetString(sha256));

/** A positive 63-bit nonce as the minimal big-endian bytes of BigInteger(63, random).toByteArray() (no leading zero byte unless the high bit needs one). */
export function randomNonce(): Uint8Array {
  const bytes = randomBytes(8);
  bytes[0] = (bytes[0] as number) & 0x7f;
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  const minimal = bytes.subarray(start);
  return (minimal[0] as number) & 0x80 ? Uint8Array.from([0, ...minimal]) : Uint8Array.from(minimal);
}

/**
 * A version 1 TimeStampReq over a SHA-256 digest, with a nonce and certReq TRUE (what `openssl ts -query -sha256 -cert`
 * sends), and the policy the token is to be issued under when one is given.
 */
export function timeStampRequest(sha256: Uint8Array, nonce: Uint8Array, reqPolicy?: string): Uint8Array {
  const policy = reqPolicy === undefined ? [] : [oid(reqPolicy)];
  return sequence(integer(1), messageImprint(sha256), ...policy, integer(nonce), boolean(true));
}

/** PKIFailureInfo's bits (RFC 3161, 2.4.2) the cases look for. */
export const BAD_DATA_FORMAT = 5;
export const UNACCEPTED_POLICY = 15;

/** Whether a rejection's PKIStatusInfo names this PKIFailureInfo bit (bit 0 is the BIT STRING's first). */
export function failureNames(timeStampResp: Uint8Array, bit: number): boolean {
  const statusInfo = children(timeStampResp, read(timeStampResp, 0))[0];
  const failure =
    statusInfo === undefined ? undefined : children(timeStampResp, statusInfo).find((part) => part.tag === 0x03);
  if (failure === undefined) return false;
  // The content's first byte counts the unused bits of the last one.
  const bits = contentOf(timeStampResp, failure).subarray(1);
  return (((bits[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1) === 1;
}

/** `Accuracy ::= SEQUENCE { seconds INTEGER }` of one second, as a TSTInfo carries it. */
export const ONE_SECOND_ACCURACY = sequence(integer(1));

/**
 * The policy a token over this digest was issued under, as dotted text: TSTInfo is version, policy, messageImprint, so it
 * is the object identifier that ends where the imprint begins. Undefined when the reply holds no such token.
 */
export function tokenPolicy(timeStampResp: Uint8Array, sha256: Uint8Array): string | undefined {
  const end = Buffer.from(timeStampResp).indexOf(messageImprint(sha256));
  for (let at = end - 3; at >= 0 && end - at <= 128; at -= 1) {
    if (timeStampResp[at] !== 0x06 || (timeStampResp[at + 1] as number) !== end - at - 2) continue;
    return readOid(timeStampResp, read(timeStampResp, at));
  }
  return undefined;
}

/** The PKIStatus of a TimeStampResp (0 granted, 1 granted with modifications, 2 rejection, ...). Throws when the bytes are not one. */
export function pkiStatus(timeStampResp: Uint8Array): number {
  const outer = read(timeStampResp, 0);
  if (outer.end !== timeStampResp.length) throw new Error("bytes after the outermost element");
  const statusInfo = children(timeStampResp, outer)[0];
  const status = statusInfo === undefined ? undefined : children(timeStampResp, statusInfo)[0];
  if (status === undefined) throw new Error("no PKIStatusInfo in the TimeStampResp");
  return readSmallInteger(timeStampResp, status);
}

/** Whether `needle` occurs in `haystack`. */
export function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  return Buffer.from(haystack).includes(Buffer.from(needle));
}

/** The tag of the outermost element of `der`, which must be the whole of it (Der.parse(...).tag()). */
export function outermostTag(der: Uint8Array): number {
  const outer = read(der, 0);
  if (outer.end !== der.length) throw new Error("bytes after the outermost element");
  return outer.tag;
}
