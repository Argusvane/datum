/**
 * The PDF program ABI's signature messages: how a document is sealed (the settings a layout
 * declares and a request overrides, the commitment, the specification with its certificates), the
 * handoff the host signs and the completion it hands back, and what `verify` reports about each
 * signature, the updates after it and its timestamp. Part of the ABI in pdf-abi.ts, which
 * re-exports every name here.
 */

/** The signature profile: PAdES-B-B by default, the older Adobe PKCS#7 on request. */
export type PdfSignatureSubFilter = "ETSI.CAdES.detached" | "adbe.pkcs7.detached";

/** What a certification signature (DocMDP) permits after it: nothing, form filling and signing, or annotations too. */
export type PdfSignatureCertify = false | "noChanges" | "formFilling" | "annotations";

/** How the host must sign `toBeSigned`, decided by the key the leaf certificate certifies. */
export type PdfSignatureAlgorithm = "RSASSA-PKCS1-v1_5-SHA256" | "ECDSA-P256-SHA256" | "ECDSA-P384-SHA256";

/** Where and how the visible signature is drawn; `false` for an invisible one. */
export interface PdfSignatureAppearance {
  /** 1-based page; default the last. */
  page?: number;
  /** Points from the page's top-left corner, as areas are: x, y, width, height. Default: bottom-left inside the margin. */
  rect?: [number, number, number, number];
  /** The lines to draw; default "Digitally signed by …", the date, the reason. */
  lines?: string[];
  /** The font resource to draw with (its `id`); default the first resource, or Helvetica outside PDF/A. */
  fontId?: string;
  fontSize?: number;
}

/**
 * How a document is sealed — the policy a layout may declare and a request may
 * override key by key. Carries no key and no certificate: those are the host's.
 */
export interface PdfSignatureSettings {
  subFilter?: PdfSignatureSubFilter;
  /** Only SHA-256 for now. */
  digestAlgorithm?: "sha256";
  /** A certification signature with these DocMDP permissions; default `false`, an approval signature. */
  certify?: PdfSignatureCertify;
  /** An existing unsigned signature field to sign into; absent: a new field `Signature1`, `Signature2`, … */
  field?: string;
  /** The signer as shown; default the certificate's common name. */
  name?: string;
  reason?: string;
  location?: string;
  contactInfo?: string;
  appearance?: false | PdfSignatureAppearance;
  /** Reserve room for an RFC 3161 timestamp token. Default off. */
  timestamp?: boolean;
  /** The document must be signed: a `document` without certificates fails instead of warning. */
  required?: boolean;
  /** The `/Contents` capacity in bytes; default from the certificates' size, at most 65536. */
  placeholderBytes?: number;
  /**
   * What the signer means by signing: a CAdES commitment type — proof of
   * approval, origin, receipt, delivery, sender or creation — with the signer's own statement
   * as its qualifier. Unlike `reason`, which sits in the signature dictionary, this is a
   * signed attribute: the key signs it, and `verify` reads it back.
   */
  commitment?: PdfSignatureCommitment;
}

export type PdfSignatureCommitmentType = "origin" | "receipt" | "delivery" | "sender" | "approval" | "creation";

export const PDF_SIGNATURE_COMMITMENT_TYPES: readonly PdfSignatureCommitmentType[] = [
  "approval",
  "origin",
  "receipt",
  "delivery",
  "sender",
  "creation"
];

export interface PdfSignatureCommitment {
  type: PdfSignatureCommitmentType;
  /** Free text the signer supplied, e.g. what they affirm by signing. */
  statement?: string;
}

/** What a request carries to prepare a signature: the settings plus the certificate chain. */
export interface PdfSignatureSpec extends PdfSignatureSettings {
  /** DER certificates, base64, the signer's first and its issuers after. */
  certificates: string[];
}

