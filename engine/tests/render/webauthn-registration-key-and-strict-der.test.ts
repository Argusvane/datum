import { describe, expect, it } from "vitest";
import { sha256 } from "../../form-engine/core/crypto/sha256.js";
import {
  COSE_ALGORITHM,
  base64UrlToBytes,
  bytesToBase64Url
} from "../../form-engine/core/submission/webauthn-assertion.js";
import { ecdsaDerToP1363, verifyAssertion } from "../../form-engine/render/webauthn/assertion.js";
import { cborMapEnd, coseKeySpkiAt } from "../../form-engine/render/webauthn/cose-key.js";
import { registerCredential, verifyRegistration } from "../../form-engine/render/webauthn/registration.js";
import { createSoftwareAuthenticator, type SoftwareAuthenticator } from "./webauthn-fixture.js";

const RP = "localhost";
const ORIGIN = "http://localhost:5173";
const serverChallenge = new Uint8Array(32).fill(7);
const verifyOptions = { expectedChallenge: serverChallenge, expectedOrigins: [ORIGIN], rpId: RP };

async function registered(authenticator: SoftwareAuthenticator) {
  return registerCredential({
    rpId: RP,
    rpName: "Forms",
    user: { id: "dXNlcg", name: "user", displayName: "User" },
    name: "Key",
    challenge: serverChallenge,
    credentials: authenticator.container()
  });
}

/** Authenticator data with the given credential id and key bytes after the 37-byte header and a zero AAGUID. */
function withAttested(header: Uint8Array, credentialId: Uint8Array, key: Uint8Array): string {
  const out = new Uint8Array(37 + 16 + 2 + credentialId.length + key.length);
  out.set(header.subarray(0, 37), 0);
  new DataView(out.buffer).setUint16(37 + 16, credentialId.length, false);
  out.set(credentialId, 37 + 18);
  out.set(key, 37 + 18 + credentialId.length);
  return bytesToBase64Url(out);
}

describe("verifyRegistration ties the reported public key to the attested credential key", () => {
  it("accepts an honest ES256 and RS256 registration", async () => {
    for (const algorithm of ["ES256", "RS256"] as const) {
      const authenticator = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN, algorithm });
      const verdict = verifyRegistration(await registered(authenticator), verifyOptions);
      expect(verdict).toMatchObject({ valid: true, checks: { publicKey: true } });
    }
  });

  it("refuses another person's credential id and SPKI over the registrant's own COSE key", async () => {
    const attacker = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const victim = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const own = await registered(attacker);
    const header = base64UrlToBytes(own.response.authenticatorData);
    const claimed = {
      ...own,
      id: victim.id,
      publicKey: victim.publicKey,
      response: { ...own.response, authenticatorData: withAttested(header, victim.credentialId, attacker.coseKey) }
    };
    const verdict = verifyRegistration(claimed, verifyOptions);
    expect(verdict).toMatchObject({ valid: false, checks: { credentialId: true, publicKey: false } });
    expect(verdict.reason).toMatch(/attested credential key/);
  });

  it("refuses a reported key that is not the attested one, and an algorithm that is not the key's", async () => {
    const one = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const other = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const result = await registered(one);
    expect(verifyRegistration({ ...result, publicKey: other.publicKey }, verifyOptions).checks.publicKey).toBe(false);
    expect(verifyRegistration({ ...result, algorithm: COSE_ALGORITHM.RS256 }, verifyOptions).checks.publicKey).toBe(
      false
    );
  });

  it("fails closed on a COSE key it cannot read, or bytes after it without the ED flag", async () => {
    const authenticator = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const result = await registered(authenticator);
    const header = base64UrlToBytes(result.response.authenticatorData);
    const variants = [
      authenticator.coseKey.subarray(0, authenticator.coseKey.length - 5),
      new Uint8Array([...authenticator.coseKey, 0x00]),
      new Uint8Array([0xbf, ...authenticator.coseKey.subarray(1), 0xff]),
      new Uint8Array(0),
      // A label that is text of invalid UTF-8: an invalid verdict, never a thrown TypeError.
      new Uint8Array([0xa1, 0x61, 0xff, 0x01]),
      // ...and a value that is.
      new Uint8Array([0xa1, 0x01, 0x61, 0xff])
    ];
    for (const key of variants) {
      const verdict = verifyRegistration(
        {
          ...result,
          response: { ...result.response, authenticatorData: withAttested(header, authenticator.credentialId, key) }
        },
        verifyOptions
      );
      expect(verdict).toMatchObject({ valid: false, checks: { publicKey: false } });
    }
  });
});

