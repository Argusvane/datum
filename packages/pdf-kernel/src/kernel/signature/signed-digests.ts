/**
 * Which hashes a signature's signed attributes were made with, for a host that judges a report.
 * `verify` checks the document's digest and the signing-certificate attribute with SHA-256 only,
 * so a `digestMatches` or `certificateMatches` of `false` over another hash was not checked. Read
 * from `toBeVerified`, which the signature covers, never from the SignerInfo's own digest
 * algorithm, which anyone can rewrite.
 */
import { attributesOf, essCertIdOf } from "./cms.js";
import { OID, TAG, content, expect, read } from "./der.js";

export interface SignedDigests {
  /**
   * The hash the messageDigest attribute was made with, dotted OID, told by its length (SHA-256,
   * SHA-384 or SHA-512); `""` for any other length. Absent when the attributes carry none.
   */
  messageDigest?: string;
  /** The hash a signingCertificateV2 attribute names, dotted OID. Absent when there is none or it cannot be read. */
  signingCertificate?: string;
}

const DIGEST_BY_LENGTH = new Map<number, string>([
  [32, OID.sha256],
  [48, OID.sha384],
  [64, OID.sha512]
]);

/** Reads a report's `toBeVerified` (the signed attributes as a DER SET OF); nothing for bytes that are not one. */
export function signedDigestsOf(toBeVerified: Uint8Array): SignedDigests {
  try {
    const attributes = attributesOf(toBeVerified, expect(read(toBeVerified, 0), TAG.set, "signed attributes"));
    const digest = attributes.get(OID.messageDigest);
    const signingCertificate = attributes.get(OID.signingCertificateV2);
    const named = signingCertificate ? essCertIdOf(toBeVerified, signingCertificate, true) : undefined;
    return {
      ...(digest?.tag === TAG.octetString
        ? { messageDigest: DIGEST_BY_LENGTH.get(content(toBeVerified, digest).length) ?? "" }
        : {}),
      ...(named ? { signingCertificate: named.algorithm } : {})
    };
  } catch {
    return {};
  }
}
