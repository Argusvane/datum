/**
 * `verify` compares the document with the digest the signature was made over, whichever of SHA-256,
 * SHA-384 and SHA-512 that is. The files are the conformance kit's, signed by openssl.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verifySignatures } from "../src/kernel/signature/verify.js";

const signed = (bits: number): Uint8Array =>
  new Uint8Array(
    readFileSync(new URL(`../../conformance-suite/src/host-check/fixtures/signed-rsa-sha${bits}.pdf`, import.meta.url))
  );

/** The bytes with the DER of `from` replaced by as many of `to`, in the hex of `/Contents`. */
function withOid(pdf: Uint8Array, from: string, to: string): Uint8Array {
  const text = Buffer.from(pdf).toString("latin1");
  const found = [...text.matchAll(new RegExp(from, "gi"))];
  expect(found.length).toBeGreaterThan(0);
  return new Uint8Array(Buffer.from(text.replaceAll(new RegExp(from, "gi"), to), "latin1"));
}

describe("the digest verify compares", () => {
  it.each([256, 384, 512])("holds over SHA-%i, and not once a byte changed", async (bits) => {
    const { signatures, warnings } = await verifySignatures(signed(bits));
    expect(signatures).toHaveLength(1);
    expect(signatures[0]).toMatchObject({ digestMatches: true, certificateMatches: true, coversDocument: true });
    expect(warnings.map(({ code }) => code)).not.toContain("signature.digestAlgorithm");

    const changed = signed(bits);
    changed["%PDF-1.".length]! ^= 1;
    expect((await verifySignatures(changed)).signatures[0]).toMatchObject({ digestMatches: false });
  });

  it("never holds for a digest the SignerInfo was rewritten to name", async () => {
    const sha384 = "0609608648016503040202";
    const other = await verifySignatures(withOid(signed(384), sha384, "0609608648016503040201"));
    expect(other.signatures[0]!.digestMatches).toBe(false);
    const unknown = await verifySignatures(withOid(signed(384), sha384, "0609608648016503040209"));
    expect(unknown.signatures[0]!.digestMatches).toBe(false);
    expect(unknown.warnings.find(({ code }) => code === "signature.digestAlgorithm")?.message).toContain(
      "only SHA-256, SHA-384 and SHA-512 are checked"
    );
  });
});
