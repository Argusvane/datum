import { X509Certificate, createPublicKey } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  ecdsaSignatureToDer,
  mintSelfSignedCertificate,
  parseCertificate,
  verifySelfSignedCertificate
} from "../src/index.js";
import { hasOpenssl } from "./signing-fixtures.js";

const subtle = globalThis.crypto.subtle;

async function p256(): Promise<{
  spki: Uint8Array;
  sign: (tbs: Uint8Array) => Promise<Uint8Array>;
  publicKey: CryptoKey;
}> {
  const pair = (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify"
  ])) as CryptoKeyPair;
  return {
    spki: new Uint8Array(await subtle.exportKey("spki", pair.publicKey)),
    publicKey: pair.publicKey,
    sign: async (tbs) =>
      new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, tbs as BufferSource))
  };
}

describe("mintSelfSignedCertificate", () => {
  it("mints a v3 certificate the kernel's own parser reads back: issuer = subject, validity, key usage, the key", async () => {
    const key = await p256();
    const der = await mintSelfSignedCertificate({
      spki: key.spki,
      subject: { commonName: "Datum Data tab (demo)", organization: "Datum", country: "CA" },
      notBefore: "2026-09-15T00:00:00.000Z",
      notAfter: "2036-09-15T00:00:00.000Z",
      serial: new Uint8Array([0x81, 0x02, 0x03, 0x04]),
      sign: key.sign
    });
    const parsed = parseCertificate(der);
    expect(parsed.commonName).toBe("Datum Data tab (demo)");
    expect(parsed.subject).toContain("CN=Datum Data tab (demo)");
    expect(parsed.subject).toContain("O=Datum");
    expect(parsed.subject).toContain("C=CA");
    expect(parsed.issuer).toBe(parsed.subject);
    expect(parsed.selfSigned).toBe(true);
    expect(parsed.notBefore.slice(0, 19)).toBe("2026-09-15T00:00:00");
    expect(parsed.notAfter.slice(0, 19)).toBe("2036-09-15T00:00:00");
    // The serial's top bit is cleared so it stays a positive INTEGER.
    expect(parsed.serialHex).toBe("01020304");
    // The parser keeps the OIDs: id-ecPublicKey on prime256v1.
    expect(parsed.keyAlgorithm).toBe("1.2.840.10045.2.1");
    expect(parsed.curve).toBe("1.2.840.10045.3.1.7");
    expect(parsed.keyUsage).toEqual(expect.arrayContaining(["digitalSignature", "nonRepudiation"]));
    expect(Buffer.from(parsed.spki).equals(Buffer.from(key.spki))).toBe(true);
  });

  it("is a certificate Node's X.509 accepts, self-issued and verifying under its own key; GeneralizedTime past 2049", async () => {
    const key = await p256();
    const der = await mintSelfSignedCertificate({
      spki: key.spki,
      subject: { commonName: "Later" },
      notBefore: "2026-01-01T00:00:00.000Z",
      notAfter: "2126-01-01T00:00:00.000Z",
      sign: key.sign
    });
    const certificate = new X509Certificate(Buffer.from(der));
    expect(certificate.subject).toBe("CN=Later");
    expect(certificate.issuer).toBe(certificate.subject);
    // The signature over the TBSCertificate verifies under the key the certificate carries.
    expect(certificate.verify(createPublicKey({ key: Buffer.from(key.spki), format: "der", type: "spki" }))).toBe(true);
    expect(certificate.verify(certificate.publicKey)).toBe(true);
    // (`checkIssued` is not asked: OpenSSL wants keyCertSign on an issuer, and a leaf signing certificate has none — the same as the openssl-minted demo certificate.)
    expect(certificate.validTo).toContain("2126");
    // (Node's `keyUsage` accessor lists extended key usage; the plain usage bits are what the kernel's parser and openssl report, tested beside.)
    expect(parseCertificate(der).keyUsage).toEqual(expect.arrayContaining(["digitalSignature", "nonRepudiation"]));
    expect(certificate.ca).toBe(false);
    // The BIT STRING wraps the DER ECDSA signature, whatever shape the signer handed back.
    expect(ecdsaSignatureToDer(new Uint8Array(64).fill(1))[0]).toBe(0x30);
    const already = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);
    expect(ecdsaSignatureToDer(already)).toEqual(already);
  });

  it("reads an r‖s that starts with 0x30 as r‖s, not as DER", () => {
    // One r‖s in 256 starts with the SEQUENCE tag; passed through, its certificate never verifies.
    const raw = new Uint8Array(64).fill(7);
    raw[0] = 0x30;
    raw[32] = 0x30;
    const der = ecdsaSignatureToDer(raw);
    expect(der).not.toEqual(raw);
    expect(der[0]).toBe(0x30);
    // SEQUENCE { INTEGER 0x30 07…, INTEGER 0x30 07… }: neither half needs a leading zero.
    expect(der[1]).toBe(68);
    expect([...der.subarray(2, 4)]).toEqual([0x02, 32]);
    expect([...der.subarray(4, 36)]).toEqual([...raw.subarray(0, 32)]);
    expect([...der.subarray(36, 38)]).toEqual([0x02, 32]);
    expect([...der.subarray(38)]).toEqual([...raw.subarray(32)]);
  });

  it("verifies when the signer's r‖s starts with 0x30", async () => {
    const key = await p256();
    let starts = 0;
    // Sign until WebCrypto hands back an r‖s whose first byte is 0x30 (one in 256), then mint with it.
    const sign = async (tbs: Uint8Array): Promise<Uint8Array> => {
      for (let attempt = 0; attempt < 8192; attempt += 1) {
        const raw = await key.sign(tbs);
        if (raw[0] === 0x30) {
          starts += 1;
          return raw;
        }
      }
      throw new Error("no r‖s started with 0x30 in 8192 signatures");
    };
    const der = await mintSelfSignedCertificate({
      spki: key.spki,
      subject: { commonName: "Sequence tag" },
      notBefore: "2026-01-01T00:00:00.000Z",
      notAfter: "2027-01-01T00:00:00.000Z",
      sign
    });
    expect(starts).toBe(1);
    const certificate = new X509Certificate(Buffer.from(der));
    expect(certificate.verify(certificate.publicKey)).toBe(true);
  });

  it("reads as a certificate to openssl", async () => {
    if (!hasOpenssl()) {
      return;
    }
    const key = await p256();
    const der = await mintSelfSignedCertificate({
      spki: key.spki,
      subject: { commonName: "Openssl reads me", organization: "Datum" },
      notBefore: "2026-09-15T00:00:00.000Z",
      notAfter: "2036-09-15T00:00:00.000Z",
      sign: key.sign
    });
    const dir = mkdtempSync(join(tmpdir(), "datum-selfsigned-"));
    writeFileSync(join(dir, "cert.der"), Buffer.from(der));
    const text = spawnSync("openssl", ["x509", "-inform", "DER", "-in", join(dir, "cert.der"), "-noout", "-text"], {
      encoding: "utf8"
    });
    expect(text.status).toBe(0);
    // OpenSSL 3 prints "CN = ..." where LibreSSL prints "CN=...".
    expect(text.stdout).toMatch(/CN ?= ?Openssl reads me/);
    expect(text.stdout).toContain("ecdsa-with-SHA256");
    expect(text.stdout).toContain("CA:FALSE");
    expect(text.stdout).toContain("Digital Signature, Non Repudiation");
    const verify = spawnSync("openssl", ["verify", "-CAfile", "/dev/stdin", join(dir, "cert.der")], {
      encoding: "utf8",
      input: spawnSync("openssl", ["x509", "-inform", "DER", "-in", join(dir, "cert.der")], { encoding: "utf8" }).stdout
    });
    // `openssl verify` wants PEM; a self-signed leaf verifies against itself.
    writeFileSync(
      join(dir, "cert.pem"),
      spawnSync("openssl", ["x509", "-inform", "DER", "-in", join(dir, "cert.der")], { encoding: "utf8" }).stdout
    );
    const pemVerify = spawnSync("openssl", ["verify", "-CAfile", join(dir, "cert.pem"), join(dir, "cert.pem")], {
      encoding: "utf8"
    });
    expect(`${pemVerify.stdout}${pemVerify.stderr}`).toContain("OK");
    void verify;
  });
});

