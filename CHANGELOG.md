# Changelog

All notable changes to Datum are recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0 the definition format and the program
contracts can change between 0.x releases, and every such change is listed here. One tag, such as `v0.1.0`, names a
release across npm, Maven Central and PyPI. 0.1.0 to 0.6.0 are published to npm only. <!-- datum:release-version --> What is published today is in
[Release status](https://datum.argusvane.com/docs/introduction#release-status).

## [Unreleased]

## [0.6.0] - 2026-12-29

### Added

- `datum-binding-check`: a new option, `--jobs <n>`, runs that many cases at once, each on a page of its own. Without it
  the command runs half the machine's cores' worth, 4 at most and 2 at most in Firefox, so a run takes about half the
  time it did; `--jobs 1` runs the cases one after another, as before. The cases are reported in the catalogue's order
  whatever the number.
- `datum-host-check` and the Java host kit: PDF-15 also holds a host to a report on a signed PDF whose signer and
  timestamp authority have names that are not text. A host that passed before may fail.
- `datum-host-check` and the Java host kit: PDF-17 also holds a host to a seal that no PDF layout can loosen, and PDF-07
  and PDF-18 to `intact: false` for a signature whose certification is broken. PDF-17 also has a layout whose `signature`
  block is on its root, and PDF-05 and PDF-07 now pass a host whose seal certifies nothing
  (`datum.pdf.seal.certify=none`). The kit's form `fixture-pdf-chosen-layouts-form.json` has two more layouts, so install
  it again. A host that passed before may fail.
- `datum-host-check` and the Java host kit: five new passkey cases. PKY-23 holds a host to what it says of a revoked
  passkey, PKY-24 to a passkey that signs only for the form it was made at, PKY-25 to a challenge that has expired, and
  PKY-26 and PKY-27 to the 429s of the passkey routes. Each is skipped until you set the host up for it: see
  `--revoke-path`, `--other-signing-form` and `--passkey-flood` (`datum.tck.revoke-path` and so on in Java).
- `datum-host-check` and the Java host kit: BLD-09 also holds a host to refusing a PDF layout id that cannot be part of an
  address, on a save and on a create. A host that passed before may fail.
- `datum-host-check` and the Java host kit: PDF-17 holds a host with a key to sealing a layout that asks for a signature,
  named or chosen by the answers, PDF-18 to what `intact` says of a signature that something follows, and PDF-19 to a
  warning for a timestamp that is not counted, one whose signature algorithm nobody knows included. PDF-07 and PDF-16
  check more. `--pdf-layouts` now needs a second form installed, `fixture-pdf-chosen-layouts-form.json`
  (`DatumTck.PDF_CHOSEN_LAYOUTS_FORM_LOCATION`). A host that passed before may fail.
- `datum-host-check` and the Java host kit: a new case, PKY-22, delivers a real signature made for another form, and one
  made for another version, over the same answers; both must be 422 `signature.invalid`. Run it with a signing form whose
  scope is `values`. The kits sign with the new signature format, so a host of an earlier release fails the older
  signed cases as well.
- `datum-host-check` and the Java host kit: a new capability, `builder-read-only` (BRO-01 to BRO-04), checks a host
  whose form repository cannot save: every create and save is 501 `forms.readOnly` and stores nothing, the reads answer
  as ever and a translations write is stored. Both kits now accept that 501 among a reply's server errors. A
  `switch` over the Java kit's `Capability` has a new constant to handle.
- `datum-host-check` and the Java host kit: 15 new cases hold every host to more of the wire contract. Four capabilities
  are new: `conventions` (content types, strict JSON, the size limit, on every write route you name), `inspect`,
  `data-sources` and `problem-details`. `forms` has FRM-06 to FRM-08 and `assets` AST-06, and older cases check more.
  A host of your own may fail them on its first run.
- Spring Boot: `datum.web.api.correlation-header` names the request header a 500 is logged under (`X-Request-ID` by
  default), as `datum.web.api.correlation_header` does on FastAPI.
- FastAPI: `datum_core.testing.data_sources` answers the host kit's two test data sources.
- `@argusvane/datum-submissions`: a PDF renderer of your own (`SubmissionPdfRenderer`) is given the options of the
  form's data sources, by component id, as `optionSnapshot`.
- FastAPI: a `PdfService` you build yourself takes `data_sources`, a `DataSourceService`, for the labels
  `render_submission` prints.
- FastAPI: the verify report gives each signature `laterRevisions` and `certificationState`, as Spring Boot does, so a
  client can tell a PDF that was signed again from one that was tampered with. The report's OpenAPI schema lists both, on
  both hosts.
- `datum-host-check` and the Java host kit: a new case, PDF-07, checks what a host's verify route says of a sealed PDF
  that was changed or added to.
- Browser assistants: `set_answers` and `try_it` say so in `note` when a table written with fewer rows drops one that
  held an uploaded file.
- Engine: `FormRuntime.trialStates(values)` answers each field's state (shown, disabled, read-only), per row too, as it
  would be with those answers, and writes nothing.
- `datum-binding-check`: eleven new cases (VAL-08 to VAL-15, RO-06, DAT-04, I18N-05) check that a select, radios,
  checkboxes and a date's month show the stored answer after code writes one over a person's pick, on focus, when a list
  arrives late or changes, on a disabled field and after a change of language, and that radios and checkboxes keep focus
  when their list changes.
- FastAPI: a data-source provider is told who is asking, in `DataSourceRequest.principal`: on the list route, when
  answers are checked and when a PDF prints their labels. So a list can differ by person, and an answer picked from
  someone else's list is refused.
- FastAPI: a validator can read from `ValidatedSubmission.scope` whether it is judging a delivery, a whole journey or
  one page.
- `datum-binding-check`: nine more new cases check what a screen reader is told. A field's help, error and notices are all
  in its description (ERR-08, ERR-09, NTC-10), a live field is not reported as disabled (RO-07, in Chromium only), a
  summary at both ends of the form is announced once (SUM-06), a tab set's help is drawn (TAB-06), a journey page says
  when it is shown in place of a refused one (JNY-07) and while Continue waits for a check (JNY-08), and the language
  switcher reaches every language (I18N-06). A binding of your own may fail them on its first run.
- Builder: a mode of your own (`addMode()`) is lent the builder's words: `textWords()` answers its language and
  catalog, and `wordsChanged()`, when the mode has one, is called when they change. The Journeys and PDF modes take
  `textWords` as an option too.
- `datum-host-check` and the Java host kit hold a host to more of the PDF, verify, certificate and timestamp rules:
  nine new cases (PDF-08 to PDF-12, TSA-05, TSA-06, and FLD-03 and RDN-03 for the PDF routes) and stricter old ones.
  `--pdf-layouts` and the new `fixture-pdf-layouts-form.json` run the layouts case; `--tsa-client-key` runs the timestamp
  cases against a server for clients only. A host that passed before may fail.
- FastAPI: the PDF routes take `locale` and `options` (`fonts`, `compact`, `tagged`, `pdfa`) beside the document, as
  Spring Boot does, and `layoutId: "default"`, the layout made for a form that declares none.
- FastAPI: the verify report has every member Spring Boot's has. Each signature gives its `signer`, `reason`,
  `location`, `name`, `commitment`, `byteRange`, `subFilter`, `valueDetail`, `certification` and the rest, its
  `timestamp` says who issued it and what is wrong with it, and `attachments` lists the files embedded in the PDF. The
  [wire reference](site/docs/wire.md) and the OpenAPI schema list all of them, on both hosts.
- `datum-host-check` and the Java host kit: the new cases SUB-11 to SUB-16, DRY-05 to DRY-07, INS-02 to INS-05, HRD-06 and
  HRD-07 hold a host to the submission and inspect rules of the wire reference; SUB-01, SUB-07, INS-01, DRY-02 to DRY-04,
  PDF-02, FLD-01 and FLD-02 ask for more. A host of your own may fail them on its first run, and a full run posts about 230
  counted requests before the flood cases: set the address limit to 300 (`datum.web.throttle.address-limit`), where the docs
  said 200.
- `datum-host-check` and the Java host kit: PDF-13 checks that verify reads an RSA signature over SHA-256, SHA-384 and
  SHA-512, PDF-14 the headers of a print, and PDF-11 that a fill refuses a template layout that cannot be used. Install
  `fixture-pdf-layouts-form.json` again: it has a fourth layout. Give `--pdf-seal` (`datum.tck.pdf-seal=true` in Java) for
  a host with `datum.pdf.seal.enabled` on: every print of a host with no signing key then has to be a 503. A host of your
  own may fail these cases on its first run.
- FastAPI: a print answers `Content-Disposition` with a file name, and `X-Timestamped` when it is sealed; the server's
  certificate has a file name too. Spring Boot sent them already, and the wire reference lists them now.
- A sealed PDF with no timestamp says why, on both hosts: `X-Datum-Seal-Note` is one of `timestamp.testSeal`,
  `timestamp.off`, `timestamp.notSetUp`, `timestamp.unavailable` and `timestamp.unusable`. It is `seal.missing` on an
  unsigned PDF whose layout asks for a signature. The [wire reference](site/docs/wire.md) explains each. In Java it is
  `PdfResult.sealNote()`, and in Python `Printed.seal_note`.
- Spring Boot: `datum.tsa.flood.failed-keys=0` turns the lock-out after too many wrong keys off, as on FastAPI.
- FastAPI: `POST /api/inspect` takes `form`, the key of a form the host serves, in place of `definition`.
- Spring Boot: `POST /api/inspect` answers the ops `check` and `test` too.
- `@argusvane/datum-submissions`: the accepted reply carries `reference` and, when a server hook found something it did
  not block on, `warnings` (`ReceiveResult.warnings`).
- `datum-host-check` and the Java host kit: a new case, FLD-04, checks that the inspect route adds to the address's
  count before it reads a body, and FLD-01 checks its per-form limit, which the dry runs share. FLD-04 waits for the
  address limit's window to end, so a flood run takes up to a minute longer and needs a window of two minutes or less.
  A host of your own may fail them on its first run.
- `datum-host-check` and the Java host kit: the new cases FRM-09 (a read answers no `HEAD`) and FRM-10 (conditional
  reads), and stricter FRM-06, CNV-02, BLD-06 and BLD-14, hold every host to the stricter side of the small differences
  Spring Boot and FastAPI had. DAT-01, PDF-03, TSA-04 and PKY-04 send `HEAD` to their routes too, and AST-01 to AST-03 to
  the assets, which answer it. A host of your own may fail them on its first run.
- `datum-host-check` and the Java host kit: a new case, PKY-09, holds the signature on a submission to its form: one, over
  the form's scope and statement, by a passkey the host knows, judged after the answers. It runs when the signing form is
  the kit's `datum-security-suite-b` and the submissions and validate routes are on, and is skipped otherwise. SUB-14 and
  PDF-02 on a host that verifies passkeys now ask for `signature.invalid` exactly, and SUB-14 also asks that refused
  answers are reported before the signature. A host of your own may fail them on its first run.
- `datum-host-check` and the Java host kit: PDF-15 checks every member of the verify report on two files of the kit's
  own, one of which has a reason, a location, a commitment, a certification and an embedded file, and PDF-16 what a
  host with no signing key does with a layout that asks for a signature. PDF-05 and PDF-14 check the code in
  `X-Datum-Seal-Note`, PDF-11 that `/api/pdf` and `/api/pdf/sign` refuse a layout that cannot be used too, and PDF-13
  that a signature over each digest is intact and one that names a wrong algorithm is not. Install
  `fixture-pdf-layouts-form.json` again: it has two more layouts, and its answers choose between two of them. A host
  of your own may fail these cases on its first run.
- `datum-host-check` and the Java host kit: the new case FRM-11 checks that a host refuses `?sha256=` on a form's
  definition, FRM-06 that the translations are `Cache-Control: no-cache`, and every reply is held to the host's sentence
  for its status and code (the table under "What a host says with a code" on the codes page). A host of your own may fail
  them on its first run.
- `datum-host-check` and the Java host kit sign with a software passkey of their own, a test tool that needs no browser.
  12 new cases, PKY-10 to PKY-21, hold a host to the passkey routes (registering, listing, checking and removing) and to
  a signed submission: taken once, refused when it was changed, replayed, made elsewhere or signed without the user
  verification the form asks for; a passkey that keeps no counter (always 0) signs as any other. Each case removes the
  passkeys it made. `--webauthn-origin` names the passkeys' origin when it is not the endpoint's, and
  `--passkey-owners` and `--signing-window` say that a host has these two rules. A host of your own may fail them on its
  first run.
- `PemCertificates.readDer` (Java) reads one DER certificate by the rule a timestamp's certificates are read by.
- Java host kit: `SoftwareAuthenticator` is public in `datum-host-tck`, for a test of your own that signs a submission.
- `datum-host-check` and the Java host kit hold every reply to more of the fixed sentences: `bad_document`,
  `bad_request`, `unauthorized`, `form.outdated`, `signature.stale`, `forms.readOnly`, `definition.tooDeep`,
  `definition.tooCostly` and the PDF program's refusals. The new case PRB-02 checks that a problem document's `detail`
  and its first error's `message` are both that sentence; `problem-details` now needs the submissions route too. A host
  of your own may fail them on its first run.
- FastAPI: every 500 carries `X-Datum-Correlation-Id`, the id its log entry has, as on Spring Boot, with problem details
  on or off.

### Changed

- Spring Boot and FastAPI (breaking): a PDF layout can no longer ask for a weaker lock than the host's seal. Of the
  layout's `certify` and `datum.pdf.seal.certify`, the stricter is used: `noChanges`, then `formFilling`, then
  `annotations`, then none. Before, the layout's won. The host's default is `noChanges`, so where its seal applies, which
  on `/pdf/sign` is every layout, a layout that allows form filling or annotations, or asks for no certification, is now
  locked. To let layouts choose, set `datum.pdf.seal.certify` to `none`. That is also what a layout over a PDF that is
  signed already needs. A layout's `timestamp: false` still does not switch off a timestamp the host asks for.
- Spring Boot and FastAPI (breaking): a layout's `signature` block counts where the builder writes it too, on the
  `configuration` of the layout's root. Both hosts read only one on the layout itself. So a layout made in the builder is
  now sealed whenever the server has a key, its `certify`, `reason`, `location`, `commitment` and `timestamp: true` hold,
  and one that says `required` is a 503 on a host with no key.
- Spring Boot and FastAPI (breaking): the PDF verify report's `intact` is `false` whenever `certificationState` is
  `broken`. A PDF certified for no changes and followed only by a comment read `intact: true` before. Its signer now
  reads `trust: unknown`, its document key no longer counts as signed, and an earlier signature that rests on it is not
  intact either.
- **The verify report judges a timestamp by one stricter rule on every host (breaking).** `timestamp.problem` is the first
  of `unreadable`, `imprint`, `signature`, `binding` and `time`, and Spring Boot and FastAPI name the same one. Before,
  the two could name different problems for the same damaged token, or one could count a token the other refused. What
  changes, on either host or both: a token that carries a certificate that cannot be read is `unreadable`, and so is one
  that is not strict DER, has several signers or has no signed attributes; a token that names its value with SHA-1 is
  `imprint`; and a token's signer is the certificate it names, so another certificate of the same key gives `signature`,
  not `binding`. The [wire reference](site/docs/wire.md#what-is-wrong-with-a-timestamp) says what each problem means.
- **Both hosts read a certificate by one stricter rule (breaking).** One outside it makes a timestamp `unreadable`; for a
  PDF's own signer it is no `signer`, and the value is `unchecked`. That is a damaged certificate, and also one that is
  not strict DER, has an RSA key without NULL parameters or an elliptic curve key that is not an uncompressed point on a
  listed curve, writes an extension twice, or has a name part that is no text (an `x500UniqueIdentifier` may be bits).
  The [wire reference](site/docs/wire.md#a-certificate-that-reads) has the rule. FastAPI writes an `x500UniqueIdentifier`
  as Spring Boot does, `2.5.4.45=#03020012`; it was `#0012`. A negative serial number is its hex after a `-` on both.
- **Spring Boot no longer takes a timestamp signed with DSA or over SHA-1 (breaking)**, as FastAPI never did, neither when
  it verifies a PDF nor from a named timestamp server. `TimestampToken` refuses the same tokens for your own code.
- **A passkey signature is tied to the form it was made for (breaking: the signature format changed).** The signed text
  now names the form's key and version under every `signing-scope`: `{ "document": …, "form": { "id", "version" },
  "statement": … }`. A signature over the answers alone (`values`) or the submission block (`submission`) could be sent
  again with another form that signs the same way and has the same answers; Spring Boot and
  `@argusvane/datum-submissions` now refuse it with 422 `signature.invalid`. Use the browser bundle and the server from
  the same release, since neither reads the other's old signatures. A server of your own that verifies passkey signatures
  has to add `form` to the text it rebuilds: see the
  [integration recipes](docs/integration-recipes.md#verifying-a-passkey-signature-in-your-own-server-adr-0063). A
  signature stored by an earlier release no longer verifies.
- `datum-host-check` and the Java host kit: the flood cases sign in only for the inspect route and the dry run, so a slow
  password check no longer holds up the rest. If your host keeps those two routes for some people, pass one of them with
  `--person-header` (`datum.tck.person.header.<Name>` in Java) in place of `--header`, which still signs in on every
  request.
- `datum-host-check` and the Java host kit: the `inspect`, `submissions-test`, `conventions` and `host-context`
  cases, and the dry run of `hardening` (HRD-07), are sent as the person of `--person-header`
  (`datum.tck.person.header.<Name>` in Java) when you name one, so a host that asks for a sign-in on those routes can be
  checked. Without one they are a visitor's, as before. The person you name has to be allowed on every write route the
  run covers. In Java, a test class whose `RequestDecorator` signs in `HostTarget.Who.PERSON` now does so for these
  tests, and `ConventionsContract.WriteRoute` has no `who`. The case set is `2026.12.27-14`.
- `datum-host-check` with `--csrf`: the preflight asks for the token cookie as whoever the named cases write as. A
  person who gets none ends the run as inconclusive (exit 3, `person-csrf-token`), and a visitor's cookie is no longer
  needed for `inspect`, `submissions-test`, `conventions`, `host-context` and `builder-read-only`.
- FastAPI (breaking): a PDF layout with a `signature` block of its own is sealed whenever the server has a key, whatever
  `datum.pdf.seal.enabled` and `datum.pdf.seal.layouts` say, as on Spring Boot; it was printed unsigned, or refused with
  a 500 when the block says `required`. What the block says (`reason`, `location`, `commitment`,
  `timestamp: true`) now wins over the seal settings (`timestamp: false` does not switch off a timestamp
  `datum.pdf.seal.timestamp` asks for), and a test seal's reason is always
  `Test PDF, not a submission`. A layout the answers choose is printed again by its id when it is sealed otherwise than
  the default one; the PDF program's `sign` operation is no longer used for that.
- Spring Boot (breaking): the PDF verify report's `intact` also asks that nothing follows the signature, or that its
  certification permits what does and every later signature it rests on is intact, as FastAPI's does. The first of two
  ordinary signatures on one file now reads `intact: false` and `trust: unknown`, and a document key it signed no longer
  makes `documentIdSource` `signed`; its `value` is still `valid`.
- Spring Boot: verify reports a signature's value `unchecked` when the public key the PDF program gives for the signer is
  not the one in its certificate, as FastAPI does.
- Spring Boot: the verify report's `warnings` name the timestamp of an intact signature that was not counted, and why, as
  FastAPI's do. Both hosts give each reason in the same words.
- Java host kit (breaking for code that calls the record's constructor): `HostTarget` has six more members,
  `webAuthnOrigin`, `passkeyOwners`, `signingWindow`, `otherSigningForm`, `revokePath` and `passkeyFlood`. Make a target with `HostTarget.builder`. The kit now depends on
  `io.github.erdtman:java-json-canonicalization`: add it to the class path when you run `HostTck` from a jar.
- **Spring Boot (breaking): a form's definition is no longer served by its hash.** `GET /api/forms/{key}/definition?sha256=...`
  is 400 `bad_request` with `field: "sha256"`, on FastAPI too, which used to ignore the parameter and answer with the
  current version. The setting `datum.forms.cache.snapshot` is gone; remove it from your configuration. In Java,
  `FormsSettings.snapshotCacheControl`, `DefinitionService.publicSnapshot` and `customizesPublicCopies`,
  `DefinitionRequest.current` and the cache parameter of `FormsApi` for it are gone. `DefinitionService.snapshot` still finds the version a stored
  submission names.
- **FastAPI and Spring Boot (breaking for code that reads `message`): a 404, a 503 and a few other refusals say one fixed
  sentence for their code**, the same on both hosts and listed on the codes page. Spring Boot's 404 no longer repeats the
  form or data source you asked for, and FastAPI now sends a message where it sent none. A run that failed
  (`wasm.execution_error`, `outcome_too_large`, `definition.tooDeep` as a 503) has a sentence now too. Your own hooks',
  pre-checks' and validators' words are unchanged. To word them yourself, use an error translator.
- **FastAPI and Spring Boot (breaking for code that reads `message`): an outdated form (409), a request that cannot be
  read (400), a value that is not allowed (400 `bad_request`), a missing sign-in (401), a form repository that cannot save
  (501), a definition nested too deep or too costly to check (422) and a layout the PDF program refuses (422) say one
  fixed sentence too**, the same on both hosts. What was wrong in your request, such as the version you asked about, is no
  longer in the reply: `field` still names a parameter, an outdated form still carries its `ETag`, and the detail goes to
  the log at debug (on FastAPI, the logger `datum`). With problem details on, `detail` is the same sentence.
- FastAPI and Spring Boot: a save refused for its form id (`definition.id.mismatch`, `definition.id.invalid`) or a number
  JSON cannot write, and each problem of a translation catalogue (`catalog.invalid`), say the same fixed sentence on both.
  Spring Boot's no longer repeat the id or the key: `field` and `kernel[].where` say where. The host kits check them
  (BLD-07, BLD-14).
- The sentence of a 503 fits every route: "The site cannot do this right now. Try again later." It spoke of submissions
  on pages where nothing is submitted. A busy server says "The site is busy right now. Try again in a moment."
- `@argusvane/datum-submissions`: `errorResponse` gives each error the same sentence as the hosts, in `message`. It sent
  the code alone.
- FastAPI (breaking): `access_errors` answers your application's 401 on Datum's routes as well as its 403, as
  `unauthorized`, and keeps its `WWW-Authenticate` header. Register only the 403 if your own 401 body should stay.
- FastAPI (breaking): `access_errors` changes only the refusals of Datum's own routes. A 401 or 403 on any other route of
  your application, or where no route matches, now keeps your own detail: it is answered by your `HTTPException` handler,
  or by FastAPI's. Before, every 403 of the application got Datum's body. Register your own reply for the class
  `HTTPException`, not for the number 401 or 403: `access_errors` takes those two keys, and the handler registered last
  replaces the other.
- Java (breaking for code that calls them): `ErrorMapper.badDocument()` takes no argument, and
  `SubmissionOutdatedException` is no longer an `ErrorDetails`.
- Builder on a host's page: a save refused because the form changed elsewhere shows the page's own advice (download this
  copy, then reload), not the server's sentence, which says to reload.
- FastAPI: the translations of a form are always `Cache-Control: no-cache`, as on Spring Boot. They followed
  `datum.forms.cache.definition`, so a browser asked for the whole catalogue each time by default, or missed a new
  translation when you had set a longer time.
- FastAPI (breaking): the builder refuses a form whose PDF layout id is not 1 to 128 letters, digits, `.`, `:`, `-` or
  `_`, with 422 `pdf.layout.invalid`, on a save and on a create, as Spring Boot does. It is part of the PDF's address, and
  FastAPI stored such a form before. Rename the layout to save the form.
- `@argusvane/datum-submissions` (breaking): **the service holds a passkey signature to every rule Spring Boot has.** Until
  you tell it who sends each submission, it refuses every signature. What to change:
  - Pass `person`, the id of the person you signed in, to `receive` and `importPdf`. A signed submission without one is
    422 `signature.sign_in`, and so is an unsigned one to a form that requires a signature. To let visitors sign, set
    `anonymousSigning: true` on the service.
  - `envelopeVerifier.credentials` answers four more members with each passkey: `owner`, `formId`, `revoked` and
    `userHandle` (`null` for an owner, a form or a handle there is not). A passkey that was revoked, was made for another
    form or belongs to another person is 422 `signature.unusable`. An answer without one of them is 503
    `server.unavailable`.
  - `envelopeVerifier.requireUserVerification` is gone. A form's `signing.userVerification` says it, `"preferred"` unless
    you set `"required"`, as on Spring Boot: a signature made with a touch alone is accepted. A form that needs the
    person checked (a fingerprint, a face, a PIN) must say `"required"`. `inspectEnvelopeSignatures` takes
    `{ requireUserVerification }` as its third argument, `false` when left out.
    `inspectRecord` and `inspectDocument` no longer hold a signature to it: `flags.userVerified` says whether the person
    was checked.
  - A signature whose time is more than ten minutes from the server's clock is 422 `signature.invalid`.
    `envelopeVerifier.windowSeconds` sets another window.
  - A form that requires a signature can take an unsigned submission from a browser that has no passkeys: set
    `signing.unavailable: "accept"`, and pass `passkeysUnavailable: saysPasskeysUnavailable(header)` with the request's
    `X-Datum-Signing` header.
  - A signed PDF is imported only as the person who signed it, inside the same window. An unsigned one of a form that
    requires a signature is imported only with `passkeysUnavailable: true`, where the form accepts that.
  - A `SignatureUseStore` of your own may answer `"revoked"` from `record`; a `switch` over `SignatureUseOutcome` or
    `SignatureErrorCode` has new values to handle.
- `@argusvane/datum-submissions` (breaking): `receive` holds a signature to the form, as Spring Boot does. The new
  `signing` settings of a form name its `mode` (`off`, `optional` or `required`), `scope` and `statement`. **The mode is
  `off` until you set it**, and such a form refuses a signed submission, so set it for every form you sign, and again
  with each new version you register: settings belong to one version. A signature over another scope or statement is
  refused with `signature.stale` (409), a second signature on one submission, or one whose two signing times are more than
  60 seconds apart, with `signature.invalid` (422), and an unsigned submission to a form that requires a signature with
  `signature.required` (422). Before, a signature over the answers alone, made for one form, was accepted for another.
- `@argusvane/datum-submissions` (breaking): with an `envelopeVerifier`, `receive` refuses a signed submission unless its
  signature is valid. It used to keep the submission and note the failed check on the record. The codes are
  `signature.invalid` and `signature.unknown` (422) and `signature.stale` (409), as on the wire. That covers the
  `demo-none` stand-in, a passkey you have not registered, and the same signed document sent again once it was accepted.
  The answers are judged first, so a submission wrong in both ways gets the errors of its answers and is kept as
  rejected, and your server hooks do not run for one whose signature is refused. A signature entry of the wrong shape is
  `signature.invalid` too, where it was `bad_document`. `importPdf` refuses them all as well. A submission kept as
  rejected no longer uses its signature up, so the same answers can be sent again. `inspectDocument` still reports on
  any document.
- Spring Boot (breaking): `POST /api/inspect` is throttled as on FastAPI. The address limit counts each request before
  its body is read, and the per-form limit counts it with the dry runs of the same form (kind `test`; a posted
  definition whose `id` is no form key counts as one that names no form, on FastAPI too). Over either it answers 429
  `flood` with `Retry-After`. A `SubmissionThrottle` of your own is asked about these requests too.
- **A host with no signing key refuses a PDF it would have sealed** (breaking), on both hosts: 503 `server.unavailable`
  on `/api/pdf`, `/api/pdf/fill` and `/api/pdf/sign`. With `datum.pdf.seal.enabled` on and no key, Spring Boot sent the
  file unsealed and FastAPI sealed it with a test certificate. It covers a layout whose `signature` settings say
  `required`, which was a 500 `signature`, and the PDF of a stored submission: `renderSubmission` throws a
  `PdfUnavailableException` in Java, and `render_submission` answers `Unavailable` in Python. To develop on FastAPI
  without a key, pass `Datum(pdf_signer=TestSealSigner())`: posted answers are then sealed with a test certificate.
- `X-Datum-Seal-Note` (breaking) is a code, listed under Added, where it was a sentence. The constructor of `PdfSeal`
  takes the note.
- **`POST /api/pdf`, `/api/pdf/fill` and `/api/pdf/sign` refuse a layout that cannot be used** (breaking), on both hosts:
  422 `template` for a layout asked for by its id whose definition is incomplete, such as a template layout with no
  template. The answer was a 200 with a plain print of the form in place of that layout, marked only by
  `X-Datum-Layout: default`. In Java the methods of `PdfService` that print a submission throw a `PdfException` with the
  code `template`, and in Python those of `PdfService` raise a `PdfKernelError` with it. A print that names no layout
  still takes the one the form's definition chooses.
- FastAPI (breaking): `/api/pdf`, `/api/pdf/fill` and `/api/pdf/sign` answer 422 `template` for a layout whose template is
  not inline in the form, as Spring Boot does. It was a 404 `layout.notFound`.
- FastAPI (breaking): `datum.tsa.flood.failed_keys` is at most 10,000, as on Spring Boot. A larger number stops the start.
- Spring Boot (breaking): a `DataSourceProvider` implements `items(DataSourceRequest)`, and `allowed(DataSourceRequest,
  List)` when it overrides that. The request holds the source, the form it is read for, the locale, the other query
  parameters and who is asking.
- Spring Boot (breaking): a JSON route takes `application/json` in UTF-8 only. `application/vnd.example+json` or another
  charset is 415 `unsupported_media_type`, as on FastAPI.
- Spring Boot (breaking): a body of the wrong shape on the inspect and PDF routes is 400 `bad_document`, not
  `bad_request`. A definition sent to the builder with a number JSON cannot carry (`1e999`) is 400 `bad_document`, not
  422 `definition.refused`.
- Spring Boot (breaking, for code that builds these itself): `WebSettings.Api` and `ErrorMapper` take the name of the
  correlation header, and the Spring MVC and WebFlux exception handlers pass the request's headers to
  `ErrorMapper.map`.
- FastAPI and Spring Boot: `?public=` on a form's definition takes `true` or `false`; anything else is 400
  `bad_request` with `field: "public"`. FastAPI took it as `true`.
- FastAPI and Spring Boot: with problem details on, only a 500 carries `correlationId`.
- `datum-host-check` and the Java host kit: every reply is held to more rules. A Datum error's entries carry `field`,
  `code` and `message` only, and every Datum error and every reply to a write is `Cache-Control: no-store`.
- Builder: selecting a component and opening a phone's sheet are faster.
- The bundles are smaller: the CSS inside them is written more compactly (about 2.2 KB gzip off `datum-builder.js`
  and its core, 0.4 KB off `datum-form.js` and its core).
- Builder: it loads less up front: the options, messages and larger-text editors load when first opened (about
  7.4 KB gzip off `datum-builder.js` and its core). A host hears a `datum-error` (`file.unavailable`) when they do not load.
- Builder: it loads less up front: the texts only the Header & footer panel, the PDF and Journeys modes and the quick add
  use load with them (about 2.9 KB gzip off `datum-builder.js` and its core). Their keys are unchanged.
- Form: typing in a very long form is faster, most of all when the page gives it `dataSources`.
- Builder: it is quicker on a large form. Dragging over the canvas, adding, duplicating or deleting a component, and
  going back to Print each do less work, and typing in the properties panel no longer slows down once the Data
  workspace has been opened.
- Engine: `createPdfDesigner`, `createPdfTemplateDesigner`, the PDF layout condition helpers, `createPreviewDialog`
  and `createAddPopover` take the builder's words as `text` (its `{ locale, catalog }`, or a function answering it) in
  place of `textCatalog`; their `locale` words the form's content only.
- Builder: it loads less up front. The form-test runner loads with the Form tests panel (about 11 KB gzip less when the
  page opens; the first time you open Form tests it fetches about 11 KB more). The PDF theme code loads with the PDF
  side, so a builder with its PDF side off loads about 7 KB gzip less again.
- Builder: in a builder at least 1,280 px wide, selecting and editing in the Data, Logic, Languages and Print workspaces
  is quicker on a large form. The canvas and the properties panel behind them are drawn when you go back to the form, not
  at every change, so going back takes a little longer when something changed there.
- Builder: the formula box, the Variables panel and the line at the top of the Logic tab no longer offer `ancestor.` for
  a form's rules, and the formula guides no longer teach it: from inside a grid, a field that is in no grid is read by
  its id alone. `ancestor.` still works where it did: in a PDF layout's nested repeats, and for a container type of your own
  that stores an answer. The builder text `variables.scope.ancestor` is gone, and `rules.note` no longer uses its
  `{ancestor}` slot, which a translation may keep.
- Builder: Logic warns when a rule reads `ancestor.` something that never has an answer, and says what to write instead.
- FastAPI: `GET /api/data-sources/{id}` now runs your `principal` dependency. **An app whose dependency refuses
  anonymous callers now refuses them on this route too.** To keep giving lists to people who are not signed in, let the
  dependency answer `None` for them.
- Builder: the option filter rule (`filter`) is no longer offered on a component's Logic tab, because it has no effect:
  the form still offers every option. A form that has one keeps it. Logic, the inspector and the assistant's
  `check_form` warn about it, and you can remove it there. To make the options depend on another answer, use a data
  source that reads that answer.
- Browser assistants: `set_properties`, `add_components` and `replace_form` refuse to write an option filter
  (`rules.filter`) and say why. `null` removes one.
- FastAPI, Spring Boot and the Python and Java sandboxes: the server no longer reads the whole program again for each
  check or PDF. A check of a small form takes about a third of the time it took. A PDF is ready about a quarter of a
  second sooner, which is about a tenth of a PDF with fonts. The host compiles its own copy of each program once at start
  and keeps the result in memory. Each run still gets a fresh sandbox, with the same limits and answers. Health and the
  status say how the runs load each program, as `sandboxProgram` and `pdfProgram`: `compiled`, or `text` with the reason,
  as for a runtime of your own that cannot compile. A stand-in runtime that answers runs itself, in a test for example,
  now sees one extra run per program at start and must answer it with nothing: `ProgramCompiler.isCompile(run)` (Java) and
  `datum_sandbox.protocol.is_compile(run)` (Python) tell which run it is.
- **A rule module has no `eval`, no `Function` and no `import()`, in the page's sandbox and on every server (ADR 0186).**
  This is a breaking change for a module that uses one, and for one that bundles a library that does. The name `Function`
  does not exist, so a library that only reads `Function.prototype`, or finds the global object with
  `Function('return this')()` as many utility libraries do, stops with `Function is not defined` as it loads, and every
  submission of that form fails on a server. Check each bundle with `certifyWasmPlugin`; the validation page has a small
  shim for such a library. One that builds functions from text (some template engines and schema validators) needs a build
  that does not. `instanceof Function` fails too; use `typeof f === "function"`, and `f.constructor` is undefined. On
  FastAPI and Spring Boot a module that calls `import()` and does not handle the refusal fails its run (503). An error
  thrown while a module loads there no longer names the line, one that does not parse is now reported with the module's
  id and version, and a runtime of your own whose guest module has no `bjson` refuses a run with a rule module.
- `datum-security-check`: a new case, ISO-09, checks that a rule module cannot make code from text.
- `datum-host-check`: the texts say that the hardening case HRD-04 needs a host whose run fails on an `import()` nobody
  handles, or whose answer frame refuses extra output. A Node host on the page's sandbox does neither: nothing is forged
  there, but the run answers as usual, so the case fails.
- Spring Boot: Datum's OpenAPI documents say the same on Spring MVC and on WebFlux. WebFlux gains the groups'
  descriptions, the type of every parameter and the `WWW-Authenticate` header of the timestamp server's 401; Spring MVC
  gains the description of a passkey's id. A 304 no longer claims a body, and the `ETag`, `Retry-After` and
  `X-Datum-Removed-Locales` headers are plain references to their shared definitions. The descriptions are annotation types
  of the bindings (`...spring.openapi`, such as `PdfOperations.FillPdf`).
- A delivery's body is `{ document }` and nothing else, on every host, for a dry run too; a check adds `scope` and
  `pageId`. **A bare envelope is now 400 `bad_document`**, where Spring Boot took one on `POST /api/submissions` and the
  dry run and FastAPI on `POST /api/submissions`: send `{ "document": envelope }`. **Any other member beside the
  document is now 400 `bad_document`** too: the removed `submissionKey`, and the `logLevel` Spring Boot's dry run took
  (set `datum.host.log-level`, or a `HostOptionsCustomizer` for one form). In Java, `SubmissionService.test()` no longer
  takes a log level. In Python, `submit()` on the submission services wants the wrapper as `validate()` and `test()` do.
  A Node host reads a delivery with `parseReceiveRequest(body)`, new in `@argusvane/datum-submissions`.
  `datum-host-check` and the Java host kit check all of it (SUB-09, SUB-10, DRY-04). The database scripts `V200__datum_submissions.sql` and
  `V201__datum_submissions.sql`, which made and dropped a table nothing used, are gone: recreate any development
  database that ran them.
- Engine: a builder mode is no longer lent `textCatalog()`, and `createJourneyBuilderMode` and `createPdfBuilderMode` no
  longer take it. `textWords()` answers the builder's language and catalog together. The builder's own `textCatalog`
  property stays.
- Java hosts: every settings type makes a changed copy the same way, with `toBuilder()`. The `withX` methods of
  `FormsSettings`, `UiSettings`, `PdfSettings`, `TsaSettings`, `PasskeySettings`, `WebAuthnSettings`, `WebSettings`
  and `EngineSettings`, and of their parts, are gone: write
  `PdfSettings.defaults().toBuilder().fonts("all").build()` for `PdfSettings.defaults().withFonts("all")`, and
  `new TsaSettings.Signer(true)` for `withSelfSigned(true)`. `SandboxSettings` has `toBuilder()` too, so you can change
  one setting of the ones your properties made.
- Spring Boot: the `@ConfigurationProperties` classes of `datum.tsa`, `datum.webauthn`, `datum.runtime`, `datum.host`,
  `datum.pdf`, `datum.forms`, `datum.builder` and `datum.jdbc` are immutable records, as the `datum` one is. No property
  changes its name, type or default. Code that reads one of these beans calls `properties.path()` for
  `properties.getPath()` (a slot wait is `slotWait()`), and nothing can set a value on one, or make one with no
  arguments: start from the settings instead, `properties.toSettings().toBuilder()` or `TsaSettings.defaults().toBuilder()`.
  A group with nothing under it (`datum.tsa.flood:` alone in `application.yml`) now reads as not set; it stopped the start.
  Actuator's `configprops` endpoint no longer lists `datum.runtime.verify-max-bytes` when it is not set.
- `@argusvane/datum-conformance-suite`: `withPdf()` and the type `RunnerReportContext` are exported beside
  `withEndpoint()` and `withBuilder()`, so a script can merge every runner's results, in any order. `contextFor()` is no
  longer exported.
- FastAPI (breaking): `GET /api/forms/{key}/translations` answers `{ "catalog": { ... } }`, as Spring Boot does and as the
  builder saves it, in place of the bare catalogue. **A client of your own that read the bare catalogue now reads `catalog`.**
- Spring Boot: `If-Match` on a builder save and on a translations save is read strictly, as FastAPI and the wire docs say.
  **A weak tag (`W/"..."`), an empty value, a tag without its quotes or any other text is now 409 `form.outdated`**, where
  it used to match or to save without a check. Send the `ETag` as you got it. Builder pages already do.
- Builder saves: a save removes from the translations the languages the stored definition declared and the new one does not,
  on FastAPI too, whether or not `X-Datum-Locale-Changes` names them. On both hosts a create only checks that header.
- Spring Boot: `X-Datum-Locale-Changes` is checked strictly: `null` for a list, a language named twice or renamed to itself,
  two renames to one language, more than 64 languages or 8 KiB is 400 `bad_document`. So is what a body may not hold: a
  member named twice, a number too large for a double or half a surrogate pair.
- Builder saves: both hosts call a text blank when the engine does. A `version` of nothing but no-break spaces is
  `definition.version.invalid` on Spring Boot too, and a translation of nothing but those is left out of the catalogue.
- Builder saves: both hosts refuse a definition with no `id`, `version` or `schemaVersion` as `definition.id.invalid`,
  `definition.version.invalid` or `definition.schemaVersion.invalid`, and say which member it is in `kernel[].where`
  (`definition.id`, where Spring Boot said `definition`). FastAPI used to save a definition with no `version` or
  `schemaVersion`.
- FastAPI: a definition the builder refuses says why in the kernel's own words, a definition nested too deeply says where
  (`kernel`), and a type no component draws gives a sentence in `warnings`, as on Spring Boot. A hook that reads
  `BuilderSaveCandidate`'s findings sees the same words.
- Spring Boot: `kernelWarnings` lists the kernel's structure warnings beside its formula warnings, each as
  `{ code, where }`, 200 at most, and a save lists `removedLocales`, as on FastAPI.
- Spring Boot: `field` on `catalog.invalid` is a JSON Pointer (`/fr/components/name/label`), as on FastAPI, and is left out
  when the problem is the whole catalogue.
- Saving translations: the body `{ "catalog": ... }` is unwrapped only when `catalog` is its one member, on both hosts.
  Another member beside it is 422 `catalog.invalid`.
- Spring Boot: a passkey challenge or registration on a site where passkeys are not set up is 503 `signing.not_set_up` for
  a visitor too, before the sign-in is asked for.
- Spring Boot: a form repository that cannot save says so before the definition is checked (501 `forms.readOnly`). A
  `FormDefinitionRepository` of your own that cannot save answers `true` from the new `readOnly()`.
- `datum-host-check` and the Java host kit: fifteen new cases. BLD-05 to BLD-14 hold a host to the builder's and the
  translations' wire rules, FRM-05 checks that nothing can be written with the builder off and that Datum gives no
  answer of its own there, and PKY-05 to PKY-08 cover a passkey request's shape, contexts, tokens and the answer of a
  site where passkeys are not set up. **A host of your own may fail them on its first run.** BLD-07 leaves a form
  named `datum-tck-<number>` on the host.
- **Spring Boot: `POST /api/pdf/sign` always seals with the server's own key**, as FastAPI does. It used a throwaway
  test certificate unless `datum.pdf.seal.posted-answers` was on. That setting now covers `/api/pdf` and
  `/api/pdf/fill` only, on both hosts. A host with no signing key answers 503 `server.unavailable`.
- **The body of `/api/pdf`, `/api/pdf/fill` and `/api/pdf/sign` is `{document, layoutId, locale, options}` and nothing
  else**, on both hosts. Any other member, and a member of the wrong shape, is 400 `bad_document`. FastAPI ignored other
  members; Spring Boot answered `bad_request`.
- **The PDF routes answer 409 `form.outdated`** for a document made for another version of the form, as a submission
  does. FastAPI answered 422.
- **Timestamp server: past `datum.tsa.flood.failed-keys` wrong keys, every request from that address is 429** until
  `datum.tsa.flood.window` ends, whatever key it carries and with none. FastAPI still let the right key through, and
  Spring Boot always counted wrong keys over an hour.
- Timestamp server: both hosts count tokens and wrong keys over a fixed window. It opens at the first one, and everything
  counted in it is forgotten together when it ends; on Spring Boot each count used to expire by itself. `Retry-After` is
  what is left of the window: Spring Boot answered the whole window, and FastAPI never more than an hour. A `TsaFlood`
  of your own can answer it with the new `retryAfter`.
- Spring Boot: a timestamp server with `access=open` reads no key, so a wrong one no longer gets a 401.
- Spring Boot: a 503 of `POST /tsa` carries `Retry-After`, the timestamp certificates are `application/x-pem-file`, and
  `/tsa/certificates` is 503 while the signing key is not set up, as `/tsa/certificate` is.
- Spring Boot: `X-Signed-By` and `X-Datum-Layout` are percent-encoded with `%20` for a space, and `X-Signed-By` is the
  certificate's common name alone, not its whole subject.
- Spring Boot: when the PDF program refuses a form (`template`, `render_limit`, `unknown_component`, `conformance`,
  `attachment_budget`) the answer is 422 with that code, and an unknown layout is 404 `layout.notFound`, never a 500.
- Spring Boot: `/api/pdf/verify` takes `application/pdf` only; `application/octet-stream` is 415.
- The verify report carries every member of a signature on both hosts, null when there is nothing to say.
- Java: `TsaSettings.failedKeysPerHour` is `failedKeys`, and the constructors of `TsaEndpoint` and `PdfSeal` changed.
- Java: a `PdfException` for a refusal of the PDF program answers from `code()` and `httpStatus()` what the wire says:
  `layout` is now `layout.notFound` (404), a refused form is 422, and a word such as `font` is `internal`.
  `kernelCode()` still gives the program's own word.
- **`POST /api/inspect` takes `op` and one of `definition` or `form`, and nothing else**, on every host. Any other member,
  an `op` that is not `public`, `check`, `inspect` or `test`, or a body out of shape is 400 `bad_document` (Spring Boot
  answered `bad_request`, and took a body with no `op` as `inspect`; FastAPI answered 503 for an unknown `op`). The program's own refusal is a 200 with `ok: false`, where it was
  a 503.
- **A submission's `locale: null`, and a `pageId: null` beside `scope: "journey"`, are 400 `bad_document`** on every host;
  Spring Boot took both and FastAPI the second. Leave the member out instead. Spring Boot's check also refuses a locale that
  is no language tag, where it judged the answers in English.
- Spring Boot: a document whose form version is missing or not a string is 400 `bad_document`, not 409 `form.outdated`. A
  check's `scope` or `pageId` inside the envelope is 400 on every route.
- FastAPI: a signed wrapper whose payload holds a check's `scope` or `pageId`, or `signatures` that are not a list, is 400
  `bad_document`, as on every host. It was 503 `signing.not_set_up`.
- Spring Boot: the `warnings` of an accepted submission list only what the application's validators found. The sandbox's own
  warnings are no longer among them; a check and a dry run still show them.
- Spring Boot: a 422 lists only the findings that block, on a submission and on the PDF routes. Warnings and
  information were among them. `SubmissionRejectedException.errors()` still holds every finding.
- Spring Boot: `SubmissionSignatureCheck` has `isSetUp()`, true unless you override it. A signed document whose verdict
  from your own check is neither `VALID` nor a refusal is now refused as `signature.invalid`; `CandidateSubmission.signed()`
  says whether a document is signed.
- **Spring Boot: `datum.webauthn.verify` and `datum.webauthn.forms.<key>.verify` are gone**, with `verify` in `FormSigning`
  and `PasskeySettings.FormSettings`. They let through a signature that could not be verified, which no host does now.
  Remove them from your configuration: the application does not start with a `datum.webauthn` property it does not know.
- FastAPI: **`SubmissionService.test` takes no `log_level`**, in its async form too. Set `datum.host.log_level`, or give one
  form's runs another level with a host options customizer.
- `@argusvane/datum-submissions`: **the HTTP mapping answers the wire's codes**: `form.notFound` for `unknown_form`,
  `form.outdated` for `version_superseded`, `bad_document` for `payload_too_large`. The errors the service throws keep
  their codes. A form the service knows at a version that is not registered is `version_superseded`, not `unknown_form`.
- `@argusvane/datum-submissions`: a document nests at most 64 levels, as on every host: `MAX_BODY_DEPTH` (256) is replaced by
  `MAX_DOCUMENT_DEPTH` (64). A check's `scope` or `pageId` inside the envelope is refused. An accepted reply leaves
  `receipt` out when there is none, and a 422 lists only what blocks, with its message.
- `@argusvane/datum-submissions`: `SUBMISSION_ROUTES.inspectDocument` is `POST /api/submissions/inspect`, since
  `POST /api/inspect` asks about a definition.
- Spring Boot (breaking): Datum's routes no longer answer `HEAD`: 405 with `Allow`, as on FastAPI. The asset routes do,
  and `host.json` and `datum-host.js` now answer it too, where they were 404.
- Spring Boot (breaking): `If-None-Match` is read by its grammar on a definition and on the translations, as on FastAPI. A
  hash without its quotes, or a list that holds anything but tags, no longer earns a 304.
- Spring Boot (breaking): a read of a definition or of the translations with an `If-Match` that names another copy is 409
  `form.outdated` with the current `ETag`, as on FastAPI. It was ignored.
- Spring Boot (breaking): a body with a NUL character in a member's name is 400 `bad_document`, as on FastAPI. A text may
  still hold one, written `\u0000`.
- FastAPI (breaking): a raw NUL byte inside a JSON text is 400 `bad_document`, as on Spring Boot: it is not JSON.
- FastAPI (breaking): `GET /api/forms/{key}/translations` takes the form's id alone, as on Spring Boot. `id@version` is
  404.
- FastAPI (breaking): a key of a translation catalogue is at most 190 UTF-16 units, as on Spring Boot. It counted
  characters, so a key of more than 95 emoji was accepted.
- Java (breaking): `FormsApi.definition` and `FormsApi.translations` take a request's `Preconditions` in place of the
  `If-None-Match` text.

### Removed

- `datum-form.js` (breaking) loads about 14 KB gzip less at start, 6% of it. These exports left it, `window.DatumForm` and the
  package's `./form` entry:
  - `standardComponentDefinitions`, `standardComponentTypes`, `mergeComponentDefinitions`, `standardFieldCapabilities` and
    `cssClassCapability`. Import them from `datum-builder.js` or `datum-engine.js`. A page with only a form can give its own
    component type `capabilities: []`. The registry `createComponentRegistry` builds, from any file, now holds a
    standard type's name and version only.
  - `basicPrintTheme` and `datumPrintTheme`, which left `datum-builder.js`, `window.DatumBuilder` and the package's root entry
    too. Set `form.printTheme = "datum"` (or `"basic"`, the default) instead; the themes load the first time a form prints. A
    theme object still works.
  - `createAgentPdfSigner`, `agentPdfSignerFor`, `listAgentCertificates`, `PdfSigningAgentError` and
    `DEFAULT_PDF_SIGNING_AGENT_URL`, which left `datum-builder.js`, `window.DatumBuilder` and the root entry too. Import them
    from `datum-pdf.js` (`@argusvane/datum/pdf`) when the person asks to sign:
    `const { createAgentPdfSigner } = await import("./datum-pdf.js");`.
- `verifyRegistration` is no longer exported from `datum-form.js` or `datum-builder.js` (or `window.DatumForm` and
  `window.DatumBuilder`, and the package's `./form` and root entries). This is a breaking change for a host that
  imported it from there. It is a server's check: `datum-form.js` now loads about 3.9 KB gzip less at start, and
  `datum-builder.js` about 3.6 KB. Import it from `@argusvane/datum/webauthn` (`datum-webauthn.js`) instead, where it is
  unchanged and synchronous: `import { verifyRegistration } from "@argusvane/datum/webauthn";`. The types `RegistrationVerdict` and
  `VerifyRegistrationOptions` come from there too (`RegistrationVerdict` is still exported by `datum-form.js`).
- Engine: `<datum-form-host>` is gone, with its form texts (`validateLabel`, `printLabel`, `printAnswers`, `printBlank`,
  `printFilled`, `pdfLabel`, `downloadPdfLabel`, `pdfLayoutLabel` and `pdfLayoutAutomatic`) and the `validate`,
  `print` and `pdf` icon names. No published file ever defined the element. A page that wants a Print, Validate or PDF
  button draws its own beside `<datum-form>` and calls `print()`, `validate()` or `downloadPdf()`. The form text
  `localeLabel`, which nothing on a form showed, is gone too.
- Engine: `FormRuntime` no longer takes `pluginRegistry`, `submissionHandlerRegistry`, `serverValidationRunner`,
  `serverServicesProvider`, `semanticStateResolver` or `draftCompatibilityPolicy`. Pass plugins, with the submission
  handlers they contribute, as `pluginPlatform`; run server hooks in `@argusvane/datum-submissions`, which keeps its own
  `serverValidationRunner`. A submission mode's `serverValidation` now only requires the server's versions in the
  submission's version context; it runs no check. The `PLUGIN_INITIALIZE_FAILED` event, which only the removed
  plugin path raised, is gone too, as are the `beforeInitialize` and `afterInitialize` hooks of a plugin platform.
- The draft format no longer has `state.touched`, a list that was always empty. A draft that still holds one restores
  as before, without it. `FormRuntime`'s state loses `touched` and `validation.lastValidatedAt` with it.
- Three settings nothing acted on: a slot's `allowNested`, a property editor field's `disabledWhen`, and a data-source
  provider's `privileges`.
- Engine: the renderer's `errorPresentation` option, which no element could set. The definition's
  `accessibility.focusFirstError` says whether the first error takes focus, and `error-summary` on `<datum-form>` where
  the summary goes.
- Engine: `FormRuntime.containerErrorCounts()` and `formulaErrorPolicy()`, `PluginRegistry.initializeAll()`, and the
  accessibility options `announceErrors`, `focusFirstError` and `keyboardMode`, which nothing read. The PDF document
  model's table cells lose `colSpan`, which no layout wrote.
- Engine: about 40 exports that only tests used, such as `foldPdfTableChildren`, `parseValidationMessageCatalog`,
  `FIELD_CAPABILITIES`, `buildPdfSignRequest` and `parseCssRules`, and `createFetchTimestamper`: a `PdfTimestamper` is
  one POST of `application/timestamp-query`, which a host writes itself.
- Java hosts: members nothing used. `DataSourceOptions.storedKey`, `SignedText.digestHex`,
  `TimestampRequestDraft.hasNonce`, `PdfService.layoutSignature`, `PdfSettings.VERIFY_MAX_BYTES_KEY`,
  `DatumMediaTypes.TIMESTAMP_QUERY` and `TIMESTAMP_REPLY`, `InMemoryDefinitionSnapshotStore.DEFAULT_MAX_ENTRIES`,
  `HostOptions.addMissing` and the host kit's `TckFixtures.formBBytes`.
- Python hosts: `SnapshotNotRecordedError` (`datum_core.forms`), `jcs_digest` (`datum_core.canonical.jcs`) and
  `Datum.busy_answer()`, which nothing used. A snapshot store of your own that raised `SnapshotNotRecordedError` can
  raise any exception: the builder logs it and the save stands, as before.
- A component type's `propertyEditor`, and what a capability's `configureEditor` answers, no longer have `features` or
  `render` in their types. The builder never read either. `fields`, `sections` and `mode` are unchanged.
- Engine: `TreeEditor` no longer has `removeProperty`, `replaceConfiguration` and `editComponent`, which the builder never
  called.
- Builder: a Journeys mode has no `removeMissing()`: a question whose form field is gone is removed from its finding or
  on the canvas.
- Builder: the texts `common.stay`, `common.none`, `data.import.onlyTab` and `dataModel.select`, which nothing in the
  builder showed. A translation that still holds them is just not read, so you can remove them from your `textCatalog`.
- Engine: `createTemplateMappingEditor()` and `templateSchematicHtml()`, which the PDF guide offered to hosts though no
  published file exported them, and these `BuilderController` members, which only tests read: `previewScheme()`,
  `isRootSelected()`, `draftId()`, `leaveGuardInForce()` and `translationsDropped()`.
- Builder: `BuilderController.requestRemoveComponents()` takes a list of ids only, no longer a function that answers one.
- Builder: `DatumBuilderOptions`, the `options` of `<datum-builder>`, no longer has `title`, which nothing read.
- `datum-security-check`: PAR-06, which no runner ever carried out and every full run listed as skipped or as an
  expected failure. The vector set is now `2026.12.24-1`. A row of the divergence ledger no longer has `between`, and
  `settleAgainstLedger()` no longer takes it: the ledger is about the kernel and the program only, and it is empty.
- `@argusvane/datum-conformance-suite`: the predicate `elapsedMax`, which no vector used (a vector's `limits` hold its
  time), and the script `binding-check/matrix.mjs`, which no command ran.
- Spring Boot: the builder's refusals no longer carry a top-level `code`, `currentSha256`, `version` or `limit`, a
  translations save no longer answers `entries`, and `form.exists` has no `ETag`. None was documented. Read
  `errors[0].code` and the `ETag` header.
- Java hosts: `EntityTags.parse` is gone. `EntityTags.preconditionHolds` judges an `If-Match` header, and
  `EntityTags.isConditional` says whether it asks for a check at all.
- Spring Boot: `POST /api/pdf/fill` no longer takes a `template` in the request. The template comes from the form's layout or
  the host.
- Java: `PdfService.SealMode.TEST_FORCE`, which only the sign route used.
- Engine: thirteen helpers and constants of the renderer that nothing outside their own file used are no longer exported
  from the root or from `./render`: `labelInSentence`, `referencedComponentId`, `PDF_UPLOAD_RELATIONSHIP`,
  `base64DecodedLength`, `PDF_PALETTE_GROUP_CONTENT`, `PDF_PALETTE_GROUP_LAYOUT`, `outputIntentProfileChoices`,
  `PDF_FILL_FSI`, `PDF_FILL_PDI`, `mergePdfThemeOverBase`, `PDF_MESSAGE_ECHO_CHARS`, `pdfPlaceholderScopedPath` and
  `PDF_MIME_TYPE` (`"application/pdf"`).

### Fixed

- Builder: dropping a component whose starting content does not fit its own slots is refused with the reason, as adding it
  is. The drop placed it.
- `wasm-integrity`: after the sandbox module failed to load or did not match its hash, the next try (Try it's Retry
  included) asks for a fresh URL. It could get the same wrong copy from the browser's cache.
- The builder: adding, dropping or moving a component no longer leaves the last component's id error or style class
  warning in the inspector of the one now selected.
- Builder: a panel left open in one workspace no longer opens in the next. Each workspace keeps its own: Tests open in
  Journeys stays there when you go to Print, and is not put up in Print when a narrow window is widened. Show me on the
  form, Record and Open rule still bring the Tests panel along.
- Renderer: on a live form, tabs, steps and data grids drawn inside a grid's rows have an adapter record per row in
  `LiveForm.selfCheck()` and `adapterOf(key)`; each row's replaced the one before. `adapterOf` also answers the component
  id of a field or a group drawn in rows, with the first row's.
- Builder: dragging the first component onto a form that holds only its starting Submit button shows the blue line above
  the button, where the component lands. It was drawn below the button.
- Builder: the quick add card works in Safari: a press on a component type, or on All components, closed the card and
  did nothing. In every browser, a second press of the + that opened the card closes it, and a press on the card's own
  text leaves it open.
- Builder: a new or copied PDF layout that takes the id of a deleted one no longer brings back the deleted layout's
  translations.
- Builder: a PDF layout that cannot be renamed, copied, deleted or made the default is reported as a `datum-error`, as a
  journey is. The error was thrown into the page and the author saw nothing.
- Builder: Retry on the Tests panel's "didn't load" card loads the panel again. It did nothing.
- Builder: the document's menu opens with Down and Up on its label, and Tab closes it, as in the builder's other menus.
- Builder: on a right-to-left page the arrow keys move between the workspace tabs in the direction pressed.
- Builder: the Data workspace marks a data key that cannot be used while it is typed, on the box and to screen readers.
- `<datum-form-builder>`: clearing `locale` puts the canvas back in the form's default language. It stayed in the
  language cleared.
- Agent tools: `add_components` with `fromData` refuses fields that set a path in `managedSettings`, as it does for
  `components`.
- Spring Boot: the test of a revoked passkey (`POST /api/webauthn/passkeys/{id}/check`) is 409 `passkey.revoked`
  whatever its token is, as the [wire reference](site/docs/wire.md) says. With a token that was spent, had expired or
  was never issued it was 400 `passkey.challenge`, which told the page to try again.
- Spring Boot and FastAPI: `POST /api/pdf/verify` answered 500 to some signed PDFs whose signer's certificate is damaged.
  The report now gives such a signature no `signer`.
- Spring Boot and FastAPI: `POST /api/pdf/verify` answered 503 `wasm.execution_error` to a signed PDF with a crafted name
  in a certificate, because the PDF program's reply held half a character. It is a report now: the certificate does not
  read, and the signature is not `intact`. Text from a posted PDF that is not well formed has U+FFFD in its place, in
  every reply of the PDF program, on the servers and in the page alike.
- Spring Boot and FastAPI: `signerSource` in the verify report is null whenever `signer` is, as the
  [wire reference](site/docs/wire.md) says. It was `signature` for a certificate that does not read.
- Spring Boot: a certificate with a name in a UniversalString (UTF-32) that holds half of a surrogate pair no longer
  reads, in the verify report and in a timestamp's token, as on FastAPI. The verify report's JSON could hold the half
  itself, which a strict reader refuses. A name in a UniversalString that opens with U+FEFF keeps it, as on FastAPI.
- Spring Boot: `POST /api/pdf` answered 500 `signature` when the answers chose a layout that requires a signature, the
  form's default layout asks for none and the server has a key. It is sealed now.
- Spring Boot: a PDF layout whose `signature` block has a commitment with a blank or `null` `statement` answered 500
  `signature`. It is sealed now, with the commitment's type and no statement.
- PDF signatures (breaking): the commitment type (what the signer means: `approval`, `origin` and the rest) is written
  under its published identifier, `1.2.840.113549.1.9.16.6.1` to `.6` (ETSI TS 101 733, RFC 5126), so other PDF readers
  know it. Datum wrote and read `0.4.0.1733.2.1` to `.6`, which that standard gives to other attributes. The commitment
  of a PDF signed by an earlier Datum now reads as that number instead of a name; the signature itself still holds.
- PDFs: a PDF signed over SHA-384 or SHA-512 verifies: `digestMatches`, `certificateMatches` and `intact` compare with
  the digest the signature names. They were `false` for a genuine one, because only SHA-256 was checked.
- The two hosts read a doubtful PDF signature the same way. One that names an RSA algorithm over an elliptic-curve key,
  or the reverse, is `invalid` (FastAPI said `unchecked`). One that gives the identifier of a key type,
  `1.2.840.10045.2.1`, as its algorithm is `unchecked` (Spring Boot tried each digest).
- Spring Boot: a 400 for a body that cannot be read has a `message` in its error, as its problem details did.
- FastAPI: a timestamp token the PDF program refuses costs the timestamp, not the PDF, as on Spring Boot. It was a 500.
- Spring Boot: a 500 that is not `internal` (`signature`, a seal that could not be made) carries
  `X-Datum-Correlation-Id` and is logged under that id. It had neither. A 500 the web framework raises itself on a Datum
  route, such as a `ResponseStatusException` of yours, has the code `internal` now, not `http.500`.
- Spring Boot: a submission pre-check that refuses with a 503 of its own keeps its message. The host used to drop it.
- FastAPI: every error, and every reply to a submission, check, dry run or inspect, is `Cache-Control: no-store`.
- FastAPI: with problem details on, an error always has its `title` and `detail`.
- Spring Boot: a 500 is logged under the request's `X-Request-ID` when it sends one. It got an id of its own.
- Spring Boot: a file under the build id has its SHA-256 as its `ETag`, and a matching `If-None-Match` is 304, on both
  MVC and WebFlux. The tag is weak (`W/"..."`) for a request that accepts compression, so `server.compression.enabled`
  still compresses these files. `host.json` is `no-cache`, as the wire page says, not `no-store`.
- Spring Boot: the author's copy of a definition is always `no-store`, whatever `datum.forms.cache.definition` says.
- Spring Boot: a body sent to inspect with `1e999` or half a surrogate pair is 400 `bad_document`. It was a 503.
- Spring Boot: `GET /api/data-sources/{id}` gives the provider the page's language (`Accept-Language`) when there is no
  `?locale`, and the form and other parameters it was sent.
- Spring Boot: Actuator's `configprops` endpoint lists `datum.bindings.default`. It left the value out.
- Browser assistants: `try_it` reads and writes a design system's or a plugin's field as the field it is based on, as
  the form's own tools do. It took a mapped date, number or checkbox as text, so `5` was written as `"5"`, `true` as
  `"true"`, and any words were accepted as a date.
- FastAPI: a `?locale` that is no language tag on `GET /api/data-sources/{id}` gives the provider the page's language, as
  on Spring Boot. The provider was handed the text as it was sent.
- FastAPI: a form with exactly 10,000 components below its root can be saved, as on Spring Boot; the root was counted.
  A form with more than 50,000 options in all is refused with `option.total.tooMany`, as on Spring Boot, not
  `option.tooMany`.
- Builder: the headings "Journey" (a journey's settings) and "Journeys" (its rows in Form settings) can be translated:
  `journey.mode.settings.label` and `journey.mode.settings.title`. They stayed in English. The Form panel's heading
  also follows `textLocale` and `textCatalog` set while a journey is open.
- Builder: the title of the Languages workspace's unsaved changes question has the size the other questions' have.
- Releases: the Maven Central release no longer refuses the repository's own checkout because GitHub writes its name
  `Argusvane/datum`.
- Releases: a PyPI release that failed part way can be finished with **Re-run failed jobs**. The files the index
  already holds are skipped, after their SHA-256 is compared with the local ones.
- Offline check: it sees WebSockets. A page that opens one to another host now fails the check. A WebSocket opened
  inside a web worker or a service worker is still not seen.
- Offline bundle: `--version` must be the version of the packages in it, so a bundle cannot carry a wrong label.
- CI: every merge to `main` is tested, also when merges come close together.
- CI: a temporary failure at GitHub or Maven Central no longer fails a build at once. The runtime download is retried,
  and Maven retries rate limits and gateway errors for longer and keeps its downloads when a later check fails.
- CI: the nightly fuzz run includes the assistant's seeded tests of table cells and undo.
- Builder: Move to… no longer leaves the page unresponsive when you change workspace while it loads for the first
  time. It now opens only if the canvas is still on screen, and not over a question that came up meanwhile.
- Builder: the "?" beside a setting on the Print workspace's card has an edge in forced colours (Windows High
  Contrast), as the inspector's does.
- Builder: the line under the Form panel's Formulas setting stays in the builder's language after a choice; it
  turned to English.
- Builder: a line break an input method asks for while composing a word in a Note on paper no longer writes the
  note before the word is done, as the inspector's boxes already wait.
- Spring Boot: a check (`POST /submissions/validate`, `SubmissionService.validate`) of a form with no journeys, or one
  that opens as the form, judges the whole form, as the other hosts do. It refused every such form with
  `journey.unknown`. A page check with no journey to be judged by is 400 `bad_document`.
- Spring Boot: a data source provider that fails in `exists` or `validatesAnswers` answers a submission with 503
  `server.unavailable`, as one that fails in `items` or `allowed` does. The provider's own 403 or 404 reached the person
  filling the form. The sources of a request share one deadline, and each is asked `exists` and `validatesAnswers`
  once, not twice. `DataSourceOptions.forValidation` replaces `withAnswersFree`.
- Spring Boot: a PDF is made when a data source provider answers with its own 403 or 404 (a `DatumException`): the
  source's answers print as stored, as they do when it fails in any other way. The refusal ended the print.
- Spring Boot: a PDF prints the label of a choice whose options come from a data source. It printed the stored value,
  unless the component's id was the source's.
- FastAPI: a PDF is made under `datum.host.formula_errors` and `datum.host.risky_patterns`, as the check of its answers
  is, so a form the host accepts under `warn` or `allow` can be printed. The day it prints for `today()` is the one in
  `datum.host.time_zone`.
- Spring Boot and FastAPI: a PDF prints a design system's or a plugin's field as the field it is based on (a
  `gcds-checkbox` as a checkbox). It printed the bare value.
- Form: a field whose own type is mapped to `file`, by the definition's `kinds` or by the design system's, takes files
  as a `file` field does; before, it took none, so a required one could never be sent. A type mapped by the definition
  prints its files too. A type mapped to `text` or `textarea` shows its character count.
- Form: with a slow draft store (`draft-store="server:…"` or your own), an older save no longer finishes last and
  replaces newer answers. Saves go out one at a time, and one still waiting when the page is left is sent at once.
- Form: `clearDraft()` waits for a save already on its way, so a cleared draft no longer comes back.
- Form: while a data source is slow, a list shows the newest options it was given; it could go back to older ones that
  had arrived late.
- Docs: the `beforeValidation` and `afterValidation` hooks are described as they run: not for the check of one field as
  the person leaves it.
- Builder: the Journeys and PDF designers are worded in the builder's language (`textLocale`), like the rest of the
  builder. They followed the form's language, so a French builder showed them in English over an English form, and an
  English builder showed them in French over a French one. The messages the form, a journey or a PDF layout makes
  itself, such as a refused insert or a class name that is not valid, follow the builder's language too. Labels, journey
  names and layout names still read in the form's language.
- Builder: texts that stayed in English whatever the host's `textCatalog` said now follow it: the box that adds a
  journey and the page shown before there is one, the notes on the Journey card in Try it, "Kept in the browser" under a
  page-only field, why "On paper only" is not offered, what is wrong with a formula and what it reads as in the
  properties panel, and what the PDF overview finds.
- Builder: a layout's card in the PDF overview says a rule written as a formula in words ("when Country is CA"); it said
  "a custom condition". The fields in the rule, and the layouts in its problems, are named in the language the form is
  shown in, as the card's title already was.
- Builder: the journey map's buttons follow keys a host adds to the catalog it already set, once it sets
  `textCatalog` again. They kept their old words until the host set a new object.
- Builder: a host's `textCatalog` can give the plural forms its language adds to English (`.zero`, `.two`, `.few`,
  `.many`), as the guide says, for counts and for places in an order ("1st"). They were ignored, so a Polish builder
  read "3 problemu" for "3 problemy". `BuilderTextCatalog` accepts them.
- Builder: Quick add no longer adds a component, or closes, on the Enter or Escape that an input method (Chinese,
  Japanese, Korean) uses to pick or cancel a candidate in its filter box.
- Builder: the formula box's Field, Function and Helpers menus open with Enter, Space, Down or Up (the keyboard puts
  focus on the first item, or the last for Up), walk with Down, Up, Home and End, close with Escape (also from the
  button) and with Tab. A mouse press still leaves focus in the box.
- Builder: Data's "?" beside Checks on the server looks like the inspector's, pale when open, and has the inspector's
  larger touch area on a phone; Header & footer's "Not applied" has the dot the other panels draw, on a line of its
  own above Discard and Apply.
- Builder: Escape during a drag on a template PDF's page, or a touch the browser takes back, cancels the drag instead
  of adding or moving an area, and a second finger no longer leaves a stray draft rectangle or changes the first
  finger's drag.
- Builder: Copy in Data and in Try it says whether it worked, including on a page with no clipboard (one not served
  over https or from localhost); Data used to say nothing there. The message goes when the view or the answers change,
  and Copy no longer redraws Data's JSON, so folds and a selection stay.
- `@argusvane/datum-submissions`: the CSV export and the statistics read the answers in a data grid or a repeating
  section. They came out as missing, or as the answer of a field outside the rows that shares the data key. Such a
  field's column is now headed by where its rows are kept (`items.qty`, not `qty`) and holds every row's answer,
  joined with `|`; the cell is empty when no row has an answer. In the statistics every row's answer counts, and the
  field is complete in a record when at least one row answers it.
- `@argusvane/datum-submissions`: paging through records goes on from where it was when the last record of the page
  before has been deleted. It started again from the first page. A cursor with no `|`, or with nothing on
  one side of it, answers an empty last page.
- `@argusvane/datum-submissions`: a record is found by its document's digest however many records came after it, when
  a PDF is imported and when a document or a PDF is inspected. Only the newest 5,000 were searched. An import also
  finds the accepted record when a refused one with the same digest is newer.
- `@argusvane/datum-submissions`: when a delivery with several passkey signatures cannot be stored, every signature's
  use is given back, also when the failure came while they were being recorded, so sending it again is not taken for
  a replay or a copied passkey.
- `@argusvane/datum-submissions`: `IndexedDbSubmissionStore` tries to open its database again on the next call after
  an open failed. Every call failed until the page was reloaded.
- FastAPI and `@argusvane/datum-submissions`: a PDF prints the label of a choice whose options come from a data source,
  in the PDF's language ("Canada", not `ca`), as Spring Boot does. A host that already gives its sources
  (`data_sources`, `optionSnapshot`) changes nothing. In FastAPI, `render_submission` now asks those sources, and prints
  the stored value of one that fails or is late. Of a list over 500 options, the PDF is given only the chosen ones.
- Spring Boot: a PDF prints the stored value of an option whose label is blank. It printed nothing for the answer.
- Spring Boot: in a PDF, a choice from a list over 5,000 options prints the label of an answer among the first 5,000. The
  PDF listed none of the options and warned that the source had failed.
- PDFs: a choice named `toString` prints its own options in a form that also has a choice from a data source.
- Builder: the properties panel says what draws a component you have just added ("Drawn by …") when the one selected
  before it was of the same type. The line was missing until the panel was next redrawn.
- `@argusvane/datum-submissions`: most genuine PDF signatures that could not be checked are no longer called invalid.
  Signatures by a P-521 key are checked, and so are those over a SHA-384 or SHA-512 digest. These are now
  `unverifiable`, with the reason: one with an algorithm this verifier does not know, one read where there is no WebCrypto (a page served over
  plain http), one that carries no signer certificate, and one Datum cannot read at all (its signer named by key
  identifier, no signed attributes, damaged, or prepared and never completed). `checks.digestMatches` and
  `checks.certificateMatches` are `undefined` when they were not checked. A genuine signature over
  a hash as long as one of the SHA-2 hashes, such as SHA3-256 or SHA-512/256, can still read `invalid`, because Datum
  takes it for that one, and so does a document timestamp (`ETSI.RFC3161`).
- `@argusvane/datum-submissions`: a PDF whose signing time is not a real date is judged by whether the certificate is
  valid now, as one without a signing time is. The certificate's dates were not looked at, so an expired one could read
  `valid`.
- Engine: `verifyWithWebCrypto` also checks P-521 keys and SHA-384 and SHA-512 signatures, and takes a
  `digestAlgorithm` for a signature algorithm that names no hash. `false` now means only that the value does not verify:
  it throws when it cannot check (no WebCrypto, no signer, an unknown algorithm or curve), where it answered `false`, so
  a host that calls it catches that. Its answers for the P-256, P-384 and RSA signatures over SHA-256 it already checked
  are the same.
- Builder: moving a field into a data grid or a repeating section, by dragging, by Move to… or with the assistant,
  keeps the formulas in that grid that read it working: `rate` becomes `row.rate`, in the same undo step. They kept the
  old name, and the form could not be opened.
- Builder: when a field moves into a grid and a calculation or a default outside the grid reads it, the builder says so
  over the canvas, on the component with the rule and in Logic, with what to write instead. The form cannot open with
  such a rule. Only Logic said anything, and it said that no field stored the value. The assistant's `check_form` lists
  such a rule too; it called the form clean.
- Builder: duplicating a group that holds a grid and its total gives a copy that adds up its own rows. The copy's
  `pluck` named the original's column, so its total was always 0.
- Form: with a `draft` key, the last words typed before the person follows a link, reloads or closes the tab are saved.
  Everything typed since the last pause of 300 ms was lost, in the browser's storage and on a server. An autosave that
  `clearDraft()` cancelled is not sent as the page is left. The save can overtake an earlier one still on its way, so a
  server should keep the draft with the later `updatedAt` (see Drafts in the docs).
- Form: in Safari, a dropdown of Datum's own look, the language switcher's too, is as tall as the text boxes and has their
  corners and padding (it was 22 px high, under the 24 px a target needs). Its arrow is now drawn by Datum in every
  browser, in the text's colour; in forced colours the browser's own is kept. A rule of yours on any class of the
  dropdown (`.datum-form__control`, `.datum-form__control--box` or `.datum-form__control--select`) can now affect the
  arrow. One that sets `background` removes it: set `background-color` instead. One that sets `padding` removes the
  room kept for it, so long text runs under it: set `padding-block` and `padding-inline-start` instead. The
  `color-input-bg` and `control-padding` tokens keep both.
- Print: tables print in the print theme's text size and line height, as in the document `datum-print` hands a host. They
  printed at the browser's own. The rows of a printed data grid are about 13% taller, so page breaks can move.
- Form: moving between steps no longer scrolls smoothly for a person who asked for reduced motion.
- Docs: the security header pages name `frame-src blob:`, which the builder's PDF preview needs. Under the policies they
  gave, the preview was an empty panel.
- Spring Boot: a timestamp token that carries two certificates over the same key, a renewed one beside the old, is
  judged by the one it names. It could read as a token that does not name its signer.
- FastAPI: the verify route checks an RSA signature labelled with the plain `rsaEncryption` identifier, as `openssl cms`
  and other tools write it. Such a signature read `unchecked` and not intact.
- FastAPI: a signer whose own certificate is listed in `datum.pdf.signing.trust_anchors` reads `trusted` while the
  certificate is valid, as on Spring Boot. A self-signed one, such as another Datum server's seal, read `self_signed`.
- `@argusvane/datum-submissions`: a timestamp signed with SHA-384 or SHA-512 is checked with that hash
  (`checks.timestampVerified`). It was always reported as not holding. As with a SHA-256 timestamp, its time is now used
  as the signing time, under the rule for timestamp authorities below (Security). So a PDF whose timestamp is from after
  its certificate expired can go from `valid` to `invalid`, and, when you list the timestamp's authority, one whose
  timestamp is from before the expiry can go from `invalid` to `valid`.
- Browser assistants: a whole table written with `set_answers`, or a row added with `edit_rows`, no longer fills or
  empties the cells an assistant may not write: read-only, disabled, hidden, calculated and file columns, and a table
  inside the row. Such a cell keeps what that row number held, or stays empty in a new row, and a value given for it is
  refused under the cell's own path (`items[0].approved_by`). An uploaded file or a prefilled value in the row is no
  longer lost. When every value given is refused and the table stays as it was, the call answers `nothing-written`. Try
  it in the builder (`try_it`) follows the same rule.
- Browser assistants: `set_answers` and `try_it` can fill a single cell of a column that is shown by another value of the
  same row. They refused it as hidden.
- Browser assistants: a table that holds a file column can be written whole. Any value for the file cell refused the table.
- Builder: a dialog (Edit options…, Edit messages…, Open larger, Move to…, a delete question) closes when code or an
  assistant changes the workspace under it. It stayed open where nobody could see it, and the page did not respond.
  What was typed in it and not applied goes with it. The same goes for a dialog of a side panel that code closes, and
  for the Unsaved changes question in Data when the page hides Data.
- Builder: a dialog of the properties, Form, Header & footer or Tests panel stays open, with what is typed in it, when
  you turn a tablet or make the window narrow. It was hidden there, and with a side panel's the page did not respond.
- Builder: Try it does not start while a dialog of the builder is open. An assistant that started it hid the dialog, and
  the page did not respond. The assistant is now told why, and what is typed in the dialog stays.
- Builder: Ctrl+K no longer opens the command palette over a dialog. Going to another workspace from there left the
  page unresponsive. `openPalette()` does nothing either while a dialog of the builder is open.
- Builder: the properties panel names the component in the language you pick under Show the form in, at once.
- Builder: Ctrl+K and Ctrl+S work after a click on a part of the builder that is no control, after a command that goes
  to another workspace, and, in Safari, after a click on a button. The builder had lost the keyboard focus.
- Builder: the keyboard focus stays on the row you press in the outline, so Ctrl+Z works there more than once, and on
  the tab you press in the properties panel. It goes back to Delete when you cancel its question.
- Builder: Enter on the canvas, and Edit on a phone, put focus on the first setting, not on its "?". Add logic puts it
  on the first rule; it left it on the button.
- Builder: the tabs of the properties panel and the Form panel are one Tab stop. Left, Right, Home and End move between
  them, and Enter or Space opens one.
- Browser assistants: a change whose result is too long to return (over 64 KB: some 370 components added at once, or 200
  answers of 100 characters) answers `ok: true` in short, with `truncated: true`, some of what it touched, what it
  refused or could not undo, and where to read it.
  It answered `too-large`, as if nothing had happened, so an assistant could add the same components twice.
- Browser assistants: undoing puts a removed table row back where it was, whether or not the table's rows can be
  reordered. It went to the end, so Undo all and Stop could leave the assistant's own row in the table.
- Browser assistants: a row added with `edit_rows` to a table with a default or a calculated column can be undone, and
  removed again. The values the form filled in counted as the person's. In the builder's Try it (`try_it`) such a row, a
  recalculated cell, or a row added beside ones the page gave, made the next fill of the table refuse with `person-data`.
- Browser assistants: `end_session { undo: true }` on a form names each change it could not undo in `warnings`, as it does
  on a builder.
- Browser assistants: `navigate` checks its `reveal` field before it moves. A wrong one moved the page and then answered
  `unknown-field`, so a second try moved it twice.
- Browser assistants: in the Journeys and PDF designers, `open` is refused `unsaved-draft` while an edit there is not
  applied. It opened the Save or Discard question over the person's work and said the workspace was not available.
- Browser assistants: a table that keeps its rows under another name than its id (its Saved as setting) goes by either name
  in every form tool and in `try_it`, and `describe_form` counts its rows as answered.
- Browser assistants: `add_components` and `replace_form` refuse a label, or another text setting, that is not a string,
  as `set_properties` does. Translations are written with the `languages` tool.
- Browser assistants: the builder tools' descriptions name the data grid by its type id, `dataGrid`, and
  `list_component_types` with `detail: "full"` answers in pages (`truncated`, `nextOffset`) instead of `too-large`.
- Builder: Data reads a design system's or a plugin's field as the field it is based on. A GCDS, Ontario or Alberta
  date and a Quebec select showed as "Value", and had no type, format or choices in the JSON Schema. A component that
  holds no answer, such as a notice, is no longer listed or exported as one. The formula box, and the test editor's
  suggestions, offer such a field's options and values too. Forms without such fields read as before.
- Builder: a form's own JSON Schema or example, read back in Data's import, shows a checkboxes group's options as on the
  form when a value has a space or a symbol, or is a number ("under 18", "65+", "1"). They were listed as new, and
  could not be added.
- Builder: Write a test no longer sets a field the form calculates, which made a test that could only fail. For a rule on
  a calculated field it writes the answers the calculation reads, for you to fill in; where the
  calculation reads a grid's rows, it writes only a comment, and you add the row answers. A rule on `row.sku` sets the
  cell stored as `sku` in its own row; it could set a field outside the grid with that name, or nothing. A calculation in
  a grid that reads no cell of its row answers one, since an empty row calculates nothing. Where the calculation or a
  field it reads may be hidden by a show rule, the expected value is left for you to fill in.
- Builder: moving a field out of a data grid or a repeating section keeps the formulas that read it working: `row.rate`
  becomes the field's id. It became the place the answer is stored, so with a data key, or in a container that groups
  its answers, the formula was always empty. A field and a formula that reads it may also move together, out of a grid,
  into one, from one grid to another, or into and out of a grid inside a row. So may a component that stores no answer,
  such as a text block or a fieldset: its rule reads the field in the row it moves into.
- Builder: moving a field from one grid to another no longer changes formulas there that read a different field with the
  same data key.
- Builder: when a field moves into a grid and a rule outside the grid that is not a calculation reads it (Visible when,
  Enabled when, Read-only when, Required when, Valid when, an option filter, a step gate or a row limit), the builder
  warns over the canvas, on the component with the rule, in Logic and in the assistant's `check_form`, with what to write
  instead. The form opens, but the rule never finds an answer to read, and nothing said so.
- Builder: renaming a field in a grid, giving it a data key or duplicating a group that holds the grid is followed in
  formulas that read one row by its place (`items.0.rate`), as it is in `pluck(items, "rate")`. Removing the field lists
  those formulas among the rules that use it.
- A dropdown with a long option no longer runs past its form. On a narrow page, such as a phone, it grew as wide as
  its longest option and off the screen, while the text box above it stayed in the column. It now takes the column's
  width, and the text is cut before the arrow. A dropdown with short options is the width it was.
- The language switcher, alone or in a header or footer group, and a text or number box with a prefix or suffix no
  longer run past a narrow form either. A long prefix or suffix now wraps onto more lines, leaving room to type;
  inside a data grid cell it stays on one line, as before.
- Ontario binding: reaching a radio group with Tab no longer shows its first option as chosen while nothing is stored, and
  that option can be chosen by Space or a click afterwards. A click on a read-only group no longer moves the mark.
- GC Design System and Alberta bindings: a date's month, and Alberta's select, show the stored answer when a rule, a draft
  or the page sets it after a person picked another. They could show January for November, or nothing, and the next edit
  of the day then stored the wrong month or no date.
- Alberta, GC Design System and Fluent bindings: a select and radios show the stored answer and the current options when
  the list comes late from a data source or changes, and so do Alberta's checkboxes, which could tick other options than
  the stored ones. Alberta's options and month names, and the choice shown in Fluent's closed dropdown, follow a change
  of language.
- Fluent binding: a disabled radio group shows its stored answer.
- Form: a field whose design system loads after the 3 second limit is finished once it has loaded, so a disabled or
  read-only one is so on screen too and its help is read out. The line "Part of this form did not finish loading" goes
  once every part has loaded.
- FastAPI: checking one page of a journey works when the application has its own `validators`. While a later required
  page was still empty, they were handed no answers at all: a right page could be refused, or answered 503, and a wrong
  answer could pass. They now get the answers given so far, and only what they say about that page is shown. On such a
  check, answers of other pages may be missing, or may be ones the sandbox refused (a wrong type, out of range, an
  option the person may not pick), so a validator should trust only the answers of `scope.component_ids` and check the
  type of any other before using it. When there are no answers to hand over, the reply has a `server.skipped` note, as
  on Spring Boot.
- FastAPI: four start messages about stores kept in memory (`datum.W004`, `datum.W009`, `datum.E001`, `datum.E002`) no
  longer advise a SQL engine, which Datum for FastAPI does not have. They say to pass your own store.
- Spring Boot and the Java sandbox: a sandbox that was stopped starts again, and so does one whose start failed. It
  answered "The sandbox run was cancelled by the host before it answered.", so a Spring context that was stopped or
  paused and brought back failed to start, and so did a test suite whose tests go back to a cached context. A sandbox
  that was closed says so when it is started. A run cancelled by a stop holds its slot until it ends, and counts as
  stuck when it does not.
- PIV signing agent, macOS: the signing dialog shows accented letters, dashes and quotation marks as
  written. Every character outside plain ASCII was garbled, including the quotation marks around the page's words.
- PIV signing agent: a passphrase-protected key, or a key file replaced since the agent started, that does not belong to
  the certificate is refused at the signature (`device_error`, "… is not the key of the certificate in …"). The agent
  signed with it, and the signature did not verify.
- Docs: the server examples (validate, fill, PDF and sign, in Python, Node, Java and C#) send the form's `kinds` map to
  the program with the form, and so do the sandbox examples. Without it a design system's or a plugin's field
  (`gcds-date`, `gcds-checkbox`) was not checked: a wrong date or an unanswered required box was accepted. If you
  copied one of them and your form has such fields, add the map to your request.
- Docs: the validate server example runs. Its rules file ends in a semicolon, which the endpoints did not allow for, so
  they answered every submission with 503 `wasm.execution_error`.
- Docs: the Java server examples start about 90 seconds sooner. Their three first runs were made while the class was still
  being set up, so each waited out its 30 seconds and warmed nothing up. If you copied one, call the first runs from
  `main`.
- Builder: a form test keeps its lines when a field it names is moved into a data grid or a repeating section. They were
  rewritten with empty brackets (`items[].rate`), which no test can hold, and stayed broken when the field was moved
  back.
- Builder: Write a test answers a field inside its own limits (smallest and largest value, text length, dates), so the
  test shows what the rule does. Where it finds no such value, as with a pattern, it leaves the line for you to fill in.
- Builder: setting `builder.panel` from code no longer hides a question or an editor open in the properties panel and
  leaves the page unresponsive. In a builder narrower than 1,280 px, where the two share one place, the panel stays as
  it was until the dialog is answered. A browser assistant is told so in `notDone`.
- Alberta binding: a screen reader no longer reports fields and buttons as unavailable while they can be used. A radio group
  that a rule disables can no longer be used.
- Alberta and GC Design System bindings: a text field or text area with a character limit reads out its error, and in
  Alberta its help and notices too, not only the limit. Québec binding: a single checkbox with a hint reads out its error.
- Alberta binding: a data grid's help and error are read out with the grid, and in the table layout each column has its
  name, with the required mark, over its own cells.
- GC Design System binding: a form in more than two languages, or in two that are not English and French, shows a language
  switcher that reaches all of them.
- GC Design System, GOV.UK and Ontario bindings: a journey page shown because the one asked for could not be opened says
  so. In the GC Design System and Ontario bindings, a page whose Continue waits for a check says that too.
- GC Design System and GOV.UK bindings: when the error summary is shown at both ends of a form, a screen reader announces
  it once.
- GOV.UK, Bootstrap and USWDS bindings: the help written for a set of tabs is shown and read out.
- Builder: the line above Apply names a rule with a mistake in its formula as its own section does. It called "Valid
  when" `validWhen`.
- Docs: the formula pages no longer say that a `filter` rule limits the options of a choice field, and the list of what
  **New rule** offers in Logic is right.
- Python sandbox: a sandbox used in a process forked after its start (`gunicorn --preload`, Celery's default pool) is
  refused with `SandboxForkedError`, 503 `server.unavailable`, and `status()` is down; the message says to start one in
  each worker. On Linux a run there had no time limit; on macOS the worker crashed. A new sandbox in such a worker is
  refused too, where its start never ended. Its `stats()`, `slot_limit()`, `pdf_kernel` and `pdf_runnable` answer there as
  a sandbox that is down does, where they could wait for ever or say that a PDF can be made.
- Form builder: the message that the JSON editor didn't load can be translated (`shell.load.failed.json`). It was always
  English.
- `@argusvane/datum-conformance-suite`: `withEndpoint()` keeps the PDF and builder sections of the report it is given.
  It dropped them, so a script of your own that ran the endpoint last lost them. The command line was not affected.
- `datum-security-check`: a run that could not finish stays INCONCLUSIVE (exit code 3) when another run follows it. An
  endpoint run whose writes were refused, with `--builder` or `--pdf` after it, could end as PASS and exit 0. So could
  a builder run whose cleanup was incomplete, with `--pdf` after it. `withEndpoint()` and `withBuilder()` had the same
  fault in a script of your own.
- FastAPI: a builder page shows the translations saved for the form. The page reads `catalog` from the host's answer, which
  FastAPI did not send, so the Languages workspace showed none of the site's own wording.
- FastAPI: `savedAt` is in UTC, to the second (`2026-01-02T03:04:05Z`), as on Spring Boot.
- FastAPI: a language code longer than 190 characters is refused in a catalogue and in `X-Datum-Locale-Changes`. A second
  `X-Datum-Locale-Changes` header, or a member named twice in it, is refused too. A catalogue may nest 12 levels below the
  form or an owner, as on Spring Boot, where the last level was refused.
- Spring Boot: `options.pdfa` of a PDF route takes a level such as `2b`, as the documentation says. It was refused.
- A PDF template that starts as a PDF and holds none is refused with `template` (422). It was an `internal` error (500).
- **Spring Boot: a signed submission is no longer accepted with its signature unchecked.** On a host without the passkey
  module, or without its `rp-id` and `origins`, a signed document was judged as though it were unsigned and stored. It is now
  503 `signing.not_set_up`, on a submission, a check, a dry run and the PDF routes. Where passkeys are set up, a signed
  document was still accepted unchecked for a form whose signing mode is `off`, and for an `optional` one when no passkey
  made its signature. Both are now 422 `signature.invalid`, as is a second signature beside a good one: only a document
  whose one signature verifies is accepted.
- `@argusvane/datum-submissions`: a signed submission is refused with `signing.not_set_up` (503) when the service has no
  `envelopeVerifier`, where it was stored with the signature marked unverifiable.
- Spring Boot and FastAPI: a journey id that is not a string is answered as a journey the form does not have
  (`journey.unknown`).
- FastAPI: a warning that names no field leaves `field` out of the reply, where it was `null`. A page check whose run
  names no components of the page is 503 `validator_unavailable`, where every finding of the form was answered.
- The wire reference says what the hosts do: which refusals come before the answers are judged, how a document's levels are
  counted, when a document counts as signed, and every status of the dry run and of `POST /api/inspect`.
- FastAPI: the verify route checks an RSA signature that names no digest (`rsaEncryption`) with SHA-384 and SHA-512 too,
  as Spring Boot does. A genuine one was reported as `invalid`.

### Security

- FastAPI and Spring Boot: a rule module could import the engine's own modules (`qjs:std`, `qjs:os`, `qjs:bjson`), and so
  write to the run's output, sleep, or make QuickJS read bytecode it does not check. What it did ended with its own run.
  It can import nothing now, and each run with a rule module checks first that the engine refuses. Rule modules are
  still trusted code: review them as you review the server's.
- Releases: the PyPI packages are built with a pinned, hash-checked build backend and checked with the pinned
  `twine`.
- `@argusvane/datum-submissions`: a PDF signature is trusted only when the signer's own certificate is this server's or
  one you list in `trustedCertificates`. Any trusted certificate the file merely carried was enough, so a signature made
  with a stranger's key read `valid` and `trusted` once the server's public certificate was put beside it. If you listed
  an issuer's certificate, the signatures of those it issued certificates to are no longer trusted and read
  `unverifiable`: list each signer's certificate instead.
- Spring Boot and FastAPI check a design system's or a plugin's field (a `gcds-date`, a `gcds-checkbox`) as the field
  it is based on. Both left the form's `kinds` map out of the check, so any answer to such a field was accepted: an
  unticked required box, a date that is no date, a number out of range. Submissions these hosts wrongly accepted
  before are now refused; forms without such fields are unaffected. The conformance suite holds every host to it
  (CTX-07 against a live server, SUB-08 in `datum-host-check`): its fixture form has a new field, so install it again
  before a run.
- Spring Boot: the verify report no longer calls a signer `trusted` only because its certificate chains to one of your
  `datum.pdf.signing.trust-anchors`: the certificate must also be one that may sign documents. The key of a web server
  certificate from the same CA could sign a PDF that read `trusted`. **Some signers that read `trusted` now read
  `unknown`**: a certificate with an extended key usage that names neither documentSigning nor emailProtection (a vendor's
  own purpose included), or with a key usage without digitalSignature and nonRepudiation. To keep trusting one, list the
  certificate itself as an anchor. FastAPI already asked this.
- Spring Boot: the signer of a signature that is not intact reads `unknown` in the verify report, as on FastAPI. A
  changed file could still show its signer as `trusted` or `site`.
- Spring Boot counted a timestamp whose token names a signature algorithm it does not know: the verify report said
  `verified: true`, and a seal kept a token from a named server. Such a token is now not verified, with the problem
  `signature`. The same holds for an algorithm that does not fit the signer's key. FastAPI took a token whose algorithm
  names another digest than the token does; it is refused now too, and Spring Boot refuses it as well.
- `@argusvane/datum-submissions`: `checks.timestampVerified` is `false` for a timestamp whose signature algorithm names
  another digest than its token does, or is a key's identifier (`id-ecPublicKey`). It was `true`.
- Spring Boot: the client of a named timestamp server (`datum.pdf.signing.tsa.url`, `TimestampClient`) checks the token
  it is given. A token over other data, with a signature that does not verify, or without the certificate that signed it
  is now a `sealing.timestamp` warning; before, it went into the seal and the reply said `X-Timestamped: true`.
  **A server that signs in a way Datum does not check now costs the timestamp too**: its tokens must be signed with RSA
  (PKCS #1 v1.5) or ECDSA (P-256, P-384 or P-521), over SHA-256, SHA-384 or SHA-512. For one that signs with
  RSASSA-PSS, Ed25519 or SHA-3, the log says that its token is signed in a way this host does not check.
- Spring Boot: credentials written into the address of the timestamp server (`https://user:password@host/`) no longer
  reach the log, the PDF's warnings or a failed start's message. This needs a `/`, `?` or `#` in the password to be
  percent-encoded: a bare one ends the host, and the rest can still be shown. The text of the settings records
  (`PdfSettings.Tsa`, `PasskeySettings`) masks the bearer token, the password and the passkey secret.
- `@argusvane/datum-submissions`: a timestamp of an authority you do not list no longer makes up for a certificate
  that was expired, or not valid yet, at the time the signer gives. A signature does not cover its timestamp, so
  anyone could add one from before the expiry, by an authority of their own, and the PDF read `valid`. The time the
  signer gives must now fall inside the certificate's validity too (the time of the check, when the signer gives
  none). Such a PDF is now `invalid`. To rely on an authority's time alone, put its certificate in
  `trustedCertificates`. The list is one for both: that also trusts it as a signer, and a timestamp by a signer you
  list counts as a listed authority's. A signer who backdates the time they give is still not caught by this.
- Browser assistants: no tool result holds a value the form hides in a table, or what an uploaded file contains.
  `describe_form`, `get_answers`, `set_answers`, `edit_rows` and `undo_agent_changes` returned the rows of a table whole,
  with the hidden cells and the bytes of uploaded files, and so did `try_it` in the builder. Each cell is now judged in
  its own row: a hidden one is left out, a file is its name, type and size, and an answer no field of the table answers
  for is listed under `withheld`. `get_answers` also no longer gives a journey page's own answer while it is hidden, nor
  `get_options` what is picked in a hidden choice. Forms without browser assistants (`agent` in `features`) are not affected.
- Spring Boot, and any JVM host that uses `TimestampClient`: the credentials for a timestamp server
  (`datum.pdf.signing.tsa.bearer-token`, or `basic-user` and `basic-password`) are no longer sent over plain `http` to
  another machine. **An application set up that way now stops at start**: use an `https` address, or remove the
  credentials. An `http` address on the same machine still works. FastAPI already did this.
- Spring Boot, and any JVM host that uses `TimestampClient`: a bearer token with a line break in it (from a secret file
  that ends in one, say) no longer reaches the log and the PDF's warnings. **The application now stops at start** with a
  message that does not show the token; before, every PDF was sealed without its timestamp.
- FastAPI: data source lists are sent with `Cache-Control: private, no-cache`, as on Spring Boot, so a proxy or a CDN
  does not keep one person's list and give it to another.
- PIV signing agent, Linux: a page's title or statement can no longer add lines of its own to the signing dialog (a
  written `\n` became a line break in zenity and kdialog), and a title or certificate name with `&` or `<` no longer
  leaves zenity's Sign / Cancel dialog without its text. On macOS the dialog's text is now passed to `osascript` as
  arguments, so other programs on the computer can see it in the process list while the dialog is open, as on Linux.
  It never holds the PIN or passphrase.

