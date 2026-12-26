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
  FORM,
  FORM_B,
  LAYOUTS_FORM,
  LAYOUT_BROKEN,
  LAYOUT_GENERATED,
  LAYOUT_TEMPLATE,
  LAYOUT_UNMAPPED,
  PDF_THEME_ID,
  PDF_THEME_TEXT,
  SIGNED_PDFS,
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
 * PdfContract, @Order 1401-1414): posted answers print, refused answers do not, sign seals with the
 * server's own key and its chain is public, posted answers are sealed with a test certificate, never the
 * server's key, verify reports every member, checks an RSA signature over each SHA-2 digest and vouches for no
 * signer of a file that was changed, the reply's headers name the file and say how it was sealed, the
 * body is {document, layoutId, locale, options} and nothing else, and every refusal has its status and
 * code. The signing cases are assumptions on --pdf-signing and the layouts case on --pdf-layouts:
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
  for (const list of ["signatures", "warnings"]) {
    check(Array.isArray(report[list]), () => `verify: ${list} is not a list in ${reply.describe()}`);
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
  "value",
  "digestMatches",
  "certificateMatches",
  "coversDocument",
  "intact",
  "trust",
  "signingTime",
  "trustedAt",
  "certification",
  "timestamp",
  "laterRevisions",
  "certificationState"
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

/** The PDF with an update appended after its last byte: one new object, and a trailer that no longer names `/Info`. */
function updated(pdf: Uint8Array): Uint8Array {
  const text = Buffer.from(pdf).toString("latin1");
  const last = (pattern: RegExp, what: string): string => {
    const found = [...text.matchAll(pattern)].at(-1)?.[1];
    if (found === undefined) throw new CaseFailure(`the PDF names no ${what} to append an update after`);
    return found;
  };
  const size = Number(last(/\/Size (\d+)/g, "/Size"));
  const root = last(/\/Root (\d+ \d+ R)/g, "/Root");
  const previous = last(/startxref\s+(\d+)/g, "startxref");
  const object = `${size} 0 obj\nnull\nendobj\n`;
  const at = pdf.length + 1;
  const table = `xref\n${size} 1\n${String(at).padStart(10, "0")} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${size + 1} /Root ${root} /Prev ${previous} >>\nstartxref\n${at + object.length}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(`\n${object}${table}${trailer}`, "latin1")]);
}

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

/** `X-Timestamped` says whether the file's signature carries a timestamp, and is there only when the file is signed. */
async function expectTimestamped(context: CaseContext, reply: Reply): Promise<void> {
  if (reply.header("X-Signed-By") === undefined) {
    expectEqual(reply.header("X-Timestamped"), undefined, "X-Timestamped of a file that is not signed");
    return;
  }
  const { timestamp } = await onlySignature(context, reply.body);
  expectEqual(reply.header("X-Timestamped"), String(timestamp !== null), "X-Timestamped");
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
        "POST <api>/pdf {document: CTL-01} -> 200 application/pdf starting %PDF-, Cache-Control no-store, X-Page-Count >= 1, X-Datum-Layout default (the form declares no layout); POST <api>/pdf/verify with those bytes (application/pdf) -> 200 JSON, no-store, with their sha256 and bytes, the lists signatures and warnings, documentId and documentIdSource, and trustPolicy {name, revocationChecking, validationTime}; documentId is 32 hexadecimal digits, documentIdSource current, or signed when the host sealed the file",
      async run(context) {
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
        "POST {document: CTL-02} to <api>/pdf, to <api>/pdf/fill with an unknown layoutId (the answers are judged first) and, with --pdf-signing, to <api>/pdf/sign -> 422 required; and on <api>/pdf the wrapper {format, payload: CTL-01, signatures}, one entry in its list and none, and CTL-01 carrying a signatures list of one entry, none of them made by a passkey -> on a host with no passkey verification 503 signing.not_set_up each, on one that has it (--capabilities names passkeys) 422 with a signature code",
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
        "(needs --pdf-signing) POST <api>/pdf {document: CTL-01} -> 200, X-Signed-By starts 'Datum test seal' (percent-encoded, the common name alone) and X-Signature-Field; POST <api>/pdf/verify -> 200 with exactly one signature of that field, every member present: valid, digestMatches, certificateMatches, coversDocument and intact true, trust self_signed, signingTime ISO 8601, trustedAt and laterRevisions null, certificationState kept; documentId is 32 hexadecimal digits and documentIdSource signed",
      async run(context) {
        assume(context.target.pdfSigning, NEEDS_KEY);
        const reply = await post(context, "/pdf", wrapped(envelope("CTL-01")));
        expectPdf(reply, "the answers");
        // The answers were posted, not submitted: the server's key does not vouch for them.
        expectMatches(decoded(reply, "X-Signed-By") ?? "", /Datum test seal.*/, "X-Signed-By, a common name");
        const field = decoded(reply, "X-Signature-Field") ?? "";
        check(field.trim() !== "", () => `X-Signature-Field is blank on ${reply.describe()}`);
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
          certificationState: "kept"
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
        "(needs --pdf-signing) POST <api>/pdf {document: CTL-01} -> 200, then POST <api>/pdf/verify three times: with one bit of the header changed -> digestMatches false, intact false, trust unknown; with a comment added after the signature -> coversDocument false, laterRevisions {revisions, changes, permitted, reliedOnSignatures}, certificationState allowed, broken or changed; with an update appended that drops /Info from the trailer -> coversDocument false, laterRevisions with revisions 1, at least one change with ref, kind and detail as text, permitted false, certificationState broken",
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

        const added = Uint8Array.from([...reply.body, ...new TextEncoder().encode("\n% added after the signature\n")]);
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
        check(
          ["allowed", "broken", "changed"].includes(asString(followed.certificationState)),
          () => `certificationState is ${String(followed.certificationState)} though something follows the signature`
        );

        const revised = await onlySignature(context, updated(reply.body));
        expectVerdict(revised, { coversDocument: false, certificationState: "broken" });
        const update = revised.laterRevisions;
        expectEqual(path(update, "revisions"), 1, "revisions after one update");
        expectEqual(path(update, "permitted"), false, "permitted, for an update the seal does not allow");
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
        "POST <api>/pdf {document: CTL-01, layoutId: default, locale: fr-CA, options: {fonts: standard, compact: true, tagged: true, pdfa: false}} and with every member but document null -> 200 with X-Datum-Layout default. What the file says of itself: locale fr-CA -> /Lang (fr-CA); options {tagged: true, pdfa: false} -> /MarkInfo and no PDF/A level; {tagged: false} -> no /MarkInfo; {pdfa: 2b} -> pdfaid part 2 and conformance B",
      async run(context) {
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
      expects: `(needs --pdf-layouts) for ${LAYOUTS_FORM} (fixture-pdf-layouts-form.json): POST <api>/pdf with layoutId ${LAYOUT_GENERATED} and <api>/pdf/fill with ${LAYOUT_TEMPLATE} -> 200 with X-Datum-Layout naming it, and the filled file shows the answer; fill with ${LAYOUT_GENERATED} -> 400 layout.notTemplate; fill with ${LAYOUT_BROKEN}, whose template cannot be read, and with ${LAYOUT_UNMAPPED}, whose mapping has no source -> 422 template, never a print of another layout`,
      async run(context) {
        assume(context.target.pdfLayouts, `the host has no fixture form ${LAYOUTS_FORM} (--pdf-layouts)`);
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
        const broken = await send("/pdf/fill", LAYOUT_BROKEN);
        expectRefusal(broken, 422, "template", "a template that cannot be read");
        const unmapped = await send("/pdf/fill", LAYOUT_UNMAPPED);
        expectRefusal(unmapped, 422, "template", "a template layout that cannot be used");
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
        expectRefusal(noKey, 503, "server.unavailable", "sign with no key");
        expectEqual(noKey.header("Retry-After"), undefined, "Retry-After when there is no key");
      }
    }),
    hostCase({
      id: "PDF-13",
      capability: "pdf",
      order: 1413,
      oracle: "PdfContract#anRsaSignatureIsCheckedOverEachSha2Digest",
      expects:
        "POST <api>/pdf/verify with three PDFs signed with RSA (signature algorithm rsaEncryption, which names no digest) over SHA-256, SHA-384 and SHA-512 -> 200 with one signature of the field Signature1, value valid; the SHA-256 one is intact, trust self_signed",
      async run(context) {
        for (const { digest, text } of SIGNED_PDFS) {
          const verdict = await onlySignature(context, Buffer.from(text, "latin1"));
          check(
            verdict.field === "Signature1" && verdict.value === "valid",
            () => `verify: an RSA signature over ${digest} is not valid: ${JSON.stringify(verdict)}`
          );
          if (digest === "SHA-256") expectVerdict(verdict, { intact: true, trust: "self_signed" });
        }
      }
    }),
    hostCase({
      id: "PDF-14",
      capability: "pdf",
      order: 1414,
      oracle: "PdfContract#aPrintIsNamedAndSaysHowItWasSealed",
      expects: `POST <api>/pdf {document: CTL-01} -> 200, Content-Disposition attachment; filename="${FORM}-default.pdf"; sealed: X-Timestamped true or false as verify finds a timestamp; not sealed: no X-Timestamped; X-Datum-Seal-Note, percent-encoded text, only from a host whose <api>/server/certificate is 404 certificate.notFound, and always when such a host sealed the file or --pdf-seal is given; with --pdf-signing <api>/pdf/sign -> "${FORM}-default-signed.pdf", X-Timestamped the same way, no X-Datum-Seal-Note, and the certificate -> "server-certificate.pem"; with --pdf-layouts <api>/pdf/fill -> "${LAYOUTS_FORM}-${LAYOUT_TEMPLATE}-filled.pdf"`,
      async run(context) {
        const certificate = await context.http.send("GET", context.api("/server/certificate"), { jsonRoute: false });
        const printed = await post(context, "/pdf", wrapped(envelope("CTL-01")));
        expectPdf(printed, "the answers");
        expectFileName(printed, `${FORM}-default.pdf`);
        await expectTimestamped(context, printed);
        const note = decoded(printed, "X-Datum-Seal-Note");
        check(note === undefined || note.trim() !== "", () => `X-Datum-Seal-Note is blank on ${printed.describe()}`);
        if (certificate.status === 200) {
          expectEqual(note, undefined, "X-Datum-Seal-Note of a host that has a key");
        } else if (certificate.isJson() && certificate.code() === "certificate.notFound") {
          check(
            note !== undefined || printed.header("X-Signed-By") === undefined,
            () => `a host with no key sealed a PDF and does not say why: ${printed.describe()}`
          );
          check(
            note !== undefined || !context.target.pdfSeal,
            () => `a host that seals its PDFs and has no key does not say so: ${printed.describe()}`
          );
        }
        if (context.target.pdfSigning) {
          expectStatus(certificate, 200, "the server's chain");
          expectFileName(certificate, "server-certificate.pem");
          const signed = await post(context, "/pdf/sign", wrapped(envelope("CTL-01")));
          expectPdf(signed, "sign");
          expectFileName(signed, `${FORM}-default-signed.pdf`);
          await expectTimestamped(context, signed);
          expectEqual(signed.header("X-Datum-Seal-Note"), undefined, "X-Datum-Seal-Note of the server's own seal");
        }
        if (context.target.pdfLayouts) {
          const document = envelopeFor(LAYOUTS_FORM, VERSION, { name: "Ada Lovelace" });
          const filled = await post(context, "/pdf/fill", bodyOf(document, { layoutId: LAYOUT_TEMPLATE }));
          expectPdf(filled, "fill");
          expectFileName(filled, `${LAYOUTS_FORM}-${LAYOUT_TEMPLATE}-filled.pdf`);
          await expectTimestamped(context, filled);
        }
      }
    })
  ]
};