/** DER length bytes. */
function lengthOf(n: number): number[] {
  if (n < 128) {
    return [n];
  }
  const bytes: number[] = [];
  for (let rest = n; rest > 0; rest >>= 8) {
    bytes.unshift(rest & 0xff);
  }
  return [0x80 | bytes.length, ...bytes];
}

function tlvOf(tag: number, body: Uint8Array): Uint8Array {
  return new Uint8Array([tag, ...lengthOf(body.length), ...body]);
}

/** A certificate as the kernel minted one before r‖s was always read as r‖s: a signer's r‖s starting with 0x30 carried as it was. */
async function certificateMintedTheOldWay(key: {
  spki: Uint8Array;
  sign: (tbs: Uint8Array) => Promise<Uint8Array>;
}): Promise<Uint8Array> {
  let tbs: Uint8Array | undefined;
  let raw: Uint8Array | undefined;
  await mintSelfSignedCertificate({
    spki: key.spki,
    subject: { commonName: "Old server" },
    notBefore: "2026-01-01T00:00:00.000Z",
    notAfter: "2036-01-01T00:00:00.000Z",
    sign: async (bytes) => {
      tbs = bytes;
      for (let attempt = 0; attempt < 8192; attempt += 1) {
        raw = await key.sign(bytes);
        if (raw[0] === 0x30) {
          return raw;
        }
      }
      throw new Error("no r‖s started with 0x30 in 8192 signatures");
    }
  });
  const algorithm = new Uint8Array([0x30, 0x0a, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]);
  return tlvOf(0x30, new Uint8Array([...tbs!, ...algorithm, ...tlvOf(0x03, new Uint8Array([0, ...raw!]))]));
}

