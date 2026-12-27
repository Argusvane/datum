# @argusvane/datum-submissions

A submissions server for Datum forms as a platform-neutral service (ADR 0064): a catalog of
form definitions, an endpoint that validates and keeps what a form sends, server-rendered and
signed PDFs that carry their record, statistics, itemised signature verdicts, and the way back
from a PDF to its record. Storage, validation, PDF rendering and keys are seams a host binds —
a page in the browser (IndexedDB and WebCrypto) or a Node server.

This is a whole example. The package is in this repository and is consumed as source, so run it as a test from this
folder: save it as `tests/quick-start.test.ts` (after `npm run setup -- engine packages/quickjs-wasm-host packages/pdf-kernel
packages/submissions` from the repository root) and run `npx vitest run tests/quick-start.test.ts`.

```ts
import { expect, it } from "vitest";
import { InMemorySubmissionStore, createSubmissionService } from "@argusvane/datum-submissions";
import { createQuickJsValidator } from "@argusvane/datum-submissions/node";

const definition = {
  id: "visit-request", version: "1.0.0", schemaVersion: "1",
  root: { id: "root", type: "form", configuration: {}, children: { content: [
    { id: "fullName", type: "text", configuration: { label: "Full name", required: true } }
  ] } }
};

// What the page sends: the form and version it was drawn from, and the answers.
const envelope = (values: Record<string, unknown>) => ({
  versionContext: { form: { id: "visit-request", version: "1.0.0" }, client: { runtimeVersion: "1.0.0", rendererVersion: "1.0.0", schemaVersion: "1" } },
  submission: { locale: "en", values }
});

it("keeps a submission only when the sandbox accepts it", async () => {
  const validator = await createQuickJsValidator();   // the sandbox, on a worker thread
  const service = createSubmissionService({ store: new InMemorySubmissionStore(), validator });
  await service.register(definition, { pdf: { enabled: true, sign: true, attachSubmission: true } });

  // Every delivery is judged and kept as a new record.
  const refused = await service.receive({ document: envelope({}) }, { source: "api" });
  expect([refused.record.status, ...refused.errors.map((error) => error.code)]).toEqual(["rejected", "required"]);

  const { record, receipt } = await service.receive({ document: envelope({ fullName: "Ada" }) }, { source: "api" });
  expect([record.status, receipt.title]).toEqual(["accepted", "Submission received"]);
  await validator.dispose();
});
```

## Seams

| Seam | Interface | In the browser | On a server |
|---|---|---|---|
| Storage | `SubmissionStore` | `IndexedDbSubmissionStore` | a database; `InMemorySubmissionStore` in tests |
| Verdict | `SubmissionValidator` | `createProgramHostValidator(quickJsHost)` over `datum-sandbox-program.js` (it proves the program speaks this ABI before its first verdict; `{ checkProgramAbi: false }` when the host already did), `createKernelValidator()` meanwhile | the same program in a QuickJS: `createQuickJsValidator()` from `@argusvane/datum-submissions/node` (a worker thread), `qjs.mjs`, wasmtime. `createKernelValidator()` is for development and tests only |
| PDF | `SubmissionPdfRenderer` | `createProviderPdfRenderer({ provider: createInProcessPdfProvider(), fonts, build: handlePdfRequest })` | the PDF program in a QuickJS: `provider` = `createQuickJsPdfProvider`, `build` = `__datum_pdf` | (`createInProcessPdfProvider` is for development and tests only)
| Keys | `ServerKeys` | `createServerKeys(store)` — WebCrypto P-256 + self-signed certificate | a key file, an HSM, a KMS behind a `PdfSigner` |

## What the service does

