import { createHash, X509Certificate } from "node:crypto";

import {
  hostCase,
  type CapabilityModule,
  type CaseContext,
  type Probe,
  type ProbeContext,
  type ProbeOutcome
} from "../case.js";
import {
  CaseFailure,
  assume,
  check,
  expectContains,
  expectNotContains,
  expectEqual,
  expectHeadRefused,
  expectHeader,
  expectMatches,
  expectRefusal,
  expectSignatureRefused,
  expectStatus
} from "../expect.js";
import {
  CHOSEN_LAYOUTS_FORM,
  FORM,
  FORM_B,
  LAYOUTS_FORM,
  LAYOUT_BROKEN,
  LAYOUT_SIGNATURE,
  LAYOUT_SIGNATURE_LOOSE,
  LAYOUT_SIGNATURE_OWN,
  LAYOUT_SIGNATURE_ROOT,
  LAYOUT_SIGNATURE_REQUIRED,
  LAYOUT_GENERATED,
  LAYOUT_TEMPLATE,
  LAYOUT_UNMAPPED,
  OWN_SIGNATURE,
  ROOT_SIGNATURE,
  PDF_THEME_ID,
  PDF_THEME_TEXT,
  SIGNED_DETAILS_COUNTERSIGNATURE,
  SIGNED_DETAILS_PDF,
  SIGNED_NO_CHANGES_PDF,
  SIGNED_PDFS,
  SIGNED_TIMESTAMPED_PDF,
  controlValues,
  envelope,
  envelopeFor,
  signedDocuments,
  VERSION,
  wrapped
} from "../fixtures.js";
import { TransportError, type Reply } from "../http.js";
import { asString, has, isRecord, path, type JsonValue } from "../json.js";
import { setsFillColour, showsText } from "../pdf-colours.js";
import { CSRF_TOKEN, FIXTURE_FORM, REACHABLE } from "../preflight.js";

/**
 * PDF: the server PDF routes over the fixture form with the real PDF program (the Java kit's
 * PdfContract, @Order 1401-1419): posted answers print, refused answers do not, sign seals with the
 * server's own key and its chain is public, posted answers are sealed with a test certificate, never the
 * server's key, a host that seals and holds no key prints nothing, verify reports every member, checks an RSA signature
 * over each SHA-2 digest, vouches for no signer of a file that was changed and counts no timestamp that does not hold, the reply's headers name the file and
 * say how it was sealed, the
 * body is {document, layoutId, locale, options} and nothing else, and every refusal has its status and
 * code. The signing cases are assumptions on --pdf-signing and the layouts cases on --pdf-layouts:
 * without the switch they are SKIPPED, never passed. The Java kit reads a PDF as text (the %PDF- header, the media type, the verify route's report); so does
 * this one, and a pdf-lib parse is not needed to hold the host to the same bytes.
 */
const post = (context: CaseContext, route: string, body: string): Promise<Reply> =>
  context.http.send("POST", context.api(route), { contentType: "application/json", body, jsonRoute: false });

/** The body with these members beside or in place of the document's. */
const bodyOf = (document: Record<string, JsonValue>, more: Record<string, JsonValue> = {}): string =>
  JSON.stringify({ document, ...more });

/** A header value as the hosts write it: percent-encoded UTF-8, every byte but the unreserved characters. */
function decoded(reply: Reply, header: string): string | undefined {
  const value = reply.header(header);
  if (value === undefined) return undefined;
  expectMatches(value, /(?:[A-Za-z0-9\-._~]|%[0-9A-F]{2})*/, `${header}, percent-encoded`);
  try {
    return decodeURIComponent(value);
  } catch {
    throw new CaseFailure(`${header} ${JSON.stringify(value)} is not percent-encoded UTF-8`);
  }
}

/** A printed PDF: 200 application/pdf, no-store, %PDF- bytes. */
function expectPdf(reply: Reply, what: string): void {
  expectStatus(reply, 200, what);
  expectEqual(reply.mediaType(), "application/pdf", `${what}: the media type`);
  expectContains(expectHeader(reply, "Cache-Control", undefined, what), "no-store", `${what}: Cache-Control`);
  check(reply.bytesAsText().startsWith("%PDF-"), () => `${what}: no %PDF- header in ${reply.describe()}`);
}

/** The verify route's report on these bytes, with the members every report has. */
async function reportOn(context: CaseContext, pdf: Uint8Array): Promise<Readonly<Record<string, unknown>>> {
  const reply = await context.http.send("POST", context.api("/pdf/verify"), {
    contentType: "application/pdf",
    body: pdf
  });
  expectStatus(reply, 200, "verify");
  expectContains(expectHeader(reply, "Cache-Control"), "no-store", "verify: Cache-Control");
  const report = reply.json();
  if (!isRecord(report)) throw new CaseFailure(`verify: not an object in ${reply.describe()}`);
  expectEqual(report.sha256, createHash("sha256").update(pdf).digest("hex"), "verify: sha256 of the posted bytes");
  expectEqual(report.bytes, pdf.length, "verify: bytes, their length");
  for (const list of ["signatures", "warnings", "attachments"]) {
    check(Array.isArray(report[list]), () => `verify: ${list} is not a list in ${reply.describe()}`);
  }
  for (const file of report.attachments as unknown[]) {
    check(
      typeof path(file, "name") === "string" &&
        /^[A-Za-z0-9+/]{43}=$/.test(asString(path(file, "sha256"))) &&
        Number.isInteger(path(file, "size")) &&
        (!has(file, "relationship") || typeof path(file, "relationship") === "string"),
      () => `verify: an attachment is not {name, sha256, size, relationship?}: ${JSON.stringify(file)}`
    );
  }
  check(
    report.documentId === null
      ? report.documentIdSource === null
      : typeof report.documentId === "string" && ["signed", "current"].includes(asString(report.documentIdSource)),
    () => `verify: documentId and documentIdSource do not go together in ${reply.describe()}`
  );
  for (const member of ["name", "revocationChecking", "validationTime"]) {
    check(has(report.trustPolicy, member), () => `verify: trustPolicy has no ${member} in ${reply.describe()}`);
  }
  return report;
}

/** The report names the document the host printed. */
function expectDocumentId(report: Readonly<Record<string, unknown>>, source: "signed" | "current"): void {
  expectMatches(asString(report.documentId), /[0-9a-f]{32}/, "verify: documentId of a file the host printed");
  expectEqual(report.documentIdSource, source, "verify: documentIdSource");
}

/** Every member a signature carries, null when it has nothing to say. */
const VERDICT_MEMBERS = [
  "field",
  "subFilter",
  "byteRange",
  "value",
  "valueDetail",
  "digestMatches",
  "certificateMatches",
  "coversDocument",
  "intact",
  "signer",
  "signerSource",
  "trust",
  "signedDocumentId",
  "reason",
  "location",
  "name",
  "signingTime",
  "details",
  "changedAfter",
  "trustedAt",
  "certification",
  "timestamp",
  "laterRevisions",
  "laterSignaturesHold",
  "certificationState",
  "commitment"
];

/** The one signature of the kit's PDF signed over SHA-256: what the file says, whatever host reads it. */
const SIGNED_VERDICT: Readonly<Record<string, unknown>> = {
  field: "Signature1",
  subFilter: "ETSI.CAdES.detached",
  byteRange: [0, 498, 3800, 195],
  value: "valid",
  valueDetail: null,
  digestMatches: true,
  certificateMatches: true,
  coversDocument: true,
  intact: true,
  signer: {
    subject: "CN=Datum kit signer",
    issuer: "CN=Datum kit signer",
    commonName: "Datum kit signer",
    serial: "74D4B82A21700CEC48C9E0493A232AF44349A667",
    notBefore: 1798263655,
    notAfter: 2489463655,
    fingerprint: "6d0bf02614171926992ec1df2b164cc0f360ffe93ba9c5e98130f78722bbdc69"
  },
  signerSource: "signature",
  trust: "self_signed",
  signedDocumentId: null,
  reason: null,
  location: null,
  name: null,
  signingTime: null,
  details: "signed",
  changedAfter: {},
  trustedAt: null,
  certification: null,
  timestamp: null,
  laterRevisions: null,
  laterSignaturesHold: true,
  certificationState: null,
  commitment: null
};

/** The one signature of {@link SIGNED_DETAILS_PDF}. */
const DETAILED_VERDICT: Readonly<Record<string, unknown>> = {
  ...SIGNED_VERDICT,
  field: "Office",
  byteRange: [0, 594, 3796, 796],
  signer: {
    subject: "CN=Datum kit office, O=Datum, C=CA",
    issuer: "CN=Datum kit office, O=Datum, C=CA",
    commonName: "Datum kit office",
    serial: "0A2B4C6D8E0F1122334455667788990011223344",
    notBefore: 1798243200,
    notAfter: 2492553600,
    fingerprint: "30e7969db37ca3838822c3429612eed6c2e3eb84bfe20004677cc4328efaf81b"
  },
  signedDocumentId: "00112233445566778899aabbccddeeff",
  reason: "Order approved",
  location: "Montr\u00e9al",
  name: "Ada Lovelace",
  signingTime: "2026-12-26T10:00:00Z",
  certification: "formFilling",
  certificationState: "kept",
  commitment: { type: "approval", statement: "I approve this order." }
};

