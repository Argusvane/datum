/**
 * What `inspectDocument` says of signatures Datum's own signer did not make: whose certificate
 * lends trust, and what is said of a signature this verifier cannot check.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FONT_PACK,
  createInProcessPdfProvider,
  handlePdfRequest,
  loadFontPack,
  parseCertificate,
  prepareSignature,
  verifySignatures
} from "@argusvane/datum-pdf-kernel";
import {
  InMemorySubmissionStore,
  base64ToBytes,
  createKernelValidator,
  createProviderPdfRenderer,
  createServerKeys,
  createSubmissionService,
  inspectPdfSignatures,
  type PdfSignatureVerdict,
  type SubmissionService
} from "../src/index.js";
import { signPdfAs, testSigner, type CmsOptions, type TestSigner } from "./fixtures/signed-pdf.js";
import { GOOD_VALUES, INTAKE, envelopeOf } from "./service-receive.test.js";

const RSA_ENCRYPTION = "1.2.840.113549.1.1.1";
const RSASSA_PSS = "1.2.840.113549.1.1.10";
const ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const ECDSA_SHA384 = "1.2.840.10045.4.3.3";
const ECDSA_SHA512 = "1.2.840.10045.4.3.4";
const ECDSA_SHA3_384 = "2.16.840.1.101.3.4.3.11";

let unsigned: Uint8Array;

function serviceTrusting(...trusted: TestSigner[]): {
  service: SubmissionService;
  ownCertificate: () => Promise<string>;
} {
  const store = new InMemorySubmissionStore();
  const keys = createServerKeys(store, { commonName: "This server" });
  const service = createSubmissionService({
    store,
    validator: createKernelValidator(),
    pdf: createProviderPdfRenderer({ provider: createInProcessPdfProvider(), fonts: [], build: handlePdfRequest }),
    keys,
    trustedCertificates: trusted.map((signer) => signer.der)
  });
  return { service, ownCertificate: async () => (await keys.material()).certificateDer };
}

async function read(service: SubmissionService, bytes: Uint8Array): Promise<PdfSignatureVerdict> {
  const inspection = await service.inspectDocument({ kind: "pdf", bytes });
  expect(inspection.pdf?.signatures).toHaveLength(1);
  expect(inspection.pdf?.summary.status).toBe(inspection.pdf?.signatures[0]?.status);
  return inspection.pdf!.signatures[0]!;
}

/** The verdict on `unsigned` signed by `signer`, whose certificate the reader lists as trusted. */
async function verdictOn(signer: TestSigner, options: CmsOptions): Promise<PdfSignatureVerdict> {
  return read(serviceTrusting(signer).service, await signPdfAs(unsigned, signer, options));
}

beforeAll(async () => {
  const service = createSubmissionService({
    store: new InMemorySubmissionStore(),
    validator: createKernelValidator(),
    pdf: createProviderPdfRenderer({
      provider: createInProcessPdfProvider(),
      fonts: await loadFontPack({ entries: DEFAULT_FONT_PACK.filter((entry) => entry.id.startsWith("dejavu-sans")) }),
      build: handlePdfRequest
    }),
    ids: () => "r1"
  });
  await service.register(INTAKE, { pdf: { enabled: true, sign: false, attachSubmission: false } });
  await service.receive({ document: envelopeOf(GOOD_VALUES) });
  unsigned = (await service.getPdf("r1"))!.bytes;
});

describe("whose certificate lends a signature trust", () => {
  const asRead = ({ status, reason, trust, checks, signer }: PdfSignatureVerdict) => ({
    status,
    reason,
    trust,
    checks,
    signer
  });

  it("is the signer's own: a trusted certificate carried beside a stranger's changes nothing", async () => {
    const stranger = await testSigner("P-256", "Somebody else");
    const listed = await testSigner("P-256", "Listed");
    const { service, ownCertificate } = serviceTrusting(listed);
    const der = await ownCertificate();
    const server: TestSigner = {
      ...listed,
      der,
      certificate: parseCertificate(base64ToBytes(der))
    };
    const signedWith = (certificates: TestSigner[]) =>
      signPdfAs(unsigned, stranger, { signatureAlgorithm: ECDSA_SHA256, certificates });

    const alone = await read(service, await signedWith([stranger]));
    expect(alone).toMatchObject({ status: "unverifiable", trust: "self-signed", checks: { signatureValid: true } });
    for (const beside of [[server], [listed], [server, listed]]) {
      const verdict = await read(service, await signedWith([stranger, ...beside]));
      expect(verdict.chainLength).toBe(1 + beside.length);
      expect(asRead(verdict)).toEqual(asRead(alone));
    }
  });

  it("is the listed certificate's when the signer's is the one listed", async () => {
    const listed = await testSigner("P-256", "Listed");
    expect(await verdictOn(listed, { signatureAlgorithm: ECDSA_SHA256 })).toMatchObject({
      status: "valid",
      trust: "trusted"
    });
  });
});

