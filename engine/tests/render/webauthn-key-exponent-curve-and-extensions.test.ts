import { describe, expect, it } from "vitest";

import { sha256 } from "../../form-engine/core/crypto/sha256.js";
import { bytesToBase64 } from "../../form-engine/core/schema/file-upload.js";
import { COSE_ALGORITHM, bytesToBase64Url } from "../../form-engine/core/submission/webauthn-assertion.js";
import { verifyAssertion } from "../../form-engine/render/webauthn/assertion.js";
import { cborMapEnd, coseKeySpkiAt } from "../../form-engine/render/webauthn/cose-key.js";
import { verifyRegistration } from "../../form-engine/render/webauthn/registration-verify.js";
import {
  isAcceptableRsaExponent,
  isP256Point,
  meetsKeyPolicy,
  readSpki
} from "../../form-engine/render/webauthn/spki.js";
import { cbor, createSoftwareAuthenticator } from "./webauthn-fixture.js";

const RP = "localhost";
const ORIGIN = "http://localhost:5173";
const CHALLENGE = new Uint8Array(32).fill(5);
const CRED_ID = new Uint8Array(16).fill(3);
const UP_UV_AT = 0x45;
const ED = 0x80;

/** A registration whose attested credential data carries `coseKey`, then `trailing`. */
function registrationOf(
  coseKey: Uint8Array,
  spki: Uint8Array | undefined,
  trailing: Uint8Array = new Uint8Array(0),
  flags = UP_UV_AT
) {
  const header = new Uint8Array(37);
  header.set(sha256(new TextEncoder().encode(RP)), 0);
  header[32] = flags;
  const authData = new Uint8Array([
    ...header,
    ...new Uint8Array(16),
    0,
    CRED_ID.length,
    ...CRED_ID,
    ...coseKey,
    ...trailing
  ]);
  const clientDataJSON = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.create", challenge: bytesToBase64Url(CHALLENGE), origin: ORIGIN })
    )
  );
  return {
    id: bytesToBase64Url(CRED_ID),
    publicKey: spki ? bytesToBase64(spki) : "",
    response: { clientDataJSON, authenticatorData: bytesToBase64Url(authData), attestationObject: "", transports: [] }
  };
}

function registers(coseKey: Uint8Array, trailing?: Uint8Array, flags?: number): boolean {
  // The SPKI the browser would report: the one this site builds from the COSE key, else none.
  const spki = coseKeySpkiAt(coseKey, 0)?.spki;
  return verifyRegistration(registrationOf(coseKey, spki, trailing, flags) as never, {
    expectedChallenge: CHALLENGE,
    expectedOrigins: [ORIGIN],
    rpId: RP
  }).valid;
}

/** A 2048-bit odd "modulus" with the top bit set; registration reads its size, never its factors. */
function fakeModulus(): Uint8Array {
  const n = new Uint8Array(256);
  globalThis.crypto.getRandomValues(n);
  n[0] = 0xc0 | n[0]!;
  n[255] = n[255]! | 1;
  return n;
}

function rsaCose(n: Uint8Array, e: Uint8Array): Uint8Array {
  return cbor(
    new Map<number, unknown>([
      [1, 3],
      [3, COSE_ALGORITHM.RS256],
      [-1, n],
      [-2, e]
    ])
  );
}

function ecCose(x: Uint8Array, y: Uint8Array): Uint8Array {
  return cbor(
    new Map<number, unknown>([
      [1, 2],
      [3, COSE_ALGORITHM.ES256],
      [-1, 1],
      [-2, x],
      [-3, y]
    ])
  );
}

function hex(text: string): Uint8Array {
  return new Uint8Array(text.match(/../g)!.map((pair) => parseInt(pair, 16)));
}

/** P-256's base point G (FIPS 186-4 D.1.2.3): a point on the curve. */
const GX = hex("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296");
const GY = hex("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5");
const P256_P = hex("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff");

// DER, to build stored SPKIs this site would no longer build itself.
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
const der = (tag: number, body: readonly number[] | Uint8Array): number[] => [tag, ...derLength(body.length), ...body];
const derInteger = (bytes: Uint8Array): number[] => der(0x02, bytes[0]! & 0x80 ? [0, ...bytes] : [...bytes]);

function rsaSpki(n: Uint8Array, e: Uint8Array): Uint8Array {
  const algorithm = der(0x30, [...der(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]), 0x05, 0x00]);
  const key = der(0x30, [...derInteger(n), ...derInteger(e)]);
  return new Uint8Array(der(0x30, [...algorithm, ...der(0x03, [0x00, ...key])]));
}

