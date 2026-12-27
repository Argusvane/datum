/**
 * A timestamp token's time is the signing time only once the TSA's signature over it holds:
 * an unsigned or forged token is a claim, so "valid at signing" falls back to the signer's own
 * signing time.
 */
import { describe, expect, it } from "vitest";
import type { PdfSignatureReport } from "@argusvane/datum-engine";
import { inspectPdfSignatures } from "../src/signatures/pdf.js";

const subtle = globalThis.crypto.subtle;
const ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const DIGEST_OIDS = {
  "SHA-256": "2.16.840.1.101.3.4.2.1",
  "SHA-384": "2.16.840.1.101.3.4.2.2",
  "SHA-512": "2.16.840.1.101.3.4.2.3"
};
type Hash = keyof typeof DIGEST_OIDS;

function base64(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64");
}

async function keyPair() {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicKey = base64(await subtle.exportKey("spki", pair.publicKey));
  const sign = async (data: Uint8Array, hash: Hash = "SHA-256") =>
    base64(await subtle.sign({ name: "ECDSA", hash }, pair.privateKey, data as BufferSource));
  return { publicKey, sign };
}

const SIGNER_CERTIFICATE = base64(new Uint8Array([1, 2, 3]));
const TSA_CERTIFICATE = base64(new Uint8Array([4, 5, 6]));

const signerOf = (publicKey: string, certificate = SIGNER_CERTIFICATE) => ({
  certificate,
  publicKey,
  subject: "CN=Signer",
  issuer: "CN=Signer",
  serialNumber: "01",
  // The certificate expired before the signer says it signed, but was valid at the token's time.
  notBefore: "2026-01-01T00:00:00Z",
  notAfter: "2026-06-30T00:00:00Z"
});

async function reportWith(
  tsaSignature: "genuine" | "forged",
  token: { hash: Hash; signatureAlgorithm: string; digestAlgorithm?: Hash } = {
    hash: "SHA-256",
    signatureAlgorithm: ECDSA_SHA256
  }
): Promise<PdfSignatureReport> {
  const signer = await keyPair();
  const tsa = await keyPair();
  const toBeVerified = new Uint8Array([0x31, 0x03, 0x02, 0x01, 0x07]);
  const tokenAttributes = new Uint8Array([0x31, 0x03, 0x02, 0x01, 0x09]);
  const tokenSignature = await (tsaSignature === "genuine" ? tsa : await keyPair()).sign(tokenAttributes, token.hash);
  return {
    field: "Signature1",
    subFilter: "ETSI.CAdES.detached",
    byteRange: [0, 10, 20, 10],
    coversDocument: true,
    digestMatches: true,
    certificateMatches: true,
    signer: signerOf(signer.publicKey),
    certificates: [],
    signatureAlgorithm: ECDSA_SHA256,
    toBeVerified: base64(toBeVerified),
    signature: "",
    signatureP1363: await signer.sign(toBeVerified),
    signingTime: "2026-09-01T00:00:00Z",
    signingTimeAttribute: "2026-09-01T00:00:00Z",
    certification: null,
    timestamp: {
      time: "2026-03-01T00:00:00Z",
      coversSignature: true,
      digestAlgorithm: DIGEST_OIDS[token.digestAlgorithm ?? token.hash],
      toBeVerified: base64(tokenAttributes),
      signatureAlgorithm: token.signatureAlgorithm,
      signature: "",
      signatureP1363: tokenSignature,
      signer: signerOf(tsa.publicKey, TSA_CERTIFICATE),
      signerSource: "token",
      messageDigestMatches: true,
      contentTypeMatches: true,
      certificateMatches: true
    }
  } as unknown as PdfSignatureReport;
}

async function inspect(report: PdfSignatureReport, trusted: string[] = [TSA_CERTIFICATE], own?: string) {
  const result = await inspectPdfSignatures(new Uint8Array(), {
    verify: async () => ({ signatures: [report], attachments: [], warnings: [] }),
    trusted,
    ...(own !== undefined ? { own } : {}),
    clock: () => new Date("2026-12-01T00:00:00Z"),
    subtle
  });
  return result.signatures[0]!;
}