describe("a signature this verifier can or cannot check", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("checks a P-521 key, and an RSA signature whose algorithm names no hash", async () => {
    const p521 = await testSigner("P-521", "P-521");
    expect(await verdictOn(p521, { signatureAlgorithm: ECDSA_SHA256 })).toMatchObject({
      status: "valid",
      checks: { digestMatches: true, certificateMatches: true, signatureValid: true }
    });
    const rsa = await testSigner("RSA", "RSA");
    expect((await verdictOn(rsa, { signatureAlgorithm: RSA_ENCRYPTION })).status).toBe("valid");
  });

  it.each([
    ["P-384", "SHA-384", ECDSA_SHA384],
    ["P-521", "SHA-512", ECDSA_SHA512],
    ["RSA", "SHA-512", RSA_ENCRYPTION]
  ] as const)("calls %s over a %s document digest unverifiable, its value checked", async (kind, hash, algorithm) => {
    const signer = await testSigner(kind, "Signer");
    const verdict = await verdictOn(signer, { hash, signatureAlgorithm: algorithm });
    expect(verdict).toMatchObject({ status: "unverifiable", checks: { coversDocument: true, signatureValid: true } });
    expect(verdict.checks.digestMatches).toBeUndefined();
    expect(verdict.checks.certificateMatches).toBeUndefined();
    expect(verdict.reason).toBe("the document's digest could not be checked here (only SHA-256 is)");
  });

  it.each([
    ["P-384", "SHA-384", ECDSA_SHA384],
    ["P-521", "SHA-512", ECDSA_SHA512],
    ["RSA", "SHA-512", RSA_ENCRYPTION]
  ] as const)("calls %s over a %s document digest invalid once the bytes changed", async (kind, hash, algorithm) => {
    const signer = await testSigner(kind, "Signer");
    const altered = await signPdfAs(unsigned, signer, { hash, signatureAlgorithm: algorithm });
    altered[10] = altered[10]! ^ 1;
    expect(await read(serviceTrusting(signer).service, altered)).toMatchObject({
      status: "invalid",
      reason: "the document's bytes are not what was signed",
      checks: { digestMatches: false, signatureValid: true }
    });
  });

  it("does not take another hash as long as SHA-384 for a changed document", async () => {
    const signer = await testSigner("P-384", "Signer");
    const verdict = await verdictOn(signer, {
      hash: "SHA-384",
      documentHash: "sha3-384",
      signatureAlgorithm: ECDSA_SHA3_384
    });
    expect(verdict.status).toBe("unverifiable");
    expect(verdict.checks.digestMatches).toBeUndefined();
  });

  it("calls a signature the kernel cannot read unverifiable, and one the file went on after invalid", async () => {
    const signer = await testSigner("RSA", "Signer");
    const { service } = serviceTrusting(signer);
    const byKeyIdentifier = await signPdfAs(unsigned, signer, {
      signatureAlgorithm: RSA_ENCRYPTION,
      byKeyIdentifier: true
    });
    const withoutAttributes = await signPdfAs(unsigned, signer, {
      signatureAlgorithm: RSA_ENCRYPTION,
      withoutAttributes: true
    });
    const unfinished = await prepareSignature(unsigned, { certificates: [signer.der], appearance: false }, [], {
      createdAt: "2026-09-15T12:00:00.000Z",
      documentId: "unfinished"
    });
    for (const bytes of [byKeyIdentifier, withoutAttributes, unfinished.bytes]) {
      const verdict = await read(service, bytes);
      expect(verdict).toMatchObject({ status: "unverifiable", reason: "the signature could not be read here" });
      expect(verdict.checks.digestMatches).toBeUndefined();
      expect(verdict.checks.certificateMatches).toBeUndefined();
      expect(verdict.checks.signatureValid).toBeUndefined();
    }
    const longer = new Uint8Array(byKeyIdentifier.length + 1);
    longer.set(byKeyIdentifier);
    expect(await read(service, longer)).toMatchObject({
      status: "invalid",
      reason: "bytes were added after this signature"
    });
  });

  it("judges the certificate now when the signing time given cannot be read", async () => {
    const options = { signatureAlgorithm: ECDSA_SHA256, signingTime: "D:99999999164557Z" };
    const expired = await testSigner("P-256", "Expired", {
      notBefore: "2020-01-01T00:00:00Z",
      notAfter: "2021-01-01T00:00:00Z"
    });
    expect(await verdictOn(expired, options)).toMatchObject({
      status: "invalid",
      reason: "the certificate was not valid at the time of signing",
      checks: { validAtSigning: false }
    });
    expect((await verdictOn(await testSigner("P-256", "Current"), options)).status).toBe("valid");
  });

  it("calls a signing-certificate attribute over another hash unverifiable, never another certificate's", async () => {
    const signer = await testSigner("P-256", "Signer");
    const verdict = await verdictOn(signer, { certificateHash: "SHA-512", signatureAlgorithm: ECDSA_SHA256 });
    expect(verdict).toMatchObject({ status: "unverifiable", checks: { digestMatches: true, signatureValid: true } });
    expect(verdict.checks.certificateMatches).toBeUndefined();
    expect(verdict.reason).toBe("the signing-certificate attribute could not be checked here (only SHA-256 is)");
  });

  it("calls an algorithm it does not know, a missing WebCrypto and a missing certificate unverifiable", async () => {
    const signer = await testSigner("RSA", "Signer");
    const pss = await verdictOn(signer, { signatureAlgorithm: RSASSA_PSS });
    expect(pss).toMatchObject({ status: "unverifiable" });
    expect(pss.checks.signatureValid).toBeUndefined();
    expect(pss.reason).toMatch(/signature value could not be checked here/);

    const bare = await verdictOn(signer, { signatureAlgorithm: RSA_ENCRYPTION, certificates: [] });
    expect(bare).toMatchObject({
      status: "unverifiable",
      trust: "unknown",
      signer: null,
      reason: "the signature carries no certificate"
    });

    const signed = await signPdfAs(unsigned, signer, { signatureAlgorithm: RSA_ENCRYPTION });
    vi.stubGlobal("crypto", {});
    const {
      signatures: [plainHttp]
    } = await inspectPdfSignatures(signed, { verify: (bytes) => verifySignatures(bytes), trusted: [signer.der] });
    expect(plainHttp).toMatchObject({ status: "unverifiable", trust: "trusted" });
    expect(plainHttp!.checks.signatureValid).toBeUndefined();
  });

  it("still calls what it found wrong invalid, whatever the hash", async () => {
    const signer = await testSigner("P-384", "Signer");
    const impostor = await testSigner("P-384", "Impostor");
    const forged = { ...signer, sign: impostor.sign };
    for (const [hash, signatureAlgorithm] of [
      ["SHA-256", ECDSA_SHA256],
      ["SHA-384", ECDSA_SHA384]
    ] as const) {
      const verdict = await read(
        serviceTrusting(signer).service,
        await signPdfAs(unsigned, forged, { hash, signatureAlgorithm })
      );
      expect(verdict).toMatchObject({ status: "invalid", checks: { signatureValid: false } });
      expect(verdict.reason).toBe("the signature value does not verify under the signer's key");
    }
    const altered = await signPdfAs(unsigned, signer, { signatureAlgorithm: ECDSA_SHA256 });
    altered[10] = altered[10]! ^ 1;
    expect(await read(serviceTrusting(signer).service, altered)).toMatchObject({
      status: "invalid",
      reason: "the document's bytes are not what was signed"
    });
  });
});