## [0.5.0] - 2026-12-21

### Added

- Builder: the properties panel notes two settings that work against each other, in a quiet line under the box,
  which the box is described by. Disabled ticked while an "Enabled when" rule is on: "An “Enabled when” rule is on:
  wherever it runs, it decides instead of the Disabled tick.", under Disabled and under the rule on the Logic tab.
  Hide label ticked with a Placeholder and no Description: "With the label hidden, the placeholder is the only
  prompt on screen, and it goes once there is an answer.", under both. Answers may be free text ticked with no data source set: "No
  data source is set, so nothing is freed: the answer is checked as if this were off." Each note follows the edit as
  you type and goes with Discard. A note is advice, not a problem: Apply goes ahead, the footer does not count it,
  and the assistant's `check_form` does not report it. `inspectorClashNotes(node)` returns them.
- Builder: a select's choices can say what they do. A choice in a component's property editor takes a
  `description` (`PropertyEditorChoice.description`, translated as its label is). The inspector and the Print
  workspace's card show the chosen choice's sentence in a quiet line under the box, which the box is described by;
  it follows the choice as you pick, and goes back with Discard. The setting's "?" lists every choice that has one
  under its help, and a select whose choices have descriptions gets a "?" (and counts for "Show all help") even
  with no help of its own. The filter finds a setting by those words, and the assistant's `get_component` returns
  each choice's `description`. "When hidden" has one for each of its three choices.