- `register(definition, settings?)` — keyed by `id@version`; settings decide unknown fields, log
  level, the passkey signature the form takes (`signing`), the PDF (layout, sign, attach `record.json`, PDF/A level) and the receipt. The kernel's
  structural check runs first: a definition with a repeated component id, two fields
  storing at one place, a malformed journey or PDF layout, one past a size cap, or nested past 32
  levels is refused, `invalid_definition` (422), before its formulas are compiled; the findings that
  only warn (an unknown type when `options.componentTypes` is given, a route the runtime ignores) are
  kept on the entry as `structureWarnings`. A form registered before keeps serving.
- `receive(input, { source })` — finds the form, judges the answers in the sandbox and by the
  server's hooks, digests the document, renders and signs the PDF if asked, writes the record,
  words the receipt (ADR 0052) or the host errors. Only an error of severity `"error"` refuses a
  record; warnings stay on an accepted one (ADR 0001). Every delivery is judged and kept as a new
  record, the same document delivered again too: a double click or a proxy's repeat stores two, and
  a host that wants one keeps its own key (a unique constraint in its own table) and checks it
  before it calls `receive`. The digest says what was delivered, not whether it was delivered
  before (ADR 0184). A member beside `document` is refused (`bad_document`). A body over `maxBodyBytes`
  (default 1 MiB, in UTF-8 bytes of its JSON; a bare delivery is measured whole, locale and journey
  id included) is refused first with `payload_too_large` (413). A run that gives no verdict (it was
  cut off or threw: `wasm.execution_error`; its verdict passed the sandbox's 8 MiB cap: `outcome_too_large`; the
  registered form nests past what the sandbox reads: `definition.tooDeep`) is refused whole under its own code, a 503
  (see "On HTTP"), and nothing is kept. A
  body that names no journey on a form that has journeys is judged by its only journey or its
  `defaultJourneyId`, and refused with `journey.required` when there are several and no default
  (`journey.opensAs: "form"` keeps the whole form; ADR 0178).
- **`record.document` and `record.values` are two things.** `document` is what was delivered, byte
  for byte, because its digest and signatures cover it: the signed raw input, which can hold answers
  the fold withheld and keys the form does not define. `values` is what the sandbox judged (the fold's
  submittable answers, calculations recomputed). Read answers from `values` (`recordValuesOf`);
  serve `document` only as the signed input.
- `validate(input)` — `receive`'s verdict with nothing kept, for the whole submission, a journey
  or one page of it (below).
- `listRecords`, `getRecord`, `deleteRecord`, `getPdf`. A page's `cursor` is a position in the order
  (when a record came in, and its id), so the next page starts after it whatever was added or
  deleted meanwhile, the page's last record included. A cursor that is none (no `|`, or nothing on
  one side of it) answers an empty last page. A `SubmissionStore` of your own keeps to the same.
- `inspectRecord(id)` / `inspectDocument({ kind: "json" | "pdf" })` — every signature, check by
  check: WebAuthn checks on an envelope, structure / digest / certificate / signature value /
  validity / trust / timestamp on a PDF; `unverifiable` apart from `invalid`. A PDF signature is
  `trusted` when the signer's own certificate is this server's or one of `trustedCertificates`; the
  other certificates it carries lend it nothing, and listing an issuer does not make the
  certificates it issued trusted. What cannot be checked here is `unverifiable`: a signature that
  cannot be read, a document digest other than SHA-256, a signature algorithm or curve this verifier
  or its WebCrypto does not have, or no WebCrypto at all (a page served over plain http). Two kinds of
  genuine signature still read `invalid`: one over a hash as long as a SHA-2 one that is taken for it
  (SHA3, SHA-512/256), and a document timestamp (`ETSI.RFC3161`). A timestamp's time is used as the
  signing time when `checks.timestampVerified` is `true`, which does not say that you trust its
  authority. When the authority's own certificate is neither in `trustedCertificates` nor this server's, the
  time the signer gives must fall inside the signer's certificate's validity too (the time of the
  check, when the signer gives none). There is one list for both: a certificate you list for its
  timestamps is also trusted as a signer's, and a timestamp by a signer you list counts as a listed
  authority's, for other signers' PDFs too.
