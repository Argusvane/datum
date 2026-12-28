/**
 * What a host under test serves and how it was configured (the Java kit's Capability enum). Each
 * capability runs as its own group in this fixed order (HostTck's RUNS map): the flood capability
 * spends the address's request budget, so it is last whatever order `--capabilities` names them in.
 */
export const CAPABILITY_ORDER = [
  "submissions",
  "submissions-test",
  "inspect",
  "conventions",
  "forms",
  "data-sources",
  "assets",
  "builder",
  "builder-read-only",
  "pdf",
  "tsa",
  "passkeys",
  "hardening",
  "runtime-down",
  "problem-details",
  "host-context",
  "flood"
] as const;

export type Capability = (typeof CAPABILITY_ORDER)[number];

/** One line per capability: what it holds the host to and the switches the host needs for it. */
export const CAPABILITY_NOTES: Readonly<Record<Capability, { holds: string; needs: string }>> = {
  submissions: {
    holds:
      "story one over the fixture form: the golden control documents, the journey check, the refusals before the kernel (409, 415, 413, 400, 404), on a check as on a delivery, a signed document no passkey made refused (503 signing.not_set_up where the host verifies no passkeys, 422 signature.invalid after the answers are judged where it does), every delivery a new record (the same document twice is two receipts), a bare document and any other member beside the document refused (400)",
    needs:
      "the fixture form installed (datum-host-check fixtures); at least 20 submissions a minute from one address. It writes records: run it against a test deployment"
  },
  "submissions-test": {
    holds:
      "POST /submissions/test reports the golden values in one flat report, refused before any run as a delivery is; a bare document and any member beside the document refused (400)",
    needs:
      "the dry-run route switched on (Spring Boot: datum.web.api.endpoints.test=true); --person-header for someone who may use it, where the host keeps it for some people"
  },
  inspect: {
    holds:
      "POST /inspect asks the sandbox program about a posted definition or a form the host serves: each documented op, the program's own refusal relayed in the 200, anything but op and one of definition or form refused (400), 404, 413, 415 and 422 definition.tooDeep",
    needs:
      "the fixture form installed and the inspect route switched on (Spring Boot: datum.web.api.endpoints.inspect=true; FastAPI: DATUM_WEB__API__ENDPOINTS__INSPECT=true). It is an author's route: a test deployment only, unless it is restricted, with --person-header for someone who may ask"
  },
  conventions: {
    holds:
      "the reading rules of every JSON write route the other named capabilities bring (submissions, submissions-test, inspect, pdf, builder): only application/json in UTF-8 (415), strict JSON that is never echoed and an object (400 bad_document), the body limit with a Content-Length and chunked (413), judged after the type and before the parse; the author's copy is no-store",
    needs:
      "at least one of those capabilities in the same run, and the default body limit of 1 MiB; --person-header for someone who may use the routes, where the host asks for a sign-in; with builder also --build-form and an author's headers"
  },
  forms: {
    holds:
      "the public copy of the fixture form under its key and the catalog key id@version, its ETag (the SHA-256 of the canonical JSON) and the 304, 404 form.notFound, 400 bad_request naming a parameter that is not valid; its translations as {catalog} with their own ETag; no CORS header of the host's own; a route that is off is the framework's 404 or 405",
    needs: "the fixture form installed"
  },
  "data-sources": {
    holds:
      "a data source's items; the locale (Accept-Language, or ?locale before it), the form and every other parameter reach the provider; 404 data_source.notFound; 503 data_source.unavailable without a word of the cause",
    needs:
      "the data source route switched on, and a TEST deployment that wires a TEST-ONLY provider for datum-tck-echo (one item each for locale, form and q: the name as the value, what the request said as the label) and datum-tck-fails (an error whose text holds ZZSOURCEZZ)"
  },
  assets: {
    holds:
      "host.json with the bases, the CSRF names and the bindings, the immutable bundles under the build id with their SHA-256 as the ETag and the 304, the glue, the builder's files following the builder switch, no path out of the assets",
    needs: "--builder-enabled when the host serves the builder"
  },
  builder: {
    holds: "only someone who may build saves, If-Match and 409, the kernel's 422s, id rules, 409 form.exists",
    needs:
      "--build-form <key> and --person-header / --other-person-header for an author and a viewer (--csrf when the host checks a cookie token)"
  },
  "builder-read-only": {
    holds:
      "over a form repository that cannot save: the builder's reads answer as ever; every create and save is 501 forms.readOnly and stores nothing; 404, 415, 413, 409 and 400 are refused before it, and what would be 422, 409 form.exists or a language-changes 400 is not reached; a translations write is stored, since the catalogue has a store of its own",
    needs:
      "a TEST deployment whose form repository cannot save, with the builder and the definition route on; --build-form <key> and --person-header for someone who may build (--csrf when the host checks a cookie token)"
  },
  pdf: {
    holds:
      "posted answers print, refused answers do not, sign seals with the server's own key and render with a test certificate, the server's chain, every member of the verify report, the body {document, layoutId, locale, options} and nothing else, the refusals (400, 404, 409, 413, 415, 422, and 503 with no key), a form's own layouts; two routes on one host get each route's catalog PDF theme (X-Datum-Pdf-Theme, and drawn into the PDF)",
    needs:
      "the fixture form installed; --pdf-signing when the host holds a signing key (else the seal cases are skipped); --pdf-bindings when the host routes the fixture form's copy (datum-security-suite-b) to a binding whose PDF theme is the kit's datum-host-check-pdf (fixture-pdf-theme.json) and the fixture form to another (else PDF-06 is skipped); --pdf-layouts when fixture-pdf-layouts-form.json and fixture-pdf-chosen-layouts-form.json are installed too (else PDF-11, PDF-16 and PDF-17 are skipped); --pdf-seal when the host seals its PDFs (datum.pdf.seal.enabled), so that a host with no key has to refuse every print (PDF-14)"
  },
  tsa: {
    holds:
      "a granted RFC 3161 token over the digest and nonce under the server's policy, a rejection that names what was wrong, 403 for any cookie then 415 then 413 in plain text, the certificates in PEM and DER; an open server reads no key; a server for clients answers 401 without one, and 429 to everything after too many wrong ones",
    needs:
      "the timestamp server switched on (--tsa-path when it is not /tsa); --tsa-client-key when it is for clients only (datum.tsa.access=clients). That run ends with the kit's address locked out until datum.tsa.flood.window ends"
  },
  passkeys: {
    holds:
      "the signing block, who may ask for a challenge, the challenge's shape, the register refusals in order, a person's list, 404 for another person's passkey, and what a form asks of the signature on a delivery: one, over the form's scope and statement, by a passkey the host knows; then, with a software passkey of the kit's own, a registration, the check route, and submissions signed, changed, replayed and signed without user verification; a revoked passkey, one made at another form, a challenge that has expired, and the limits of the throttled routes",
    needs:
      "--signing-form <key> and --person-header / --other-person-header for two signed-in people (--csrf when the host checks a cookie token); PKY-09 and PKY-14 to PKY-24 need datum-security-suite-b (fixture-form-b.json) as the signing form and the submissions and validate routes on, else they are skipped; --webauthn-origin when the host's is not the endpoint's; --passkey-owners and --signing-window for what Spring Boot checks beside; --revoke-path for a revoked passkey (PKY-23) and --other-signing-form for one made at another form (PKY-24); challenges that hold at most 30 seconds for their expiry (PKY-25; Spring Boot: datum.webauthn.challenge-ttl=10s); --passkey-flood, on a boot of its own, for the limits (PKY-26, PKY-27; Spring Boot: datum.web.throttle.limit=20, datum.web.throttle.address-limit=100)"
  },
  hardening: {
    holds:
      "with the kit's hostile rule module registered for the fixture form: a looping validator is cut, memory without bound and a 40 MiB answer are refused, a rule that imports the engine's own module to write a forged outcome refuses the run, which fails on the import nobody handles or at the answer frame (a host on the page's sandbox does neither and does not pass HRD-04, though nothing is forged there); a run that gave no verdict is a 503 with its code (wasm.execution_error, outcome_too_large) and no Retry-After, on a delivery and on a journey check, never a 422 or a 200; only validator.failed is a 422; a rule's warning is a check's note, never on a receipt or a refusal",
    needs:
      "a TEST deployment that registers hardening-rules.js (datum-host-check fixtures) for the fixture form; with submissions-test, --person-header for someone who may use the dry run, where the host keeps it for some people"
  },
  "runtime-down": {
    holds:
      "a runtime that could not prove its program answers 503 to every submission, to a journey check (no accepted member) and, when they are on, to the PDF routes",
    needs:
      "a TEST deployment started with the stale program (stale-program.js) as its sandbox program and fail-fast off"
  },
  "problem-details": {
    holds:
      "a refusal as application/problem+json with the same errors list and the code's sentence as its detail, and no correlationId but on a 500",
    needs:
      "a TEST deployment with problem details on and the definition and submissions routes on (Spring Boot: datum.web.api.problem-details=true; FastAPI: DATUM_WEB__API__PROBLEM_DETAILS=true)"
  },
  "host-context": {
    holds:
      "the host judges host. rules with a context it works out itself, never one the client writes: with X-Datum-Test-Role: admin the check (journey and page scope) and the delivery refuse a missing admin_note; user accepts; no header (no context) accepts and the dry run lists admin_note in visibilitySkipped; a document that forges the context is read as the user's and stores no forged answer",
    needs:
      "a TEST deployment that serves fixture-host-context-form.json (datum-host-check fixtures; form datum-host-context), has the dry-run route on, and wires a TEST-ONLY host context provider answering {role: <X-Datum-Test-Role>} for that form only. Never wire it where real submissions are taken. --person-header for someone who may use the submissions, validate and dry-run routes, where the host asks for a sign-in; the provider gives that person no role of their own"
  },
  flood: {
    holds:
      "429 flood with Retry-After in whole seconds, from the per-form limit and from the address limit (one count over every route it covers, which counts a body before it is read, on the PDF routes too, and never one of the wrong Content-Type or a GET); always last because it spends the request budget",
    needs:
      "a low per-form limit (the kit posts at most 120 times) and an address limit above a whole kit run's other traffic, above 120 and below 400 (Spring Boot: datum.web.throttle.limit=30, datum.web.throttle.address-limit=300; FastAPI: DATUM_WEB__THROTTLE__LIMIT=30, DATUM_WEB__THROTTLE__ADDRESS_LIMIT=300); --person-header for someone who may ask the inspect route and the dry run, where the host keeps those for some people"
  }
};

export class UnknownCapability extends Error {
  constructor(public readonly key: string) {
    super(`"${key}" is not a capability (${CAPABILITY_ORDER.join(", ")})`);
    this.name = "UnknownCapability";
  }
}

/** The capability named `key`, in either spelling (`submissions-test` or `SUBMISSIONS_TEST`), as Capability.of reads it. */
export function capabilityOf(key: string): Capability {
  const normalized = key.trim().toLowerCase().replace(/_/g, "-");
  const found = CAPABILITY_ORDER.find((capability) => capability === normalized);
  if (found === undefined) throw new UnknownCapability(key.trim());
  return found;
}

/** A comma-separated list as a set in the fixed order (blank entries ignored, as HostTck does). */
export function capabilitiesOf(list: string): Capability[] {
  const named = new Set<Capability>();
  for (const key of list.split(",")) {
    if (key.trim() !== "") named.add(capabilityOf(key));
  }
  return CAPABILITY_ORDER.filter((capability) => named.has(capability));
}