- Builder: a "Show set only" toggle beside the filter box in the properties panel and the Form panel. With it on,
  the tabs step aside and the panel lists only the settings that hold a value, the rules that are on and the Style
  options that are chosen, from every tab, each under its tab and section ("Field · Content") and editable there.
  A Look is listed in place of the CSS classes it writes, and "Check the answer as" in place of the pattern it
  fills in. A line under the box says how many are set, and how many of them are not applied yet, or "Nothing set
  yet." A setting you clear stays listed until you turn the toggle off or select something else, so it does not
  vanish while you work on it; an empty box is not listed after that, while a tick you take off one that was
  applied is (the form stores it as off). The toggle stays on when you select something else; text typed in the filter box narrows the
  list further. In the narrower Form panel the toggle sits on the line under the box.
- Builder: a section's heading in the properties panel and the Form panel stays at the top of the panel while you
  scroll through that section, with its card's top edge and corners, until the next section's heading takes its
  place; a box you move back up to is scrolled clear of it, and a section you fold by its heading there comes to the
  top of the panel. A folded section says after its name what is set in
  it ("Set: Disabled, Autocomplete"), or what it holds when nothing is ("Holds: Data key, When hidden"), two names
  and then how many more; a screen reader hears every name. Which sections start open is unchanged.
