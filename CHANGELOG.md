# Changelog

All notable changes to Datum are recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0 the definition format and the program
contracts can change between 0.x releases, and every such change is listed here. One tag, such as `v0.1.0`, names a
release across npm, Maven Central and PyPI. 0.1.0 is published to npm only. What is published today is in
[Release status](https://datum.argusvane.com/docs/introduction#release-status).

## [Unreleased]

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