describe("a timestamp token's time", () => {
  it("is the signing time when the TSA's signature over the token verifies", async () => {
    const verdict = await inspect(await reportWith("genuine"));
    expect(verdict.checks.signatureValid).toBe(true);
    expect(verdict.checks.timestampVerified).toBe(true);
    expect(verdict.checks.validAtSigning).toBe(true);
  });

  it.each([
    ["SHA-384", "1.2.840.10045.4.3.3"],
    ["SHA-512", "1.2.840.10045.4.3.4"]
  ] as const)("is checked with the hash the token was signed with (%s, %s)", async (hash, signatureAlgorithm) => {
    const genuine = await inspect(await reportWith("genuine", { hash, signatureAlgorithm }));
    expect(genuine.checks.timestampVerified).toBe(true);
    const forged = await inspect(await reportWith("forged", { hash, signatureAlgorithm }));
    expect(forged.checks.timestampVerified).toBe(false);
  });

  it.each([
    ["whose algorithm names another digest than the token's", "SHA-384", "1.2.840.10045.4.3.3", "SHA-256", false],
    ["whose algorithm is a key's (id-ecPublicKey)", "SHA-256", "1.2.840.10045.2.1", "SHA-256", false],
    ["whose algorithm is unknown", "SHA-256", "1.2.840.10045.4.3.127", "SHA-256", undefined]
  ] as const)("is only a claim under a signature %s", async (_what, hash, signatureAlgorithm, digest, verified) => {
    const verdict = await inspect(await reportWith("genuine", { hash, signatureAlgorithm, digestAlgorithm: digest }));
    expect(verdict.checks.timestampVerified).toBe(verified);
    expect(verdict.checks.validAtSigning).toBe(false);
  });

  it("stands alone only for an authority whose certificate is listed or this server's", async () => {
    const report = await reportWith("genuine");
    // Signed after the certificate expired by the signer's own account; the token says before.
    for (const trusted of [[], [SIGNER_CERTIFICATE]]) {
      const verdict = await inspect(report, trusted);
      expect(verdict.checks.timestampVerified).toBe(true);
      expect(verdict.checks.validAtSigning).toBe(false);
      expect(verdict).toMatchObject({
        status: "invalid",
        reason: "the certificate was not valid at the time of signing"
      });
    }
    expect((await inspect(report, [SIGNER_CERTIFICATE, TSA_CERTIFICATE])).status).toBe("valid");
    expect((await inspect(report, [SIGNER_CERTIFICATE], TSA_CERTIFICATE)).checks.validAtSigning).toBe(true);
  });

  it("of an unlisted authority has to hold beside the time the signer gives", async () => {
    const at = async (claimed: string | undefined, stamped: string) => {
      const report = await reportWith("genuine");
      return (
        await inspect(
          {
            ...report,
            signingTime: claimed ?? null,
            signingTimeAttribute: claimed,
            timestamp: { ...report.timestamp!, time: stamped }
          } as PdfSignatureReport,
          [SIGNER_CERTIFICATE]
        )
      ).status;
    };
    expect(await at("2026-02-28T00:00:00Z", "2026-03-01T00:00:00Z")).toBe("valid");
    expect(await at("2026-02-28T00:00:00Z", "2026-09-01T00:00:00Z")).toBe("invalid");
    // No time of the signer's own, or one that is no date: judged now, after the expiry.
    expect(await at(undefined, "2026-03-01T00:00:00Z")).toBe("invalid");
    expect(await at("not a date", "2026-03-01T00:00:00Z")).toBe("invalid");
  });

  it("is only a claim when the TSA's signature does not verify", async () => {
    const verdict = await inspect(await reportWith("forged"));
    expect(verdict.checks.signatureValid).toBe(true);
    expect(verdict.checks.timestampVerified).toBe(false);
    // Judged at the signer's own time instead: after the certificate expired.
    expect(verdict.checks.validAtSigning).toBe(false);
    expect(verdict.status).toBe("invalid");
  });

  it("is only a claim when the kernel found the token's facts do not hold", async () => {
    const report = await reportWith("genuine");
    const verdict = await inspect({ ...report, timestamp: { ...report.timestamp!, messageDigestMatches: false } });
    expect(verdict.checks.timestampVerified).toBe(false);
    expect(verdict.checks.validAtSigning).toBe(false);
  });
});