- Builder: "Open larger", a button under a long text's box in the properties panel and the Form panel, opens the text
  in a dialog with one large box, under the setting's name and help. An HTML block's Content always has it; the
  other texts written in sentences have it past 160 characters, and one-line settings such as Pattern, an image's
  URL and CSS classes past 40, the button coming and going as you type. Done puts the text back in the panel without
  applying it, so Apply and Discard still govern it. Cancel, Escape and × ask first when the text has changed. Enter
  is a new line in Content and does nothing in the other texts.
- Builder: "Show all help", in the ⋯ menu beside the component's name in the properties panel and the Form panel. It
  opens the help behind every "?", on every tab, and keeps it open as you move to other tabs and components. A line at
  the top, "Showing help for every setting.", has a Hide button; Hide and unticking the menu item both close all of
  it, help you opened one at a time included. A "?" pressed meanwhile closes or reopens its own help only. Each panel
  has its own switch, which lasts until the page reloads. A component with few settings does not offer it, nor does
  the JSON view. The ⋯ menu is therefore there for a host that leaves the `json` feature out, and its keys are a
  menu's: the arrows, Home and End move between its items, Tab closes it, and Down or Up on the ⋯ opens it.

### Changed

- Builder: while a "Required when" rule is on, the properties panel says it under Required, in the sentence the
  Logic workspace lists it with ("Require Email address when Contact me by is Email"), with Edit, which opens the
  rule on the Logic tab with focus in its formula. The Required box is described by the line. It follows the rule
  as it changes on the Logic tab, in the filter's results, in the Logic workspace, and with Apply, Discard, Undo and
  Redo, and it is worded in the builder's own language. Until the Logic workspace's code has loaded (it is still
  loaded on demand, and the panel does not wait for it), and for a formula that code cannot put in words, it says
  "Has a rule". With Required ticked as well, it adds "With the tick on it is always required; the rule counts only
  with the tick off.": a rule adds to the tick and never takes it away. New builder texts:
  `inspector.requiredRule.hasRule`, `.ticked`, `.edit` and `.editOf`.
