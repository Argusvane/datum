/**
 * What a credential's SPKI (DER `SubjectPublicKeyInfo`, as `getPublicKey()` returns it) says
 * about its key: an RSA key and its modulus size, or an EC key and its curve. Read synchronously,
 * so a registration check and the archived algorithm label need no WebCrypto. The key policy is
 * the one the JVM verifier holds, and a little stricter: ES256 on P-256 with a point on the curve,
 * or RS256 with a modulus of at least 2048 bits and an odd public exponent from 3 to 2^32 - 1
 * that is smaller than the modulus (an exponent of 1 lets anyone forge a signature).
 */
import { base64ToBytes } from "../../core/schema/file-upload.js";
import { COSE_ALGORITHM } from "../../core/submission/webauthn-assertion.js";

export type SpkiKey =
  | {
      type: "rsa";
      modulusBits: number;
      /** The public exponent is odd, from 3 to 2^32 - 1, and smaller than the modulus ({@link isAcceptableRsaExponent}). */
      exponentAccepted: boolean;
    }
  | {
      type: "ec";
      curve: "P-256" | "other";
      /** The key is an uncompressed point on P-256 ({@link isP256Point}); false for any other curve. */
      onCurve: boolean;
    }
  | { type: "other" };

/** The smallest RSA modulus a credential may have. */
export const MIN_RSA_MODULUS_BITS = 2048;

/** The largest RSA public exponent a credential may have: 2^32 - 1 (65537 is the one in use). */
export const MAX_RSA_EXPONENT = 0xffffffffn;

/** P-256's field prime p and coefficient b (FIPS 186-4 D.1.2.3); a is -3. */
const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;

/** A big-endian unsigned integer. */
function unsignedOf(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return value;
}

/**
 * Whether 32-byte big-endian `x` and `y` are a point on P-256: both below p, and y^2 = x^3 - 3x + b
 * (mod p). The point at infinity has no affine coordinates, and (0, 0) is not on the curve, so
 * neither passes. An off-curve point is the invalid-curve attack; WebCrypto may not refuse one.
 */
export function isP256Point(x: Uint8Array, y: Uint8Array): boolean {
  if (x.length !== 32 || y.length !== 32) {
    return false;
  }
  const px = unsignedOf(x);
  const py = unsignedOf(y);
  if (px >= P256_P || py >= P256_P) {
    return false;
  }
  const right = (((px * px * px - 3n * px + P256_B) % P256_P) + P256_P) % P256_P;
  return (py * py) % P256_P === right;
}

/**
 * Whether big-endian `exponent` is a public exponent this site takes for big-endian modulus `n`:
 * odd, at least 3, at most {@link MAX_RSA_EXPONENT} and smaller than `n`. An exponent of 1 makes
 * every message its own signature; 0 or an even one is no RSA key.
 */
export function isAcceptableRsaExponent(modulus: Uint8Array, exponent: Uint8Array): boolean {
  if (exponent.length === 0) {
    return false;
  }
  const e = unsignedOf(exponent);
  return e >= 3n && e <= MAX_RSA_EXPONENT && (e & 1n) === 1n && e < unsignedOf(modulus);
}

const RSA_ENCRYPTION = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];
const EC_PUBLIC_KEY = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const PRIME256V1 = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];

interface Tlv {
  tag: number;
  start: number;
  end: number;
}

function tlvAt(bytes: Uint8Array, offset: number, limit = bytes.length): Tlv | undefined {
  if (offset + 2 > limit) {
    return undefined;
  }
  const tag = bytes[offset]!;
  let length = bytes[offset + 1]!;
  let start = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 4 || start + count > limit) {
      return undefined;
    }
    length = 0;
    for (let index = 0; index < count; index += 1) {
      length = length * 256 + bytes[start + index]!;
    }
    start += count;
  }
  return start + length > limit ? undefined : { tag, start, end: start + length };
}

function contentIs(bytes: Uint8Array, tlv: Tlv, expected: readonly number[]): boolean {
  return tlv.end - tlv.start === expected.length && expected.every((byte, index) => bytes[tlv.start + index] === byte);
}

