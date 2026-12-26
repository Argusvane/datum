/**
 * PDFs signed the ways other tools sign them and Datum's own signer does not: another hash, a P-521
 * or RSA key, a signature algorithm that names no hash, certificates carried beside the signer's, a
 * signer named by key identifier, a value over the document itself.
 */
import { createHash } from "node:crypto";
import {
  ecdsaSignatureToDer,
  mintSelfSignedCertificate,
  parseCertificate,
  prepareSignature,
  type ParsedCertificate
} from "@argusvane/datum-pdf-kernel";
import {
  NULL,
  OID,
  concat,
  explicit,
  implicit,
  integer,
  octetString,
  oid,
  sequence,
  setOf,
  tlv
} from "../../../pdf-kernel/src/kernel/signature/der.js";
import { bytesToBase64 } from "../../src/index.js";

const { subtle } = globalThis.crypto;

export type Hash = "SHA-256" | "SHA-384" | "SHA-512";
export type KeyKind = "P-256" | "P-384" | "P-521" | "RSA";

const DIGEST_OIDS: Record<Hash | "SHA-1", string> = {
  "SHA-1": OID.sha1,
  "SHA-256": OID.sha256,
  "SHA-384": OID.sha384,
  "SHA-512": OID.sha512
};

export interface TestSigner {
  kind: KeyKind;
  certificate: ParsedCertificate;
  /** The certificate, DER base64. */
  der: string;
  /** DER for ECDSA, as a CMS carries it. */
  sign: (data: Uint8Array, hash: Hash) => Promise<Uint8Array>;
}

/** A key with a self-signed certificate over it, valid from 2020 to 2040 unless told otherwise. */
export async function testSigner(
  kind: KeyKind,
  commonName: string,
  validity: { notBefore: string; notAfter: string } = {
    notBefore: "2020-01-01T00:00:00Z",
    notAfter: "2040-01-01T00:00:00Z"
  }
): Promise<TestSigner> {
  const usages: KeyUsage[] = ["sign", "verify"];
  const rsa = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
  const pair = (await subtle.generateKey(
    kind === "RSA" ? { ...rsa, hash: "SHA-256" } : { name: "ECDSA", namedCurve: kind },
    true,
    usages
  )) as CryptoKeyPair;
  const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
  const sign = async (data: Uint8Array, hash: Hash): Promise<Uint8Array> => {
    if (kind === "RSA") {
      const key = await subtle.importKey("pkcs8", pkcs8, { name: rsa.name, hash }, false, ["sign"]);
      return new Uint8Array(await subtle.sign(rsa.name, key, data as BufferSource));
    }
    return ecdsaSignatureToDer(
      new Uint8Array(await subtle.sign({ name: "ECDSA", hash }, pair.privateKey, data as BufferSource))
    );
  };
  const minted = await mintSelfSignedCertificate({
    spki: new Uint8Array(await subtle.exportKey("spki", pair.publicKey)),
    subject: { commonName },
    ...validity,
    // The certificate's own signature is never read here, so an RSA key's stands in as an ECDSA value.
    sign: async (tbs) => (kind === "RSA" ? new Uint8Array(64).fill(1) : sign(tbs, "SHA-256"))
  });
  return { kind, certificate: parseCertificate(minted), der: bytesToBase64(minted), sign };
}

export interface CmsOptions {
  /** The hash of the document, the signed attributes and the signing-certificate attribute. */
  hash?: Hash;
  /** The hash the signing-certificate attribute alone uses. */
  certificateHash?: Hash | "SHA-1";
  /** The document's digest by another hash than `hash`, by its node:crypto name. */
  documentHash?: string;
  /** The signer named by subject key identifier, as `openssl cms -keyid` writes it. */
  byKeyIdentifier?: boolean;
  /** No signed attributes, as `openssl cms -noattr` writes it: the value is over the document. */
  withoutAttributes?: boolean;
  /** The text of the signature dictionary's `/M`, as long as the date it replaces (`D:YYYYMMDDHHmmSSZ`). */
  signingTime?: string;
  /** The SignerInfo's signature algorithm, dotted OID. */
  signatureAlgorithm: string;
  /** Every certificate the CMS carries; the signer's alone when absent. */
  certificates?: readonly TestSigner[];
}

const attribute = (type: string, value: Uint8Array): Uint8Array => sequence(oid(type), setOf([value]));

async function digest(hash: Hash | "SHA-1", data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle.digest(hash, data as BufferSource));
}

/** `pdf` with an incremental update that signs it, the CMS written here instead of by the kernel. */
export async function signPdfAs(pdf: Uint8Array, signer: TestSigner, options: CmsOptions): Promise<Uint8Array> {
  // The kernel frames the range for a key of its own; the CMS that goes in is the signer's.
  const framing = await testSigner("P-256", "Framing");
  const env = { createdAt: "2026-09-15T12:00:00.000Z", documentId: "signed-pdf" };
  const { bytes, signing } = await prepareSignature(pdf, { certificates: [framing.der], appearance: false }, [], env);
  const [start, length, after, rest] = signing.byteRange;
  if (options.signingTime !== undefined) {
    const at = Buffer.from(bytes).lastIndexOf("/M (D:20260915120000Z)");
    if (at < 0 || options.signingTime.length !== "D:20260915120000Z".length) {
      throw new Error("The signing time does not fit the one it replaces");
    }
    bytes.set(new TextEncoder().encode(options.signingTime), at + 4);
  }
  const covered = concat([bytes.subarray(start, start + length), bytes.subarray(after, after + rest)]);
  const hash = options.hash ?? "SHA-256";
  const certificateHash = options.certificateHash ?? hash;
  const { certificate } = signer;
  const essCertId = sequence(
    ...(certificateHash === "SHA-256" ? [] : [sequence(oid(DIGEST_OIDS[certificateHash]))]),
    octetString(await digest(certificateHash, certificate.der)),
    sequence(sequence(explicit(4, certificate.issuerTlv)), certificate.serialTlv)
  );
  const signedAttributes = setOf([
    attribute(OID.contentType, oid(OID.data)),
    attribute(
      OID.messageDigest,
      octetString(
        options.documentHash
          ? new Uint8Array(createHash(options.documentHash).update(covered).digest())
          : await digest(hash, covered)
      )
    ),
    attribute(OID.signingCertificateV2, sequence(sequence(essCertId)))
  ]);
  const digestAlgorithm = sequence(oid(DIGEST_OIDS[hash]));
  const cms = sequence(
    oid(OID.signedData),
    explicit(
      0,
      sequence(
        integer(1),
        setOf([digestAlgorithm]),
        sequence(oid(OID.data)),
        implicit(0, setOf((options.certificates ?? [signer]).map((entry) => entry.certificate.der))),
        setOf([
          sequence(
            integer(options.byKeyIdentifier ? 3 : 1),
            options.byKeyIdentifier
              ? tlv(0x80, createHash("sha1").update(certificate.spki).digest())
              : sequence(certificate.issuerTlv, certificate.serialTlv),
            digestAlgorithm,
            ...(options.withoutAttributes ? [] : [implicit(0, signedAttributes)]),
            sequence(oid(options.signatureAlgorithm), ...(signer.kind === "RSA" ? [NULL] : [])),
            octetString(await signer.sign(options.withoutAttributes ? covered : signedAttributes, hash))
          )
        ])
      )
    )
  );
  const out = new Uint8Array(bytes);
  // The gap is `<`, the hex, `>`.
  out.set(new TextEncoder().encode(Buffer.from(cms).toString("hex")), length + 1);
  return out;
}