function ecSpki(x: Uint8Array, y: Uint8Array): Uint8Array {
  const prefix = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce,
    0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04
  ];
  return new Uint8Array([...prefix, ...x, ...y]);
}

/** EMSA-PKCS1-v1_5 SHA-256 encoding of `data` into `k` bytes: the "signature" under e = 1. */
function emsa(data: Uint8Array, k: number): Uint8Array {
  const prefix = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20
  ];
  const t = [...prefix, ...sha256(data)];
  return new Uint8Array([0x00, 0x01, ...new Array(k - t.length - 3).fill(0xff), 0x00, ...t]);
}

describe("the RSA public exponent: odd, from 3 to 2^32 - 1, below the modulus", () => {
  it("refuses at registration an exponent of 1, 0, 2, 4, or past 2^32 - 1", () => {
    for (const e of [[1], [0], [2], [4], [0x01, 0x00, 0x00], [0x01, 0x00, 0x00, 0x00, 0x01], [0, 0, 1]]) {
      expect(registers(rsaCose(fakeModulus(), new Uint8Array(e))), `e = ${e.join(",")}`).toBe(false);
    }
  });

  it("registers 3, 65537 and 2^32 - 1", () => {
    for (const e of [[3], [1, 0, 1], [0xff, 0xff, 0xff, 0xff]]) {
      expect(registers(rsaCose(fakeModulus(), new Uint8Array(e))), `e = ${e.join(",")}`).toBe(true);
    }
  });

  it("refuses an exponent that is not below the modulus", () => {
    expect(isAcceptableRsaExponent(new Uint8Array([0x10, 0x01]), new Uint8Array([0x10, 0x01]))).toBe(false);
    expect(isAcceptableRsaExponent(new Uint8Array([0x10, 0x01]), new Uint8Array([0x0f, 0xff]))).toBe(true);
    expect(isAcceptableRsaExponent(new Uint8Array([0x10, 0x01]), new Uint8Array(0))).toBe(false);
  });

  it("refuses at assertion a stored key with exponent 1, against which anyone forges a signature", async () => {
    const n = fakeModulus();
    const spki = rsaSpki(n, new Uint8Array([1]));
    expect(readSpki(spki)).toMatchObject({ type: "rsa", modulusBits: 2048, exponentAccepted: false });
    expect(meetsKeyPolicy(readSpki(spki), COSE_ALGORITHM.RS256)).toBe(false);
    expect(meetsKeyPolicy(readSpki(rsaSpki(n, new Uint8Array([1, 0, 1]))), COSE_ALGORITHM.RS256)).toBe(true);

    const authenticatorData = new Uint8Array(37);
    authenticatorData.set(sha256(new TextEncoder().encode(RP)), 0);
    authenticatorData[32] = 0x05;
    const challenge = sha256(new TextEncoder().encode("a document the key holder never saw"));
    const clientDataJSON = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: bytesToBase64Url(challenge), origin: ORIGIN })
    );
    const forged = emsa(new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]), 256);
    const verdict = await verifyAssertion(
      {
        credentialId: bytesToBase64Url(CRED_ID),
        authenticatorData: bytesToBase64Url(authenticatorData),
        clientDataJSON: bytesToBase64Url(clientDataJSON),
        signature: bytesToBase64Url(forged),
        userHandle: null,
        algorithm: COSE_ALGORITHM.RS256,
        rpId: RP,
        origin: ORIGIN,
        signedAt: "2026-12-04T00:00:00.000Z"
      },
      { expectedChallenge: challenge, expectedOrigins: [ORIGIN], rpId: RP, publicKey: bytesToBase64(spki) }
    );
    expect(verdict).toMatchObject({ valid: false, checks: { publicKey: false, signature: false } });
  });
});