/** What the host must sign, handed back by `sign` and by `document`/`render`/`fill` with a `signature`. */
export interface PdfSigningHandoff {
  field: string;
  byteRange: [number, number, number, number];
  /** SHA-256 over the byte range, base64. */
  digest: string;
  /** The DER signed attributes (a SET OF), base64 — what the host signs. */
  toBeSigned: string;
  /** SHA-256 of `toBeSigned`, base64, for signers that take a digest (a KMS). */
  toBeSignedDigest: string;
  signatureAlgorithm: PdfSignatureAlgorithm;
  subFilter: PdfSignatureSubFilter;
}

/** What `complete` takes back: the signature value and the same certificates and settings `sign` had. */
export interface PdfSignatureCompletion extends Omit<PdfSignatureSpec, "timestamp"> {
  /** The raw signature over `toBeSigned`, base64 (RSA PKCS#1 v1.5, or ECDSA as DER or `r‖s`). */
  value: string;
  /** Echoed from the handoff so a changed input is caught before the signature is embedded. */
  toBeSignedDigest?: string;
  /** An RFC 3161 `TimeStampToken` or the whole `TimeStampResp`, base64, over the signature value. */
  timestamp?: { token: string };
}

export interface PdfSignatureSigner {
  /** The signer's certificate, DER base64. */
  certificate: string;
  /** Its SubjectPublicKeyInfo, DER base64 — what a host imports as an "spki" key. */
  publicKey: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  notBefore: string;
  notAfter: string;
}

/**
 * One signature as `verify` reads it: structure, digest and certificate binding checked; the
 * signature itself is the host's to check.
 */
export interface PdfSignatureReport {
  /**
   * The field's full name in the file's latest field tree. A signature no field links any more
   * is reported too, with the `signature.unlinked` warning and here the name
   * its signed revision gave it, or `""`.
   */
  field: string;
  subFilter: string;
  byteRange: [number, number, number, number];
  /** The range reaches the end of the file: nothing was added after this signature. */
  coversDocument: boolean;
  /** The bytes of the range hash to the signed digest, over SHA-256, SHA-384 or SHA-512; `false` for any other hash, with a warning. */
  digestMatches: boolean;
  /** The signing-certificate attribute names the signer's certificate (`true` when the attribute is absent and the certificate was found). */
  certificateMatches: boolean;
  signer: PdfSignatureSigner | null;
  /**
   * Where `signer` came from: the signature's own certificates, the request's
   * `knownCertificates`, or `null` for no signer.
   */
  signerSource?: "signature" | "known" | null;
  /** Every certificate the signature carries, DER base64. */
  certificates: string[];
  /** The SignerInfo's signature algorithm, dotted OID. */
  signatureAlgorithm: string;
  /** The DER signed attributes as a SET OF, base64 — what the host verifies the signature over. */
  toBeVerified: string;
  /** The signature value as carried, base64. */
  signature: string;
  /** For ECDSA: the same value as fixed-width `r‖s`, base64, for WebCrypto. */
  signatureP1363?: string;
  /** The dictionary's `/M`, ISO. */
  signingTime: string | null;
  /** The signingTime attribute (PKCS#7 signatures), ISO. */
  signingTimeAttribute?: string;
  reason?: string;
  location?: string;
  name?: string;
  contactInfo?: string;
  certification: { permissions: Exclude<PdfSignatureCertify, false> } | null;
  /** An RFC 3161 token in the signature: when it says, who issued it, and whether it covers this signature value. */
  timestamp?: PdfTimestampReport;
  /** The signed commitment-type attribute: a known type's name, else its OID, and the signer's statement. */
  commitment?: { type: PdfSignatureCommitmentType | string; statement?: string };
  /**
   * Where `signedRevision` came from: `signed` when it was read from the revision
   * this signature covers, or the signature covers the whole file (then the top-level
   * `reason`, `location`, `name`, `contactInfo`, `signingTime` and `certification` are what was
   * signed, and `signedRevision` is absent); `current` when that revision or the signature's
   * dictionary in it could not be read, so only the file's latest definition is known.
   */
  details?: "signed" | "current";
  /**
   * The signature dictionary as the revision it covers defines it, present when the
   * signature does not cover the whole file and `details` is `signed`. A later incremental
   * update may define the dictionary again with other values; the top-level fields keep
   * meaning "as the file is now".
   */
  signedRevision?: PdfSignatureDetails;
  /**
   * What the file's latest definition says instead of the signed one: each key of
   * `PdfSignatureDetails` whose value differs, with the latest value (`null` when the latest
   * has none). Empty when nothing differs or the signature covers the whole file; absent when
   * `details` is `current`.
   */
  changedAfter?: PdfSignatureChanges;
  /**
   * What the incremental updates after this signature changed, present when the
   * signature does not cover the whole file and both the revision it signed and the later
   * ones could be read. A host treats its absence on a signature with `coversDocument: false`
   * as changes it cannot judge, never as none. A `permitted: true` holds only if every
   * signature in `reliedOnSignatures` is itself valid as the host checks it.
   */
  laterRevisions?: PdfLaterRevisionsReport;
  /**
   * The first element of the `/ID` in the trailer of the revision this signature covers,
   * lowercase hex, or `null` when that trailer has none. That trailer is inside the
   * signed bytes, so this is the identity the signer signed, where the reply's `documentId` is
   * only what the file says now. Absent when `details` is `current`.
   */
  signedDocumentId?: string | null;
}