- `aggregate(key, spec)` / `exportRecords(key, "csv" | "json")` — counts per day, choices,
  numbers, completion, locale / version / source.
  A field of a data grid or a repeating section is one CSV column named by where its rows are kept
  (`items.qty`), its rows' answers joined with `|` in row order as a list answer's entries are. A
  row with no answer to it, or a cleared one, keeps its place (`2||5`); the cell is empty when no
  row has an answer. The statistics count every row's answer, and such a field is complete in a
  record when at least one row answers it.
  A CSV text cell (an answer, heading, record column or list entry) that begins with `=`, `+`,
  `-`, `@`, tab, CR or LF is written with a leading apostrophe, so a spreadsheet shows it as
  text instead of running it; numbers and booleans are written as they are (a list, or a row field's
  joined answers, led by a number is guarded as a whole).
- `importPdf(bytes)` — a server PDF back into a record: its `record.json`, else its template
  fields through the layout's mapping.
- `serverCertificate()` / `exportServerKey()`.

`http-mapping.ts` lists the routes an HTTP host mounts and the status each service refusal
maps to.

## Binding the sandbox on a Node server

```ts
import { createSubmissionService } from "@argusvane/datum-submissions";
import { createQuickJsValidator } from "@argusvane/datum-submissions/node";

const validator = await createQuickJsValidator({ plugins }); // worker thread; { worker: false } for the calling thread
const service = createSubmissionService({ store, validator });
// ... on shutdown
await validator.dispose();
```

Every validation runs in a sandbox of its own: a new WebAssembly instance of the engine, the program
and the plugins loaded into it, thrown away after the one call, so nothing one submission's run did
(a global, a plugin's state, memory it grew) reaches the next. The questions the host asks the program
on a validation's behalf (the scaled budget's `inspect`, the ABI probe at start) get one each too.
The sandbox runs in a `node:worker_threads` worker (`QuickJsWorkerHost`, ADR 0181), which builds the
next sandbox as soon as a call answers, so a lone delivery does not wait for it (a few ms for a small
form; about 66 ms per call when they come back to back). A run that sits in a native call past
`maxEvalMs` plus `killSlackMs` is terminated, that delivery answers `validator_unavailable` (503), and
the next one runs on a new worker over the same program and plugins. `{ worker: false }` gives each
validation a fresh sandbox on the calling thread (`QuickJsFreshSandboxHost`), built when it comes (about
60 ms per sequential call). It has no hard stop (a long native call holds the thread until it returns) and no
ceiling on the instance's WebAssembly memory, so `killSlackMs`, `bootTimeoutMs`, `maxWasmHeapBytes` and
`maxOldGenerationSizeMb` are refused with it, and a server keeps the worker. The host depends on
`@argusvane/datum-quickjs-wasm-host`; the main entry (`@argusvane/datum-submissions`) never reaches `node:worker_threads`, so
a page bundles it unchanged. `createKernelValidator()` and `createInProcessPdfProvider()` run
the kernels in the host's own process with no sandbox: development and tests only, and the service logs
one warning per process when it is given either.

## Checking answers without keeping them: `validate`

A journey (ADR 0112) can ask the server to check a page on Continue, and the whole journey
before its final Submit. `validate` takes what `receive` takes, plus a scope, and answers
`{ accepted, errors, journey? }` (`journey`, the path the server worked out, is for an in-process caller's
diagnostics; it is not on the wire):

```ts
const verdict = await service.validate({
  formId: "eligibility", formVersion: "1.0.0", locale: "en",
  values,                // every submittable answer, not only the page's
  journeyId: "apply",
  scope: "page",         // or "journey"; absent: the whole submission, as receive judges it
  pageId: "business"
});
```

- The server works the journey's path out again from the values, with the same kernel as the
  browser; it never takes a path from the client. `journey` in the answer is that path, for
  diagnostics only.
- `accepted` is true when nothing in `errors` has severity `"error"`; `errors` includes
  warnings.