describe("the ES256 point: on P-256", () => {
  it("knows the base point is on the curve, and refuses (0, 0), coordinates at p and a nudged y", () => {
    expect(isP256Point(GX, GY)).toBe(true);
    expect(isP256Point(new Uint8Array(32), new Uint8Array(32))).toBe(false);
    expect(isP256Point(P256_P, GY)).toBe(false);
    expect(isP256Point(GX, P256_P)).toBe(false);
    const nudged = GY.slice();
    nudged[31] = nudged[31]! ^ 1;
    expect(isP256Point(GX, nudged)).toBe(false);
  });

  it("refuses at registration a point off the curve, and registers one on it", () => {
    expect(registers(ecCose(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)))).toBe(false);
    expect(registers(ecCose(GX, GY))).toBe(true);
  });

  it("refuses at assertion a stored key whose point is off the curve", async () => {
    const authenticator = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const challenge = sha256(new TextEncoder().encode("the document"));
    const assertion = await authenticator.assert(challenge);
    const options = { expectedChallenge: challenge, expectedOrigins: [ORIGIN], rpId: RP };
    expect((await verifyAssertion(assertion, options)).valid).toBe(true);
    const offCurve = ecSpki(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2));
    expect(readSpki(offCurve)).toMatchObject({ type: "ec", curve: "P-256", onCurve: false });
    expect(meetsKeyPolicy(readSpki(offCurve), COSE_ALGORITHM.ES256)).toBe(false);
    expect(meetsKeyPolicy(readSpki(ecSpki(GX, GY)), COSE_ALGORITHM.ES256)).toBe(true);
    const verdict = await verifyAssertion(assertion, { ...options, publicKey: bytesToBase64(offCurve) });
    expect(verdict).toMatchObject({ valid: false, checks: { publicKey: false } });
  });
});

describe("the extensions after the key (ED flag): one CBOR map that ends the authenticator data", () => {
  async function honestKey(): Promise<Uint8Array> {
    return (await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN })).coseKey;
  }

  it("registers an extensions map of text keys with an integer and a boolean", async () => {
    const key = await honestKey();
    // { "credProtect": 2, "hmac-secret": true }
    const extensions = new Uint8Array([0xa2, ...cbor("credProtect"), 0x02, ...cbor("hmac-secret"), 0xf5]);
    expect(registers(key, extensions, UP_UV_AT | ED)).toBe(true);
    expect(registers(key, cbor(new Map()), UP_UV_AT | ED)).toBe(true);
  });

  it("refuses with ED any bytes that are not exactly one well-formed map", async () => {
    const key = await honestKey();
    const map = cbor(new Map<string, unknown>([["credProtect", 2]]));
    const deep = new Uint8Array([...new Array(17).fill(0xa1).flatMap((byte) => [byte, 0x00]), 0x00]);
    const refused: Array<[string, Uint8Array]> = [
      ["nothing", new Uint8Array(0)],
      ["garbage", new Uint8Array([0xff, 0xff, 0xff])],
      ["a map then a byte", new Uint8Array([...map, 0x00])],
      ["an array", new Uint8Array([0x80])],
      ["an indefinite map", new Uint8Array([0xbf, ...cbor("credProtect"), 0x02, 0xff])],
      ["an indefinite text value", new Uint8Array([0xa1, ...cbor("k"), 0x7f, 0x61, 0x61, 0xff])],
      ["a key named twice", new Uint8Array([0xa2, ...cbor("k"), 0x01, ...cbor("k"), 0x02])],
      ["a text key that spells an integer", new Uint8Array([0xa1, ...cbor("1"), 0x01])],
      ["a byte-string key", new Uint8Array([0xa1, 0x41, 0x01, 0x01])],
      ["a float", new Uint8Array([0xa1, ...cbor("k"), 0xf9, 0x3c, 0x00])],
      ["text that is not UTF-8", new Uint8Array([0xa1, ...cbor("k"), 0x61, 0xff])],
      ["a string past the end", new Uint8Array([0xa1, ...cbor("k"), 0x5a, 0xff, 0xff, 0xff, 0xff])],
      ["a map count past the end", new Uint8Array([0xbb, 0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])],
      ["nesting past 16 levels", deep]
    ];
    for (const [what, trailing] of refused) {
      expect(registers(key, trailing, UP_UV_AT | ED), what).toBe(false);
    }
    // Without ED nothing may follow the key, a map included.
    expect(registers(key, map, UP_UV_AT)).toBe(false);
    expect(registers(key, undefined, UP_UV_AT)).toBe(true);
  });

  it("says where a map ends, and refuses what does not start one", () => {
    expect(cborMapEnd(new Uint8Array([0x00, 0xa1, 0x00, 0x18, 0x18, 0x00]), 1)).toBe(5);
    expect(cborMapEnd(new Uint8Array([0xa0]), 0)).toBe(1);
    expect(cborMapEnd(new Uint8Array([0x80]), 0)).toBeUndefined();
    expect(cborMapEnd(new Uint8Array([0xa1, 0x00]), 0)).toBeUndefined();
    expect(cborMapEnd(new Uint8Array([0xa1, 0x00, 0xc1, 0x01]), 0)).toBe(4);
  });
});