/** The file embedded in {@link SIGNED_DETAILS_PDF}. */
const DETAILED_ATTACHMENT = {
  name: "order.xml",
  sha256: "cNTksbjGwUacNh/aKhCAqYeq+dmjKXDNbcwUJ8Nungk=",
  size: 41,
  relationship: "Data"
};

/** What {@link SIGNED_DETAILS_PDF}'s signature says for an update that gives it another reason and no location. */
const REWRITTEN_SIGNATURE = {
  number: 5,
  body: (/^5 0 obj\n(.*)\nendobj$/m.exec(SIGNED_DETAILS_PDF)?.[1] ?? "")
    .replace("(Order approved)", "(Order refused)")
    .replace(/ \/Location <[0-9A-F]+>/, "")
};

/** The reason of a test seal, whatever the layout or the host's settings say. */
const TEST_REASON = "Test PDF, not a submission";

/** The answers of {@link CHOSEN_LAYOUTS_FORM}, whose name chooses the layout. */
const chosenBy = (name: string): Record<string, JsonValue> => envelopeFor(CHOSEN_LAYOUTS_FORM, VERSION, { name });

/** The certifications, the one that permits least first. Null, the last, is an approval signature. */
const CERTIFICATIONS: readonly unknown[] = ["noChanges", "formFilling", "annotations", null];

/** Which of two certifications permits less after the signature. */
const stricter = (one: unknown, other: unknown): unknown =>
  CERTIFICATIONS.find((level) => level === one || level === other);

/** A line after a signed file that changes no object of it. */
const COMMENT = "\n% added after the signature\n";

/** The members the signed revision gives, whatever an update after it writes. */
const SIGNED_MEMBERS = [
  "byteRange",
  "signer",
  "signerSource",
  "details",
  "signedDocumentId",
  "reason",
  "location",
  "name",
  "signingTime",
  "certification",
  "commitment"
];

/** The one signature the verify route reports of a PDF. */
async function onlySignature(context: CaseContext, pdf: Uint8Array): Promise<Readonly<Record<string, unknown>>> {
  return signatureOf(await reportOn(context, pdf));
}

/** The one signature of a report. */
function signatureOf(report: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const signatures = report.signatures;
  const only = Array.isArray(signatures) && signatures.length === 1 ? (signatures[0] as unknown) : undefined;
  if (!isRecord(only)) throw new CaseFailure(`verify: expected one signature in ${JSON.stringify(report)}`);
  for (const member of VERDICT_MEMBERS) {
    check(has(only, member), () => `verify: the signature has no ${member}: ${JSON.stringify(only)}`);
  }
  return only;
}

/** The value with the members of every object in one order. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isRecord(value)) return value;
  const names = Object.keys(value).sort();
  return Object.fromEntries(names.map((name) => [name, sorted(value[name])]));
}

/** The two values are the same JSON, whatever the order of their members. */
function expectSame(actual: unknown, expected: unknown, what: string): void {
  const [got, wanted] = [actual, expected].map((value) => JSON.stringify(sorted(value)));
  check(got === wanted, () => `verify: ${what}: expected ${String(wanted)}, got ${String(got)}`);
}

/**
 * The PDF with an update appended after its last byte: one object, a new one unless one of the file's is given, and a
 * trailer that no longer names `/Info`.
 */