- Builder: two short settings that go together share a row in the properties panel and the Form panel, each
  keeping its own name, "?", help and problem under its own box: Prefix and Suffix, Min length and Max length,
  Keyboard and Spell check, a Number's Minimum and Maximum, a data grid's Minimum rows and Maximum rows, an
  image's Width and Height, and a PDF layout's page size and orientation, header and footer band heights, and a
  box's, table's, area's, image's and signature's sizes and positions. Where the panel is too narrow for two
  usable boxes they sit one under the other as before, by the panel's width and not the window's: numbers and
  short texts pair from 15.5rem of panel content (the properties panel's usual 300px, a phone), selects from 20rem
  (the panel dragged wider, a 390px phone); the 240px Form panel and the panel at its narrowest stack them. Tab
  takes the first, then the second. The filter and "Show set only" draw both side by side when they list both,
  and one alone when they list one.
- Builder: an open "?" (one setting's help, and every one under "Show all help") is drawn in the pale accent with
  an accent edge instead of a solid dark dot, in the properties panel, the Form panel and the Print workspace's
  card; in forced colours it keeps a Highlight ring.
- Builder: on a phone, the settings sheet's top row names the component it holds, and its type, between the grab
  and Close, where the row held only the grab; a long name is cut short with an ellipsis. The name follows a
  rename as it is typed in Label, and Apply, Discard, Undo and another selection. The sheet is named by it for a
  screen reader, where it was "Settings". The panel's own head no longer repeats the name there, so the settings
  get that row: the ⋯ menu ends the filter's row, after "Show set only" (in the JSON view, which has no filter, it
  keeps a row of its own). A tap anywhere on the row, the name included, still raises or lowers the sheet, and a
  drag from anywhere on it moves it. The side panels' sheets (Form, Outline, Components and the rest) are as
  before. The properties panel says the title as `sheetTitle` and raises `builder-sheet-title` when it changes.
- Builder: on a phone, the properties panel's footer shows only while there is a change not applied or a problem to
  report, as one row: "Not applied", Discard and Apply. The rest of the time the settings have its room, and the
  first character typed brings it up, with the box typed in kept whole above it. Delete moves into the panel's ⋯
  menu there, last and after a separator, and asks first as before; a component that can be deleted always has the
  menu on a phone. With a change waiting, Escape on a section heading or in an empty filter box now asks "Discard
  changes?" as it does in a box, instead of leaving it to the sheet's "Changes not applied". On a computer, "Not
  applied" takes a line of its own above Delete, Discard and Apply, so the three stay on one row at the inspector's
  default width; Apply no longer wraps onto a second row of its own there. The Form panel, which has no Delete,
  keeps "Not applied" beside its buttons.
- Builder: more settings say what they do under their "?": Description, Placeholder, Required, CSS classes, an
  HTML block's Tag, a container's Hide label and Disabled, a data grid's Description, Add, Remove and Reorder rows
  buttons, and the form's Description. Disabled says that an "Enabled when" rule decides instead of the tick
  wherever the rule runs (it said "Always disabled"); the same sentence is in the GC Design System, Ontario, Québec
  and Alberta bindings. A data grid's Layout no longer repeats its choices and no longer says the table depends on
  the form's width (the grid's own width decides). Shown has no help of its own; its choices say what each does.
  Leave out of PDFs says a generated PDF draws no field for it, that a template layout's mapping and a placeholder
  still write its answer, and points to On paper for printing from the browser (it said "Never printed"). Note on
  paper says it prints only when When a rule hides it is Always. Calculated value says the person filling the form,
  not the author, cannot type over it, and only where the rule runs in the browser. The ID's help names the Saves to
  line by its name (it said "Saved as").
- Builder: a select's choices are named in a few words, and what each does is the sentence under the box. "When a
  rule hides it" offers Always (was "Always, with a note while a rule hides it"); PDF rendition offers Default, Text,
  Field, Ruled, Check mark, Checklist and Image (each was the name, a dash and what it draws); Keyboard offers None
  (was "None (the page draws its own)"). The words moved out of the names became sentences, and When a rule hides
  it, Shown, a data grid's Layout, Keyboard and PDF rendition say what each choice does, in the inspector and in the
  Print workspace's card. The values stored are unchanged, so a form reads as before. The PDF workspace's own
  rendition picker keeps its one-line names. `PdfRenditionCatalogEntry` gains an optional `name` and `description`
  for a picker that shows a sentence under a short name; `label` is unchanged.
- Builder: in the properties panel and the Form panel, the rows that stand for a list say what is in it. Options
  names the first two options and counts the rest ("3 options: Alberta, British Columbia, +1"), in the form's default
  language, an option without a label by its value; Validation messages names its codes the same way ("2 codes:
  required, pattern"). The names stay on one line, and a screen reader hears every one. Saves to wraps, so a long
  path shows in full instead of being cut off; its keys are unchanged. In the PDF designer, "Values written to the
  PDF" shows the first six answers of a longer list, how many of them all are mapped ("3 of 12 mapped"), and a "Show
  all 12" button that opens the rest in place until another component is selected.
- Builder: the texts written in sentences (Description, Tooltip, Note on paper, Empty text, Pattern message,
  Alternative text, and an HTML block's Content) are boxes that grow with their text, from one line to four, then
  scroll inside themselves, in the inspector and in the Print workspace's Note on paper. Their keys are a one-line
  box's: Enter applies and Escape asks. A line break cannot be typed there and a pasted one becomes a space, while
  one already stored is now kept and shown instead of being lost at the next edit. An HTML block's Content is source
  text in a fixed-width font, where Enter starts a new line.
- Builder: in the Languages workspace, a long text's cells are boxes that grow with the text, from one line to four,
  then scroll inside themselves: the texts written in sentences, HTML (an HTML block's Content, a header or footer
  HTML part, in a fixed-width font), a text with a line break, and any text whose default wording is over 40
  characters, the long built-in texts among them. Other texts keep a one-line box, and the columns keep their widths
  while you type. Enter is the workspace's as before: it never starts a new line, and in the one-language view it
  moves on to the next text that needs you. A pasted line break becomes a space, except in HTML; one already stored
  is kept and shown. What is stored and exported does not change.
- Builder: Escape no longer throws away the edits waiting in the properties panel, the Form panel or the Header &
  footer panel. It asks "Discard changes?", with Keep editing (in focus) and Discard, on every device, and either
  answer puts focus back on the control you were on. Escape in a formula box no longer discards either; there it
  only closes the suggestions. A panel's Discard button still discards without asking. On a phone the sheet stays
  open on either answer.
- Builder: in the properties panel and the Form panel, the filter box sits above the tabs, under the name, and the
  ⋯ menu (Edit JSON) moved from the end of the tab row to the end of the name's row. The JSON view no longer shows
  the filter box, which did nothing there. Tab now reaches ⋯,
  then the filter box, then the tabs.
- Builder: the filter box in the properties panel and the Form panel searches every tab, not only the open one.
  From two letters on, the tabs step aside and the panel lists the settings that match by name, with the rules and
  Style options among them, each under its tab and section ("Style · PDF") and editable there. Settings that only
  mention the words in their choices or help are behind a line, "Also in choices or help", that opens to them. A
  line under the box says how many settings match by name (or, when none does, how many mention the words), or that
  nothing matches and where it looked, with Clear at its end.
  Everyday words find settings too ("mandatory" finds Required, "readonly" finds Disabled), and a host can reword
  them with the builder's other texts. One letter no longer filters, the filter empties when you select something
  else or open the JSON view, and a subject with fewer than eight settings (a journey's route, a PDF text) has no filter box.
- Builder: a generated PDF layout's own settings in the PDF workspace's Form panel are in six sections, Page,
  Accessibility, Archival (PDF/A), Attachments, Signature and Appearance, instead of one long section called
  Settings. Each setting keeps its place in the order and its default; the filter's results name the section a
  setting is in ("Settings · Page"). The agent's `get_component` on a layout's root reports each setting's new
  section (`pdf-page`, `pdf-accessibility`, `pdf-archival`, `pdf-attachments`, `pdf-signature`, `pdf-appearance`)
  where it reported `settings`.

### Fixed

- Builder: a box in the properties panel that grows with its text (Description, Tooltip and the others written in
  sentences) comes wholly into view when Tab or Shift+Tab reaches it. The browser brought only its caret into view,
  which could leave the box's top edge under the section's heading stuck at the top of the panel.
- Builder: on a phone, the on-screen keyboard no longer covers the bottom of a sheet. While it is up, the sheet
  that is up (the settings sheet, a side panel's, the menu drawer, Logic's rule and Data's row) sits on top of it,
  no taller than what is left in view, so its footer (Not applied, Discard, Apply) and the box being typed in stay
  visible; the box is scrolled back into view when the keyboard moves the sheet. The height you chose for the sheet
  is kept: it is back at it when the keyboard goes. The options editor, the larger text editor and the builder's
  prompts keep to the part of the builder above the keyboard, the box being typed in in view. The shell follows
  `visualViewport` only while a sheet is up; with no keyboard, on a computer, or in a browser without
  `visualViewport`, nothing changes.
- Builder: with the properties panel's ⋯ menu open, a click on the tab already open closes the menu. It stayed on
  screen, and the next click on ⋯ did not close it either.
- Builder: the properties panel's ⋯ menu closes when another component is selected, and on a press anywhere outside
  the panel. It stayed open over the component selected next.
- Builder: Enter and Escape in the properties panel's filter box no longer apply or discard the edits waiting in
  the panel. Enter there does nothing, and Escape clears the filter.
- Builder: Enter on a button in the properties panel (a tab, ⋯, a "?", Discard, Delete) presses the button. It
  applied the edits waiting in the panel instead, and the button did nothing.
- Builder: on a phone, an Escape that discards the edits in the properties panel or the Header & footer panel leaves
  its sheet open; the next Escape closes it. One Escape threw the edits away and closed the sheet with them.
- Builder: the properties panel's filter box keeps its caret where it was when the panel redraws around it. The
  caret jumped to the start of the text.
- Builder: the properties panel's filter box takes the settings that do not match off the screen. In a browser they
  stayed where they were under any section that held a match, and only a section with no match went away.
- Builder: the count of problems in the properties panel's footer takes you to the problem when its section is
  folded. Folding a section by its heading and then pressing the count left the section folded and the focus where
  it was.
- Builder: an options or messages editor left open when a host or an agent clears the selection is gone for good. It
  came back by itself, with what had been typed in it, when the same component was selected again.
- Builder: on a phone, the buttons of the questions the properties panel and the Form panel ask ("Discard changes?",
  a delete, edits not applied) are 44px tall, like the panel's other buttons. They were 36px.

## [0.4.0] - 2026-12-16

### Security

- The signing agent (`tools/piv-agent`) closes the connection after it refuses a request. It kept the connection open
  with the refused request's body unread, so the body was parsed as the next request: a page whose origin was denied
  could send one there under an allowed `Origin`. A signature still needed the person's approval in the dialog.
- A choice that shares its data key with a text box ("Other, please specify") is held to its options again while
  the text box is hidden and withheld: until now the validation program skipped the key's option check whenever the
  definition had such a text box, so with it hidden any value or JSON shape was stored on the choice's key. Among
  choices sharing a key, one the form hides and withholds no longer admits its options for the others.
- A host context or external data value that is itself not a plain object (a session class whose fields are
  getters, a `Map`, a `Date`, a function) is refused before the run, as one nested inside already was: it crossed
  as `{}` or a string, and every `host.` rule read no answer, so a field required for admins only was enforced for
  no one. `@argusvane/datum-submissions` refuses such a `hostContext`, at any depth, with `HostContextError`.
- A data grid cell's per-row `validWhen` is read in every row up to the grid's row cap, and no row past the cap is
  accepted unchecked: a row whose answers were all withheld is a row all the same (the browser posts it as `{}`), so
  500 of them and one more are refused as `rows.max`. Until now such rows used up the cap unseen and the row after
  them was stored without its check.
- A calculation loop through the cells of one row (`row.n + 1` on `n`, or two cells that read each other through
  `row.`) is a cycle like one among the form's own calculations: the browser refuses to open such a form, where it
  threw from a later write, and the validation program answers `formula.invalid` whatever is sent, also when the
  cell is hidden and its answer withheld.
- A row calculation that reads a cell hidden in its own entry (`row.qty` with `qty` hidden there) is worked out over
  no answer, in the browser and in the validation program: a forged envelope that carried the hidden answer had it
  read and the result kept, and the browser sent a result worked out from an answer it withheld.
- A calculation cycle the browser refuses to open a form for (`a` reads `b`, `b` reads `a`) is refused on the server
  as `formula.invalid` even when the recompute settles: seeded with the sent values, it settled on whichever result
  the sender chose.
- `clientDerived` follows a value taken on trust into and out of a repeating section: a section total over an entry
  calculation kept as sent, and an entry calculation over a form calculation kept as sent, are listed with it.
- A data grid's `rows.min` counts a filled row on the server only inside the grid's own row list, as the browser
  does: an answer posted at a stray row index past the row cap (`lines[600].qty` under the default cap of 500) fills
  no row. Until now the validation program counted it, so a submission the browser could never hold met the
  minimum on the server. A stray index below the cap is still a row, as it is in the browser, which fills the rows
  between.
- A calculation or default (`rules.value`, `rules.defaultValue`) that reads a data key no component of the form owns
  is a structure problem, `rule.readsUnownedKey`, named at `rules:<id>:<key>`. The browser read a value a host set
  under such a key (`setValue("campaign", …)`) and the validation program never read it, so a required field the
  browser had filled was refused on the server. Now the form element will not open such a form, `check` fails it so
  a host refuses it at registration, the validation program refuses every submission to it, and the builder's Logic
  view shows it. Reads under `host.`, `row.`, `ancestor.` and `component`, and reads of a section's or a column's
  answers, are not affected. A form that reads a value the host supplies should read it as `host.<key>`.

### Fixed

- The quick add card's component icons are drawn at their size, in the middle of their tinted tile: they were
  stretched across the whole tile, nearly twice as large, so they read heavy and covered the tint.
- On a narrow canvas, the sheet's row no longer draws its middle (Try it's "Stop recording", the steps) over the
  zoom: the row's ends take the room they need and the middle the rest. Under 400px of row the zoom keeps zoom out
  and in, Fit having its key (0).
- Try it on the bar is a plain button named for what a press does (Try it, Back to editing), not a toggle: a screen
  reader heard "Back to editing, toggle button, pressed". Its state is `data-trying`, no longer `aria-pressed`.
- On a phone, a designer's own actions (Preview PDF) are in the menu drawer under the designer's name, not under
  "From the page", which holds the page's slots alone. Under 360px a designer's back title is its arrow alone (its
  name still read), where it was squeezed to a letter, and a drawer row's words wrap rather than lose their end.
- A strip item's tooltip no longer shows over its own open panel (Add's lay over the Components filter).
- A container's quick add + can be pressed: it sat exactly on its last field's +, so it never could, and a tab or a
  step had none in reach. It is at the start of the container's bottom edge now, shows while the pointer is anywhere
  on the container, and a container in a container has its + a step further along. Each + is named for its place
  ("Add after Country") rather than "Add a component here", as a tip too.
- The selection toolbar no longer covers half of the + in the gap above a narrow selected component: that + moves
  along its edge, clear of the toolbar.
- The quick add's + no longer shows on a phone or a touch screen after a tap.
- Undo and Redo pressed in the quick add card's filter undo the filter's typing, not the form.
- The quick add card stays inside the canvas: it ran under the inspector, and opened from A on a tall component
  it covered the sheet's row. A component whose bottom is out of view is scrolled to first.
- The quick add card closes when the canvas or the form changes size under it, and closing by itself (a scroll, a
  zoom, an undo) leaves focus on the canvas, as does adding after the unsaved-edits prompt: it fell to the page.
- On a narrow canvas, the sheet's row folds its widths behind "⋯" into a card again: the card drew in the row.
- The sheet's row lines up with the sheet when the inspector or Try it is open: it was off by up to a drawer's width.
- On a 320px phone, the selection toolbar's Delete is in view.
- The workspace tabs fold into their menu wider than 1280px too when they do not fit, or would cut the document's
  name or labels (a designer's bar, a page's own controls), and the bar's end wraps rather than running over the
  workspaces.
- On a phone, Tab follows the bottom bar's order: it went through the strip in its desktop order.
- A selection toolbar button the builder hides (Add logic, where the page turns Logic off) is hidden: the button's
  own `display` kept it showing.
- The validation program writes an object with tens of thousands of number-like keys (`"10000"`) in time that grows
  with their count. It grew with the square, in the host too before a run's deadline starts: 60,000 such keys took
  seconds.
- An edit refused because of a lock that reads a server calculation is `field.lockedByServer` also when the
  calculated field has a data key or sits in a container that scopes its data; it was `field.locked`, which names a
  forged answer.
- `clockDependent` and `serverRules` list the calculations of a repeating section's fields, which the server worked
  out without listing.
- A FastAPI host with only the `sign` endpoint on loads its form files; every request was 404 `form.notFound`.
- Making a PDF on FastAPI answers 503 `server.unavailable` when the form repository or the translation store fails, as
  a submission does; it was a 500.
- A FastAPI host with the throttle off no longer logs `datum.W004` about its counters, and a `Content-Length` of
  thousands of digits is a 413, not a 500.
- The signing agent answers a malformed `Origin` or `Content-Length` with a 403, 400 or 413 instead of dropping the
  connection, and names an unreadable `--chain` file in one line.
- The PDF routes (`/pdf`, `/pdf/fill`, `/pdf/sign`) hold the answers to the host's choice options as the dry run does,
  on FastAPI and on the JVM. Their dry run took no options, neither a caller's nor the choice options provider's, so a
  PDF could be made for an answer `/test` refused with `option.notAllowed`; such an answer is now refused with the
  route's 422 and no PDF. The provider is asked whenever the call passed no options of its own, and one that fails or
  answers options the program cannot take is 503 `server.unavailable` before any run. A direct caller passes its own
  as `choice_options=` on the FastAPI `SubmissionService.pdf_check` and `PdfService.render`, `fill` and `sign`
  (and their async and observed faces), or as a trailing `choiceOptions` map on the JVM `SubmissionService.pdfCheck`.
- `<datum-form-builder>` taken off the page, or its Journeys mode removed, just after the Journeys workspace moved
  focus (a journey made, a step removed) no longer keeps looking for the element to focus for up to 2 s after. Each
  look read the page's `document`, so a page or test environment torn down meanwhile met an uncaught
  `ReferenceError: document is not defined`. The looks stop when the builder leaves the page, the workspace is left
  or the mode is disposed, and the mode's other timers (Open this step after Try it, the Try it code loaded ahead
  while the page is idle) are cancelled when it is disposed.
- A changed answer on a field locked by a rule only the server applies as it does is refused as
  `field.lockedByServer`, a code of its own, where it was the forged answer's `field.locked`. The browser ignores a
  `readonlyWhen` or `enabledWhen` run on the server only (`run: "server"` or `"server-secret"`), and reads a rule over
  `host.`, the day or a calculation only the server works out with values the server may not share, so it left the
  field editable and the person changed it honestly. The server decides the rule on its own values, as before, and
  says so: "This answer can no longer be changed" (French in the Quebec binding). A field its configuration locks, or
  an ancestor's, is still `field.locked`; under `lockedAnswers: "reset"` both are put back.
- A large form draws faster: building the form read the form's whole state once for every component, whether or
  not it named a data source, so the work grew with the square of the form's size. The state is now read only for a
  component whose source the host's `dataSources` hold. On a form of 2,000 fields, a run of writes that took 20 s
  takes under 2 s.
- The Tests panel's failure card says why it offers no Accept new behaviour, in a muted line under its buttons:
  a formula expectation, a step that could not run, or what the form does now cannot be written as a value. The
  button was missing with no word of why. A result about an older text of the test gives no reason, as Accept is
  not asked about it.
- `<datum-form>` no longer reports `datum-change` for a journey's worked-out value when the recompute only rebuilt it
  with its record's keys in another order (a plugin formula function's record, say): it compares the value before
  and after as the runtime compares answers, by content, where it compared the JSON text.
- A select, radio or checkbox group with no data source at `data.sourceId` and no usable inline option is held to
  the shape of its answer on both sides: a text, or for a checkbox group an object of booleans; any other shape is
  refused as `option.notAllowed`. It was not checked at all, so the validation program stored whatever was sent at
  its key. Any answer of the right shape is taken, unless the host passes the options it drew (see Added:
  `choiceOptions`), since a host may fill such a component's options from a source it names at a property path of
  its own (`sourcePropertyPath`, `sourcePathByComponentId`), which the definition does not carry.
- A text made only of white space and characters that draw nothing (zero-width spaces and joiners, the word joiner,
  the soft hyphen, direction marks, the Hangul fillers, the blank braille pattern) is no answer to a required
  field, in the browser and on the server. Only the space characters `trim()` knows were read as blank before. A
  text with a visible character keeps every character it has.
- `power()` comes to the same result in the browser and in the validation sandbox. `Math.pow` may differ in its last
  digit between engines, and a calculated answer was then worked out to another value on the server. A whole
  exponent is now multiplied out, and a result that is not a whole number is kept to 15 significant digits.
- Undo in the builder's formula box takes back one accepted suggestion at a time: two accepted in quick
  succession (a function, then a field for its argument) went back together, and a suggestion joined the typing
  beside it. Each is now a step of its own, as it already was in the tests editor.
- `rowIndex()` and `rowCount()` count the entries holding a submitted answer everywhere, as the rules already did on
  the server: the browser's calculations counted an empty row too, so an honest submission with an empty middle row
  was worked out to other values on the server and refused; and the per-row rules on both sides counted a row whose
  every answer the hidden-value policy withheld, so the server's verdict could turn on an answer it then left out
  of the stored values, and an answer shown only on "the second row" was dropped. The browser posts such a row as
  `{}`. A row calculation that reads its place
  (`rowIndex()`, `rowCount()`, or the whole `row`) is worked out again once a row's answers are withheld, on both
  sides: the browser showed and sent a count that included the hidden row, and the server stored another.
- A builder write through a list that is not there yet (`setProperty`, `setProperties` or `setDraftProperty` of
  `items.0.label` on a component with no `items`) makes the list in an open draft as it does in the form. The draft
  made an object keyed `"0"` instead: it stayed unsaved after its own edits were undone, and its Save replaced the
  list with that object. A property path now reads a list only by an entry's index, so `options.length` reads nothing.
  The agent's `set_properties` reads such a write as the form does: one whole option written at `options.0` on a
  component with no options is written as a list of that option, where it was refused.
- Builder: a Save compares a component's settings by what they hold, not the order of their keys, as the unsaved
  marker already did. Setting the form's Frame to Not set and back, then changing its id or version, no longer saves an
  undo entry that changes nothing.
- Builder: a key or value that holds a line break (an option value typed with one, say) no longer stops a panel from
  finding its control again. The builder quoted such values for a selector without escaping the break, so finding
  the row threw and focus was lost after a Languages Apply or a repaint.
- Builder: the Header & footer panel's ⋯ menu walks only the items it shows, passing over one that is hidden or
  disabled as the file menu does, and Tab out of the open menu closes it, where the menu stayed open behind the
  control Tab moved to.
- The validation program reads a row whose every answer it withheld as an empty row, whichever way the row was
  sent: its required cells are asked for and it counts toward `rows.max`, as for a row posted as `{}`.
- In the browser, a text box that shares a choice's data key inside a row is held to its own limits (`maxLength`,
  `pattern`) in the rows where it shows, as the server holds it: the error was judged by the text box's form-level
  state and dropped.
- The browser reports `fold.unsettled` for a visibility loop that runs through a calculated answer (a section shown
  while a count of its own rows is nought), as the server does; it posted one of the views it had passed through.