/** The key an SPKI holds; `undefined` when the bytes are not an SPKI. */
export function readSpki(spki: Uint8Array): SpkiKey | undefined {
  const outer = tlvAt(spki, 0);
  const algorithm = outer?.tag === 0x30 ? tlvAt(spki, outer.start, outer.end) : undefined;
  const oid = algorithm?.tag === 0x30 ? tlvAt(spki, algorithm.start, algorithm.end) : undefined;
  if (!outer || !algorithm || !oid || oid.tag !== 0x06) {
    return undefined;
  }
  const bits = tlvAt(spki, algorithm.end, outer.end);
  if (!bits || bits.tag !== 0x03) {
    return undefined;
  }
  if (contentIs(spki, oid, RSA_ENCRYPTION)) {
    // The BIT STRING holds RSAPublicKey: SEQUENCE { INTEGER modulus, INTEGER exponent }.
    const sequence = tlvAt(spki, bits.start + 1, bits.end);
    const modulus = sequence?.tag === 0x30 ? tlvAt(spki, sequence.start, sequence.end) : undefined;
    if (!sequence || !modulus || modulus.tag !== 0x02) {
      return undefined;
    }
    let start = modulus.start;
    while (start < modulus.end && spki[start] === 0) {
      start += 1;
    }
    const lead = start < modulus.end ? spki[start]! : 0;
    const modulusBits = start < modulus.end ? (modulus.end - start - 1) * 8 + (32 - Math.clz32(lead)) : 0;
    const exponent = tlvAt(spki, modulus.end, sequence.end);
    // A negative INTEGER (top bit set) is no exponent; the walker above already refused a short read.
    const exponentAccepted =
      exponent !== undefined &&
      exponent.tag === 0x02 &&
      exponent.end === sequence.end &&
      exponent.end > exponent.start &&
      (spki[exponent.start]! & 0x80) === 0 &&
      (spki[modulus.start]! & 0x80) === 0 &&
      isAcceptableRsaExponent(spki.subarray(modulus.start, modulus.end), spki.subarray(exponent.start, exponent.end));
    return { type: "rsa", modulusBits, exponentAccepted };
  }
  if (contentIs(spki, oid, EC_PUBLIC_KEY)) {
    const curve = tlvAt(spki, oid.end, algorithm.end);
    const isP256 = curve?.tag === 0x06 && contentIs(spki, curve, PRIME256V1);
    // The BIT STRING holds 0 unused bits, then an uncompressed point: 0x04 || x || y.
    const point = spki.subarray(bits.start, bits.end);
    const onCurve =
      isP256 &&
      point.length === 66 &&
      point[0] === 0 &&
      point[1] === 0x04 &&
      isP256Point(point.subarray(2, 34), point.subarray(34, 66));
    return { type: "ec", curve: isP256 ? "P-256" : "other", onCurve };
  }
  return { type: "other" };
}

/** The COSE algorithm a key's type implies: RS256 for RSA, ES256 for EC; `undefined` for any other key or bytes that are not an SPKI. */
export function coseAlgorithmOfSpki(spki: Uint8Array): number | undefined {
  const key = readSpki(spki);
  if (key?.type === "rsa") {
    return COSE_ALGORITHM.RS256;
  }
  return key?.type === "ec" ? COSE_ALGORITHM.ES256 : undefined;
}

/**
 * Whether a key may sign under a COSE algorithm here: ES256 with a point on P-256, or RS256 of at
 * least 2048 bits with an accepted public exponent. Held at registration and again at every
 * assertion, so a key stored before the exponent and curve checks is refused when it signs.
 */
export function meetsKeyPolicy(key: SpkiKey | undefined, algorithm: number): boolean {
  if (algorithm === COSE_ALGORITHM.ES256) {
    return key?.type === "ec" && key.curve === "P-256" && key.onCurve;
  }
  if (algorithm === COSE_ALGORITHM.RS256) {
    return key?.type === "rsa" && key.modulusBits >= MIN_RSA_MODULUS_BITS && key.exponentAccepted;
  }
  return false;
}

/** {@link coseAlgorithmOfSpki} over SPKI base64, as records keep it; `undefined` when absent or unreadable. */
export function coseAlgorithmOfSpkiBase64(publicKey: string | undefined): number | undefined {
  if (!publicKey) {
    return undefined;
  }
  try {
    return coseAlgorithmOfSpki(base64ToBytes(publicKey));
  } catch {
    return undefined;
  }
}
