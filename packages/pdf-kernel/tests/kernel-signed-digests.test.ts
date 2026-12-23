import { describe, expect, it } from "vitest";
import { signedDigestsOf } from "../src/index.js";
import { OID, octetString, oid, sequence, setOf } from "../src/kernel/signature/der.js";

const digestOf = (length: number) => sequence(oid(OID.messageDigest), setOf([octetString(new Uint8Array(length))]));
const certificateBy = (...algorithm: Uint8Array[]) =>
  sequence(
    oid(OID.signingCertificateV2),
    setOf([sequence(sequence(sequence(...algorithm, octetString(new Uint8Array(32)))))])
  );

describe("signedDigestsOf", () => {
  it("tells the document's hash by the length of the signed messageDigest", () => {
    expect(signedDigestsOf(setOf([digestOf(32)]))).toEqual({
      messageDigest: OID.sha256,
      messageDigestValue: new Uint8Array(32)
    });
    expect(signedDigestsOf(setOf([digestOf(48)]))).toEqual({
      messageDigest: OID.sha384,
      messageDigestValue: new Uint8Array(48)
    });
    expect(signedDigestsOf(setOf([digestOf(64)]))).toEqual({
      messageDigest: OID.sha512,
      messageDigestValue: new Uint8Array(64)
    });
    expect(signedDigestsOf(setOf([digestOf(20)]))).toEqual({
      messageDigest: "",
      messageDigestValue: new Uint8Array(20)
    });
  });

  it("reads the hash the signing-certificate attribute names, SHA-256 when it names none", () => {
    expect(signedDigestsOf(setOf([certificateBy()]))).toEqual({ signingCertificate: OID.sha256 });
    expect(signedDigestsOf(setOf([certificateBy(sequence(oid(OID.sha512)))]))).toEqual({
      signingCertificate: OID.sha512
    });
  });

  it("says nothing of bytes that are not signed attributes", () => {
    expect(signedDigestsOf(new Uint8Array())).toEqual({});
    expect(signedDigestsOf(new Uint8Array([0x31, 0x05, 0x30]))).toEqual({});
    expect(signedDigestsOf(sequence(digestOf(48)))).toEqual({});
  });
});
