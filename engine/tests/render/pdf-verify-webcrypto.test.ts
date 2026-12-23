/**
 * `verifyWithWebCrypto` answers for signatures it checked and throws for those it cannot check, so
 * a host never reads "not checked" as "does not verify".
 */
import { generateKeyPairSync, sign as nodeSign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyWithWebCrypto } from "../../form-engine/render/index.js";

const RSA_ENCRYPTION = "1.2.840.113549.1.1.1";
const EC_PUBLIC_KEY = "1.2.840.10045.2.1";
const SHA512 = "2.16.840.1.101.3.4.2.3";
const DATA = Buffer.from("the signed attributes");

type Pair = ReturnType<typeof pairOf>;

function pairOf(curve?: string) {
  const encoding = { publicKeyEncoding: { type: "spki", format: "der" } } as const;
  const privateKeyEncoding = { type: "pkcs8", format: "pem" } as const;
  const { publicKey, privateKey } = curve
    ? generateKeyPairSync("ec", { namedCurve: curve, ...encoding, privateKeyEncoding })
    : generateKeyPairSync("rsa", { modulusLength: 2048, ...encoding, privateKeyEncoding });
  return { curve, privateKey, publicKey: publicKey.toString("base64") };
}

function reportOf(pair: Pair, hash: string, signatureAlgorithm: string) {
  const value = nodeSign(hash, DATA, { key: pair.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
  return {
    toBeVerified: DATA.toString("base64"),
    signature: value,
    ...(pair.curve ? { signatureP1363: value } : {}),
    signatureAlgorithm,
    signer: { publicKey: pair.publicKey }
  };
}

const rsa = pairOf();
const p256 = pairOf("prime256v1");
const p384 = pairOf("secp384r1");
const p521 = pairOf("secp521r1");

describe("verifyWithWebCrypto", () => {
  it.each([
    ["RSA", rsa, "sha256", "1.2.840.113549.1.1.11"],
    ["RSA", rsa, "sha384", "1.2.840.113549.1.1.12"],
    ["RSA", rsa, "sha512", "1.2.840.113549.1.1.13"],
    ["P-256", p256, "sha256", "1.2.840.10045.4.3.2"],
    ["P-384", p384, "sha256", "1.2.840.10045.4.3.2"],
    ["P-384", p384, "sha384", "1.2.840.10045.4.3.3"],
    ["P-521", p521, "sha512", "1.2.840.10045.4.3.4"]
  ])("checks %s with the hash its algorithm names (%#)", async (_kind, pair, hash, signatureAlgorithm) => {
    const report = reportOf(pair, hash, signatureAlgorithm);
    expect(await verifyWithWebCrypto(report)).toBe(true);
    const altered = Buffer.from("other signed attributes").toString("base64");
    expect(await verifyWithWebCrypto({ ...report, toBeVerified: altered })).toBe(false);
  });

  it("takes the hash from the digest algorithm when the signature algorithm names none, SHA-256 without one", async () => {
    for (const [pair, algorithm] of [
      [rsa, RSA_ENCRYPTION],
      [p256, EC_PUBLIC_KEY]
    ] as const) {
      expect(await verifyWithWebCrypto(reportOf(pair, "sha256", algorithm))).toBe(true);
      const sha512 = reportOf(pair, "sha512", algorithm);
      expect(await verifyWithWebCrypto({ ...sha512, digestAlgorithm: SHA512 })).toBe(true);
      expect(await verifyWithWebCrypto(sha512)).toBe(false);
      await expect(verifyWithWebCrypto({ ...sha512, digestAlgorithm: "" })).rejects.toThrow(/not checked here/);
    }
  });

  it("answers false for a value that is no ECDSA signature on a curve it knows", async () => {
    const { signatureP1363: _unread, ...report } = reportOf(p384, "sha384", "1.2.840.10045.4.3.3");
    expect(await verifyWithWebCrypto(report)).toBe(false);
  });

  it("throws when it cannot check: no WebCrypto, no signer, another algorithm, another curve", async () => {
    const report = reportOf(p384, "sha256", "1.2.840.10045.4.3.2");
    await expect(verifyWithWebCrypto(report, null as unknown as SubtleCrypto)).rejects.toThrow(/WebCrypto/);
    await expect(verifyWithWebCrypto({ ...report, signer: null })).rejects.toThrow(/no signer/);
    await expect(verifyWithWebCrypto({ ...report, signatureAlgorithm: "1.3.101.112" })).rejects.toThrow(
      /1\.3\.101\.112/
    );
    const secp256k1 = reportOf(pairOf("secp256k1"), "sha256", "1.2.840.10045.4.3.2");
    await expect(verifyWithWebCrypto(secp256k1)).rejects.toThrow(/curve/);
  });
});