describe("verifySelfSignedCertificate", () => {
  it("holds for a certificate the kernel mints, and not for one minted the old way, another key's or bytes that are no certificate", async () => {
    const key = await p256();
    const der = await mintSelfSignedCertificate({
      spki: key.spki,
      subject: { commonName: "Sound" },
      notBefore: "2026-01-01T00:00:00.000Z",
      notAfter: "2027-01-01T00:00:00.000Z",
      sign: key.sign
    });
    expect(await verifySelfSignedCertificate(der, subtle)).toBe(true);

    const old = await certificateMintedTheOldWay(key);
    // It parses, and names its own issuer, but its signature value is a bare r‖s that never verifies.
    expect(parseCertificate(old).selfSigned).toBe(true);
    const node = new X509Certificate(Buffer.from(old));
    expect(node.verify(node.publicKey)).toBe(false);
    expect(await verifySelfSignedCertificate(old, subtle)).toBe(false);

    const other = await p256();
    const borrowed = await mintSelfSignedCertificate({
      spki: key.spki,
      subject: { commonName: "Borrowed" },
      notBefore: "2026-01-01T00:00:00.000Z",
      notAfter: "2027-01-01T00:00:00.000Z",
      sign: other.sign
    });
    expect(await verifySelfSignedCertificate(borrowed, subtle)).toBe(false);
    expect(await verifySelfSignedCertificate(new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x01]), subtle)).toBe(false);
    expect(await verifySelfSignedCertificate(new Uint8Array([...der, 0]), subtle)).toBe(false);
  });
});