function updated(pdf: Uint8Array, rewritten?: { number: number; body: string }): Uint8Array {
  const text = Buffer.from(pdf).toString("latin1");
  const last = (pattern: RegExp, what: string): string => {
    const found = [...text.matchAll(pattern)].at(-1)?.[1];
    if (found === undefined) throw new CaseFailure(`the PDF names no ${what} to append an update after`);
    return found;
  };
  const size = Number(last(/\/Size (\d+)/g, "/Size"));
  const root = last(/\/Root (\d+ \d+ R)/g, "/Root");
  const previous = last(/startxref\s+(\d+)/g, "startxref");
  const { number, body } = rewritten ?? { number: size, body: "null" };
  const object = `${number} 0 obj\n${body}\nendobj\n`;
  const at = pdf.length + 1;
  const table = `xref\n${number} 1\n${String(at).padStart(10, "0")} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${Math.max(size, number + 1)} /Root ${root} /Prev ${previous} >>\nstartxref\n${at + object.length}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(`\n${object}${table}${trailer}`, "latin1")]);
}

/** The kit's PDF signed over SHA-256 with another signature algorithm (hex) named over its RSA signature. */
function signedAs(algorithm: string): Uint8Array {
  const text = SIGNED_PDFS[0]?.text ?? "";
  const at = text.lastIndexOf(RSA_ENCRYPTION);
  check(at !== -1 && algorithm.length === RSA_ENCRYPTION.length, () => "the signed PDF names no rsaEncryption");
  return Buffer.from(text.slice(0, at) + algorithm + text.slice(at + algorithm.length), "latin1");
}

/** AlgorithmIdentifiers of one length, DER in hex: rsaEncryption, ecdsa-with-SHA256 and the EC key type's own. */
const RSA_ENCRYPTION = "300d06092a864886f70d0101010500";
const ECDSA_WITH_SHA256 = "300d06082a8648ce3d040302040100";
const EC_PUBLIC_KEY = "300d06072a8648ce3d020104020000";

/** The text of a signed file, or of an update, with the last digit of what its `/Contents` holds changed. */
const lastDigitChanged = (text: string): string =>
  text.replace(/([1-9a-f])(0+> >>)/, (_all, digit: string, rest: string) => `${digit === "1" ? "2" : "1"}${rest}`);

/**
 * The timestamped file with bit 7 of one letter set in every "Datum kit" its certificates and signatures name: the
 * signer's name and its authority's are no UTF-8, and an unchecked decoder reads half a surrogate pair there.
 */
const namesThatAreNoText = (text: string): string => text.replace(/6d(?=206b6974)/g, "ed");

/**
 * The timestamped file with every "Datum kit office", its signer's name, a UniversalString of as many octets that opens
 * with the two halves of a surrogate pair: UTF-32 has neither, though a decoder that takes them makes one character.
 */
const nameThatIsNoUtf32 = (text: string): string =>
  text.replaceAll("0c10446174756d206b6974206f6666696365", "1c100000d83d0000de000000006100000062");

/** The timestamped file with its token's own signature algorithm, ecdsa-with-SHA256, one nobody has assigned. */
const tokenOfAnUnknownAlgorithm = (text: string): string =>
  text.replace(/^([^]*)2a8648ce3d040302/, "$12a8648ce3d04037f");

/** The members of a signature the case names have these values. */
function expectVerdict(verdict: Readonly<Record<string, unknown>>, expected: Record<string, unknown>): void {
  for (const [member, value] of Object.entries(expected)) {
    expectEqual(verdict[member], value, `verify: ${member} of the signature ${JSON.stringify(verdict)}`);
  }
}

/** The reply is a download of this name. */
function expectFileName(reply: Reply, name: string): void {
  expectEqual(reply.header("Content-Disposition"), `attachment; filename="${name}"`, "Content-Disposition");
}

/** Every reason a signed file has no timestamp, as `X-Datum-Seal-Note` says it. */
const TIMESTAMP_NOTES = [
  "timestamp.testSeal",
  "timestamp.off",
  "timestamp.notSetUp",
  "timestamp.unavailable",
  "timestamp.unusable"
];

/** A signature's token that holds, with its members and the authority that issued it. */
function expectTimestamp(timestamp: unknown): void {
  const said = JSON.stringify(timestamp);
  for (const [member, value] of [
    ["coversSignature", true],
    ["verified", true],
    ["site", path(timestamp, "trust") === "site"],
    ["problem", null]
  ] as const) {
    expectEqual(path(timestamp, member), value, `verify: ${member} of the timestamp ${said}`);
  }
  check(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(asString(path(timestamp, "time"))) &&
      has(timestamp, "tsa") &&
      ["site", "trusted", "unknown"].includes(asString(path(timestamp, "trust"))) &&
      ["token", "known"].includes(asString(path(timestamp, "signerSource"))) &&
      ["subject", "commonName"].every((member) => asString(path(timestamp, "signer", member)) !== "") &&
      /^[0-9a-f]{64}$/.test(asString(path(timestamp, "signer", "fingerprint"))),
    () => `verify: the timestamp does not say who issued it and when: ${said}`
  );
}

/**
 * `X-Timestamped` says whether the file's signature carries a timestamp, and is there only when the file is signed.
 * `X-Datum-Seal-Note` says why a signed one has none, and is `seal.missing` or nothing on a file that is not signed.
 */
async function expectSealTold(context: CaseContext, reply: Reply): Promise<void> {
  const note = decoded(reply, "X-Datum-Seal-Note");
  if (reply.header("X-Signed-By") === undefined) {
    expectEqual(reply.header("X-Timestamped"), undefined, "X-Timestamped of a file that is not signed");
    if (note !== undefined) expectEqual(note, "seal.missing", "X-Datum-Seal-Note of a file that is not signed");
    return;
  }
  const { timestamp } = await onlySignature(context, reply.body);
  expectEqual(reply.header("X-Timestamped"), String(timestamp !== null), "X-Timestamped");
  if (timestamp !== null) {
    expectTimestamp(timestamp);
    expectEqual(note, undefined, "X-Datum-Seal-Note of a file that has a timestamp");
    return;
  }
  check(
    note !== undefined && TIMESTAMP_NOTES.includes(note),
    () => `X-Datum-Seal-Note does not say why the file has no timestamp: ${JSON.stringify(note)} on ${reply.describe()}`
  );
}

/** The common name of the first certificate of a PEM chain, the signer's. */
function commonNameOf(pem: string): string {
  try {
    // The object form: the text of `subject` escapes a comma.
    const name: string | string[] | undefined = new X509Certificate(pem).toLegacyObject().subject.CN;
    return (Array.isArray(name) ? name[0] : name) ?? "";
  } catch (error) {
    throw new CaseFailure(`the first certificate of the chain does not parse: ${String(error)}`);
  }
}

const PDF_ROUTE: Probe = {
  id: "pdf-route",
  checks: "POST <api>/pdf with Content-Type text/plain answers 415 (the PDF routes are on), not 404",
  async run(context: ProbeContext): Promise<ProbeOutcome> {
    let reply;
    try {
      reply = await context.probe("POST", context.api("/pdf"), { contentType: "text/plain", body: "{}" });
    } catch (error) {
      if (error instanceof TransportError)
        return { status: "missing", message: `cannot reach ${context.target.baseUrl}: ${error.message}` };
      throw error;
    }
    const code = reply.isJson() ? String(path(reply.json(), "errors", 0, "code") ?? "") : "";
    if (reply.status === 404 && code === "") {
      return {
        status: "missing",
        message: `the PDF routes are off (POST ${reply.path} -> 404): switch them on for this test deployment (Spring Boot: datum.web.api.endpoints.pdf=true, with datum.web.api.endpoints.verify=true) or leave pdf out of --capabilities`
      };
    }
    if (reply.status === 415) return { status: "ok", message: "the PDF routes are on" };
    return {
      status: "unknown",
      message: `POST ${reply.path} as text/plain -> ${reply.status}${code !== "" ? ` ${code}` : ""}, not 415; the cases will tell`
    };
  }
};

const NEEDS_KEY = "the host holds no signing key (--pdf-signing)";
const NEEDS_LAYOUTS = `the host has no fixture forms ${LAYOUTS_FORM} and ${CHOSEN_LAYOUTS_FORM} (--pdf-layouts)`;

/** A host that seals its PDFs and holds no key prints nothing: PDF-14 holds its refusals. */
const printsNothing = (context: CaseContext): boolean => context.target.pdfSeal && !context.target.pdfSigning;
const assumePrints = (context: CaseContext): void =>
  assume(!printsNothing(context), "the host seals its PDFs and holds no key (--pdf-seal without --pdf-signing)");

/** No file at all: 503 server.unavailable, which trying again does not help. */
function expectNoKey(reply: Reply, what: string): void {
  expectRefusal(reply, 503, "server.unavailable", what);
  expectEqual(reply.header("Retry-After"), undefined, `${what}: Retry-After when there is no key`);
}
const NEEDS_ROUTES = `the host routes ${FORM_B} to a binding whose PDF theme is the kit's ${PDF_THEME_ID} and ${FORM} to one with another (--pdf-bindings)`;

/** The PDF theme `host.json`'s `bindings` gives a form route: the route's binding's catalog entry (else the default's). */
function pdfThemeOf(bindings: unknown, formKey: string): string | undefined {
  const routes = path(bindings, "routes");
  const routed = isRecord(routes) && Object.hasOwn(routes, formKey) ? routes[formKey] : undefined;
  const binding = typeof routed === "string" ? routed : asString(path(bindings, "default"));
  const catalog = path(bindings, "catalog");
  const entry = Array.isArray(catalog) ? catalog.find((candidate) => path(candidate, "id") === binding) : undefined;
  const theme = path(entry, "pdfTheme");
  return typeof theme === "string" ? theme : undefined;
}

export const PDF: CapabilityModule = {
  capability: "pdf",
  probes: [REACHABLE, CSRF_TOKEN, PDF_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "PDF-01",
      capability: "pdf",
      order: 1401,
      oracle: "PdfContract#postedAnswersPrintAsAPdf",
      expects:
        "(skipped with --pdf-seal and no --pdf-signing) POST <api>/pdf {document: CTL-01} -> 200 application/pdf starting %PDF-, Cache-Control no-store, X-Page-Count >= 1, X-Datum-Layout default (the form declares no layout); POST <api>/pdf/verify with those bytes (application/pdf) -> 200 JSON, no-store, with their sha256 and bytes, the lists signatures, warnings and attachments (each {name, sha256, size, relationship?}), documentId and documentIdSource, and trustPolicy {name, revocationChecking, validationTime}; documentId is 32 hexadecimal digits, documentIdSource current, or signed when the host sealed the file",
      async run(context) {
        assumePrints(context);
        const reply = await post(context, "/pdf", wrapped(envelope("CTL-01")));
        expectPdf(reply, "the answers");
        expectEqual(decoded(reply, "X-Datum-Layout"), "default", "X-Datum-Layout");
        const rawCount = expectHeader(reply, "X-Page-Count");
        // Integer.parseInt is strict, so "2 pages" fails here as it does in the Java kit.
        expectMatches(rawCount, /^[+-]?\d+$/, "X-Page-Count");
        const count = Number.parseInt(rawCount, 10);
        check(
          Number.isInteger(count) && count >= 1,
          () => `X-Page-Count ${JSON.stringify(reply.header("X-Page-Count"))} is not a page count of 1 or more`
        );
        const report = await reportOn(context, reply.body);
        expectDocumentId(
          report,
          Array.isArray(report.signatures) && report.signatures.length > 0 ? "signed" : "current"
        );
      }
    }),
    hostCase({
      id: "PDF-02",
      capability: "pdf",
      order: 1402,
      oracle: "PdfContract#answersTheServerRefusesAreNotPrinted",
      expects:
        "POST {document: CTL-02} to <api>/pdf, to <api>/pdf/fill with an unknown layoutId (the answers are judged first) and, with --pdf-signing, to <api>/pdf/sign -> 422 required; and on <api>/pdf the wrapper {format, payload: CTL-01, signatures}, one entry in its list and none, and CTL-01 carrying a signatures list of one entry, none of them made by a passkey -> on a host with no passkey verification 503 signing.not_set_up each, on one that has it (--capabilities names passkeys) 422 signature.invalid",
      async run(context) {
        const refused = envelope("CTL-02");
        expectRefusal(await post(context, "/pdf", bodyOf(refused)), 422, "required", "render");
        const fill = await post(context, "/pdf/fill", bodyOf(refused, { layoutId: "datum-tck-no-such-layout" }));
        expectRefusal(fill, 422, "required", "fill");
        if (context.target.pdfSigning)
          expectRefusal(await post(context, "/pdf/sign", bodyOf(refused)), 422, "required", "sign");
        const verifies = context.target.capabilities.includes("passkeys");
        for (const [what, document] of signedDocuments()) {
          const signed = await post(context, "/pdf", wrapped(document));
          if (verifies) expectSignatureRefused(signed, what);
          else expectRefusal(signed, 503, "signing.not_set_up", what);
        }
      }
    }),
    hostCase({
      id: "PDF-03",
      capability: "pdf",
      order: 1403,
      oracle: "PdfContract#signSealsWithTheServersOwnKeyAndItsChainIsPublic",
      expects:
        "(needs --pdf-signing) GET <api>/server/certificate -> 200 application/x-pem-file, Cache-Control no-cache, PEM certificates, the signer's first, and HEAD -> 405 with an Allow header that names GET and not HEAD; POST <api>/pdf/sign {document: CTL-01} -> 200, X-Signed-By the common name of that first certificate; POST <api>/pdf/verify with those bytes -> one signature, valid and intact, trust site",
      async run(context) {
        assume(context.target.pdfSigning, NEEDS_KEY);
        const chain = await context.http.send("GET", context.api("/server/certificate"), { jsonRoute: false });
        expectStatus(chain, 200, "the server's chain");
        expectEqual(chain.mediaType(), "application/x-pem-file", "the media type of the server's chain");
        expectContains(expectHeader(chain, "Cache-Control"), "no-cache", "Cache-Control of the server's chain");
        expectContains(chain.text(), "-----BEGIN CERTIFICATE-----", "the server's chain");
        const head = await context.http.send("HEAD", context.api("/server/certificate"));
        expectHeadRefused(head, "the server's chain");
        const signer = commonNameOf(chain.text());
        const signed = await post(context, "/pdf/sign", wrapped(envelope("CTL-01")));
        expectPdf(signed, "sign");
        expectEqual(decoded(signed, "X-Signed-By"), signer, "X-Signed-By, the server's certificate");
        expectVerdict(await onlySignature(context, signed.body), { value: "valid", intact: true, trust: "site" });
      }
    }),
    hostCase({
      id: "PDF-04",
      capability: "pdf",
      order: 1404,
      oracle: "PdfContract#fillNeedsATemplateLayoutAndTheRefusalsComeInOrder",
      expects:
        "POST <api>/pdf/fill and <api>/pdf with an unknown layoutId -> 404 layout.notFound; <api>/pdf for a form the host does not have -> 404 form.notFound, for version 0 of the fixture form -> 409 form.outdated; <api>/pdf as text/plain -> 415 unsupported_media_type; <api>/pdf/verify as application/json and as application/octet-stream -> 415 unsupported_media_type, with 'hello' as application/pdf -> 400 pdf.notAPdf, with a %PDF- header and nothing readable after it -> 400 pdf.unreadable",
      async run(context) {
        const unknown = bodyOf(envelope("CTL-01"), { layoutId: "datum-tck-no-such-layout" });
        for (const route of ["/pdf/fill", "/pdf"]) {
          expectRefusal(await post(context, route, unknown), 404, "layout.notFound", `an unknown layout to ${route}`);
        }
        const values = controlValues("CTL-01");
        const noForm = await post(context, "/pdf", bodyOf(envelopeFor("datum-tck-no-such-form", VERSION, values)));
        expectRefusal(noForm, 404, "form.notFound", "an unknown form");
        const stale = await post(context, "/pdf", bodyOf(envelopeFor(FORM, "0", values)));
        expectRefusal(stale, 409, "form.outdated", "another version of the form");
        for (const [route, type] of [
          ["/pdf", "text/plain"],
          ["/pdf/verify", "application/json"],
          ["/pdf/verify", "application/octet-stream"]
        ] as const) {
          const wrongType = await context.http.post(context.api(route), type, "{}");
          expectRefusal(wrongType, 415, "unsupported_media_type", `${type} to ${route}`);
        }
        const notPdf = await context.http.post(context.api("/pdf/verify"), "application/pdf", "hello");
        expectRefusal(notPdf, 400, "pdf.notAPdf", "bytes that are not a PDF");
        const unreadable = await context.http.post(context.api("/pdf/verify"), "application/pdf", "%PDF-1.7\nhello");
        expectRefusal(unreadable, 400, "pdf.unreadable", "a PDF that cannot be read");
      }
    }),
    hostCase({
      id: "PDF-05",
      capability: "pdf",
      order: 1405,
      oracle: "PdfContract#postedAnswersAreSealedWithATestCertificateNeverTheServersKey",
      expects:
        "(needs --pdf-signing) POST <api>/pdf {document: CTL-01} -> 200, X-Signed-By starts 'Datum test seal' (percent-encoded, the common name alone) and X-Signature-Field, X-Timestamped false and X-Datum-Seal-Note timestamp.testSeal; POST <api>/pdf/verify -> 200 with exactly one signature of that field, every member present: valid, digestMatches, certificateMatches, coversDocument and intact true, trust self_signed, signingTime ISO 8601, trustedAt and laterRevisions null, certificationState kept, or null when certification is; documentId is 32 hexadecimal digits and documentIdSource signed",
      async run(context) {
        assume(context.target.pdfSigning, NEEDS_KEY);
        const reply = await post(context, "/pdf", wrapped(envelope("CTL-01")));
        expectPdf(reply, "the answers");
        // The answers were posted, not submitted: the server's key does not vouch for them.
        expectMatches(decoded(reply, "X-Signed-By") ?? "", /Datum test seal.*/, "X-Signed-By, a common name");
        const field = decoded(reply, "X-Signature-Field") ?? "";
        check(field.trim() !== "", () => `X-Signature-Field is blank on ${reply.describe()}`);
        expectEqual(reply.header("X-Timestamped"), "false", "X-Timestamped of a test seal");
        expectEqual(decoded(reply, "X-Datum-Seal-Note"), "timestamp.testSeal", "X-Datum-Seal-Note of a test seal");
        const report = await reportOn(context, reply.body);
        expectDocumentId(report, "signed");
        const verdict = signatureOf(report);
        expectVerdict(verdict, {
          field,
          value: "valid",
          digestMatches: true,
          certificateMatches: true,
          coversDocument: true,
          intact: true,
          trust: "self_signed",
          trustedAt: null,
          laterRevisions: null,
          certificationState: verdict.certification === null ? null : "kept"
        });
        expectMatches(asString(verdict.signingTime), /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d.*/, "signingTime");
      }
    }),
    hostCase({
      id: "PDF-06",
      capability: "pdf",
      order: 1406,
      oracle: "PdfContract#twoRoutesOnOneHostGetEachRoutesCatalogPdfTheme",
      expects: `(needs --pdf-bindings) GET <assets>/host.json -> a bindings table whose catalog gives ${FORM_B} the kit's PDF theme ${PDF_THEME_ID} (fixture-pdf-theme.json) and ${FORM} another; POST <api>/pdf {document: CTL-01} for each form -> 200 with X-Datum-Pdf-Theme equal to that route's catalog theme, and the PDF of ${FORM_B}, only that one, drawn with the theme's text colour ${PDF_THEME_TEXT} (a fill colour in its content streams)`,
      async run(context) {
        assume(context.target.pdfBindings, NEEDS_ROUTES);
        assumePrints(context);
        const host = await context.http.send(
          "GET",
          `${context.target.baseUrl}${context.target.assetsPath}/host.json`,
          {}
        );
        expectStatus(host, 200, "host.json");
        const bindings = path(host.json(), "bindings");
        check(isRecord(bindings), () => `host.json publishes no bindings table: ${host.describe()}`);
        const wanted = [FORM, FORM_B].map((form) => ({ form, theme: pdfThemeOf(bindings, form) }));
        for (const { form, theme } of wanted) {
          check(
            theme !== undefined,
            () => `the catalog gives the route ${form} no PDF theme: ${JSON.stringify(bindings)}`
          );
        }
        check(
          wanted[0]?.theme !== wanted[1]?.theme,
          () =>
            `both routes resolve to the PDF theme ${String(wanted[0]?.theme)}: configure one fixture form with another binding`
        );
        check(
          wanted[1]?.theme === PDF_THEME_ID,
          () =>
            `the route ${FORM_B} resolves to the PDF theme ${String(wanted[1]?.theme)}, not the kit's ${PDF_THEME_ID}: route it to a binding whose PDF theme is ${PDF_THEME_ID}, supplied from the kit's fixture-pdf-theme.json (datum-host-check fixtures --out)`
        );
        for (const { form, theme } of wanted) {
          const reply = await post(context, "/pdf", wrapped(envelopeFor(form, VERSION, controlValues("CTL-01"))));
          expectStatus(reply, 200, `the PDF of ${form}`);
          check(
            reply.bytesAsText().startsWith("%PDF-"),
            () => `the body does not start with %PDF-: ${reply.describe()}`
          );
          expectEqual(decoded(reply, "X-Datum-Pdf-Theme"), theme, `X-Datum-Pdf-Theme of ${form}`);
          // What the PDF was drawn under, not what the header says: the kit's theme draws its text in PDF_THEME_TEXT.
          const drawn = setsFillColour(reply.body, PDF_THEME_TEXT);
          if (theme === PDF_THEME_ID) {
            check(
              drawn,
              () =>
                `the PDF of ${form} is not drawn under ${PDF_THEME_ID}: no fill colour ${PDF_THEME_TEXT} in its content streams, although the reply names the theme (the host does not carry the route's PDF theme into the request)`
            );
          } else {
            check(
              !drawn,
              () =>
                `the PDF of ${form} is drawn with ${PDF_THEME_ID}'s text colour ${PDF_THEME_TEXT}, but its route's PDF theme is ${String(theme)}`
            );
          }
        }
      }
    }),
    hostCase({
      id: "PDF-07",
      capability: "pdf",
      order: 1407,
      oracle: "PdfContract#aChangedFileVouchesForNoSignerAndAnAddedUpdateIsTold",
      expects:
        "(needs --pdf-signing) POST <api>/pdf {document: CTL-01} -> 200, then POST <api>/pdf/verify three times: with one bit of the header changed -> digestMatches false, intact false, trust unknown; with a comment added after the signature -> coversDocument false, laterRevisions {revisions, changes, permitted, reliedOnSignatures}, certificationState allowed, broken or changed, or null when certification is, and intact true for allowed alone, with trust unknown for the others; with an update appended that drops /Info from the trailer -> coversDocument false, laterRevisions with revisions 1, at least one change with ref, kind and detail as text, permitted false and certificationState broken, or both null when certification is, intact false, trust unknown",
      async run(context) {
        assume(context.target.pdfSigning, NEEDS_KEY);
        const reply = await post(context, "/pdf", wrapped(envelope("CTL-01")));
        expectStatus(reply, 200);
        // One bit of the header's binary comment: the file still reads, and no longer hashes to what was signed.
        const changed = Uint8Array.from(reply.body);
        const at = changed.findIndex((byte) => byte >= 0x80);
        check(at !== -1 && at < 64, () => "the PDF has no binary comment in its header");
        changed[at] = (changed[at] ?? 0) ^ 0x01;
        const broken = await onlySignature(context, changed);
        check(
          broken.digestMatches === false,
          () => `a changed file still matches its digest: ${JSON.stringify(broken)}`
        );
        check(broken.intact === false, () => `the signature of a changed file is intact: ${JSON.stringify(broken)}`);
        expectEqual(broken.trust, "unknown", "trust of a signature that is not intact");

        const added = Uint8Array.from([...reply.body, ...new TextEncoder().encode(COMMENT)]);
        const followed = await onlySignature(context, added);
        check(
          followed.coversDocument === false,
          () => `the signature covers bytes added after it: ${JSON.stringify(followed)}`
        );
        const later = followed.laterRevisions;
        check(
          Number.isInteger(path(later, "revisions")) &&
            Array.isArray(path(later, "changes")) &&
            has(later, "permitted") &&
            Array.isArray(path(later, "reliedOnSignatures")),
          () => `laterRevisions does not say what followed: ${JSON.stringify(followed)}`
        );
        const certifies = followed.certification !== null;
        check(
          certifies
            ? ["allowed", "broken", "changed"].includes(asString(followed.certificationState))
            : followed.certificationState === null,
          () => `certificationState is ${String(followed.certificationState)} though something follows the signature`
        );
        const allowed = followed.certificationState === "allowed";
        expectVerdict(followed, { intact: allowed, trust: allowed ? "self_signed" : "unknown" });

        const revised = await onlySignature(context, updated(reply.body));
        expectVerdict(revised, {
          coversDocument: false,
          certificationState: certifies ? "broken" : null,
          intact: false,
          trust: "unknown"
        });
        const update = revised.laterRevisions;
        expectEqual(path(update, "revisions"), 1, "revisions after one update");
        expectEqual(
          path(update, "permitted"),
          certifies ? false : null,
          "permitted, for an update the seal does not allow"
        );
        const changes = path(update, "changes");
        check(
          Array.isArray(changes) &&
            changes.length > 0 &&
            changes.every((change) =>
              ["ref", "kind", "detail"].every((member) => typeof path(change, member) === "string")
            ),
          () => `laterRevisions does not list what the update changed: ${JSON.stringify(revised)}`
        );
      }
    }),
    hostCase({
      id: "PDF-08",
      capability: "pdf",
      order: 1408,
      oracle: "PdfContract#theBodyIsTheDocumentTheLayoutTheLocaleAndTheOptionsAndNothingElse",
      expects:
        "POST <api>/pdf -> 400 bad_document for a body that is not an object, a missing document or one that is not an object, any other member (a template too), a layoutId, locale or options member of the wrong shape (the font packs are the exact words), and another member in options; a layoutId of 128 characters outside the BMP is read -> 404 layout.notFound; POST <api>/pdf/fill without a layoutId, with a template of the caller's and with any other member, and with --pdf-signing <api>/pdf/sign with any other member -> 400 bad_document",
      async run(context) {
        const document = envelope("CTL-01");
        for (const body of ["[]", "1", "{}", bodyOf([] as never)]) {
          expectRefusal(await post(context, "/pdf", body), 400, "bad_document", body);
        }
        for (const more of [
          { "datum-tck": 1 },
          { template: "JVBERi0xLjc=" },
          { layoutId: 5 },
          { layoutId: "" },
          { layoutId: "x".repeat(129) },
          { locale: 5 },
          { locale: "en CA" },
          { locale: "x".repeat(33) },
          { options: 5 },
          { options: { "datum-tck": 1 } },
          { options: { fonts: "datum-tck" } },
          { options: { fonts: "ALL" } },
          { options: { compact: "yes" } },
          { options: { tagged: 1 } },
          { options: { pdfa: "9z" } }
        ] as Record<string, JsonValue>[]) {
          expectRefusal(await post(context, "/pdf", bodyOf(document, more)), 400, "bad_document", JSON.stringify(more));
        }
        // The limit counts characters, not UTF-16 units or bytes.
        const wide = await post(context, "/pdf", bodyOf(document, { layoutId: "\u{1F600}".repeat(128) }));
        expectRefusal(wide, 404, "layout.notFound", "a layoutId of 128 characters");
        const layoutId = "datum-tck-no-such-layout";
        for (const [what, more] of [
          ["fill without a layoutId", {}],
          ["fill with a template", { layoutId, template: { data: "JVBERi0xLjc=" } }],
          ["fill with another member", { layoutId, "datum-tck": 1 }]
        ] as [string, Record<string, JsonValue>][]) {
          expectRefusal(await post(context, "/pdf/fill", bodyOf(document, more)), 400, "bad_document", what);
        }
        if (context.target.pdfSigning) {
          const sign = await post(context, "/pdf/sign", bodyOf(document, { "datum-tck": 1 }));
          expectRefusal(sign, 400, "bad_document", "sign with another member");
        }
      }
    }),
    hostCase({
      id: "PDF-09",
      capability: "pdf",
      order: 1409,
      oracle: "PdfContract#aBodyThatDoesNotReadOrIsTooLargeIsRefusedAndNotRepeated",
      expects:
        "POST <api>/pdf with text that is not JSON -> 400 bad_document, none of it in the answer; a document nested 70 levels deep, a lone surrogate and a layoutId given twice -> 400 bad_document; a body of 1 MiB + 16 bytes of padding, with its Content-Length and chunked without one -> 413 bad_document; POST <api>/pdf/verify with a file of 20 MiB + 16 bytes -> 413 bad_document",
      async run(context) {
        const text = "datum-tck-not-json";
        const notJson = await post(context, "/pdf", text);
        expectRefusal(notJson, 400, "bad_document", "text that is not JSON");
        expectNotContains(notJson.text(), text, "the refusal of text that is not JSON");
        const deep = `{"document":{"a":${"[".repeat(70)}${"]".repeat(70)}}}`;
        expectRefusal(await post(context, "/pdf", deep), 400, "bad_document", "a document nested too deep");
        const surrogate = '{"document":{"a":"\\ud800"}}';
        expectRefusal(await post(context, "/pdf", surrogate), 400, "bad_document", "a lone surrogate");
        const twice = `{"document":${JSON.stringify(envelope("CTL-01"))},"layoutId":"default","layoutId":"default"}`;
        expectRefusal(await post(context, "/pdf", twice), 400, "bad_document", "a member given twice");
        const huge = `{"document":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`;
        for (const chunked of [false, true]) {
          const reply = await context.http.send("POST", context.api("/pdf"), {
            contentType: "application/json",
            body: huge,
            chunked,
            jsonRoute: false
          });
          expectRefusal(reply, 413, "bad_document", chunked ? "a huge chunked body" : "a huge body");
        }
        const pdf = Buffer.alloc(20 * 1024 * 1024 + 16, "%PDF-1.7\n");
        const file = await context.http.post(context.api("/pdf/verify"), "application/pdf", pdf);
        expectRefusal(file, 413, "bad_document", "a huge file to verify");
      }
    }),
    hostCase({
      id: "PDF-10",
      capability: "pdf",
      order: 1410,
      oracle: "PdfContract#theDefaultLayoutALocaleAndOptionsAreTaken",
      expects:
        "(skipped with --pdf-seal and no --pdf-signing) POST <api>/pdf {document: CTL-01, layoutId: default, locale: fr-CA, options: {fonts: standard, compact: true, tagged: true, pdfa: false}} and with every member but document null -> 200 with X-Datum-Layout default. What the file says of itself: locale fr-CA -> /Lang (fr-CA); options {tagged: true, pdfa: false} -> /MarkInfo and no PDF/A level; {tagged: false} -> no /MarkInfo; {pdfa: 2b} -> pdfaid part 2 and conformance B",
      async run(context) {
        assumePrints(context);
        for (const more of [
          {
            layoutId: "default",
            locale: "fr-CA",
            options: { fonts: "standard", compact: true, tagged: true, pdfa: false }
          },
          { layoutId: null, locale: null, options: null }
        ] as Record<string, JsonValue>[]) {
          const reply = await post(context, "/pdf", bodyOf(envelope("CTL-01"), more));
          expectPdf(reply, JSON.stringify(more));
          expectEqual(decoded(reply, "X-Datum-Layout"), "default", "X-Datum-Layout");
        }
        // Each member's effect, without compact, which would hide the document's own words in object streams.
        const written = async (more: Record<string, JsonValue>): Promise<(pattern: RegExp, there: boolean) => void> => {
          const reply = await post(context, "/pdf", bodyOf(envelope("CTL-01"), more));
          expectPdf(reply, JSON.stringify(more));
          const text = reply.bytesAsText();
          return (pattern, there) =>
            check(
              pattern.test(text) === there,
              () => `the PDF of ${JSON.stringify(more)} ${there ? "lacks" : "has"} ${String(pattern)}`
            );
        };
        const french = await written({ locale: "fr-CA", options: { tagged: true, pdfa: false } });
        french(/\/Lang ?\(fr-CA\)/, true);
        french(/\/MarkInfo\b/, true);
        french(/pdfaid:part/, false);
        const untagged = await written({ options: { tagged: false } });
        untagged(/\/MarkInfo\b/, false);
        const archival = await written({ options: { pdfa: "2b" } });
        archival(/pdfaid:part(?:>|=")2\b/, true);
        archival(/pdfaid:conformance(?:>|=")B\b/, true);
      }
    }),
    hostCase({
      id: "PDF-11",
      capability: "pdf",
      order: 1411,
      oracle: "PdfContract#aDeclaredLayoutIsPrintedFilledOrRefusedByName",
      expects: `(needs --pdf-layouts, skipped with --pdf-seal and no --pdf-signing) for ${LAYOUTS_FORM} (fixture-pdf-layouts-form.json): POST <api>/pdf with layoutId ${LAYOUT_GENERATED} and <api>/pdf/fill with ${LAYOUT_TEMPLATE} -> 200 with X-Datum-Layout naming it, and the filled file shows the answer; fill with ${LAYOUT_GENERATED} -> 400 layout.notTemplate; ${LAYOUT_BROKEN}, whose template cannot be read, and ${LAYOUT_UNMAPPED}, whose mapping has no source, on fill, on <api>/pdf and, with --pdf-signing, on <api>/pdf/sign -> 422 template, never a print of another layout`,
      async run(context) {
        assume(context.target.pdfLayouts, NEEDS_LAYOUTS);
        assumePrints(context);
        const send = (route: string, layoutId: string): Promise<Reply> =>
          post(context, route, bodyOf(envelopeFor(LAYOUTS_FORM, VERSION, { name: "Ada Lovelace" }), { layoutId }));
        for (const [route, layoutId] of [
          ["/pdf", LAYOUT_GENERATED],
          ["/pdf/fill", LAYOUT_TEMPLATE]
        ] as const) {
          const reply = await send(route, layoutId);
          expectPdf(reply, `${layoutId} to ${route}`);
          expectEqual(decoded(reply, "X-Datum-Layout"), layoutId, "X-Datum-Layout");
          if (route === "/pdf/fill") {
            check(showsText(reply.body, "Ada Lovelace"), "the filled template does not show the answer, Ada Lovelace");
          }
        }
        const generated = await send("/pdf/fill", LAYOUT_GENERATED);
        expectRefusal(generated, 400, "layout.notTemplate", "fill with a layout that is not a template");
        for (const route of ["/pdf/fill", "/pdf", ...(context.target.pdfSigning ? ["/pdf/sign"] : [])]) {
          const broken = await send(route, LAYOUT_BROKEN);
          expectRefusal(broken, 422, "template", `a template that cannot be read to ${route}`);
          const unmapped = await send(route, LAYOUT_UNMAPPED);
          expectRefusal(unmapped, 422, "template", `a template layout that cannot be used to ${route}`);
        }
      }
    }),
    hostCase({
      id: "PDF-12",
      capability: "pdf",
      order: 1412,
      oracle: "PdfContract#aHostWithNoKeyServesNoCertificateAndDoesNotSign",
      expects:
        "(skipped with --pdf-signing, or when the host holds a key or has the certificate or sign route off) GET <api>/server/certificate -> 404 certificate.notFound; POST <api>/pdf/sign: a body with no document -> 400 bad_document, CTL-02 -> 422 required, CTL-01 -> 503 server.unavailable with no Retry-After",
      async run(context) {
        assume(!context.target.pdfSigning, "the host holds a signing key (--pdf-signing)");
        const certificate = await context.http.send("GET", context.api("/server/certificate"), { jsonRoute: false });
        assume(certificate.status !== 200, "the host holds a signing key, and --pdf-signing was not given");
        // A framework's own 404 may be JSON too, but carries no Datum code.
        assume(certificate.isJson() && certificate.code() !== "", "the certificate route is off");
        expectRefusal(certificate, 404, "certificate.notFound", "the certificate of a host with no key");
        const probe = await context.http.send("POST", context.api("/pdf/sign"), {
          contentType: "text/plain",
          body: "{}",
          jsonRoute: false
        });
        assume(probe.status === 415, "the sign route is off");
        expectRefusal(await post(context, "/pdf/sign", "{}"), 400, "bad_document", "sign with no document");
        const refused = await post(context, "/pdf/sign", wrapped(envelope("CTL-02")));
        expectRefusal(refused, 422, "required", "sign with refused answers");
        const noKey = await post(context, "/pdf/sign", wrapped(envelope("CTL-01")));
        expectNoKey(noKey, "sign with no key");
      }
    }),
    hostCase({
      id: "PDF-13",
      capability: "pdf",
      order: 1413,
      oracle: "PdfContract#anRsaSignatureIsCheckedOverEachSha2Digest",
      expects:
        "POST <api>/pdf/verify with three PDFs signed with RSA (signature algorithm rsaEncryption, which names no digest) over SHA-256, SHA-384 and SHA-512 -> 200 with one signature of the field Signature1, value valid, digestMatches, certificateMatches and intact true, trust self_signed; with the first file's signature algorithm replaced by one of the same length, ecdsa-with-SHA256, which its RSA key is not for -> value invalid, valueDetail null, and 1.2.840.10045.2.1, a key type's identifier -> value unchecked with a valueDetail; neither intact, trust unknown",
      async run(context) {
        for (const { digest, text } of SIGNED_PDFS) {
          const verdict = await onlySignature(context, Buffer.from(text, "latin1"));
          check(
            verdict.field === "Signature1" && verdict.value === "valid",
            () => `verify: an RSA signature over ${digest} is not valid: ${JSON.stringify(verdict)}`
          );
          expectVerdict(verdict, {
            digestMatches: true,
            certificateMatches: true,
            intact: true,
            trust: "self_signed"
          });
        }
        const wrongKey = await onlySignature(context, signedAs(ECDSA_WITH_SHA256));
        expectVerdict(wrongKey, { value: "invalid", valueDetail: null, intact: false, trust: "unknown" });
        const keyType = await onlySignature(context, signedAs(EC_PUBLIC_KEY));
        expectVerdict(keyType, { value: "unchecked", intact: false, trust: "unknown" });
        check(
          asString(keyType.valueDetail).trim() !== "",
          () => `valueDetail does not say why the value is unchecked: ${JSON.stringify(keyType)}`
        );
      }
    }),
    hostCase({
      id: "PDF-14",
      capability: "pdf",
      order: 1414,
      oracle: "PdfContract#aPrintIsNamedAndSaysHowItWasSealed",
      expects: `POST <api>/pdf {document: CTL-01} -> 200, Content-Disposition attachment; filename="${FORM}-default.pdf"; sealed: X-Timestamped true or false as verify finds a timestamp (one that holds, with its authority), and X-Datum-Seal-Note, percent-encoded, one of ${TIMESTAMP_NOTES.join(", ")} when it is false and absent when it is true; not sealed: no X-Timestamped, and no note but seal.missing; with --pdf-signing <api>/pdf/sign -> "${FORM}-default-signed.pdf", the same headers, never timestamp.testSeal, and the certificate -> "server-certificate.pem"; with --pdf-layouts <api>/pdf/fill -> "${LAYOUTS_FORM}-${LAYOUT_TEMPLATE}-filled.pdf". With --pdf-seal and no --pdf-signing the host has no key to seal with: CTL-02 to <api>/pdf -> 422 required, and CTL-01, with --pdf-layouts a fill too -> 503 server.unavailable with no Retry-After, never a file`,
      async run(context) {
        const printed = await post(context, "/pdf", wrapped(envelope("CTL-01")));
        const document = envelopeFor(LAYOUTS_FORM, VERSION, { name: "Ada Lovelace" });
        const fill = (): Promise<Reply> => post(context, "/pdf/fill", bodyOf(document, { layoutId: LAYOUT_TEMPLATE }));
        if (printsNothing(context)) {
          const refused = await post(context, "/pdf", wrapped(envelope("CTL-02")));
          expectRefusal(refused, 422, "required", "refused answers on a host with no key to seal with");
          expectNoKey(printed, "a print to be sealed with no key");
          if (context.target.pdfLayouts) expectNoKey(await fill(), "a fill to be sealed with no key");
          return;
        }
        expectPdf(printed, "the answers");
        expectFileName(printed, `${FORM}-default.pdf`);
        await expectSealTold(context, printed);
        if (context.target.pdfSigning) {
          const certificate = await context.http.send("GET", context.api("/server/certificate"), { jsonRoute: false });
          expectStatus(certificate, 200, "the server's chain");
          expectFileName(certificate, "server-certificate.pem");
          const signed = await post(context, "/pdf/sign", wrapped(envelope("CTL-01")));
          expectPdf(signed, "sign");
          expectFileName(signed, `${FORM}-default-signed.pdf`);
          await expectSealTold(context, signed);
          check(
            decoded(signed, "X-Datum-Seal-Note") !== "timestamp.testSeal",
            () => `the server's own seal is called a test seal: ${signed.describe()}`
          );
        }
        if (context.target.pdfLayouts) {
          const filled = await fill();
          expectPdf(filled, "fill");
          expectFileName(filled, `${LAYOUTS_FORM}-${LAYOUT_TEMPLATE}-filled.pdf`);
          await expectSealTold(context, filled);
        }
      }
    }),
    hostCase({
      id: "PDF-15",
      capability: "pdf",
      order: 1415,
      oracle: "PdfContract#verifyTellsEveryMemberOfASignature",
      expects:
        "POST <api>/pdf/verify with the kit's PDF signed over SHA-256 -> 200, attachments [] and one signature whose every member has the value the file gives it: its field, subFilter and byteRange, the signer {subject, issuer, commonName, serial, notBefore, notAfter, fingerprint} and signerSource signature, details signed, changedAfter {}, laterSignaturesHold true, certificationState null, and null for what the file does not say; with the kit's PDF whose signature says all it can -> the same, with its reason, location, name, signingTime, certification formFilling (certificationState kept), commitment {type, statement} and signedDocumentId, documentId the same and documentIdSource signed, and in attachments its one embedded file, name, sha256, size and relationship Data. With an update appended to the first, coversDocument is false and laterRevisions told; with one that rewrites the second's signature dictionary, changedAfter gives the new reason and null for the location it removed, and certificationState is broken; both keep the members the signed revision gives. With the kit's timestamped PDF whose signer and timestamp authority have names that are not UTF-8 -> 200, digestMatches true, certificateMatches false, value unchecked with a valueDetail, signer and signerSource null, intact false, trust unknown, and the timestamp's verified false and trust invalid; the same of the signature when the signer's name alone is a UniversalString with halves of a surrogate pair",
      async run(context) {
        const pdf = Buffer.from(SIGNED_PDFS[0]?.text ?? "", "latin1");
        const report = await reportOn(context, pdf);
        expectSame(report.attachments, [], "attachments of a file with none");
        const detailed = Buffer.from(SIGNED_DETAILS_PDF, "latin1");
        const told = await reportOn(context, detailed);
        expectSame(told.attachments, [DETAILED_ATTACHMENT], "attachments of a file with one");
        expectEqual(told.documentId, DETAILED_VERDICT.signedDocumentId, "verify: documentId");
        expectEqual(told.documentIdSource, "signed", "verify: documentIdSource");
        for (const [whole, verdict] of [
          [report, SIGNED_VERDICT],
          [told, DETAILED_VERDICT]
        ] as const) {
          for (const [member, value] of Object.entries(verdict)) expectSame(signatureOf(whole)[member], value, member);
        }
        for (const [file, verdict, changedAfter] of [
          [updated(pdf), SIGNED_VERDICT, {}],
          [updated(detailed, REWRITTEN_SIGNATURE), DETAILED_VERDICT, { reason: "Order refused", location: null }]
        ] as const) {
          const followed = await onlySignature(context, file);
          check(isRecord(followed.laterRevisions), () => `laterRevisions tells nothing: ${JSON.stringify(followed)}`);
          for (const member of SIGNED_MEMBERS) {
            expectSame(followed[member], verdict[member], `${member} of a signature that an update follows`);
          }
          expectSame(followed.changedAfter, changedAfter, "changedAfter");
          expectVerdict(followed, {
            coversDocument: false,
            digestMatches: true,
            laterSignaturesHold: true,
            certificationState: verdict.certification === null ? null : "broken"
          });
        }
        const nameless = async (file: string): Promise<Record<string, unknown>> => {
          const verdict = await onlySignature(context, Buffer.from(file, "latin1"));
          expectVerdict(verdict, {
            digestMatches: true,
            certificateMatches: false,
            value: "unchecked",
            signer: null,
            signerSource: null,
            intact: false,
            trust: "unknown"
          });
          check(
            asString(verdict.valueDetail) !== "",
            () => `verify: valueDetail does not say why: ${JSON.stringify(verdict)}`
          );
          return verdict;
        };
        await nameless(nameThatIsNoUtf32(SIGNED_TIMESTAMPED_PDF));
        const unnamed = await nameless(namesThatAreNoText(SIGNED_TIMESTAMPED_PDF));
        for (const [member, value] of [
          ["verified", false],
          ["trust", "invalid"]
        ] as const) {
          expectEqual(path(unnamed.timestamp, member), value, `verify: ${member} of a timestamp by a name of no text`);
        }
      }
    }),
    hostCase({
      id: "PDF-16",
      capability: "pdf",
      order: 1416,
      oracle: "PdfContract#aLayoutThatAsksForASignatureIsToldOrRefusedOnAHostWithNoKey",
      expects: `(needs --pdf-layouts; skipped with --pdf-signing or --pdf-seal, or when the host holds a key) for ${LAYOUTS_FORM}, POST <api>/pdf with layoutId ${LAYOUT_SIGNATURE}, whose layout asks for a signature -> 200 with no X-Signed-By and X-Datum-Seal-Note seal.missing; with ${LAYOUT_SIGNATURE_REQUIRED}, whose layout requires one -> 503 server.unavailable with no Retry-After; with no layoutId, the answer that chooses ${LAYOUT_GENERATED} -> 200 with X-Datum-Layout naming it, and one that leaves the form's default, ${LAYOUT_SIGNATURE_REQUIRED} -> the same 503; for ${CHOSEN_LAYOUTS_FORM} the answer that chooses its ${LAYOUT_SIGNATURE_REQUIRED} -> the same 503`,
      async run(context) {
        assume(context.target.pdfLayouts, NEEDS_LAYOUTS);
        assume(!context.target.pdfSigning && !context.target.pdfSeal, "the host holds a signing key or seals its PDFs");
        const certificate = await context.http.send("GET", context.api("/server/certificate"), { jsonRoute: false });
        assume(certificate.status !== 200, "the host holds a signing key, and --pdf-signing was not given");
        const send = (more: Record<string, JsonValue>, name = "Ada Lovelace"): Promise<Reply> =>
          post(context, "/pdf", bodyOf(envelopeFor(LAYOUTS_FORM, VERSION, { name }), more));
        const unsigned = await send({ layoutId: LAYOUT_SIGNATURE });
        expectPdf(unsigned, "a layout that asks for a signature");
        expectEqual(unsigned.header("X-Signed-By"), undefined, "X-Signed-By of a host with no key");
        expectEqual(decoded(unsigned, "X-Datum-Seal-Note"), "seal.missing", "X-Datum-Seal-Note");
        const required = await send({ layoutId: LAYOUT_SIGNATURE_REQUIRED });
        expectNoKey(required, "a layout that requires a signature");
        const chosen = await send({});
        expectPdf(chosen, "the layout the answer chose");
        expectEqual(decoded(chosen, "X-Datum-Layout"), LAYOUT_GENERATED, "X-Datum-Layout");
        const byDefault = await send({}, "Grace Hopper");
        expectNoKey(byDefault, "a default layout that requires a signature");
        const byAnswer = await post(context, "/pdf", wrapped(chosenBy("Grace Hopper")));
        expectNoKey(byAnswer, "a layout the answer chose that requires a signature");
      }
    }),
    hostCase({
      id: "PDF-17",
      capability: "pdf",
      order: 1417,
      oracle: "PdfContract#aLayoutThatAsksForASignatureIsSealedOnAHostWithAKey",
      expects: `(needs --pdf-signing and --pdf-layouts) for ${CHOSEN_LAYOUTS_FORM} (fixture-pdf-chosen-layouts-form.json), whose default layout asks for no signature, POST <api>/pdf with no layoutId, the answers that choose ${LAYOUT_SIGNATURE_REQUIRED}, whose layout requires one, ${LAYOUT_SIGNATURE_OWN}, whose layout has settings of its own, ${LAYOUT_SIGNATURE_LOOSE}, whose layout says false to a certification and to a timestamp, and ${LAYOUT_SIGNATURE_ROOT}, whose settings are on the configuration of its root, and with layoutId ${LAYOUT_SIGNATURE_OWN} -> 200 with X-Datum-Layout naming the layout, X-Signed-By a test certificate and X-Datum-Seal-Note timestamp.testSeal, and verify finds one signature, valid and intact, trust self_signed, its reason "${TEST_REASON}"; the same to <api>/pdf/sign -> 200, sealed with the server's own key, trust site; the signatures of ${LAYOUT_SIGNATURE_OWN} and ${LAYOUT_SIGNATURE_ROOT} have the layout's location and commitment on both routes, and on sign its reason. A layout never loosens the host's seal: on each route the certification of each of the two is the stricter of its own and the one ${LAYOUT_SIGNATURE_REQUIRED}, which names none, was given, that of ${LAYOUT_SIGNATURE_LOOSE} is the one ${LAYOUT_SIGNATURE_REQUIRED} was given, and so is its X-Timestamped`,
      async run(context) {
        assume(context.target.pdfSigning, NEEDS_KEY);
        assume(context.target.pdfLayouts, NEEDS_LAYOUTS);
        const blocks = new Map<string, typeof OWN_SIGNATURE | typeof ROOT_SIGNATURE>([
          [LAYOUT_SIGNATURE_OWN, OWN_SIGNATURE],
          [LAYOUT_SIGNATURE_ROOT, ROOT_SIGNATURE]
        ]);
        // What the host asks for on each route: the signature of the layout that leaves both to it, printed first.
        const hosts = new Map<string, { certification: unknown; timestamped: string | undefined }>();
        for (const [name, layoutId, layout] of [
          ["Grace Hopper", null, LAYOUT_SIGNATURE_REQUIRED],
          ["Alan Turing", null, LAYOUT_SIGNATURE_OWN],
          ["Ada Lovelace", LAYOUT_SIGNATURE_OWN, LAYOUT_SIGNATURE_OWN],
          ["Katherine Johnson", null, LAYOUT_SIGNATURE_LOOSE],
          ["Dorothy Vaughan", null, LAYOUT_SIGNATURE_ROOT]
        ] as const) {
          for (const route of ["/pdf", "/pdf/sign"]) {
            const what = `${layout} to ${route}, ${layoutId === null ? "chosen by the answer" : "asked for"}`;
            const reply = await post(context, route, bodyOf(chosenBy(name), { layoutId }));
            expectPdf(reply, what);
            expectEqual(decoded(reply, "X-Datum-Layout"), layout, `X-Datum-Layout of ${what}`);
            const test = route === "/pdf";
            const signedBy = decoded(reply, "X-Signed-By") ?? "";
            check(
              signedBy !== "" && signedBy.startsWith("Datum test seal") === test,
              () => `${what} is not sealed with the ${test ? "test certificate" : "server's key"}: ${reply.describe()}`
            );
            if (test) expectEqual(decoded(reply, "X-Datum-Seal-Note"), "timestamp.testSeal", "X-Datum-Seal-Note");
            const verdict = await onlySignature(context, reply.body);
            expectVerdict(verdict, { value: "valid", intact: true, trust: test ? "self_signed" : "site" });
            if (test) expectEqual(verdict.reason, TEST_REASON, `verify: reason of ${what}`);
            const timestamped = reply.header("X-Timestamped");
            const host = hosts.get(route) ?? { certification: verdict.certification, timestamped };
            hosts.set(route, host);
            const own = blocks.get(layout);
            expectEqual(
              verdict.certification,
              own ? stricter(host.certification, own.certify) : host.certification,
              `certification of ${what}`
            );
            if (layout === LAYOUT_SIGNATURE_LOOSE)
              expectEqual(timestamped, host.timestamped, `X-Timestamped of ${what}`);
            if (!own) continue;
            expectVerdict(verdict, { location: own.location });
            expectSame(verdict.commitment, own.commitment, "commitment");
            if (!test) expectEqual(verdict.reason, own.reason, `verify: reason of ${what}`);
          }
        }
      }
    }),
    hostCase({
      id: "PDF-18",
      capability: "pdf",
      order: 1418,
      oracle: "PdfContract#aSignatureSomethingFollowsIsIntactOnlyWhenItsCertificationPermitsIt",
      expects:
        "POST <api>/pdf/verify with the kit's PDF whose signature says all it can and lets forms be filled in, signed again in an update after it -> 200 with two signatures, both valid, intact and self_signed; the first one's coversDocument false, laterRevisions.permitted true, relying on the second, laterSignaturesHold true and certificationState allowed; documentIdSource signed; the same with the second signature's value changed -> the second invalid, and neither intact, trust unknown, the first one's value still valid, laterSignaturesHold false and certificationState broken, documentIdSource current; with an update its certification does not permit, and with one after a signature that certifies nothing -> value valid, intact false, trust unknown, and documentIdSource current for the first; with a comment added after it, which changes no object -> the first signature's certificationState allowed, intact true, trust self_signed; the same comment after the kit's PDF whose signature certifies it for noChanges -> value valid, certificationState broken, intact false, trust unknown, documentIdSource not signed",
      async run(context) {
        const signaturesOf = (report: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>>[] => {
          const listed = Array.isArray(report.signatures) ? (report.signatures as unknown[]).filter(isRecord) : [];
          const found = ["Office", "Clerk"].map((field) => listed.find((signature) => signature.field === field));
          check(
            listed.length === 2 && found.every((signature) => signature !== undefined),
            () => `verify: expected the signatures Office and Clerk in ${JSON.stringify(report)}`
          );
          return found as Readonly<Record<string, unknown>>[];
        };
        const twice = await reportOn(
          context,
          Buffer.from(SIGNED_DETAILS_PDF + SIGNED_DETAILS_COUNTERSIGNATURE, "latin1")
        );
        const [office = {}, clerk = {}] = signaturesOf(twice);
        expectVerdict(office, {
          value: "valid",
          coversDocument: false,
          intact: true,
          trust: "self_signed",
          laterSignaturesHold: true,
          certificationState: "allowed"
        });
        expectEqual(
          path(office.laterRevisions, "permitted"),
          true,
          "permitted, for a signature forms may be filled after"
        );
        expectSame(
          path(office.laterRevisions, "reliedOnSignatures"),
          [{ field: "Clerk", byteRange: clerk.byteRange }],
          "reliedOnSignatures"
        );
        expectVerdict(clerk, { value: "valid", coversDocument: true, intact: true, trust: "self_signed" });
        expectEqual(twice.documentIdSource, "signed", "verify: documentIdSource of a file signed twice");

        const wrong = await reportOn(
          context,
          Buffer.from(SIGNED_DETAILS_PDF + lastDigitChanged(SIGNED_DETAILS_COUNTERSIGNATURE), "latin1")
        );
        const [first = {}, second = {}] = signaturesOf(wrong);
        expectVerdict(second, { value: "invalid", intact: false, trust: "unknown" });
        expectVerdict(first, {
          value: "valid",
          intact: false,
          trust: "unknown",
          laterSignaturesHold: false,
          certificationState: "broken"
        });
        expectEqual(wrong.documentIdSource, "current", "verify: documentIdSource with no signature intact");

        const rewritten = await reportOn(
          context,
          updated(Buffer.from(SIGNED_DETAILS_PDF, "latin1"), REWRITTEN_SIGNATURE)
        );
        const plain = await reportOn(context, updated(Buffer.from(SIGNED_PDFS[0]?.text ?? "", "latin1")));
        for (const report of [rewritten, plain]) {
          expectVerdict(signatureOf(report), { value: "valid", intact: false, trust: "unknown" });
        }
        expectEqual(
          rewritten.documentIdSource,
          "current",
          "verify: documentIdSource of a file changed after it was signed"
        );

        const allowed = await onlySignature(context, Buffer.from(SIGNED_DETAILS_PDF + COMMENT, "latin1"));
        expectVerdict(allowed, {
          value: "valid",
          coversDocument: false,
          certificationState: "allowed",
          intact: true,
          trust: "self_signed"
        });
        const locked = await reportOn(context, Buffer.from(SIGNED_NO_CHANGES_PDF + COMMENT, "latin1"));
        expectVerdict(signatureOf(locked), {
          value: "valid",
          coversDocument: false,
          certification: "noChanges",
          certificationState: "broken",
          intact: false,
          trust: "unknown"
        });
        check(
          locked.documentIdSource !== "signed",
          () => `verify: documentIdSource is signed with no signature intact: ${JSON.stringify(locked)}`
        );
      }
    }),
    hostCase({
      id: "PDF-19",
      capability: "pdf",
      order: 1419,
      oracle: "PdfContract#aTimestampThatDoesNotHoldIsNotCountedAndIsAWarning",
      expects:
        "POST <api>/pdf/verify with the kit's PDF whose signature carries a timestamp -> 200, value valid, intact true, the timestamp's verified true and problem null, and no entry of warnings names the signature's field; with the last digit of the token's own signature value changed -> value still valid and intact true, the timestamp's coversSignature true, verified false, trust invalid and problem signature, and an entry of warnings names the field; with the token's own signature algorithm an unknown one and its signature value as it was -> the same",
      async run(context) {
        const verdictWith = async (text: string, holds: boolean): Promise<void> => {
          const report = await reportOn(context, Buffer.from(text, "latin1"));
          const verdict = signatureOf(report);
          expectVerdict(verdict, { field: "Signature1", value: "valid", intact: true, trust: "self_signed" });
          const said = JSON.stringify(verdict.timestamp);
          for (const [member, value] of [
            ["coversSignature", true],
            ["verified", holds],
            ["trust", holds ? "unknown" : "invalid"],
            ["problem", holds ? null : "signature"]
          ] as const) {
            expectEqual(path(verdict.timestamp, member), value, `verify: ${member} of the timestamp ${said}`);
          }
          const warnings = Array.isArray(report.warnings) ? (report.warnings as unknown[]).map(asString) : [];
          check(
            warnings.some((warning) => warning.includes("Signature1")) !== holds,
            () =>
              `verify: the warnings ${holds ? "name a signature whose timestamp holds" : "do not name the signature whose timestamp is not counted"}: ${JSON.stringify(warnings)}`
          );
        };
        await verdictWith(SIGNED_TIMESTAMPED_PDF, true);
        await verdictWith(lastDigitChanged(SIGNED_TIMESTAMPED_PDF), false);
        await verdictWith(tokenOfAnUnknownAlgorithm(SIGNED_TIMESTAMPED_PDF), false);
      }
    })
  ]
};