- The browser's constraint check judges a field by what the submission carries: an answer held but left out
  (hidden and excluded or cleared, in a section that does not submit, off a journey's path) is read as no answer,
  and a row a hidden section does not post is not read at all. So a hidden field that asks to be required while
  hidden and leaves its answer out is reported missing in the browser, as the server reported it once sent; a cell
  told to keep its answer inside a hidden grid is held to no limit; and no cell is asked for in a hidden grid's rows.
- The validation program does not count a row of a section that itself does not submit as an empty row: a forged
  row in a hidden grid is asked for nothing, as when no row is sent.
- A row whose calculation read a hidden cell settles on both sides: once the cell is withheld the calculation comes
  to nothing, which is not an answer withheld. The browser reported `fold.unsettled`; the settle loop both sides
  run (`kernelSettleWithheld`) now counts an answer as withheld only when the fold read one and left it out.
- The browser's constraint check reads only the rows up to a grid's maximum when there are more, as the server does:
  the rows past it are refused as a whole (`rows.max`), without an error for each of their cells.
- Builder: a component whose label is only spaces is named by its id in the outline, the Journeys designer and
  Try it's answers, as it already was in the rest of the builder.
- Builder: clearing a draft's value under a list entry (`setDraftProperty` of `options.0.hint` back to `""` or
  `undefined`) removes it. It did nothing: the draft kept the value and stayed unsaved. The list keeps every entry
  where it is; an entry the draft made at the end of the list goes again, and so does a list the draft made, so a
  value set and cleared leaves nothing to save.
- The agent's `set_properties` refuses a write that steps into a list past its end (`options.5` on a component
  with three options, `options.2` on one with none, `chrome.header.1` on an empty header) as `bad-input`, naming the
  index, the list's length and where the next entry goes (`options.3`) or the whole list (`options`). It was
  accepted and the saved list held empty entries. An option list written whole with an empty slot is refused at that
  entry too, where the slot was passed over and the entries after it moved up.
- Builder: `<datum-form-builder>` builds the PDF executor it carries, font pack included, once per page and shares
  it: each of Try it's Preview PDF, and the PDF side after a PDF setting changes (`pdf-theme`, `pdf-pages`), built it
  anew. A failed load is not kept, so the next preview or the side's Retry loads it again; a chunk of it that cannot
  be fetched is reported as `pdf.designer-failed` with a `ChunkLoadError` naming it as the cause, as the builder's
  other chunks are.
- The JVM timestamp server stamps a time with a fraction of a second under a default locale that writes other digits
  (Arabic as used in Egypt, say); Bouncy Castle refused the time.

### Changed

- The canvas's quick add + is a soft accent tint with an accent + at rest, and fills with the accent only while it is
  pointed at or its card is open, so a selected component's +s no longer outweigh the component.
- The home page's live demo draws the builder with its own icons, as a page that registers no icon set does, instead
  of loading the Font Awesome set. The set is still published beside the demo's bundles for the docs' icon-set example.
- The builder's selection toolbar is attached to the selected component, over its top end corner, at one size
  whatever the zoom, instead of fixed at the bottom of the canvas. It holds to the canvas's top or bottom edge when the
  component is out of view, and goes while a component is dragged. It has a seventh button, Add after. The phone keeps
  its bar across the bottom, without Add after.
- The builder's bar leads with the document's name and undo and redo, centres the workspaces, and ends with what
  can be done: search, a designer's views and its primary action (Preview PDF), Try it, the unsaved cue, the page's
  own slots, Full window and the menu. Try it is on the bar wherever there is something to try, and keeps its place,
  empty, where there is not, so nothing moves on a switch (`[data-try-it]` is now in
  `<datum-builder>`'s shadow root, not the canvas's), and on a phone it is a glyph on the top row after undo and
  redo, no longer on the bottom bar. The canvas's bar is a quiet row along the sheet's top edge: the widths and a
  designer's tools at its start, the step switcher at its middle, the zoom at its end. The workspace tabs become a
  menu under 1280px of builder, where it was 1024px, and the unsaved cue reads "Unsaved" under 1440px.
- The `toolbar-start` slot is at the bar's end with the page's other slots, just before `canvas-actions`, where it
  led the bar before undo and redo; its controls take the same pill look as the other slots' (a class of the
  page's own still wins). A page that put a control there to lead the bar now finds it after Try it.
- The component rail is one Add button above the strip, which opens the Components panel; adding a field is Add,
  then a type from the panel (click or drag). The PDF and Journeys designers have the same Add, in place of their
  own "Add" item on the strip, so there is one Add, in one place, wherever there is a palette. The strip's items
  carry their word under their icon at every width.
- `<datum-form>`'s `previousPage()`, `goToPage()` and `submit()` reject when the element has no form yet (no
  `definition` or `src`), as the element's other methods that answer a promise do, and as the two page moves
  already did when `features` leaves journeys out: until now they threw before returning a promise. A page that
  wrapped one of these calls in `try` without `await` now catches the error with `await` inside the `try`, or with
  `.catch()`.
- A data grid's least rows (`minRows`, `rows.min`) are counted among the rows that hold an answer, on both sides. A
  row left empty counted before, but an empty row is not stored, so a submission accepted with one was refused for
  too few rows when its stored values were judged again. A grid that opens with blank starting rows to meet its
  minimum is under it until they are filled; the error's `count` is the number of filled rows. The most rows
  (`maxRows`, `rows.max`) and the row cap still count every row.
  The message now reads "Too few rows filled in: fill in at least {min}." (in English and in the Quebec binding's
  French), since the rows may be there and blank.