describe("ES256 signatures are read as strict DER", () => {
  it("verifies the authenticator's DER and refuses every other encoding of it", async () => {
    const authenticator = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
    const challenge = sha256(new TextEncoder().encode("doc"));
    const assertion = await authenticator.assert(challenge);
    const der = base64UrlToBytes(assertion.signature);
    const options = { expectedChallenge: challenge, expectedOrigins: [ORIGIN], rpId: RP };
    expect((await verifyAssertion(assertion, options)).valid).toBe(true);

    const rLength = der[3]!;
    const r = der.subarray(4, 4 + rLength);
    const sPart = der.subarray(4 + rLength);
    const variants = {
      trailing: new Uint8Array([...der, 0xde, 0xad, 0xbe, 0xef]),
      nonMinimalOuterLength: new Uint8Array([0x30, 0x81, der[1]!, ...der.subarray(2)]),
      wrongOuterLength: new Uint8Array([0x30, 0x7f, ...der.subarray(2)]),
      paddedInteger: new Uint8Array([0x30, der[1]! + 1, 0x02, rLength + 1, 0x00, ...r, ...sPart])
    };
    for (const [name, bytes] of Object.entries(variants)) {
      const verdict = await verifyAssertion({ ...assertion, signature: bytesToBase64Url(bytes) }, options);
      expect({ name, valid: verdict.valid, signature: verdict.checks.signature }).toEqual({
        name,
        valid: false,
        signature: false
      });
    }
  });

  it("refuses negative, zero-length and over-long integers", () => {
    const integer = (bytes: number[]): number[] => [0x02, bytes.length, ...bytes];
    const sequence = (...parts: number[][]): Uint8Array => {
      const body = parts.flat();
      return new Uint8Array([0x30, body.length, ...body]);
    };
    const one = integer([0x01]);
    expect(() => ecdsaDerToP1363(sequence(integer([0x81]), one))).toThrow();
    expect(() => ecdsaDerToP1363(sequence([0x02, 0x00], one))).toThrow();
    expect(() => ecdsaDerToP1363(sequence(integer([0x01, ...new Array<number>(32).fill(0)]), one))).toThrow();
    expect(() => ecdsaDerToP1363(sequence(one))).toThrow();
    expect(ecdsaDerToP1363(sequence(one, integer([0x00, 0x80])))).toEqual(
      new Uint8Array([...new Array<number>(31).fill(0), 1, ...new Array<number>(31).fill(0), 0x80])
    );
  });
});

describe("the CBOR readers decode text as the JVM's CborGate does", () => {
  it("answers undefined for a text label of invalid UTF-8", () => {
    expect(coseKeySpkiAt(new Uint8Array([0xa1, 0x61, 0xff, 0x01]), 0)).toBeUndefined();
    expect(cborMapEnd(new Uint8Array([0xa1, 0x61, 0xff, 0x01]), 0)).toBeUndefined();
  });

  it("keeps a leading BOM as part of a text key", () => {
    // map(2) { "a": 1, "\uFEFFa": 2 }: two distinct keys.
    expect(cborMapEnd(new Uint8Array([0xa2, 0x61, 0x61, 0x01, 0x64, 0xef, 0xbb, 0xbf, 0x61, 0x02]), 0)).toBe(10);
    // map(1) { "\uFEFF1": 0 }: a key that does not spell an integer.
    expect(cborMapEnd(new Uint8Array([0xa1, 0x64, 0xef, 0xbb, 0xbf, 0x31, 0x00]), 0)).toBe(7);
  });
});
