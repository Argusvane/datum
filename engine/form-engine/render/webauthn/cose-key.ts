/**
 * The credential public key inside attested credential data (WebAuthn §6.5.1), a COSE_Key
 * (RFC 9052 §7) in CBOR, read just far enough to build the SPKI the browser reports through
 * `getPublicKey()`: ES256 on P-256 (kty 2, crv 1, 32-byte x and y that are a point on the curve)
 * or RS256 (kty 3, n of at least 2048 bits, e odd from 3 to 2^32 - 1 and below n). The
 * JVM verifier makes the same comparison (`CoseKey.fromCose`, then byte equality with the SPKI).
 * Anything else, and any CBOR this reader does not take (indefinite lengths, tags, floats,
 * nested maps or arrays inside the key, duplicate labels), is refused: the caller fails closed.
 */
import { COSE_ALGORITHM } from "../../core/submission/webauthn-assertion.js";
import { MIN_RSA_MODULUS_BITS, isAcceptableRsaExponent, isP256Point } from "./spki.js";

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
    if (head.major === 2) {
      return { value: body, next: end };
    }
    // Text that is not UTF-8 is no item (never a thrown TypeError: a label is read before any
    // guard); a leading BOM is kept, as the JVM's CborGate keeps it.
    try {
      return { value: utf8Decoder().decode(body), next: end };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** A strict UTF-8 decoder that keeps a leading BOM as text (`ignoreBOM`), for parity with the JVM reader. */
function utf8Decoder(): TextDecoder {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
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
 * The SPKI of the COSE key at `offset` (ES256 on P-256, or RS256 of at least 2048 bits with an
 * accepted public exponent), its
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
    if (
      crv !== 1 ||
      !(x instanceof Uint8Array) ||
      !(y instanceof Uint8Array) ||
      x.length !== 32 ||
      y.length !== 32 ||
      !isP256Point(x, y)
    ) {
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
      modulusBits(n) < MIN_RSA_MODULUS_BITS ||
      !isAcceptableRsaExponent(n, e)
    ) {
      return undefined;
    }
    const rsaPublicKey = der(0x30, [...derUnsigned(n), ...derUnsigned(e)]);
    const spki = der(0x30, [...RSA_ALGORITHM_IDENTIFIER, ...der(0x03, [0x00, ...rsaPublicKey])]);
    return { spki: new Uint8Array(spki), algorithm: COSE_ALGORITHM.RS256, end };
  }
  return undefined;
}

/** How deep {@link cborMapEnd} lets a structure nest: the JVM `CborGate`'s bound. */
const MAX_CBOR_DEPTH = 16;

/** Thrown inside {@link cborMapEnd}'s walk; never escapes it. */
class CborRefusal extends Error {}

/** The argument of an initial byte (in it, or in the 1, 2, 4 or 8 bytes after) and where the item's content starts. */
function argumentAt(bytes: Uint8Array, offset: number, info: number): { value: bigint; next: number } {
  if (info < 24) {
    return { value: BigInt(info), next: offset };
  }
  // 28 to 30 are reserved, 31 is an indefinite length (or, alone, the break byte).
  const size = (info === 27 ? 8 : ARGUMENT_SIZES[info]) ?? 0;
  if (size === 0 || offset + size > bytes.length || (size === 8 && bytes[offset]! >= 0x80)) {
    throw new CborRefusal();
  }
  let value = 0n;
  for (let index = 0; index < size; index += 1) {
    value = (value << 8n) | BigInt(bytes[offset + index]!);
  }
  return { value, next: offset + size };
}

/** Whether a text is the decimal name of an integer label (`"1"`, `"-2"`): such a key reads as the integer to the JVM. */
function spellsAnInteger(text: string): boolean {
  if (!/^(0|-?[1-9][0-9]{0,18})$/.test(text)) {
    return false;
  }
  const value = BigInt(text);
  return value >= -(2n ** 63n) && value < 2n ** 63n;
}

/**
 * One CBOR item at `offset`; the offset after it. With `keys` given the item is a map key: an
 * integer or text, named as the JVM reader names it, never seen before in that map.
 */
function cborItemEnd(bytes: Uint8Array, offset: number, depth: number, keys?: Set<string>): number {
  if (depth > MAX_CBOR_DEPTH || offset >= bytes.length) {
    throw new CborRefusal();
  }
  const initial = bytes[offset]!;
  const major = initial >> 5;
  const info = initial & 0x1f;
  if (major === 7) {
    // false, true, null and undefined; no floats, no other simple values, no break byte.
    if (info < 20 || info > 23 || keys) {
      throw new CborRefusal();
    }
    return offset + 1;
  }
  const { value, next } = argumentAt(bytes, offset + 1, info);
  const left = BigInt(bytes.length - next);
  const claim = (name: string): void => {
    if (keys) {
      if (keys.has(name)) {
        throw new CborRefusal();
      }
      keys.add(name);
    }
  };
  switch (major) {
    case 0:
    case 1:
      claim(String(major === 0 ? value : -1n - value));
      return next;
    case 2:
    case 3: {
      if (value > left) {
        throw new CborRefusal();
      }
      const end = next + Number(value);
      if (major === 3) {
        let text: string;
        try {
          text = utf8Decoder().decode(bytes.subarray(next, end));
        } catch {
          throw new CborRefusal();
        }
        if (keys && spellsAnInteger(text)) {
          throw new CborRefusal();
        }
        claim(text);
      } else if (keys) {
        throw new CborRefusal();
      }
      return end;
    }
    case 4:
    case 5: {
      // Each member takes a byte at least: a count past what is left can only run past the end.
      if (keys || (major === 5 ? value * 2n : value) > left) {
        throw new CborRefusal();
      }
      const mapKeys = major === 5 ? new Set<string>() : undefined;
      let at = next;
      for (let index = 0; index < Number(value); index += 1) {
        if (mapKeys) {
          at = cborItemEnd(bytes, at, depth + 1, mapKeys);
        }
        at = cborItemEnd(bytes, at, depth + 1);
      }
      return at;
    }
    default:
      // A tag (major type 6): its content is what is read, as a key too.
      return cborItemEnd(bytes, next, depth + 1, keys);
  }
}

/**
 * Where the CBOR map at `offset` ends (the authenticator data's extensions, WebAuthn §6.5.1);
 * `undefined` when no map of the plain, definite CBOR an authenticator writes starts there. The
 * walk is the JVM `CborGate`'s: at most 16 levels deep, no indefinite lengths, floats or simple
 * values but false, true, null and undefined, text that is UTF-8, map keys that are integers or
 * text (a text key never spelling an integer), and no key named twice in one map.
 */
export function cborMapEnd(bytes: Uint8Array, offset: number): number | undefined {
  if (offset >= bytes.length || bytes[offset]! >> 5 !== 5) {
    return undefined;
  }
  try {
    return cborItemEnd(bytes, offset, 0);
  } catch (error) {
    if (error instanceof CborRefusal) {
      return undefined;
    }
    throw error;
  }
}