- A row counts toward a data grid's least rows only when one of its cells holds an answer `required` would accept,
  each cell read by its type (through the definition's `kinds` map), on both sides. A row holding only blank text
  (text of invisible characters included), an unticked checkbox, a checkbox group with nothing ticked or an empty
  list fills no row, and neither does a key the form does not define, kept or not (`unknownFields: "keep"` counted
  such a row in the validation program). Until now any value that was not `null` filled a row, so a row a person
  had typed in and cleared, or a row of unticked boxes, met the minimum.
- A grid's too-few-rows error (`rows.min`) sends the person to the first row still to fill: its summary line links
  to, and the first-error focus goes to, the first control that can take focus in the first drawn row that is not
  filled. Only when every drawn row is filled, or none is drawn, does it go to the grid's Add button, where it
  always went before. The grid's other errors (`rows.max`, a cell error no drawn row owns) go where they did.
  The summary entry's `targetPath` and `firstErrorFocus.targetPath` name that control's value path.
- The validation program works nothing out for a row left with no answer once its hidden answers are withheld, as
  for the `{}` a browser posts: a calculated cell of such a row was stored when a host sent the hidden answer.
- The validation program folds a submission that carries hidden answers again without them (all of them, then each
  hidden field's alone) and refuses it as `fold.unsettled` when that comes to another view: where rules run in a
  loop, a hidden answer could pick which way the loop settled. A browser's own post carries no hidden answer and is
  not folded twice.
- A repeating section is held to the row cap a data grid is held to, 500 rows, on both sides: a submission with
  more is refused with `rows.max` at the section's path, and its rows past the cap are judged no further. A host
  sets the cap for grids and sections alike, to any positive whole number: `rowsCap` on the submissions service
  (anything else throws a `RowsCapError`), `context.rowsCap` to the validation program (a bad value is a blocking
  `rowsCap.invalid`), and `rowsCap` on the browser runtime or the `rows-cap` attribute of `<datum-form>`, which
  must carry the same number so the browser stops adding rows where the server refuses them. A `maxRows` an
  author writes is still at most 500. The sandbox ABI stays 1.0.0: the field is optional and a program that does
  not know it keeps the default.
- The row cap is a setting of the server hosts, the builder, the form tests and the assistant too. The Spring Boot
  host reads `datum.host.rows-cap` and the FastAPI host `datum.host.rows_cap` (`DATUM_HOST__ROWS_CAP`): unset, the
  program's 500 stands; set, every validation run carries it as `rowsCap`, over any a caller put in the context; a
  value that is no whole number from 1 to 2^53 - 1 stops the start naming the setting. `<datum-form-builder>` takes
  `rows-cap` (and `<datum-builder>` `rowsCap`): the canvas, Try it (its own checks and the WebAssembly validator's),
  a journey's preview and the form's tests hold a grid and a section to it, and it is never written to the form.
  `@argusvane/datum-form-test` takes `rowsCap` (`--rows-cap` on the command line), which both sides run under, and
  the sandbox's `test` op takes it as the request's `rowsCap`. The assistant's row tools, on the form and in Try
  it, add rows up to the cap the runtime holds, name it as the limit when they refuse, and an undo puts a removed
  row back up to it. A cell's `validWhen` in a grid is checked in every row the cap lets in, on both sides; past
  row 500 it went unread under a raised cap.
- A calculation cycle that runs through a section's column is found by the column, on both sides and when the
  form opens: a total over one column that a cell of the same column reads back is a cycle (`calculation.cycle`),
  and a total that a cell of another column reads (a line's share of the total) is not. The builder's Logic view
  names such a cycle, and a calculation that reads itself, on the components in it.
- The calculation loop check catches what can be known before a form runs, so three more kinds of loop are refused
  when the form opens, not only at submit: the browser will not open the form, the validation program answers
  `formula.invalid` whatever is sent, and the Logic view names the fields in the loop. A plugin's function handed a
  section's rows, and a `pluck` whose key is worked out, read every column of that section, so a cell that reads
  the result back is a loop, even where the rules would have settled. A `defaultValue` is followed as a calculation
  is, so a default that feeds itself, directly or through other rules, is a loop on both sides: the program accepted
  any such form, and the browser missed one through a cell of the default's own row or a section's column. The
  program names it at `rules:<id>:defaultValue`. Conformance vector CTX-09 checks each on the program, under the
  host's `formulaErrors: "warn"` too.
- The loop check follows a built-in handed a section's rows or one of its entries as it follows a plugin's function:
  it reads every column of that section. A cell that reads back `count(sort(lines))`, `sum(first(lines))` or
  `count(lines.0)`, or a calculation whose answer is an entry (`last(lines)`), is a loop when the form opens, on
  both sides, and the Logic view names the fields in it; until now such a loop was found only when a submit did not
  settle. `reverse`, `distinct`, `selected`, `append`, `coalesce`, `first`, `last` and an `if`'s branches hand the
  rows on to the call that reads them. `count`, `len` and `empty` of the rows read how many there are, and a
  built-in over one column (`first(sort(pluck(lines, "n")))`) reads that column only, so a line's share of such a
  total is still no loop. CTX-09 gains variants for each.
- The Logic view marks a calculation cycle and a visibility cycle as errors; a visibility cycle was a warning.
- `@argusvane/datum-submissions` requires the day a host gives for `today()` to be a real calendar date
  (`YYYY-MM-DD`, a day that exists): anything else throws a `HostContextError` instead of a verdict judged under
  no day. It is not compared with the server's clock.
- A sandbox host built for another ABI is refused before it judges anything: `<datum-form>` refuses a host
  assigned to it, and `createFormRuntime` throws for a `wasmValidationHost` whose `abiVersion` is not the
  runtime's own, a host with no `abiVersion` included (one built by a `datum-wasm.js` older than the getter). A
  stand-in host in a test states `abiVersion: WASM_ABI_VERSION`.
- Whether a sandbox host that states no ABI version may run is the host page's choice: `wasmAbiCheck` on the
  browser runtime (`createFormRuntime`, `FormRuntime`) and the `wasm-abi-check` attribute (`wasmAbiCheck` property)
  of `<datum-form>` take `"strict"`, the default and the behaviour above, or `"allow-unstated"`, which runs a host
  whose `abiVersion` is not stated (one standing for a server that does not expose its ABI). A host that states
  another version is refused under either word, and the module `<datum-form wasm>` loads is always held to its
  exported version. Changing the attribute judges the assigned host again without rebuilding the form.
- The scaffold generator fills the rows it writes, so a generated example meets a grid's least rows under the
  filled-row count.
- ADR 0120 (decisions 3, 6 and 8, and its consequences) and ADR 0142 (decisions 4, 5 and 12) say what the code now
  does: `requiredWhen` and `validWhen` on a field of a repeating section or data grid are offered by the builder
  and read row by row.
- `validationCodesRaisedBy` lists `rows.max` for a repeating section, which is held to the row cap: the builder's
  messages editor offers the code among those the section raises.
- `@argusvane/datum-submissions` reads a `hostContext` with the engine's own walk (`readHostContext`, exported beside
  `plainHostContext`, which names what it left out by kind), not a JSON round trip of its own. A function or a symbol
  is still left out; `NaN` or an infinity in a record is now left out too, where it crossed as `null`. A bigint, a
  context that holds itself, one nested past 64 levels and one of more than 10,000 values are a `HostContextError`:
  the first two were a bare `TypeError` from `JSON.stringify`, the last two reached the sandbox as they were.
- The browser and the validation program share more of one reading of a submission, each written once: what makes a
  key an entry's answer (`kernelEntryKeyParts`; an index with a leading zero, `items[01].qty`, is an entry's key to
  no reader), a component's state at an answer's key (`kernelFoldStateAt`), what a calculation reads
  (`kernelRecordCalculationReads`, `kernelCalculationReadsKey`), and the loop that settles the calculations with the
  hidden-value fold (`kernelSettleWithheld`). The allowlist's key shape and the option check's are one function.
  Verdicts do not change.
- A seeded differential suite (`engine/tests/core/both-sides-invariants.test.ts`) fills generated forms through the
  browser runtime, takes the envelope `submit()` builds and holds three things against the validation program:
  both report the same errors and the server stores what was posted; the server's stored values judged again come
  to the same verdict; a forged answer at a key the browser hid changes nothing. It runs with `npm test` on a fixed
  seed, nightly on fresh ones (`test:fuzz`), and from `npm run test:parity`. No disagreement it found is left as
  an expected failure; the two cases it does not hold (a rule loop that feeds itself, and a forged answer in an
  empty row with a calculated cell) are named in that file.
- Builder: `setPropertyUnrecorded` writes as an unrecorded one-edit `setProperties` does. A value the component
  already has writes nothing and, with no draft open, is not heard; a write that deletes an option, message, tab or
  header or footer part takes its translations with it, a grid folds a removed column, and a repeated header or
  footer part id is refused.
- A new release gate, `runtime-kernel-parity`, runs real forms through the browser runtime and the validation
  program (`runRuntimeKernelParity` over `runtimeKernelCases`, exported from the engine): each is filled through the
  runtime, posted through `submit()` and judged by the program, which must report the same errors and store what
  was posted; a form the browser refuses to open must be refused by the program. `collectReleaseGateInputs` sets
  `runtimeKernelParityPassed`, and `evaluateReleaseGates` fails a release without it holding. The gate
  `deterministic-vector-parity` stays as it was: it compares the three adapters over a fixed validator's vectors,
  which says nothing of the runtime or of the program's reading of a form.

### Added

- `datum-security-check --time-scale <n>` multiplies the program and PDF vectors' time bounds by `n` (1 or more; 1 by
  default) for a slow or busy machine. A result's `limitMs` is the scaled bound. The sandbox's own budgets are the
  host's and are not scaled. The suite's own tests stretch the bounds by the machine's load per core, so they hold the
  bounds as written on an idle machine or a CI runner.
- The builder's quick add: pointing at a component on the canvas shows a + on its bottom edge, which opens a card of
  the common types that fit after it, with a filter, All components and where the new one goes. A type picked there
  is added straight after the component. The card is a lazy chunk; no + is drawn on a phone or a touch screen, where
  Add adds after the selection.
- More ways into the quick add: the first component in the form, a section or a step has a second + on its top edge,
  which adds before it; a data grid's columns have a + on their end edge, adding a column after; and the keyboard
  opens the card under the selection with A on the canvas or the selection toolbar's new Add after button.
- `choiceOptions` in the validation program's run context: the options a host drew for its choices, by component id
  (`{ province: [{ value: "ON", label: "Ontario" }] }`). Each named component's answer is held to exactly those
  values (`option.notAllowed`), over its inline options, its `data.sourceId` and the snapshot; an entry that is not a
  list allows nothing. It is for a choice whose source the host's renderer names at a property path of its own, which
  the program cannot read from the definition. `FormRuntime` passes the options it drew from such a source to its
  in-page sandbox (loading each source again at submit, an empty list for one that fails), and
  `@argusvane/datum-submissions` takes the server's own list as `receive(input, { choiceOptions })` and
  `validate(input, { choiceOptions })`, refusing anything but a plain object of lists with `HostContextError`. The
  FastAPI and JVM sandbox services pass it through as the caller sets it, and both submission services take it per
  call: `choice_options=` on the FastAPI `SubmissionService.submit`, `validate` and `test` (and their async and
  observed faces), and a trailing `Map<String, ?> choiceOptions` on the JVM `SubmissionService.submit`, `validate`
  and `test`. On both, options the program cannot take (outside the host context's bounds, or an entry that is not a
  list) are `server.unavailable` with no run, as a host context it cannot take is; neither takes them from a request
  body. The sandbox ABI stays 1.0.0: the key is optional, and a program built before it ignores it.
- A host that serves only the submission routes can supply its choice options too, through a server-side provider
  shaped like the host-context one: `Datum(choice_options_provider=...)` on FastAPI, `(form_key, context) ->
  ChoiceOptions | None`, sync or async, and one `ChoiceOptionsProvider` bean on Spring Boot (or
  `SubmissionService.Builder.choiceOptionsProvider`), told the same `HostContextRequest`. It is asked for a delivery,
  a check and a dry run whenever the call passed no options of its own; a direct caller's argument wins. The routes
  still read no options from the request body. A provider that fails or answers options the program cannot take is
  503 `server.unavailable` with no run, and two Spring beans stop the application at start.
- The builder notes a select, radio or checkbox group with no option and no data source under its options box: the
  server can check its answers only when the site passes it the options it draws. The agent's `check_form` says the
  same in its `no-options` finding.
- `DatumFormBuilderFileWarning`, the type of each entry in a `datum-builder-file-action` event's `warnings`, is
  exported from the builder bundle, so a page can name the type it is handed.
- `sameAnswer(a, b)` is exported from the engine's root: the runtime's comparison of two answers by content, with
  a record's keys in any order, which `<datum-form>` now uses for a journey's worked-out value.
- `hasSubmitButton(node)`, whether a button anywhere in a tree submits the form, and `featureLeftOutMessage`,
  `featureIgnoredMessage` and `unknownFeaturesMessage`, the sentences for a feature the `features` list leaves out
  and for words in it that name no feature, are exported from the engine's root. `<datum-form>`,
  `<datum-form-builder>`, Try it and the agent's form check now use them, so each is written in one place.
- `FeatureGate`, one element's `features` list with the warning or the error for what it leaves out, is exported from the
  engine's root. `<datum-form>` and `<datum-form-renderer>` now share it.

### Removed

- `ProgramLimits.pdfSlots()` in the Java sandbox: it answered one per CPU for a setting of 0, where the server runs
  the smaller of 2 and the CPUs. `SandboxSettings.pdfSlots()` is the number in use.
- `entropy` on the Python sandbox's `GuestIo` and `RunHarness`, and the `Entropy` type: no engine read it. A guest
  still gets the same fixed random stream on every run.
- The submission key is gone, and every delivery is judged and stored as a new record (ADR 0184). This is a breaking
  change on every host. The page posts `{ document }`; `datum-submit`'s `detail.submissionKey`, the runtime's
  `result.submissionKey`, the `submissionKey` of `SUBMISSION_COMPLETED` and of a submission handler's context are
  removed. The services no longer refuse a body without a key, answer a repeated delivery with the first record or
  receipt, refuse a known key with another document (`submission.keyConflict`, 409, is gone; the 409 of
  `POST /submissions` is `form.outdated` only) or share work between deliveries in flight. A double click the form
  has not joined, or a proxy's retry, may store two records: a host that needs one de-duplicates on a key of its own,
  in its handler or its own table. A `submissionKey` that a page cached before this change still sends beside the
  document is accepted and ignored on every host, never refused; FastAPI, which reads delivery bodies strictly, lets
  that one member through. The same signed document sent again now meets the passkey replay guard, which is
  unchanged: `@argusvane/datum-submissions` stores it with its signature invalid, the JVM host refuses it with 422
  `signature.invalid`.
  - `@argusvane/datum-submissions`: `SUBMISSION_KEY_PATTERN`, `SubmissionRecord.submissionKey` and the record
    filter's `submissionKey` are removed; `ReceiveInput` is `DeliveryInput`. `importPdf` still answers with an
    accepted record whose digest the file carries.
  - JVM: `SubmissionIdempotencyStore`, `InMemorySubmissionIdempotencyStore`, `JdbcSubmissionIdempotencyStore`,
    `SubmissionRedeliveredEvent`, `SubmissionOutcome.Redelivered` and `KeyConflict`, `SubmissionContext`'s key and
    `withSubmissionKey`, `AcceptedSubmission.submissionKey`, the builders' `idempotency(...)`, the
    `datum.submissions.idempotency.memory-size` property, the `idempotency` health and info detail, and the
    `handled` member of the 200 body are removed. A new migration, `V201__datum_submissions.sql`, drops the
    `datum_submission_digest` table that `V200` made (Flyway runs it; a host that ran `V200` by hand runs `V201`),
    and `datum.jdbc.initialize-schema` no longer makes a submissions table.
  - FastAPI: `SubmissionIdempotencyStore`, `MemorySubmissionIdempotencyStore`, the `IdempotencyStoreContract` kit,
    `Datum(idempotency_store=)`, the `Redelivered` and `KeyConflict` outcomes, `SubmissionRedeliveredEvent`, the
    `submission_key` of the context and of `AcceptedSubmission`, the `stores.idempotency` health component, the
    `idempotency` info entry and the `handled` member of the 200 body are removed. The
    `datum.submissions.idempotency.memory_size` setting is gone with the whole `submissions` section, so a
    configuration that still sets it is refused at startup.
  - The conformance suite retires REC-12 (its id is not reused), and the host check's SUB-06 now holds a host to a
    new record per delivery and to ignoring an older page's key.
- `<datum-form-builder>` no longer lists a `debug` attribute. The builder stored it and never read it, so no
  behaviour is lost: the Journeys tab counts a definition's journey problems whether it is set or not, and a page
  that still sets it sees nothing change. `<datum-form>`'s `debug`, which logs what is wrong with a form's
  journeys, is unchanged.

## [0.3.0] - 2026-12-05

### Security

- The validation program no longer accepts a row whose index a double cannot hold exactly
  (`items[9007199254740993].sku`): it was read back as another row's, so every check on its cells read nothing and
  the forged values were stored. An entry index is at most nine digits; a longer one is an unknown key and is dropped.
- A number field's answer must be a finite JSON number. A numeral sent as text (`"12"`, `"1e400"`) now raises
  `number`: a numeric string dodged `=` and `!=` in rules (`rating = 1` did not hold for `"1"`), and a numeral too
  large for a double read as no number at all, so `amount > 10000` did not hold for the largest amount there is.
  Configured bounds may still be written as numerals. A host that prefills, imports or restores a number answer as
  text must send a number (ADR 0122 is amended).
- A lone checkbox's answer must be `true` or `false`; anything else raises the new code `checkbox`.
- An answer on a field the form holds disabled or read-only (`disabled`, `readOnly`, `enabledWhen`, `readonlyWhen`,
  or an ancestor), not a calculation and with a fixed default (a literal or a `host.` value, never one that reads the
  day or other answers), must hold that default, in each entry of a repeating section or grid too: the server refuses
  a submission that changed it with `field.locked` (at the entry's path for a row cell), and the browser puts the
  default back for as long as the field is locked, also when the host context arrives after the form is built. A
  default that comes to nothing means the field holds no answer. A field hidden with `hiddenValueBehavior: "clear"`
  is not held. The new host setting
  `lockedAnswers` (`datum.host.locked-answers` on Spring Boot, `datum.host.locked_answers` on FastAPI,
  `settings.validation.lockedAnswers` in `@argusvane/datum-submissions`) puts the defaults back instead with
  `"reset"`; the default is `"refuse"`.
- A file answer whose `storage` is not the field's configured storage raises `file.storage`; the PDF renderer also
  leaves such an upload out, and hands the template resolver a second argument, `{ kind: "upload", componentId }`.
  A submitter could otherwise name `storage: "url"` and a `ref` of the host's own, and get that file fetched and
  embedded in the PDF.
- An answer can no longer reorder the author's text in a PDF: every invisible direction character and every C0 or C1
  control but tab and line breaks is stripped from answers, and each answer is laid out as an isolate, in generated
  layouts, template areas and form-field values alike.
- PDF images are refused with `image.invalid` above 25 megapixels, or past 100 megapixels in one document, before
  they are decoded: a 4 KB PNG could decode to hundreds of megabytes. A PNG must have one IHDR, first, and no
  animation chunks, its image data is inflated against the size its header allows, and a JPEG's segments are
  walked strictly; an image whose header cannot be read is refused.
- `verifyRegistration` requires the reported public key to equal the key in the attested credential data, byte for
  byte, and its algorithm to match, as the Spring Boot verifier does. ES256 signatures must be strict DER. An RSA
  key must have an odd public exponent from 3 to 2^32 − 1 (an exponent of 1 let anyone holding the public key forge
  its signatures), on registration and on every assertion, in the engine and on Spring Boot; an ES256 key must be a
  point on P-256; and extension data after the key must be one well-formed CBOR map.
- `@argusvane/datum-submissions` pairs each signature with its own verdict by position: a forged copy of a genuine
  signature, carrying other words, was reported valid. A malformed signature entry is `bad_document` on receipt and
  invalid in an inspection, instead of an error.
- The FastAPI host refuses an envelope with embedded signatures with 503 `signing.not_set_up`, as it refuses the
  wrapper placement, instead of storing the signatures unchecked.
- `verifyWebAuthnSubmission` takes `expectedScope` (default `"envelope"`) and `expectedStatement`; a signature
  under another scope, or covering other words, is invalid (`checks.scope`, `checks.statement`). A `values`
  signature names no form, so it verified on a submission of any form whose answers matched. Pass your form's
  `signing-scope` when it is not `envelope`.
- `validate-url`, the `draft-store` URL store and the remote data source refuse redirects, so an open redirect on
  the endpoint's origin cannot carry the answers to another origin. Without an integrity hash, the `wasm` and `pdf`
  modules are refused when their address redirects; give `*-integrity` to load from behind a redirect.
- The PIV signing agent signs only the CMS signed attributes of a PDF signature (one contentType of id-data and one
  SHA-256 messageDigest), and refuses anything else before it asks for the PIN. Its dialog shows the digest being
  signed and marks the page's title and reason as the page's words, each quoted and flattened to one line with
  blank-looking characters read as spaces.
- PDF attachments are also refused by `.chm`, `.url`, `.desktop`, `.command`, `.scf`, `.appref-ms`, `.application`,
  `.msc`, `.xll`, macro-enabled Office, `.py`, `.shtml`, `.webarchive`, disk-image and shortcut names, with
  invisible padding stripped first, and as a Windows executable wherever its header points.
- An unknown `certify` value, in a layout or an override, is an error instead of an approval signature with no
  lock (a layout's warns `signature.certify`; `""` still means an approval signature), and an `undefined` signature
  override no longer erases the layout's `certify`, `timestamp` or `required`.
- Calculations are worked out from the answers that are submitted and judged, in the browser and on the server
  alike: a hidden answer counts as empty, and the server always works a calculation out again instead of keeping
  the value sent. A sender could drop an optional input, or hide one, and have a forged total kept and read by every
  rule (`grand > 1000` dodged with a total of 1). A sent value is kept, and listed in `clientDerived`, only when the
  server cannot run the rule at all (a `host.` read with no host context, a `browser`-scoped rule, a rule that reads
  the day with none given).
- `visibleWhen`, `enabledWhen`, `readonlyWhen`, `requiredWhen` and `validWhen` on a cell of a repeating section or
  data grid are read once per entry, with `row.`, `rowIndex()` and `rowCount()` bound to that entry, in the browser
  and on the server alike: a cell can be shown, required, locked or refused in one row and not another (a failing
  `validWhen` raises `rule` at the entry's path, `items[1].qty`), and its answer is left out only in the rows where it
  is hidden. They were read once for the whole column before, so `visibleWhen: "row.a"` hid the cell in every row,
  and `requiredWhen` and `validWhen` inside a section were not enforced. The builder offers both there, its Logic
  workspace tries a cell's rule row by row, and Try it judges each row as the form does. PDFs, made in the browser
  or by the server's program, draw each row by its own states, and a server-made PDF marks a field required by its
  `requiredWhen`: the PDF ABI is 1.1.0, with the optional `effectiveRowStates`, `effectiveRowRequired` and
  `effectiveRequired`, which the program works out itself when a host does not send them.
- A fillable PDF choice field never takes an answer that is not one of its options as an export value, an option or
  a box's on-state: the answer is drawn as text after the field, cut to `limits.answerChars`, with the new warning
  `field.unlisted`. A warning or report that quotes an answer, a file name or an error quotes at most 200 characters
  of it.
- A certified PDF can no longer be changed while verification reports no changes: cross-reference sections are read
  strictly, a section a viewer would repair or rebuild makes the verdict undecidable, and an object definition after
  the signed revision that no later section lists is a change. A new signature widget with a visible area added
  after certification is a change that is not permitted, and the kernel makes its own countersignature on a
  certified document invisible (with a `signature.appearance` warning). The seal check caches its digests and stops
  past 64 new signature dictionaries, and an object stream's indirect filters are followed.
- `@argusvane/datum-submissions` uses a timestamp token's time as the signing time only when the timestamp
  authority's signature over it verifies (`checks.timestampVerified`), refuses a replayed WebAuthn signature or one
  whose counter went backwards through a pluggable `SignatureUseStore` (in memory by default), as Spring Boot does.
- The signed text of a WebAuthn signature is always `{"document": …, "statement": …}` (`null` with no statement),
  so one signature can never verify for two readings. Signatures made before this change no longer verify.
- The `wasm` and `pdf` modules are refused when the redirect probe fails, as with an address carrying a user name and
  password, which an origin-bound attribute now refuses outright; the builder's Save refuses redirects.
- An answer drawn in a PDF is never placed below the page: a table row, a label column or a checklist row taller
  than a page is split across pages between lines, a running header or footer and an anchored box cut their content
  at their edge with `[…]`, and a multi-line widget is never taller than the page.
- A long answer in a fillable multi-line field no longer takes the PDF renderer hours (20,000 characters took longer
  than any deadline): its appearance is laid out by the kernel. A JPEG is embedded only when the frame header
  pdf-lib reads is the one the strict walk read (a DAC or JPG segment placed first could claim any size, or CMYK
  under PDF/A). The decoded-pixel budget per document is 40 megapixels, a 16-bit or transparent PNG weighing double.
  Every answer, expression result and template source is cut to `limits.answerChars`.

### Changed

- Every name the renderer supplies in a `{{…}}` placeholder takes a `$`: `{{$page}}`, `{{$pages}}`,
  `{{$pageNumber}}`, `{{$pageCount}}`, `{{$rowNumber}}`, `{{$rowIndex}}`, `{{$rowCount}}`, a print slot's
  `{{$title}}` and `{{$date}}`, and the scopes `{{$host.x}}`, `{{$receipt.x}}`, `{{$row.x}}` and `{{$ancestor.x}}`.
  A bare name always reads a field, so a field called `page` or `host` prints its answer. An old spelling that
  names no field is reported in the layouts overview, the print settings and the template designer, with the `$`
  name to use. Rules and formulas keep `host.`, `row.` and `ancestor.` as they are.
- The JSON translation exchange nests each row's translations under `translations`, so any language code works,
  `key` included. A file exported in the old flat shape is not read.
- XLIFF import keeps the text an `<ignorable>` holds between segments, rebuilds `<pc>` markup from
  `equivStart`/`equivEnd` and refuses it without them, and leaves out a unit still in the `initial` state, saying
  how many.

### Removed

- Answer masking. A `password`-typed component is an ordinary text answer, shown as typed in the field, on Check
  answers, in print and in a PDF: Datum is not meant for collecting secrets.

### Fixed

- A recheck while every validation slot is taken no longer marks a healthy sandbox runtime down (Spring Boot and
  FastAPI); it stays up and reports that it was not rechecked.
- The Java frame reader refuses a frame whose markers share their `@@` instead of throwing; the memory stop is read
  only from QuickJS's own first line, as on FastAPI; the depth guard measures a context journey given as a list or
  a `{journeys: […]}` wrapper; and a public copy that still holds a `server-secret` rule is never served.
- FastAPI refuses a JSON body that names a charset other than UTF-8 (415), as Spring Boot does.
- A runaway field `pattern` is no longer written to the browser's own `pattern` attribute, where the browser ran it
  on every change of the value.
- An `html` block's ids, its in-page links (a `#` written as a character reference too), its cells' `headers` and
  its `aria-*` id references are written under the block's id (`<component>:<id>`), and a chrome `html` part's under
  `chrome.<part>:`, so an author's `<h2 id="email">` can no longer take the `email` field's label, nor an author's
  `aria-labelledby="email"` name a region by the person's answer.
- A checkboxes answer with an entry that is not text no longer crashes printing or the Check answers page.
- An option whose value is `""` is no longer drawn chosen on an unanswered radio or select.
- A text box drawn for a number no longer reads `0x10`, `0b101` or `0o17` as numbers, nor a numeral of more than
  15 significant digits (which it could not hold), nor `1.000` where `.` is neither the decimal nor the grouping
  mark.
- A draft restored, or answers set by the host, that hold an answer of the wrong shape (a number as text, a
  checkbox that is not a boolean, a choice the options cannot hold, a file in another storage) leave it out and
  report it (`value.wrongShape` in the restore's `dropped` and in `setValues`' failures), whole rows cell by cell,
  instead of storing an answer nothing on screen could clear; `addRow` and `addRows` throw for one. Text typed into
  a field still on screen comes back from a draft as typed, for its check to name.
- The validation program refuses `[]` and `{}` on a number field, and anything but text on a date field.
- The remote data source works with the browser's own `fetch` (it was called with the wrong `this`). A file picked
  while another upload is in flight counts toward the field's file count, and a refused file's error stays on the
  field when the same pick clears another error. A text box drawn for a number keeps a numeral too small for a
  double as text.
- An `html` block's ids are written under the block's instance, so repeated rows get distinct ids; a hand-written
  id with characters outside the id grammar cannot split or shadow them, a long one is shortened with a hash, an
  id list keeps at most 32 ids, and `aria-*` attributes are kept only by known name.
- `verifyRegistration` refuses a COSE key whose label is not UTF-8 instead of throwing, and both CBOR readers keep a
  leading byte-order mark, as the JVM's do. The PIV agent's dialog reads quote look-alikes as plain quotes and keeps
  at most two combining marks on a letter.
- A choice answer on a type the `kinds` map names is stored, drawn and checked in the browser as the validation
  program reads it: a list ticks no box, and a number is not the option `"1"`.
- A picked file that breaks the field's `accept`, size or count is never handed to storage; the field shows the
  error as its validation would word it.
- A design system's stylesheet stays adopted when the form is mounted again while it is still loading, and a
  redirected stylesheet resolves its imports and `url()`s against where it was served.
- Grid row buttons do nothing while a submission is in flight, and a second press acts on the same row.
- The `ruled` PDF rendition draws every line of an answer instead of the first, with the field's prefix and
  suffix; a theme's `ruledLines` is 1 to 50, and content laid out off the page counts toward the page cap.
- A file field's `image` PDF rendition draws an upload only when its storage is the field's.
- A `__proto__` key in a PDF style or components map, or a container whose id is `__proto__`, no longer replaces
  the result's prototype.

- The builder: an open Options dialog never applies to another document; properties set before
  `<datum-builder>` is defined are applied at upgrade; `persist-panels` set after connect shows the
  remembered workspace; a save that returns any thenable is awaited; two builders going full-window
  give the page its scroll back in any order; a misspelt exclusion in `features` says plainly that the list
  now starts from nothing; the Tests panel never shows a result for an edited scenario or form as current,
  nor offers Accept for it; Try it refuses a journey submit whose validation threw and opens its PDF in
  a tab or downloads it, not both.
- The builder's edits: a duplicated grid's row rules read the copy's keys; a move that changes a
  component's data place announces the moved answers and repoints what reads them; paste, duplicate and
  replace are held to the definition size budget, and adding a language or component past the server's caps
  is refused in words; values written outside a draft are copied; a component is never placed in a
  slot its parent's type does not declare; `add` refuses a reserved page id, and ids reserved for
  deleted journey pages are refused on rename, insert and add; Undo keeps a newer silent `setTests`;
  the root's id is refused as it is typed, and a failed commit keeps the draft; undoing an add or move
  restores the container exactly; the undo history keeps the last 200 steps.
- The Data and Logic workspaces: a JSON sample with many keys imports in linear time and a deep one is read to 32
  levels with a note; the Logic model and Tests panel survive formulas with very many terms; renaming
  a path never joins it to the next character of a formula; imported patterns the definition check would
  refuse are left out with a note, and the inspector's Apply refuses an over-long pattern; a JSON
  Schema `type` is read as an own key and a malformed `$ref` is reported in words; a `__proto__`
  option value keeps its row.
- Journeys and languages: the journey map's layout work is bounded; clearing a route's target leaves no
  stale target behind; a tests source with lone CR line endings is followed when a language is renamed or
  counted; a `{{$row.<key>}}` placeholder follows a row-key rename, and the template designer marks a fill
  whose placeholder names no field.

## [0.2.0] - 2026-12-04

### Security

- `verifyWebAuthnSubmission` no longer verifies a signature with the key embedded in it when the host's
  `publicKeyFor` knows no key for the credential: such a signature is invalid, and each verdict says which key it was
  checked with (`key`). Assertions and registrations also refuse `crossOrigin` and `topOrigin`, backup state without
  backup eligibility, RSA keys under 2048 bits and ES256 keys off P-256.
- The static HTML sanitizer writes a self-closed non-void tag (`<a …/>`) as an empty element, so it can no longer
  stay open over what follows it in a printed document.
- PDF attachments are refused by an executable, script or HTML file name, by markup in the XHTML namespace and by
  XML with an internal entity subset; a stored file whose bytes exceed its declared size is left out, and the
  attachment budget is charged again over the real bytes.
- The builder's JSON Schema import no longer hangs on a small schema whose definitions each fold in the next one
  twice through `allOf` (a 1.4 KB schema of 20 such levels took 6 s, and each level doubles it): the `$ref`s
  followed and `allOf` parts merged are charged to a budget, and past it the import ends with the "more than
  10,000 places" message. An `allOf` nested more than 32 deep is left out with a note instead of overflowing the
  stack.
- Builder: the Print workspace, its test print and the PDF designer's field previews no longer load a form definition's
  remote images until the author agrees to load remote content for that form, and the canvas holds them before they are
  drawn, so an image in an `html` component is not requested on the first draw. One agreement shows the images on the
  canvas and in Print. The PDF previews hold them too: Preview PDF in the PDF workspace, Try it's Preview PDF and an
  assistant's `preview_pdf` leave a remote image out with `image.unresolved` until the author agrees, and draw it in the
  next preview after. The PDF image fetcher (`createPdfSupport`'s) sends no referrer. Layouts a host assigns through
  `pdfConfiguration` after the author agreed wait for a new agreement on a layout's canvas. See GHSA-wx9w-c7r7-xqx4.
- The structure check refuses a tab whose id is missing, outside the id grammar, a name every object has (`constructor`,
  `toString`, `__proto__`), or repeated in its tab set (`component.tab.id.invalid`, `component.tab.id.prototype`,
  `component.tab.id.duplicate`). A definition carrying one used to open in the builder and then break the tree view of
  whoever opened it; the builder no longer opens it, and every reader of a container's slots reads only the container's
  own keys.
- `<datum-form-builder>` draws under a Content-Security-Policy whose `style-src` has no `'unsafe-inline'`, as Security
  headers documents: every panel adopts its rules as constructed stylesheets, and measured sizes are set through the
  CSSOM instead of `style` attributes. `npm run integrity:browser` now draws the builder under that policy and fails on
  any violation.
- The builder's `save` attribute resolves its address once, as it is set, before the origin check, so a `<base>` element
  added to the page later no longer moves where Save sends the definition; the `save` property reads back the absolute
  URL for an address the attribute gave.

### Changed

- The sandbox ABI (`WASM_ABI_VERSION`, 4.1.0 in 0.1.0) and the PDF ABI (`PDF_ABI_VERSION`, 4.0.0 in 0.1.0) are both
  reset to 1.0.0, and every host's floor for both programs is 1.0.0. A program built from 0.1.0 answers another major,
  so a host of the next release refuses it at start: rebuild the programs from the same release as the host.
- A counted form text is worded by plural category only, as `<base>.<category>` (`summaryHeading.one`,
  `summaryHeading.other`, `fileAnnounced.other`). A category no catalog words reads `<base>.other`.
- `resolveFormText`, `resolveFormTextPlural` and `createFormTextResolver` read the host's translation catalog from
  `words.catalog`, and `plural()` takes no fallback keys.
- On `<datum-form-builder>`, the `features` list alone decides whether the PDF and Journeys sides exist
  (`features="-pdf"`, `features="-journeys"`). `pdf` names how the executor arrives (`auto` or a module URL).
- The PDF program refuses a `render` or `layout` document without its theme geometry (`controls`, `choice`, `fields`,
  `headings`, `table`, `box`, `panel`, `list`, `spacing`) as `invalid_request`. A `fill` request with `areas` must send
  the plan's `typography` and `colors`.
- A stored draft must carry `state.mode`, `visitedSteps` and `completedSteps`; one without them is refused as
  `draft.malformed`.
- `FormTestSnapshot.pages` is always present (empty without a journey), and `BuilderModeContext.holdForInspector` is
  required.
- The Tests panel offers Assert this only when the shell lends `assertReady` beside `assertSnapshot`.
- The PDF parity documents every host's render contract checks are `packages/pdf-kernel/tests/fixtures/documents/`
  (`datum-pdf`, `datum-plain`, `datum-pdf-fr-CA`), built by the current engine.
- JVM: `DataSourceProvider.exists(id)` is abstract, so every provider says which source ids it owns and a lambda is no
  longer a provider. FastAPI: a data-source provider without its own `exists` stops the start with
  `DatumConfigurationError`.
- `datum-host.js` calls the builder's and the form's methods directly, so a page must load the bundles that ship with
  it.
- The PDF program accepts `attachmentPolicy` on a document or fill and `declaredSize` on a resolved attachment
  (part of ABI 1.0.0), and prints several answers differently (see Fixed).
- A lone checkbox is answered only when it holds `true`; `"true"` and `"false"` are stored as booleans, and a
  checkbox group's list is stored as its record.
- A year typed in fewer than four digits is reported as `date.year` instead of being padded, and a native date box
  holding a partial date reports `date` with `badInput`.
- `validate({ scope, entry })` checks one collection entry of a scope; a `steps` container in a data grid row uses
  it, and switches its steps in place, each row its own.
- The live form draws tabs and steps flat for the page's own print (`beforeprint` to `afterprint`); the
  `browserPrint` mount option, or a `features` list without `print`, leaves it as on screen.
- The definition's nesting caps now match the server hosts' sandbox, whose C stack is fixed at 64 KiB: a formula
  nests at most 10 levels (was 100) and a field pattern's groups at most 16. `check`, and so the builder's Save and a
  host's registration, refuses a definition past one under every `formulaErrors` word, with the new codes
  `formula.tooDeep` and `component.pattern.tooDeep`, so a definition that could not be judged on a server is refused
  when it is saved. See [Limits](https://datum.argusvane.com/docs/limits#formulas).
- The copy a `between` or `in` makes of a long chain of terms, a keyed path read, and the answer the sandbox writes
  past 16 levels are loops, so a chain's length or a deep configuration costs the sandbox's stack nothing.
- The conformance suite's runner on `qjs-wasi.wasm` holds each call to the servers' stack check, so a run that
  would end as a trap on a server is no answer there either. The new vector DEF-17 checks the caps at their
  boundaries on every host.
- Builder: a drag of an existing component carries the builder it came from: build its payload with
  `controller.dragPayloadForComponent(id)`; `applyDrop` refuses an `existing-component` payload without its `source`.
- A formula that names a repeating section or a data grid reads its entries: the section's id is the list of its
  entries, each an object of its answers by row key, so `count(items)`, `len(items)` and `sum(pluck(items, "amount"))`
  work in rules, calculations, a test's `expect` and a PDF layout's condition, in the browser and on the server alike;
  they came to zero or no answer before. The sandbox works out again a calculation that names a section and replaces a
  forged value (`recalculated`), instead of keeping it as sent; with no entry sent for a section that can be hidden or
  skipped, it keeps the value and lists it in `clientDerived`.
- Builder: listing where a component may move (the Move to dialog, the keyboard move mode, an assistant's reads) and
  Move to itself take about one reading of the form instead of one per container, so a large form no longer freezes on a
  move; the refusals are unchanged.
- Builder: while the host hides the Languages workspace, the `languages` tool and `remove_part` refuse to change the
  form's languages (`feature-off`, `hidden: true`).

### Removed

- The PDF program's `capabilities` reply no longer lists features; it answers `abi` and `kernelVersion`. Hosts no
  longer check a program for features, and the conformance suite runs the `OUT` class against any PDF program of
  ABI 1.0.0 or a later version of that major.
- Expression trees as authored rules. A rule, journey route `when`, worked-out value, PDF layout `when` or field or
  area `expression` written as a tree (bare or `{ expression, run }`) is refused as `invalidRule`; write the formula
  text or `{ formula, run }`. The 200-level depth limit for trees goes with them.
- The `{base}One` / `base` pairs of counted form texts (`summaryHeadingOne`, `countLeftOne`, `fileAnnouncedMany`, …).
- The `{{pageNumber}}` and `{{pageCount}}` spellings in PDF template text and print headers and footers; use
  `{{page}}` and `{{pages}}`.
- `<datum-form-builder>`'s `journeys` attribute, `pdf="off"`, and the `features` token `form`.
- The agent tools' `navigator.modelContext` fallback: WebMCP is read from `document.modelContext` only.
- The `JourneyPreview` alias, the builder entry's `JourneyPreviewContext`, and `LAYOUT_CONTAINER_TYPES` from the
  render entry (it stays in the registry entry).
- The builder components' fallbacks from the studio token names to other token names (`--db-accent-text`,
  `--db-line-card`, `--db-focus`, `--db-ink-subtle`, `--db-surface-hover`, `--db-*-line`).
- JVM: the start-up WARN for `DataSourceProvider` beans that keep a default `exists`. FastAPI: the `datum.W006` check
  and `datum_core.forms.keeps_default_exists`.
- JVM: the shorter constructors of `WebAuthnSettings`, `WebSettings.Api`, `AssetService`, `RegistrationCeremony`,
  `SubmissionSignatureVerifier`, `TsaEndpoint`, `ErrorMapper` (three arguments), `PdfProgram`, `SandboxService`,
  `TimestampAuthority` (the `TsaTimeSource` forms) and `InMemoryDefinitionSnapshotStore(int, Consumer)`. Pass the full
  argument list.

### Fixed

- Builder: naming a PDF layout through `layoutId`, on `<datum-builder>` or on the PDF mode, reports a layout that
  cannot be opened (a template layout whose designer fails to build) as `pdf.designer-failed`, through the mode's
  `onError`. The failure used to be an unhandled promise rejection, and the host heard nothing.
- The npm packages' declaration files rewrite only module specifiers. A string or a string literal type whose text
  reads like an import (`'filled from "{source}"'`, `'import the form from "@argusvane/datum-engine" first'`) is
  left as written: it used to be rewritten when it named a private package, or to stop the build as an undeclared
  dependency.
- Live form: a feature's `reveal` that throws is reported as `<feature id>.reveal`, as every other feature hook is,
  so one feature's failure no longer hides another's on the same component.
- Live form: on a Check answers page, a Change pressed while an earlier one is still moving keeps its own way back.
  The earlier press's refusal no longer forgets the row to come back to.
- `<datum-form-host>`'s PDF layout picker words the layouts' names again when the form's locale changes, and when
  the host is put back on the page. Its Automatic choice is a form text, `pdfLayoutAutomatic`, instead of fixed
  English.
- `<datum-form-renderer>` with `journeys` left out of `features` hands `renderPdf` and `downloadPdf` the runtime
  without its journey, as the form and `print()` read it, so the PDF no longer prints a journey the page ignores.
- Live form: a `headingLevel` that is not a finite number heads the form's title at level 1, as when it is left out,
  instead of at level 6, and the chrome's parts read the same level.
- Live form: a file field that holds one file keeps the latest pick. An earlier pick whose storage answers after it
  no longer replaces it, and its failure is not reported once a newer pick was made.
- Live form: a steps container that no adapter of the binding draws warns once in the console, as tabs and a data
  grid do, besides being listed by `unsupported()`.
- PDF: an answer of spaces alone, or a number that is not finite, prints the theme's empty word, as print and Check
  answers read it, instead of blank space or `NaN`.
- PDF: a collection row with no answer at a key no longer prints the top-level answer at that key; hidden and
  excluded row fields are left out of tables; the browser PDF reads the definition's `kinds`; choice answers no
  option lists are kept; grid fields are tagged content; page breaks keep the document's margins and bands.
- Print and Check answers keep choice values no option lists, read spaces-only text as not answered, print
  impossible dates as stored and list a field once, under its earliest page.
- Live form: a stored file is written only while the form allows it, to its own row; Remove removes one file;
  focus is not taken back from the page when a submission ends; hidden steps are passed over.
- A validation an application starts itself is held to the depth the submission routes hold a submitted document
  to (64 levels): `SandboxService.validate` on Spring Boot and `Sandbox.validate` on FastAPI refuse a context whose
  `values` or `document` nest deeper with `definition.tooDeep`, before any guest starts, as they refuse a form nested
  too deep. The answers of a PDF printed from a submission (`renderSubmission`, `fillSubmission` and
  `signSubmission` on Spring Boot, `render_submission` on FastAPI) are held to the same depth.
- The builder counts how deep components nest as the kernel does, so an empty container at level 32 can be added. An
  edit that puts a component past level 32, or deeper than the form already nested, is refused even when the form
  already had a branch too deep, and `setProperties` with `target: "children"` is held to the same depth.
- PDF builder: renaming a form field rewrites its `{{id}}` placeholders in a text block, a signature caption and a
  template layout's `template` fill, saved or open. A placeholder naming no field is listed among the layout's
  problems, removing a field a `template` fill reads warns that it is used, and *Also remove references* takes the
  placeholder out of the text.
- Builder: setting `options` on `<datum-builder>` again (a `locale`, new `componentTypes`) keeps the author's edits
  and their undo history. Only the keys the assignment names reach the controller, so the form loaded first is no
  longer put back with an `init` change; an assignment with a new `initialRoot` still loads that form.
- Builder: a mode switch, document choice or new document held behind the unsaved-edits prompt lands nothing when the
  host removes that mode before the author answers, instead of activating the disposed mode and leaving `mode` naming a
  mode `modes` no longer lists.
- Builder: importing a JSON Schema keeps a $ref target's properties and requirements when the referring schema adds its
  own, and folds allOf parts and $ref siblings to the tightest bounds and the choices every part allows, noting two
  patterns or formats that disagree instead of keeping the last. A property or list items that several parts describe
  are folded rather than replaced, sibling allOf lists are joined, the keywords beside a nullable $ref (OpenAPI 3.1)
  fold into it, and the fold stays prompt when a shared enum holds a large value or two parts carry long patterns that
  disagree.
- Builder: importing a sample or schema that has both "first name" and "first_name" keeps "first_name" as it is and
  numbers the converted key ("first_name_2"), instead of moving the usable key aside. Numbering the keys of thousands of
  names a key cannot hold (CJK, emoji) takes one pass, and the 10,000-place cap is checked first.
- Builder: Logic, coverage and the Tests panel read a rule that calls one of the host's plugin functions, instead of
  listing it as a formula that does not parse and leaving it out of the checks.
- Builder: a workspace switch held behind the unsaved-edits prompt no longer enters a workspace the host took away while
  the prompt was up (`features`, `hidden-workspaces`), so an excluded workspace is never entered and its chunk never
  fetched.
- Builder: the form no longer renames or adds a component onto a journey's page id, which left the journey reporting
  `page.id-is-component-id`.
- Builder: a host's `setProperty`, `setProperties` or `setRules` that leaves a component as it was no longer makes an
  undo entry or fires a mutation.
- Builder: Logic words a compared value by its type: `tier = 2` against text options no longer reads as the option,
  `"null"` no longer reads "empty", and a number or true/false compared with a choice field is a warning.
- Builder: a data grid built from an imported list keeps the list's minItems and maxItems as its minRows and maxRows,
  and its row fields keep their required flag. A list whose maxItems is below its minItems keeps only its minimum, with
  a note; a row bound held to the 500 cap, and folded schema bounds that no value meets, are noted.
- Builder: undoing a write at or past the end of a list (such as a new option) puts the list back at its old length
  instead of leaving an empty entry at the end. A property path that steps into a list by anything but an index
  (`options.length`, `options.01`), or more than 1000 past its end, is refused before anything is written.
- Builder: duplicating a journey step gives the copy a step id of its own (`income` → `income-2`), so the journey is
  still saved and a rename of the original is followed, and a worked-out value on the copy reads the copied fields; a
  copied question keeps a label override, and the copy's step id is not one of the journey's own fields' ids.
- Builder: Enter and Escape typed through an input method (Japanese, Chinese, Korean) pick or cancel the composition
  instead of applying or discarding the inspector's or Header & footer's draft, adding an option row, committing or
  cancelling a document or language rename, committing a single-line formula, running the command palette's top command,
  or making a journey or PDF layout from the New box's half-composed name; the Logic and Data workspaces' Escape waits
  for the composition too.
- Builder: a test's `expect <formula>` keeps reading a component by its id when its data key changes, and follows the
  rename of a component that has a data key.
- Builder: a rename, Write a test and Add step write an id the Tests language would read as something else (`True`,
  `and`, `page`, `layout`, `path`) in backticks, so the test reads that field. ``expect `page` = <value>`` (likewise
  `layout`, `path`) is a value check on a field stored at that word, so a list compares as a set, and a data-key move
  writes it so too.
- Builder: dropping a component dragged from another builder on the same page no longer moves this form's component of
  the same id; palette items still drop across builders.
- Builder: the canvas's Delete prompt closes when the form under it changes (the host loads another form, another mode
  takes the canvas, the component is renamed or removed), so its Delete never removes another form's component with the
  same id; Ctrl+Z inside the prompt no longer steps the form back.
- Builder: a host's `setProperty` or `setProperties` that changes a data key or a container's `scopeData` so that two
  components would store their answers in one place is now refused, as a rename or an inspector Save already is; a
  recorded `children` write is checked the same way, and the inspector refuses a Save that turns a container's Scope
  data off when its answers would land where another component's already are.
- A journey route whose condition cannot be read is never taken under `formulaErrors: "warn"` (the builder's Try it
  included), where it used to be taken for every answer.
- Builder: the inspector's JSON view refuses a rule key the form never runs (`visiblewhen`, `requredWhen`) and names the
  key it may mean; keys a definition already carries still open.
- Builder: a translation exported as stale (its default changed since) comes back flagged "Source changed" when the file
  is imported, including into a form that has no translation there, instead of being stored as current.
- Builder: an inspector Save that changes both the id and the data key checks where the answer will be stored using
  both, so it can no longer put two components' answers in one place.
- Builder: the Journeys designer flags a route condition the runtime refuses (a risky `matches` pattern, a run scope a
  route cannot take) as an error, and one that never comes to yes or no as a warning, on the route.
- Builder: undoing or redoing an inspector Save no longer takes back a PDF layout's or journey's name that its catalog
  changed after the Save.
- Builder: a journey route whose condition is a field on its own whose answer is never true or false (a text, a number,
  a choice of texts) is warned about as `condition.not-boolean`, since the route is never taken.
- Builder: undoing a rename, or a removal that also removed references, now also undoes what it changed in an open
  draft's rules, and Redo applies it again; before, the draft kept reading the new id or lost the rule for good. Undoing
  a rename follows the id back into every open draft's rules, and keeps what the author typed in a rule the rename or
  removal touched.
- Builder: the Journeys designer holds journeys to the caps a definition is checked against: New and Duplicate journey
  stop at 32 journeys or 1,000 steps in all, and a step takes at most 64 Go to rules; the steps an open journey cannot
  save yet count toward the 1,000, and an Undo or Redo that would pass it is not saved and is reported.
- Builder: the form's Undo of a Go to rule written in the Logic workspace no longer builds the journey's designer again,
  so the journey keeps its own undo history, including for a journey not opened before the write.
- PDF kernel: a self-signed certificate whose signer hands back an r‖s starting with 0x30 (one in 256, WebCrypto
  included) is minted with that signature in DER, instead of carrying it as it was and never verifying; the submissions
  server mints its signing identity this way.
- A journey route whose condition calls a function the server lacks now refuses the submission under `formulaErrors:
  "warn"` too, as a server-run form rule does, instead of the server walking a path the browser never took.
- Builder: a Journeys or PDF designer whose workspace `features` or `hidden-workspaces` leaves out is no longer
  reachable from the command palette, the document label, `setMode`, `selectDocument` or `newDocument`, nor by a switch
  held behind the unsaved-edits prompt; a document's Duplicate or Delete held behind the prompt does nothing once the
  host has removed its mode.
- Builder: quick renames made before the Tests code loads each keep their scenario rewrite in their own undo step.
- Builder: an inspector Save that renames a repeating section or a row field and changes anything else leaves the
  collection's path to the rename itself, so Undo puts it back with the id.
- Builder: renaming a component now moves a Check answers step's translated row wording (`review.labels`) with it,
  whether or not the Journeys mode is loaded, and reports each row in `renamedIds` with its new `path`.
- Builder: the Data workspace's JSON Schema no longer lists in `required` an answer that a rule may hide or that a
  journey's path may skip; its description says when the answer is required.
- Builder: the Data workspace's JSON Schema now accepts an optional answer sent blank (`""`) whatever its kind, as the
  form does; reading such a schema back gives the same model.
- Builder: previewing a translations import no longer works out a language's plural forms for every cell, so large files
  with many languages preview quickly, and the Languages grid no longer slows quadratically as languages with extra
  plural forms are added.
- Builder: swapping two options' values moves each option's translations to the value its label has.
- Builder: replacing a component, or the form's content, with one that reuses an id prunes the translations of options,
  messages and tabs the new configuration no longer has.
- The builder's Tests panel and `datum-form-test` give the sandbox the host's plugin functions, so a scenario on a form
  whose rule calls a plugin function is no longer refused at check, submit and Continue.
- Builder: a rule in the inspector may read its own field (`email2 = email` on a confirmation); it is no longer flagged
  as an unknown field, and its quick fix no longer renames it to a neighbouring field.
- Builder: Accept new behaviour keeps the backticks on a field stored at `page`, `layout` or `path`, so ``expect `page`
  = 5`` is no longer rewritten as a page check.
- Builder: the plain formula box and the words under an inspector rule now warn about a `matches` pattern the form
  refuses as risky, and about a condition that never comes to yes, as the full editor already did.
- The Tests panel's rule coverage and `datum-form-test --coverage` read each scenario once rather than once per rule, so
  a large form with many scenarios no longer stalls the builder on each edit; a very long hyphenated name no longer
  holds the formula box for seconds on each keystroke.
- Builder: the Logic editor opens a hide rule's condition as written when a text in it escapes a quote, and a condition
  comparing with a blank text reads "is blank" instead of ending on "is".
- Docs: a formula names a field by its component id; a data key changes only where the answer is stored.
- PDF designer: a size, orientation or other page setting chosen in the inspector on a layout started "From the form"
  now prints: the derived layout puts its page setup on the document root, and the designer moves document settings a
  layout carries at its top level onto the root when it opens it.
- PDF designer: a template layout's root settings no longer save a layout the next Open or a render would drop; an
  attachment name with a `/` or `\` blocks Apply under its box, and a signature field or attachment name made only of
  spaces is left unset.
- Builder: renaming a field, or changing its data key, updates the `{{placeholders}}` in the print header and footer and
  their translations; the title, date, page, receipt and host placeholders stay as written.
- PDF: renaming a field updates a `pdf-text`'s `expression` tree in the catalog and in an open designer, and the
  missing-bindings check reports an expression that reads a field the form no longer has.
- PDF designer: a template area whose id is `template` is no longer confused with the designer's root node, and a
  template field's `null` literal (which blanks the field) and a format `pattern` written as a number survive an edit.
- Builder: Try it holds a data grid to its `rules.minRows` and `rules.maxRows`: Add stops at the rule's maximum, and
  Check and Submit count the rows against the rule's numbers, not only the grid's fixed ones.
- Builder: Try it's Submission data, its submit and the server's checks leave out an answer the form's hidden-value
  policy leaves out and send a cleared one empty, and leave out an answer typed under a component since renamed or taken
  away by Undo (taking the edit back brings it back).
- Builder: Try it runs on the author's calendar day, so a rule reading `today()` or `age()` decides as it does in the
  form; editing still reads no clock, and a test's `given today` still wins while it is shown.
- Builder: Move up, Move down and Move to on the selected component no longer ask about its unsaved edits, as dragging
  it never did; a move of another component still asks.
- Builder: a component definition's slot `min` and `allowReorder` are enforced: a move or delete that would leave a slot
  below `min`, or a reorder in a slot with `allowReorder: false`, is refused with the reason shown on the canvas and
  given to an assistant.
- Builder: renaming a field inside a repeating section or data grid, or giving it a data key, rewrites the key of
  `pluck(items, "<key>")` in every rule, open draft and test `expect`, and the rename names the rules it rewrote;
  removing the field lists those rules among its dependents.
- Builder: the agent tools refuse an unusable tab list, a write to one option that leaves an invalid option list, a list
  path that is not an index, a value nested past 320 levels and a collection path that is not text, as `bad-input` or
  `structure-limit` instead of writing it or answering `internal`; a tool that fails after its change landed says so
  (`details.changed`, the components or paths it touched) and that it must not be retried.
- Builder: the agent reads no longer return the site's translation catalog wording in component labels.
- Builder: deleting a field lists a journey page's condition or route that reads it as an expression tree, and *Also
  remove references* clears it, as it already did for one written as a formula.
- Builder: deleting a field no longer lists or drops a journey's worked-out value whose formula spells the field: that
  formula reads only the journey's own fields on its page. The delete prompt words the value that writes into the field
  as "works out a value into it".
- Builder: renaming a field no longer rewrites a `row.` or `ancestor.` read in a journey condition written as a formula
  (a journey condition has no row or ancestor in scope, and a tree's was never rewritten), and deleting the field no
  longer counts such a read as using it.
- PDF builder: deleting a field lists a text block whose computed words (its expression) read the field, and *Also
  remove references* takes the expression out, so the block prints its own text instead of a blank.
- Builder: deleting a field lists a journey's Check answers step that words the field's row, and *Also remove
  references* takes that wording out with its translations, instead of leaving it to word a later field that takes
  the id.
- Builder: deleting a field lists the printed form's header or footer when a slot writes the field's answer, and *Also
  remove references* takes the placeholder out of the slot and its translations (a slot left with no placeholder goes,
  as it would otherwise print its words where it printed nothing). The Header & footer card names a placeholder that
  reads an answer no field holds.
- PDF builder: renaming a field, or moving its data, rewrites its `{{id}}` placeholders in the translations of a text
  block, a signature caption and a template fill too, so a translated PDF no longer prints them blank; a translation as
  fresh as its text stays fresh. *Also remove references* takes the placeholder out of those translations as well.
- Builder: renaming a field follows it into a journey the journeys' reader refuses (two pages sharing an id, a node of
  the wrong shape), as deleting the field already listed and cleared it there, so fixing the journey later finds no
  stale id. Only the field's references change; the rest of the journey is left as written.
- PDF builder: renaming a repeating section, or moving its data, rewrites `{{ancestor.<section>.<key>}}` in a text
  inside a nested repeat, as the outer repeat's binding is rewritten, instead of leaving it to print blank; deleting
  the section already listed it.
- PDF builder: a generated layout's field bound by a value path (`group.field`) follows a rename or a move of the field's
  data, is listed when the field is deleted, and is no longer listed among the layout's problems, as the PDF prints it;
  one that names no component or value path (`field.part`) is no longer listed when that field is deleted.
- PDF builder: an open template layout's field mapped from a component follows a rename only when it names the
  component's whole id, as the saved layout always did and as the PDF fills it.
- Builder: deleting a field of a repeating section or data grid takes it out of the section's row fields
  (`collection.itemFields`), so new rows no longer carry a key for a field the form no longer has; Undo puts it back.
- Builder: deleting a field lists each test scenario that reads it, as "Test “…” reads it and will fail (tests are
  never changed)". A delete never edits a test: with only tests listed the prompt offers no *Also remove references*
  box, and a note says tests stay as written even when it is ticked. The assistant's `get_component` lists them among
  the dependents, and `remove_components` reports them under `testsAffected` without refusing for them.
- Builder: the inspector's Delete prompt goes for good when the host loads another form, another mode's controller takes
  the panel or the inspector moves to another component, so it no longer comes back over the next selection and deletes
  whatever then has the id.
- Builder: the inspector's options dialog goes with its rows when the host loads another form or the inspector moves to
  another component, so it no longer comes back over the next selection and its Apply no longer writes the old form's
  options into the new one.
- Builder: the canvas's Move to… dialog closes when the form under it changes what it lists (the host loads another
  form, another mode takes the canvas, a component is added, moved or removed there), so its Move no longer lands a
  component by places and positions the form no longer has.
- Builder: a Tests run still going when the host loads another form is stopped, so its results no longer land on the new
  form's tests of the same ids, its summary and the strip's failing count no longer describe the last form.
- Builder: a test asked for in the Tests panel while another held an unapplied edit no longer opens by itself after a
  later Close and Discard, once the editor was closed by another form loading or the panel going.
- PDF builder: a PDF mode the host removes (`features="-pdf"`, `pdf="off"`) while the designer's chunk is still loading
  no longer builds a designer for the layout it was opening when the chunk arrives, so it no longer fetches the PDF
  executor or the template, nor sends `datum-pdf-designer-ready` for a side that is off.
- PDF builder: an Add started while the designer's chunk was still loading ends with nothing made when the host removes
  the PDF mode meanwhile, so its popover no longer opens over the Form workspace once the chunk arrives, and a layout
  made from it no longer adds a step to the form's history and change events for a side that is off.
- PDF builder: replacing the layout on the page (`replaceLayout`, an assistant's catalog change) while its field
  previews refresh over new answers no longer throws when the refresh finishes, which refused the PDF workspace's
  activation with `builder-mode-error` or left an unhandled rejection.
- PDF builder: a PDF executor the host assigns (`pdfSupport`, a new `pdf` or `pdf-pages` address) while the previous one
  is still loading is the one later previews use; the previous one no longer replaces it when it arrives, nor reports
  its own failure to load.
- PDF builder: a Preview PDF whose render finishes after its dialog left the page (the author switched workspace, or the
  host removed the PDF mode) is dropped, instead of failing to open the dialog with an unhandled error, or, for an
  assistant's preview, being reported as shown and popping up when the PDF workspace is entered again.
- PDF builder: a Preview PDF of one layout that finishes after the author opened another is titled by the layout it
  rendered, with its paper, instead of the one now open.
- Builder: a new journey asked for while the designer's code is still loading (`newJourney`, an assistant's
  `documents` new, the New journey popover after the page-only fields failed to load once) is refused when the host
  removes the Journeys mode or loads other journeys meanwhile, instead of being added to the removed mode or to the
  journeys loaded since, with a step in the form's history and change events.
- Builder: a Journeys Add started while the designer's code was still loading ends with nothing made when the host
  removes the Journeys mode meanwhile, so its popover no longer opens over the Form workspace for a mode that is gone.
- Builder: a journey finding's "Ask it here" that waits for the page-only fields to load again places nothing once
  another journey is opened or the host loads other journeys meanwhile, instead of putting the question in the journey
  on the page by then.
- Builder: a rule open in the Logic workspace, and the question its unapplied edit holds, go when the host loads another
  form, as an inspector draft does, so its Apply no longer writes the last form's rule into the new one and the new
  form's actions no longer ask about it.
- Builder: the Languages workspace's Export and Import dialogs close when the host loads another form, so an Import's
  preview, counted against the last form, is no longer applied to the new one.
- Builder: the Data workspace's Import dialog closes when the host moves the page to another workspace or turns the data
  model off (`features`), so a modal no longer stays up in a hidden workspace, and its Build, Add missing or Replace can
  no longer build the form once Import is not offered.
- Builder: a file picked for a component's file property in the inspector lands nowhere when the host loads another form
  while it is read, instead of on the new form's component of the same id as an unapplied edit.
- Builder: Try it's server checks stay off when the host lends another validator, or takes it away, while the one the
  author turned on is loading, instead of turning back on when the first load arrives and loading the new validator
  unasked, or reading as on with none lent.
- Builder: Print a test page, pressed while the Print sheet is still being drawn, prints nothing once the page has moved
  to another workspace, Print has been taken away (`features`) or another form has loaded by the time the sheet is
  ready.
- Builder: the first Move to… or M of a session, which waits for its code, opens nothing once Try it is turned on, the
  selection moves or another form loads before the code arrives, so the dialog or the keyboard move no longer comes up
  over Try it's preview or for another component.
- Builder: Try it's Preview PDF on a page with no PDF mode makes no PDF when the host takes its PDF support away
  (`tryPdf`) or lends another while the support loads, and no longer puts the withdrawn provider back on the canvas's
  renderer.
- Builder: a Try it Submit, Check now or server check still pending when the host loads another form is dropped
  silently: no receipt, errors or server problems from the last form land on the new one, `builder-try-submit` is not
  sent with the last form's answers, and the next Submit runs as usual. An assistant's check dropped this way is refused
  with an error. The answers Try it carries across a load stay as they were.
- PDF builder: Create form fields reports nothing mapped, and writes no mappings, when the layout's designer is disposed
  or rebuilt while it runs (the host removed the PDF mode or replaced the layout); the fields it added to the form are
  still listed under `added`.
- Builder: a Data import held behind the unsaved-edits prompt is dropped when the host moves the builder in the page
  (which builds its markup again), as after Stay: the draft stays, and the import no longer builds the form later while
  its notice and `builder-data-model-apply` went to the Data surface no longer on the page.
- Builder: in a mode whose inspector edits a form component (a journey's step), a canvas Delete or a mode's own action
  held behind that component's unsaved-edits prompt is dropped when the host removes the mode while the prompt is up;
  answering the prompt then settles only the draft, instead of also removing from, or acting on, the removed mode's
  tree.
- `serializeDraftFile` sorts a draft file's keys by code unit, as every other sorted-key JSON does, instead of by the
  machine's collation, so one draft writes the same bytes on every machine. Files written in the earlier order read
  back as before.
- Builder: the assistant's `try_it` no longer returns the site's translation catalog wording. Its fields' labels and
  choices, the labels its refusals and problems name and a Check's problems are worded through the form's own
  translations, as `get_form`'s are, and `fill` matches a choice by the form's own label. The Try panel still shows
  the person the catalog's wording.
- Builder: the assistant's formula check (`set_properties`, `add_components`, `check_form`) warns `unknown-field`
  about a field's data path (`billing.street` for the field `billing_street`), as the runtime reads a field by its id
  only, and suggests the id that holds it. Its suggestions for a name no field has are ids too, no longer data paths.
- `FormRuntime.requiredMap()` reports a hidden field as required only when a submission holds it to that: when it
  opts in to both `hiddenRequiredBehavior: "required"` and `hiddenValidationBehavior: "validate"`. A hidden field
  with neither, or with `hiddenRequiredBehavior: "required"` alone, is no longer reported as required. Shown fields,
  and `isRequired`, are unchanged.
- Submissions server: a signing certificate stored before the PDF kernel's r‖s fix, whose signature value is a bare
  r‖s that never verifies, is no longer kept. `createServerKeys` checks the stored certificate when it first reads it
  (`verifySelfSignedCertificate`, new in the PDF kernel: strict DER, then the signature under its own key) and, when it
  fails, mints a new key and certificate in its place and logs a warning saying why.
- Form tests: `expect <field> required` on a hidden field follows the rule a submission holds it to on both drivers.
  The kernel's driver (in-process and the sandbox's `test` op) no longer reads a hidden field with
  `hiddenRequiredBehavior: "required"` alone as required; it needs `hiddenValidationBehavior: "validate"` too, as
  the browser's driver and `requiredMap()` say. A test recorded from a journey's Try it no longer fails on the server.
- PDF builder: a generated layout's field bound by a bare data key (`amt`, a field's `dataKey`, not any component's
  id) follows when that data moves, in the catalog and in an open designer, and Undo and Redo take it back and forth
  with the edit. A delete no longer lists or clears a field binding that is the id of a component it leaves, because
  the renderer prints that component, even when the deleted field's data sits at the same path.
- Builder: the delete prompt lists a test scenario that calls a plugin function the host wired, as the assistant's
  `testsAffected` lists it. The controller reads the scenarios with the host's signatures
  (`BuilderController.setFormulaSignatures`, which the builder element wires from `formulaFunctions`), so such a
  scenario parses and is listed by `dependentsOf`.
- Journeys builder: when the page-only fields' chunk fails to load after the host has disposed of the Journeys mode,
  "The page-only fields could not load" is no longer reported through `onError`.
- Journeys builder: when the designer's chunk fails to load after the host has disposed of the Journeys mode,
  "The Journeys designer could not load" is no longer reported through `onError`.
- Journeys builder: a rule the map asked the Logic workspace to open while Logic was still loading is forgotten when
  the journeys are reseeded (`journeyConfiguration` set, another form loaded), so Logic no longer opens whatever rule
  of the new journeys sits at the old journey, step and route.
- Builder: of two files picked one after the other, the newer one wins. File > Open drops the older pick still being
  read or checked by the host, so it no longer asks to replace the form a second time after the newer one was opened,
  and a file picked into an inspector's file control no longer lands over a newer pick into the same control.
- PDF builder: of two PDFs uploaded one after the other in the Add popover, the newer one wins. The older one, still
  being read, is dropped and no longer replaces the newer one's name prompt with its own.
- Builder: of two files chosen one after the other in Data import, the newer one wins. The older one, still being
  read, is dropped and no longer replaces the newer one's text in the box and what was read from it.

## [0.1.0] - 2026-11-26

The first release, 0.1.0, contains the following.

### Added

- The form definition: one JSON file holding a form's components, data model, rules written as formulas, pages,
  journeys, translations, tests and PDF layouts.
- The form engine, in plain TypeScript with no framework: validation, rules, journeys and the builder's logic.
- `<datum-form>`, the web component that draws a form on any page, and `<datum-form-builder>`, the visual builder,
  as script-tag bundles with drafts, print, languages and agent tools for browser assistants. Datum's own look is
  built in and has light and dark schemes.
- The validation sandbox: the same validation program runs in the browser and on a server, in a WebAssembly sandbox
  with a time budget, a memory limit and a framed answer.
- The PDF kernel: PDFs rendered from a form's layouts or filled into a template, tagged for accessibility, PDF/A,
  signed (PAdES, with a timestamp), and verified.
- Signed submissions with a passkey (WebAuthn), and a local PIV signing agent for hardware tokens and certificate
  files. The agent runs from the repository.
- Form tests: scenarios kept with a form, run in the builder, from the command line (`@argusvane/datum-form-test`)
  and in a vitest suite.
- The conformance suite (`@argusvane/datum-conformance-suite`): `datum-security-check`, `datum-host-check` and
  `datum-binding-check`, which hold a sandbox program, a server host and a binding to their contracts.
- Server hosts: Spring Boot (Maven, group `com.argusvane`, with starters for submissions, UI, PDF, timestamp and
  passkeys) and FastAPI (PyPI, `argusvane-datum-*`), both tested on Linux. Other frameworks run the same two programs
  through the framework-free sandbox libraries (`datum-sandbox` on the JVM, `argusvane-datum-sandbox` in Python).
  In 0.1.0 they run from the repository; their Maven Central and PyPI packages come in a later release.
- An address limit on both hosts (`datum.web.throttle.address-limit`, default 600 per window; FastAPI
  `address_limit`). Every throttled request is counted by its address before its body is read, so a flood of bodies
  that never parse is refused with 429 `flood` as well. The per-form limit still counts after the parse. The host
  check has a new case, FLD-02, and a host running it sets `address-limit=200`.
- Nine reference design-system bindings (GC Design System, USWDS, GOV.UK, Bootstrap, Nova Scotia, Alberta, Québec,
  Ontario and Fluent UI), a binding kit that tests a binding, and the Font Awesome icon-set plugin. They are
  reference and demo material that is not published as packages.
- Air-gapped deployments: an offline bundle, with each binding's files packed, and a check that nothing reaches out.
- Documentation at https://datum.argusvane.com/docs/, including the threat model, and the project site with a live
  demo.
- Release assets: the bundles as plain script files on the GitHub Release, with their source maps.
