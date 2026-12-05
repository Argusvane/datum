/**
 * The credential public key inside attested credential data (WebAuthn §6.5.1), a COSE_Key
 * (RFC 9052 §7) in CBOR, read just far enough to build the SPKI the browser reports through
 * `getPublicKey()`: ES256 on P-256 (kty 2, crv 1, 32-byte x and y) or RS256 (kty 3, n, e). The
 * JVM verifier makes the same comparison (`CoseKey.fromCose`, then byte equality with the SPKI).
 * Anything else, and any CBOR this reader does not take (indefinite lengths, tags, floats,
 * nested maps or arrays inside the key, duplicate labels), is refused: the caller fails closed.
 */
import { COSE_ALGORITHM } from "../../core/submission/webauthn-assertion.js";
import { MIN_RSA_MODULUS_BITS } from "./spki.js";

export interface CoseKeySpki {
  /** The key as DER `SubjectPublicKeyInfo`, encoded the one way DER allows. */
  spki: Uint8Array;
  /** The key's COSE algorithm: ES256 or RS256. */
  algorithm: number;
  /** Where the COSE key ends in the bytes it was read from. */
  end: number;
}

type CborValue = number | Uint8Array | string;

interface Head {
  major: number;
  value: number;
  next: number;
}

/** The bytes that follow an initial byte's additional information 24, 25 and 26. */
const ARGUMENT_SIZES: Readonly<Record<number, number>> = { 24: 1, 25: 2, 26: 4 };

function headAt(bytes: Uint8Array, offset: number): Head | undefined {
  if (offset >= bytes.length) {
    return undefined;
  }
  const initial = bytes[offset]!;
  const major = initial >> 5;
  const info = initial & 0x1f;
  if (info < 24) {
    return { major, value: info, next: offset + 1 };
  }
  const size = ARGUMENT_SIZES[info] ?? 0;
  // 27 (8 bytes) is longer than any length or label a key holds; 28-31 are reserved or indefinite.
  if (size === 0 || offset + 1 + size > bytes.length) {
    return undefined;
  }
  let value = 0;
  for (let index = 0; index < size; index += 1) {
    value = value * 256 + bytes[offset + 1 + index]!;
  }
  return { major, value, next: offset + 1 + size };
}

/** One integer, byte string or text string; `undefined` for any other item. */
function itemAt(bytes: Uint8Array, offset: number): { value: CborValue; next: number } | undefined {
  const head = headAt(bytes, offset);
  if (!head) {
    return undefined;
  }
  if (head.major === 0) {
    return { value: head.value, next: head.next };
  }
  if (head.major === 1) {
    return { value: -1 - head.value, next: head.next };
  }
  if (head.major === 2 || head.major === 3) {
    const end = head.next + head.value;
    if (end > bytes.length) {
      return undefined;
    }
    const body = bytes.subarray(head.next, end);
    return { value: head.major === 2 ? body : new TextDecoder("utf-8", { fatal: true }).decode(body), next: end };
  }
  return undefined;
}

function readCoseMap(bytes: Uint8Array, offset: number): { entries: Map<number, CborValue>; end: number } | undefined {
  const head = headAt(bytes, offset);
  if (!head || head.major !== 5 || head.value > 16) {
    return undefined;
  }
  const entries = new Map<number, CborValue>();
  let at = head.next;
  for (let index = 0; index < head.value; index += 1) {
    const label = itemAt(bytes, at);
    if (!label || typeof label.value !== "number" || entries.has(label.value)) {
      return undefined;
    }
    let value: { value: CborValue; next: number } | undefined;
    try {
      value = itemAt(bytes, label.next);
    } catch {
      return undefined;
    }
    if (!value) {
      return undefined;
    }
    entries.set(label.value, value.value);
    at = value.next;
  }
  return { entries, end: at };
}

function derLength(length: number): number[] {
  if (length < 0x80) {
    return [length];
  }
  const out: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) {
    out.unshift(rest % 256);
  }
  return [0x80 | out.length, ...out];
}

function der(tag: number, body: readonly number[] | Uint8Array): number[] {
  return [tag, ...derLength(body.length), ...body];
}

/** A non-negative INTEGER from big-endian bytes: leading zeros dropped, one added when the top bit is set. */
function derUnsigned(bytes: Uint8Array): number[] {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) {
    start += 1;
  }
  const body = Array.from(bytes.subarray(start));
  return der(0x02, body[0]! & 0x80 ? [0, ...body] : body);
}

const EC_P256_SPKI_PREFIX = [
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce,
  0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04
];
const RSA_ALGORITHM_IDENTIFIER = der(0x30, [
  ...der(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]),
  0x05,
  0x00
]);

function modulusBits(n: Uint8Array): number {
  let start = 0;
  while (start < n.length && n[start] === 0) {
    start += 1;
  }
  return start < n.length ? (n.length - start - 1) * 8 + (32 - Math.clz32(n[start]!)) : 0;
}

/**
 * The SPKI of the COSE key at `offset` (ES256 on P-256, or RS256 of at least 2048 bits), its
 * algorithm and where it ends; `undefined` for any key or CBOR this site does not take.
 */
export function coseKeySpkiAt(bytes: Uint8Array, offset: number): CoseKeySpki | undefined {
  const map = readCoseMap(bytes, offset);
  if (!map) {
    return undefined;
  }
  const { entries, end } = map;
  const kty = entries.get(1);
  const alg = entries.get(3);
  if (kty === 2 && alg === COSE_ALGORITHM.ES256) {
    const crv = entries.get(-1);
    const x = entries.get(-2);
    const y = entries.get(-3);
    if (crv !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
      return undefined;
    }
    return { spki: new Uint8Array([...EC_P256_SPKI_PREFIX, ...x, ...y]), algorithm: COSE_ALGORITHM.ES256, end };
  }
  if (kty === 3 && alg === COSE_ALGORITHM.RS256) {
    const n = entries.get(-1);
    const e = entries.get(-2);
    if (
      !(n instanceof Uint8Array) ||
      !(e instanceof Uint8Array) ||
      e.length === 0 ||
      modulusBits(n) < MIN_RSA_MODULUS_BITS
    ) {
      return undefined;
    }
    const rsaPublicKey = der(0x30, [...derUnsigned(n), ...derUnsigned(e)]);
    const spki = der(0x30, [...RSA_ALGORITHM_IDENTIFIER, ...der(0x03, [0x00, ...rsaPublicKey])]);
    return { spki: new Uint8Array(spki), algorithm: COSE_ALGORITHM.RS256, end };
  }
  return undefined;
}