- `scope: "page"` keeps the errors on the page's components (and their subtrees) and those on
  the form as a whole, bar `journey.exit` (an exit page is where Continue leads). A page the
  server's path does not take has its components folded to hidden, so the answer is clean.
- Nothing is stored: no record, no digest, no PDF.
- Refused as `bad_document` (400): a page check without a journey or naming a page the journey
  does not have, a `pageId` without `scope: "page"`, a scope other than `"page"` or `"journey"`.
  A journey the form does not have is a verdict, not a refusal: `journey.unknown`.
- On HTTP a delivery is `POST /api/submissions` with `{ document }` and nothing else. `parseReceiveRequest(body)`
  reads it strictly: a bare envelope, the in-process form of values or any other member is `bad_document` (400).
- `receive` refuses (`bad_document`) a body that carries `scope` or `pageId`, so a check sent to
  the delivery endpoint by mistake writes no record. Neither goes inside the envelope, on `validate` either.
- A signed delivery (a `{ format, payload, signatures }` wrapper, or an envelope whose own `signatures` list
  is not empty) is refused with `signing.not_set_up`, a 503, by `receive` and `validate` when the service
  has no `envelopeVerifier`: nothing here could check it.
- `receive` holds a signature to the form's `signing` settings, which the page signs with too: `mode` (`"off"`, the
  default, `"optional"` or `"required"`), `scope` (`"envelope"` when absent), `statement` (none when absent),
  `userVerification` (`"preferred"` when absent, which takes a signature made with a touch alone; a form that needs the
  person checked, by a fingerprint, a face or a PIN, must say `"required"`) and
  `unavailable` (`"refuse"` when absent, or `"accept"`). Any other word is refused when the form is registered. Like every
  setting they belong to one `id@version`: a new version registered without them is `"off"` again.
  The answers are judged first; one the sandbox refuses is kept as rejected, whatever its signature. Then the first of
  these that applies refuses the delivery, before the server's hooks run, and nothing is kept:
  - `signature.invalid` (422): the form takes no signature.
  - `signature.sign_in` (422): the sender is a visitor who may not sign (see below), and signed, or the form requires a
    signature.
  - `signature.required` (422): the form requires a signature and there is none (`signature.unavailable`, 422, when the
    service has no `envelopeVerifier`, so nothing could check one).
  - `signature.invalid` (422): there is more than one (a wrapper's payload counts), it cannot
    be read or no passkey made it (the `demo-none` stand-in), its two signing times (`signedAt` and `webauthn.signedAt`)
    are more than 60 seconds apart, or a wrapper's list is empty.
  - `signature.stale` (409): it is in another signing format, over another scope or over another statement than the form's.
  - `signature.unknown` (422): the passkey is not registered here.
  - `signature.unusable` (422): the passkey was revoked, was made for another form, belongs to another person, or answered
    with another user handle than its own.
  - `signature.invalid` (422): a check failed (the signer's verification too, where the form asks for it), it was made for
    another form or version (whatever the scope), the same signed document was accepted before, a counter did not go up,
    or it was made outside the signing window.
- What only the host knows, it says in two places. `envelopeVerifier.credentials(id)` answers the passkey as the host
  registered it, and `receive` is told who sends the delivery:

  ```ts
  const service = createSubmissionService({
    store, validator,
    envelopeVerifier: {
      expectedOrigins: ["https://forms.example.org"],
      rpId: "forms.example.org",
      // Every member is required. owner: null, a visitor made it; formId: null, it signs every form;
      // revoked: true, removed or revoked and kept for the submissions it signed; userHandle: null, none was kept.
      credentials: (id) => passkeys.get(id)   // { publicKey, algorithm?, name?, owner, formId, revoked, userHandle }
      // windowSeconds: 600    how far from now a signature's time may be, before or after (the default)
    }
    // anonymousSigning: false   visitors may not sign (the default)
  });
  await service.receive(parseReceiveRequest(body), {
    person: session.user?.id,     // from your own session, never from the body
    passkeysUnavailable: saysPasskeysUnavailable(request.headers["x-datum-signing"])
  });
  ```

  - Nothing is guessed. A `receive` without a `person` comes from a visitor, who may sign only with `anonymousSigning: true`, and
    then only with a passkey whose `owner` is `null`. A passkey without `owner`, `formId`, `revoked` or `userHandle`, or a
    `person` that is no text, throws a `HostContextError` (503 `server.unavailable`). `createSubmissionService` throws on an
    `anonymousSigning` that is no boolean and a `windowSeconds` that is not a whole number from 1 up.
  - The passkey is looked up again when the signature's use is recorded, so one revoked while your hooks ran is refused
    (`signature.unusable`). A `SignatureUseStore` in the same database as the passkeys can close the last gap: its `record`
    answers `"revoked"` in the step that claims the use.
  - A browser without passkeys sends `X-Datum-Signing: unavailable` with an unsigned submission. A form that requires a
    signature takes it only with `unavailable: "accept"`; so it does on a service with no `envelopeVerifier`, header or
    not. A visitor's is taken only with `anonymousSigning: true`, on either service (`signature.sign_in` otherwise). The
    record's log then says `signature.unavailable`.
- `validate` judges the answers alone. `importPdf` goes through `receive`, so a document in a PDF is held to the same, and
  a signed one is imported only as the `person` whose passkey signed it, inside the signing window (`importPdf(bytes, { person })`);
  an unsigned one of a form that requires a signature needs what its delivery needed: `unavailable: "accept"` and, where there
  is an `envelopeVerifier`, `passkeysUnavailable: true`;
  one whose record was deleted here is refused as sent again. A submission kept as rejected uses no signature
  up: the same answers can be signed, or sent, again.
- Every scope signs the form's id and version (the envelope's `versionContext.form`) beside the scoped part, so a
  signature made for another form or version is `signature.invalid`, though the statement and answers are the same.
- The time a signature says it was made is the page's claim, outside what is signed: the window catches a slow delivery or a
  wrong clock, and proves nothing.
- `inspectRecord` and `inspectDocument` report whether a signature verifies, not whether its passkey may still sign: one
  that signed before it was revoked still reads `valid`, so keep revoked passkeys in `credentials` with `revoked: true`. Nor do they
  hold it to the form's `userVerification`, which may have changed since: `flags.userVerified` says whether the person was checked.

On HTTP it is `POST /api/submissions/validate`. The body is `{ document, scope, pageId? }`, which
`parseValidateRequest(body)` reads strictly and returns as a `ValidateInput` (the service's own `validate`
stays lenient for an in-process caller: bare values, an absent scope judging the whole submission): `document` is
the submission envelope, `scope` is required (`"journey"`, which names no page, or `"page"`, which names one in
`pageId`), and a body without the wrapper, without a scope or with an unknown one, a `pageId` beside
`"journey"`, a page check without its `pageId`, or any other member is `bad_document` (400). The answer is `200` with
`validationBody(verdict)` (`validateResponse` adds the status), whatever the verdict:

```
{ accepted, errors: [{ field?, code, message? }], notes?: [{ field?, code, severity, message? }] }
```

`errors` holds what blocks and nothing else (no `severity`); `notes` holds the warnings and info
(`severity` `"warning"` or `"info"`) and is absent, never `[]`, when there are none. `field` is left out for
a finding that names no component; `message` goes along when the sandbox or a hook supplied one. A
finding's parameters never do: a check that stores nothing must not become a way to read what a hook knows.
A refusal of the answers is a `200` with `accepted: false`, not a 4xx; on a delivery it is `422`
(`receiveResponse(result)`, with `errorsBody`), whose `errors` hold only what blocks, each `{ field?, code, message? }`.

`receiveResponse` answers an accepted delivery `200 { id, reference, status, digest, receipt?, warnings? }`.
`reference` is the one the receipt carries in its `data.reference`, else the record's id. `warnings` lists what
the server's hooks found and did not block on (`result.warnings`), and is left out when there are none.

The service takes bodies already parsed. Parse them with `parseStrictJson(text)`, which is `JSON.parse`
except that an object naming the same key twice throws (`DuplicateJsonKeyError`, a `SyntaxError`) instead
of keeping the last value, and answer that as any other malformed body: `bad_document` (400). The service's
own reads of JSON text (`inspectDocument({ kind: "json" })`, the `submission.json` a PDF carries) refuse
a repeated key the same way.

`statusOf(error)` maps a refusal to its status and `errorResponse(error)` to the status and body a route
answers (`{ errors: [{ code, message? }] }`; `undefined` for anything that is no refusal the service knows). The body
carries the code every server host uses: `unknown_form` goes out as `form.notFound`, `version_superseded` as
`form.outdated` and `payload_too_large` as `bad_document`; the other codes go as they are. `message` is the
fixed sentence every server host sends with that code, never the error's own text. A run that
gave no verdict is `503` with the run's own code and no `Retry-After` (the same run fails the same way), on a
delivery and a check alike; so is an unavailable validator (`validator_unavailable`). A host context the
host got wrong (`hostContext` that is no plain object, a `person` that is no text, a passkey without its owner) is a programming error and throws a `HostContextError`
(a `TypeError`) from the service, which `errorResponse` answers `503 server.unavailable`, never a 500. So is
a `today` option that answers anything but a real calendar date as `YYYY-MM-DD` (a month 01 to 12 and a day
that month has in that year: `2026-02-30` is refused); the day is not compared with the server's clock, and
with no `today` option the day stays the local calendar date of `clock()`.

## Server hooks

Checks only the server can make — against its own records, a registry, a secret — go in a
`ServerValidationRunner` (from `@argusvane/datum-engine`), with the services its hooks may read:

```ts
const service = createSubmissionService({
  store, validator,
  serverValidationRunner: new ServerValidationRunner([duplicateCheck], { allow: ["registry"] }),
  serverServicesProvider: () => ({ registry })
});
```

- `receive` and `validate` run the hooks after the sandbox, over the values it sanitized (off-
  path and excluded answers gone, unknown keys handled as the form's settings say), and only
  when the sandbox found nothing blocking in the scope being checked.
- A hook reads `context.scope`: `{ kind: "submission" | "journey" | "page", journeyId?, pageId?,
  componentIds? }`. The values are every submittable answer in every scope, so a page's hook
  can compare with earlier answers; `componentIds` are what a page check shows errors on.
- What a hook reports on a component the fold does not validate (hidden, off the path) is
  dropped, as the sandbox drops a plugin validator's.
- A hook that throws — or a sandbox that does — refuses the call with `validator_unavailable`,
  which `statusOf` maps to 503, and nothing is stored. A journey reads a 503 as a server it
  cannot reach, and its `onUnavailable` setting decides what the person sees.
- What the filler sent is the filler's to fix, never an outage: a document nested deeper than
  `MAX_DOCUMENT_DEPTH` (64) levels, as every host counts them, is refused as `bad_document` (400) before anything reads it, and
  a sandbox that refuses the request before parsing it (`request_refused`: past its depth or
  length limit) is `bad_document` (400) too; a verdict too large for the sandbox's cap is
  `outcome_too_large`, a 503 like every run that gives no verdict.

## Data-source choices: the option snapshot

The kernel holds every answer to a choice that names a data source (`data.sourceId`) to that
source's list, and refuses the answer (`option.sourceUnavailable`) when the run carries no list for
it. The service knows no data source, so the host supplies the lists, two ways:

```ts
// Plain data registered beside the form: persists with the entry, never listed by listCatalog.
await service.register(definition, {
  validation: { unknownFields: "strip", optionSnapshot: { countries: [{ value: "CA", label: "Canada" }] } }
});

// Or worked out for each judgement (a function cannot be stored, so it goes to the service):
const service = createSubmissionService({
  store, validator,
  optionSnapshot: async (definition, values, locale) => ({ cities: await citiesFor(values.province, locale) })
});
```

- The provider's list wins over the registered one for the same source; a source in neither is
  unavailable and an answer picking from its choice is refused. Leave a source out of the
  provider's result to treat it as down.
- A provider that throws or rejects refuses the call: `validator_unavailable` (503), nothing kept.
- `receive` and `validate` both use it, so a journey's checks and the final delivery agree.
- The record's PDF prints the labels of the same lists ("Canada", not `CA`), in the submission's
  locale; the provider is not asked again. A choice whose source is not in them, or an item with no
  label or a blank one, prints as stored. A renderer of your own finds them, by component id, in
  `render`'s `optionSnapshot`. Of a list over 500 options it gets only the ones the answers name. All
  the lists of one PDF share about 1 MB of text, the chosen options first; when they do not fit, the
  record's PDF carries a `pdf.options` warning.

### Options the page draws: `choiceOptions`

A page that fills a choice's options from a source it names at a property path of its own (a
data source capability's `sourcePropertyPath`, a renderer's own `sourcePathByComponentId`)
leaves the definition with no options and no `data.sourceId` for that choice, so the kernel has
no list for it and takes any answer of its shape. Pass the same options per call, by component
id, and the answer is held to them:

```ts
const choiceOptions = { province: await provincesFor(locale) }; // [{ value, label }]
await service.validate({ document }, { choiceOptions });
await service.receive({ document }, { choiceOptions });
```

- Each named component's answer must be one of its list's values (`option.notAllowed` otherwise),
  whatever its definition says of its options; an empty list allows nothing.
- A localized label is read in the submission's locale, as the snapshot's are.
- Work the list out on the server: never take it from the browser.
- Anything but a plain object of lists is the host's mistake and throws a `HostContextError`.

## The row cap

`createSubmissionService({ rowsCap })` sets the most rows a data grid or a repeating section may
hold in a delivery: one number for every form, 500 when left out. It is handed to the sandbox with
every run (the context's `rowsCap`), and a collection holding more is refused with `rows.max` at
its collection path (`parameters: { max, count }`), on `receive` and `validate` alike.

- A grid's own `maxRows` applies below the cap, and a cap below a grid's `maxRows` wins over it.
- It is the host's setting, not the form's: no key of a definition raises it. An authored `minRows`
  or `maxRows` is still read as at most 500, so a cap above 500 lifts a repeating section and a
  grid with no `maxRows`, not a grid that names one.
- Give the page the same number (`rows-cap` on `<datum-form>`, `rowsCap` on `FormRuntime`), so Add
  stops where the server refuses.
- A value that is not a positive safe integer is the host's mistake: `createSubmissionService`
  throws a `RowsCapError` (a `RangeError`) before any delivery is read.

## The catalog and secret rules

`listCatalog()` serves every caller (it is what `GET /api/forms` answers): each entry's
`definition` and `compiled` copies are the public ones (the `server-secret` rules removed, as
`publicDefinition` serves them), a `formulaProblems` entry on a secret rule keeps `where` and
`code` but not the formula text, and the registered `optionSnapshot` is left out. The registering
host, which needs the entries exactly as registered, calls `listCatalogFull()`; never mount that
one on a route a browser can reach. `getEntry(key)` and `inspect(key, op)` are operator calls in
the same way (`inspect` with `op: "check"` also drops the text of a secret rule's problem, but the
`inspect` inventory names secret rules by design).

## Tests

```
npm run typecheck && npx vitest run
```

The store contract runs against the `Map` store and, under `fake-indexeddb`, the IndexedDB
store. PDF tests use the in-process kernel and Node's WebCrypto; the WebAuthn fixture comes from
`engine/tests/render/webauthn-fixture.ts`.