/**
 * What kind of object a later update added, changed or freed. The kernel's
 * `signature/revisions.ts` classifies; its `LaterChangeKind` must stay this union (a
 * type-level check in `verify.ts` fails the build when they drift).
 *
 * - `signature-dictionary`: this signature's own dictionary defined again. Never permitted.
 * - `signature-field`: another signature (a new `/Sig` dictionary, its widget, its field).
 * - `field-value`: a form field's `/V`, or a filled field widget's `/AS` or `/AP`.
 * - `annotation`: an annotation other than a widget added, removed or changed.
 * - `acroform`: the AcroForm dictionary (fields added for a new signature, `/SigFlags`, `/DA`).
 * - `page-annots`: a page's `/Annots` list.
 * - `info`: the Info dictionary. Never permitted, as Acrobat reports it.
 * - `dss`: `/DSS` and what it references (PAdES long-term validation material).
 * - `other`: anything else (page content, the catalog beyond AcroForm and DSS, fonts). Never permitted.
 */
export type PdfLaterChangeKind =
  | "signature-dictionary"
  | "signature-field"
  | "field-value"
  | "annotation"
  | "acroform"
  | "page-annots"
  | "info"
  | "dss"
  | "other";

/** One object a later update added, changed or freed. */
export interface PdfLaterChange {
  /** The object, as `<number> <generation> R`. */
  ref: string;
  kind: PdfLaterChangeKind;
  /** A few words on what changed, for a person reading the report. */
  detail?: string;
}

/** The updates after a signature. */
export interface PdfLaterRevisionsReport {
  /** How many revisions follow the one the signature covers. */
  revisions: number;
  changes: PdfLaterChange[];
  /**
   * Whether the certification's DocMDP permissions, as the signed revision gives them, allow
   * every change (ISO 32000-1 §12.8.2.2): P=1 none; P=2 `field-value`, `signature-field`,
   * `acroform`, `page-annots` and `dss`; P=3 those and `annotation`. `null` for an approval
   * signature, which permits nothing and forbids nothing by itself.
   */
  permitted: boolean | null;
  /**
   * The later signatures the classification trusted to seal their own updates: a
   * signature added under P=2 or P=3 is a permitted change only if it is itself a valid
   * signature, which the program cannot check. Each is named by the `field` and `byteRange` of
   * its report in the same reply (`field` is `""` when no report matches, which a host treats
   * as invalid). A certification is intact only if every signature here is itself valid
   * (digest, binding, value) as the host checks it; the program verifies none of them.
   */
  reliedOnSignatures: Array<{ field: string; byteRange: [number, number, number, number] }>;
}

/** A signature dictionary's own entries, as one revision of the file defines them. */
export interface PdfSignatureDetails {
  reason?: string;
  location?: string;
  name?: string;
  contactInfo?: string;
  /** The dictionary's `/M`, ISO. */
  signingTime: string | null;
  certification: { permissions: Exclude<PdfSignatureCertify, false> } | null;
}

/** What a later revision says instead of a signature's signed dictionary, by key. */
export type PdfSignatureChanges = { [K in keyof PdfSignatureDetails]?: NonNullable<PdfSignatureDetails[K]> | null };

/**
 * An RFC 3161 timestamp token on a signature, as `verify` reads it. The program checks the
 * imprint, the messageDigest and the certificate binding; the TSA's signature over
 * `toBeVerified` is the host's to check, with `signer.publicKey` (or a TSA certificate the host
 * already knows), `digestAlgorithm` and `signatureAlgorithm`.
 */
export interface PdfTimestampReport {
  /** The TSTInfo `genTime`, ISO, fractions dropped. A claim until the token's signature holds. */
  time: string;
  /** The TSTInfo `tsa` name, when the token gives one. */
  tsa?: string;
  /** The imprint is this signature value's SHA-256, SHA-384 or SHA-512 (a SHA-1 imprint never covers). */
  coversSignature: boolean;
  /** The `TimeStampToken` `ContentInfo`, DER base64. */
  token?: string;
  /** The imprint's hash algorithm, dotted OID. */
  imprintAlgorithm?: string;
  /** The imprint, base64. */
  imprint?: string;
  /** The TSTInfo serial number, lowercase hex. */
  serial?: string;
  /** The TSTInfo nonce, lowercase hex, when the request carried one. */
  nonce?: string;
  /** The TSTInfo accuracy, when the TSA states one. */
  accuracy?: { seconds?: number; millis?: number; micros?: number };
  /** The token SignerInfo's digest algorithm, dotted OID: the hash the TSA signed with. */
  digestAlgorithm?: string;
  /** The token's signed attributes as a DER SET OF, base64: what the TSA's signature covers. Empty when the SignerInfo cannot be read. */
  toBeVerified?: string;
  /** The token SignerInfo's signature algorithm, dotted OID. Empty when the SignerInfo cannot be read. */
  signatureAlgorithm?: string;
  /** The TSA's signature value as carried, base64. Empty when the SignerInfo cannot be read. */
  signature?: string;
  /** For ECDSA: the same value as fixed-width `r‖s`, base64, for WebCrypto. */
  signatureP1363?: string;
  /**
   * The certificate the SignerInfo names (by issuer and serial, or subject key identifier)
   * among the token's own, else among the request's `knownCertificates`; `null` when
   * neither has it.
   */
  signer?: PdfSignatureSigner | null;
  /** Where `signer` came from: the token's own certificates, the request's `knownCertificates`, or `null` for no signer. */
  signerSource?: "token" | "known" | null;
  /** Every certificate the token carries, DER base64. */
  certificates?: string[];
  /** The signed messageDigest attribute is the digest of the TSTInfo, with the SignerInfo's digest algorithm. */
  messageDigestMatches?: boolean;
  /** The signed contentType attribute is id-ct-TSTInfo, as RFC 5652 §11.1 asks. */
  contentTypeMatches?: boolean;
  /**
   * The ESSCertIDv2 of a signingCertificateV2 attribute, else the ESSCertID (SHA-1) of a
   * signingCertificate attribute, is the hash of `signer`'s certificate. `false`
   * when the attribute names another certificate or cannot be read, when the token has
   * neither attribute (RFC 3161 §2.4.2 requires one), and when no signer was found.
   */
  certificateMatches?: boolean;
}
