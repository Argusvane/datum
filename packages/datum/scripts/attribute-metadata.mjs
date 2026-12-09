/**
 * Hand-written metadata for the generated attribute reference (docs/reference/attributes.md,
 * attributes.json, and through it the docs site's element pages). The NAMES come from the elements' source
 * (gen-attribute-reference.mjs reads the observedAttributes arrays); everything a reader needs
 * beyond a name lives here. The generator's --check fails when an observed attribute has no entry
 * here or an entry here names an attribute nothing observes.
 *
 * Category:
 *   R required, D sensible default, O opt-in, J has a JS-only twin (the attribute carries the
 *   declarative part only).
 *
 * `pending` marks an entry whose source has not landed yet: the stale check skips it while the
 * attribute is unobserved (and a pending entry whose attribute IS observed is simply used), so a
 * later change only deletes the marker.
 */

/** @typedef {{ prop: string, values: string, default: string, category: "R" | "D" | "O" | "J" | "R/O", notes: string, pending?: string }} Row */

/** @type {Record<string, Row>} */
export const FORM_ATTRIBUTES = {
  definition: {
    prop: "definition",
    values: "JSON of a form definition",
    default: "none",
    category: "R",
    notes:
      "One of definition or src is required. The property takes the object. Refused (datum-error, nothing replaced) while a src fetch is still loading: clear src first."
  },
  src: {
    prop: "src",
    values: "URL of a definition",
    default: "none",
    category: "R",
    notes:
      "Fetched on connect; a later change refetches, and a form an earlier src brought is replaced. Refused (datum-error, nothing fetched) while a definition the page assigned is in place: clear definition first. A response longer than max-definition-bytes is refused before it is parsed."
  },
  "max-definition-bytes": {
    prop: "maxDefinitionBytes",
    values: "whole number of bytes",
    default: "2097152 (2 MiB)",
    category: "D",
    notes:
      "The longest definition read from src, in UTF-8 bytes, the cap every other import has; a longer one is reported as datum-error and not parsed. Anything but a whole number above 0 is reported and the cap stays."
  },
  mode: {
    prop: "mode",
    values: "interactive | readonly",
    default: "interactive",
    category: "D",
    notes: "readonly keeps the answers as sent."
  },
  locale: {
    prop: "locale",
    values: "BCP 47 tag | auto",
    default: "the form's default locale",
    category: "O",
    notes:
      "The starting locale, negotiated against the form's supported locales; auto takes the visitor's browser languages. Switching later never resets an answer."
  },
  "language-switcher": {
    prop: "languageSwitcher",
    values: "boolean attribute",
    default: "off",
    category: "O",
    notes: "Shows the locale switcher in the form's header."
  },
  chrome: {
    prop: "chrome",
    values: "JSON of the chrome parts",
    default: "none",
    category: "D",
    notes:
      "Header, footer and other parts a host merges over the definition's own. The language-switcher, frame and frame-fixed attributes still apply beside it, merged in; where both give the same setting (a frame, a language-switcher part), the chrome's wins."
  },
  frame: {
    prop: "frame",
    values: "seamless | outlined | paper | a frame the binding defines",
    default: "the binding's own",
    category: "D",
    notes:
      "A default the author's own pick beats, unless frame-fixed. Short for chrome.frame; with a chrome that names a frame, the chrome's frame is used instead."
  },
  "frame-fixed": {
    prop: "frameFixed",
    values: "boolean attribute",
    default: "off",
    category: "D",
    notes: "Makes frame beat the author's pick. Applies to the frame attribute, not to a frame the chrome names."
  },
  "heading-level": {
    prop: "headingLevel",
    values: "1 to 6",
    default: "1",
    category: "D",
    notes: "The level of the form's top heading; headings the form draws itself sit one level under it."
  },
  debug: {
    prop: "(attribute only)",
    values: "boolean attribute",
    default: "off",
    category: "O",
    notes: "Logs journey diagnostics to the console."
  },
  messages: {
    prop: "messages",
    values: "JSON of message overrides",
    default: "none",
    category: "D",
    notes:
      "Validation message templates by code. An entry wins over the message the definition authors for that code; codes it leaves out keep the definition's words."
  },
  texts: {
    prop: "texts",
    values: "JSON of UI text overrides",
    default: "none",
    category: "D",
    notes: "The renderer's own strings (buttons, status lines)."
  },
  "submitting-placement": {
    prop: "submittingPlacement",
    values: "top, bottom, or both separated by spaces or commas",
    default: "top",
    category: "D",
    notes:
      "Where the Submitting status line shows. Listing both draws a visual echo at the bottom so the line is announced once. Any other word is reported as an error."
  },
  confirmation: {
    prop: "confirmation",
    values: "boolean attribute",
    default: "off",
    category: "D",
    notes:
      "Present: an accepted submit shows the form's own confirmation, a notice with the reference the delivery's reply carries, if it has one. It never replaces a receipt the page set itself with setNotice. Worded through texts keys confirmationTitle, confirmationMessage and confirmationReference (English built in). Read when a submit is accepted; changing it rebuilds nothing."
  },
  "error-summary": {
    prop: "errorSummaryPlacement",
    values: "top, bottom, or both separated by spaces or commas; none",
    default: "top",
    category: "D",
    notes:
      "Where the error summary shows after an invalid submit; none leaves only the inline messages. Any other word is reported as an error."
  },
  "data-sources": {
    prop: "dataSources",
    values: "JSON of a data source set",
    default: "none",
    category: "O",
    notes: "The form paints first while its sources load. The property takes sources with functions."
  },
  "data-source-wait": {
    prop: "dataSourceWait",
    values: "none | all",
    default: "none",
    category: "O",
    notes: "all holds the form until every source has answered."
  },
  "data-source-timeout": {
    prop: "dataSourceTimeout",
    values: "milliseconds",
    default: "15000",
    category: "O",
    notes: "0 for no limit."
  },
  translations: {
    prop: "translations",
    values:
      "JSON of a translation catalog: locale, then kind (form, components, chrome, journeys, pdf), then the owner's id, then the property tree, with string leaves",
    default: "none",
    category: "O",
    notes:
      "The host's translations of the form's texts; an entry overrides the definition's own translation of the same address."
  },
  values: {
    prop: "values",
    values: "JSON of initial answers",
    default: "none",
    category: "O",
    notes: "Seeds the answers; setting later replaces them."
  },
  "host-context": {
    prop: "hostContext",
    values: "JSON object of the values host. names read",
    default: "none",
    category: "O",
    notes:
      "Facts about the visit the rules read, such as host.role. Plain JSON data only: a function, NaN or a Date is left out and reported as datum-error host-context.invalid. Changing it updates the form in place and keeps the answers typed so far. For display only: it is not sent with a submission, and a server judges host. rules with values of its own."
  },
  draft: {
    prop: "draft",
    values: "storage key",
    default: "none",
    category: "J",
    notes:
      "A key: answers auto-save under it (the browser's storage unless draft-store or the draftStore property says otherwise) and restore on return."
  },
  "draft-store": {
    prop: "draftStore",
    values: "server:<url> | local",
    default: "local (browser storage)",
    category: "J",
    notes:
      "Where the draft key's draft is kept. server:<url> (on the page's origin, or one allow-origins lists; relative URLs read against the page) speaks four requests, <id> being the draft key: PUT <url>/<id> saves the draft as JSON, GET <url>/<id> answers it (404 when there is none), DELETE <url>/<id> removes it (404 counts as removed), GET <url> lists the drafts. local is the browser's storage. Anything else is reported as datum-error. A server on another origin is reported as datum-error and drafts stay in the browser. A draftStore object assigned from script wins; it is the route for headers, credentials, another origin or another protocol. Does nothing without draft, and nothing when features leaves drafts out."
  },
  features: {
    prop: "features",
    values:
      "space or comma list of journeys, print, translations, data-sources, drafts, server-validation, signing, pdf, wasm, agent; presets all, minimal; -name leaves one out",
    default: "absent: every feature but agent",
    category: "O",
    notes:
      "Present means only the listed features exist; minimal is a single-page form that renders, validates and submits. The attributes and properties of a feature can only narrow a listed feature, never enable one the list omits. What the page or the definition asks of a left-out feature is ignored with one console warning, its methods reject, and its files (the PDF module, the sandbox, the WebAuthn code, the server validator) are never requested. A word with a minus in front takes that feature out: all -drafts is every feature but drafts, and so is -drafts alone, since a list of only exclusions starts from all; an exclusion wins wherever it stands. A word that names nothing (a mistyped exclusion included) is reported as datum-error and left out, and a list holding one never starts from all, so a typo can only narrow. agent is opt-in: not part of all; write all agent to add it (the agent tools a browser assistant can call through WebMCP, and agentTools() / executeAgentTool() for page script, from a lazy chunk). Changing it rebuilds the runtime, and the answers typed so far carry over; an agent-only change only registers or withdraws the agent tools."
  },
  "agent-access": {
    prop: "agentAccess",
    values: "always | definition | never",
    default: "absent: definition",
    category: "O",
    notes:
      "With the agent features token: the host enforces, the definition decides, or the host forbids. always: the host enforces, so the tools are registered whatever the definition says (the author's agentTools: off included). definition, the default: the definition decides, so root.configuration.agentTools allowed is live and off or absent is registered sealed (every call answers agent-off, except describe_form, which says the form is the person's to fill). never: the host forbids, so nothing is registered or loaded for this element. Without the token it does nothing. Changing it never rebuilds the form."
  },
  pdf: {
    prop: "pdf",
    values: "auto | URL of the PDF module",
    default: "unset (no PDFs)",
    category: "J",
    notes:
      "auto fetches datum-pdf.js beside the bundle on the first PDF. A loaded module is the pdfSupport property; a template resolver is the pdfTemplates property. Held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent, unless allow-origins lists that origin; the property may name any."
  },
  "pdf-integrity": {
    prop: "pdfIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset",
    category: "O",
    notes:
      "Holds the PDF module pdf names to a hash, as script integrity does: the module is fetched, its bytes checked, and those bytes imported from a blob: URL (list blob: in script-src under a Content Security Policy), on the first load and on every retry. A module that does not match is never run and the PDF fails saying why. integrity.json in the package, beside dist, lists every file's sha384."
  },
  "pdf-manifest": {
    prop: "pdfManifest",
    values: "auto | URL of integrity.json",
    default: "auto: ../integrity.json from the PDF module (the npm package's layout, as the CDNs serve it)",
    category: "O",
    notes:
      "Where the package's integrity manifest is; read only with pdf-manifest-integrity. Resolved against the page when set. Not held to the page's origin: the file is held to a hash."
  },
  "pdf-manifest-integrity": {
    prop: "pdfManifestIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset (the fonts are fetched unchecked)",
    category: "O",
    notes:
      "Holds integrity.json to a hash, then each font file the PDF module fetches (fonts/) to the hash the manifest lists for it; a font it does not list or whose bytes differ is refused and the PDF fails. A PDF theme's own faces belong to another package and are not checked."
  },
  "pdf-theme": {
    prop: "pdfTheme",
    values: "PDF theme id (default, or a registered id)",
    default: "unset: the PDF theme the form's binding suggests, else default",
    category: "D",
    notes:
      "The theme the PDF is drawn with when the render call and the layout name none; it outranks the binding's suggestion."
  },
  "pdf-unknown-components": {
    prop: "pdfUnknownComponents",
    values: "ignore | warn | fail",
    default: "warn",
    category: "D",
    notes:
      "What a PDF does with a component it has no rendition for: ignore draws it generically and says nothing, warn does the same and reports component.unknown, fail rejects the PDF."
  },
  "formula-errors": {
    prop: "formulaErrors",
    values: "fail | warn",
    default: "fail",
    category: "D",
    notes: "What a rule formula that cannot be read does: fail refuses the form, warn drops the rule and says so."
  },
  "risky-patterns": {
    prop: "riskyPatterns",
    values: "refuse | allow",
    default: "refuse",
    category: "D",
    notes: "Whether a regular expression that could run away is refused."
  },
  "rows-cap": {
    prop: "rowsCap",
    values: "whole number above 0",
    default: "500",
    category: "O",
    notes:
      "The most rows a data grid or a repeating section may hold: Add is disabled at it and a submission holding more is refused (rows.max). The host's setting, not the form's: a grid's own maxRows applies below it, and a definition cannot raise it. Give the server the same number (rowsCap)."
  },
  wasm: {
    prop: "wasm",
    values: "auto | URL of the sandbox module",
    default: "unset",
    category: "J",
    notes:
      "auto fetches datum-wasm.js beside the bundle and runs the validation sandbox in the page, for development and testing. In production the server validates. A page that imported the module assigns wasmValidationHost; plugins and external data are properties. Held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent, unless allow-origins lists that origin; the property may name any."
  },
  "wasm-abi-check": {
    prop: "wasmAbiCheck",
    values: "strict | allow-unstated",
    default: "strict",
    category: "O",
    notes:
      "How a sandbox host the page assigns (wasmValidationHost) is held to the element's sandbox ABI: strict refuses a host of another version and one that states none; allow-unstated takes a host that states none, for one whose ABI the page cannot see. A host that states another version is always refused."
  },
  "wasm-log-level": {
    prop: "wasmLogLevel",
    values: "off | error | warn | info | debug",
    default: "warn",
    category: "O",
    notes: "How much the sandbox's run log keeps; the log arrives on datum-wasm-validated."
  },
  "wasm-timeout": {
    prop: "wasmTimeout",
    values: "milliseconds",
    default: "15000",
    category: "O",
    notes:
      "How long the page waits for the sandbox module to load; 0 waits without limit. A module that never loads blocks the submit with an error."
  },
  "wasm-integrity": {
    prop: "wasmIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset",
    category: "O",
    notes:
      "Holds the sandbox module wasm names to a hash, as script integrity does: the module is fetched, its bytes checked, and those bytes imported from a blob: URL (list blob: in script-src under a Content Security Policy). A module that does not match is never run and the submit reports the sandbox unavailable. integrity.json in the package, beside dist, lists every file's sha384."
  },
  "signing-scope": {
    prop: "signingScope",
    values: "envelope | submission | values",
    default: "envelope",
    category: "J",
    notes:
      "What a signed submission covers. Providers are the signingProvider(s) and pdfSigner properties (functions); the attribute sets the scope inside the signing property."
  },
  "signing-placement": {
    prop: "signingPlacement",
    values: "embedded | wrapper",
    default: "embedded",
    category: "J",
    notes:
      "Where the signature sits in the delivered submission; the attribute sets the placement inside the signing property."
  },
  "sign-with": {
    prop: "signWith",
    values: "provider id",
    default: "none",
    category: "J",
    notes:
      "The id of the provider every submit signs with; no provider of that id refuses the submit (signing.providerMissing)."
  },
  "change-on": {
    prop: "changeOn",
    values: "input | commit",
    default: "input",
    category: "D",
    notes:
      "When a typed value counts as settled for datum-change: input reports after change-debounce ms of quiet or on leaving the field, commit only on leaving the field. Any other word is reported as an error."
  },
  "change-debounce": {
    prop: "changeDebounce",
    values: "whole milliseconds",
    default: "300",
    category: "D",
    notes: "The quiet time for change-on input; 0 reports every write."
  },
  journey: {
    prop: "journey",
    values: "journey id | form | journey",
    default: "the definition decides",
    category: "O",
    notes:
      "Which journey runs: an id, form for the whole form on one page, or journey for the definition's default journey. Changing it restarts the journey over the answers typed. On a definition that has journeys, form still loads the journeys runtime (the journey can be switched later without a rebuild), so a missing runtime file shows the error card even then."
  },
  page: {
    prop: "page",
    values: "page id",
    default: "the journey's first page",
    category: "O",
    notes:
      "Opens the journey on that page when the person may reach it (a deep link, a resume point); nextPage and previousPage move it, and reading the property gives the page shown."
  },
  "validate-url": {
    prop: "validateUrl",
    values: "URL",
    default: "none",
    category: "J",
    notes:
      "Where a journey's server check posts, as the { document, scope, pageId } delivery a Datum host's POST /api/submissions/validate takes; a serverValidator property wins over it and is the custom validator. Held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent, unless allow-origins lists that origin; the property may name any."
  },
  "validate-timeout": {
    prop: "validateTimeout",
    values: "whole milliseconds; 0 for no limit",
    default: "10000",
    category: "O",
    notes:
      "How long a journey's server check may take before the service counts as unavailable. Read when the form is built: changing it rebuilds the runtime, and the answers typed so far carry over."
  },
  "allow-origins": {
    prop: "(attribute only)",
    values: "space-separated origins, each written as a URL (https://cdn.example)",
    default: "none: the page's own origin only",
    category: "O",
    notes:
      "The other origins the wasm, pdf, draft-store and validate-url attributes may name. A word that names no origin (*, a bare host) is reported as datum-error and left out. Changing it applies an attribute it now allows and drops one it no longer does."
  }
};

/** @type {Record<string, Row>} */
export const BUILDER_ATTRIBUTES = {
  definition: {
    prop: "definition",
    values: "JSON of a form definition",
    default: "empty form",
    category: "D",
    notes:
      "The form being edited; reading returns it as authored. Refused (datum-error, nothing replaced) while a src fetch is still loading: clear src first."
  },
  src: {
    prop: "src",
    values: "URL of a definition",
    default: "none",
    category: "D",
    notes:
      "Fetched on connect; a later src replaces a form an earlier one brought. Refused (datum-error, nothing fetched) while a definition the page assigned, or one New or Open brought, is in place: clear definition first. While it loads, an assigned definition, New and Open are refused; a response that arrives after the author edited is not loaded over the edits (datum-warning src.superseded). A response longer than max-definition-bytes is refused before it is parsed."
  },
  "max-definition-bytes": {
    prop: "maxDefinitionBytes",
    values: "whole number of bytes",
    default: "2097152 (2 MiB)",
    category: "D",
    notes:
      "The longest definition read from src or the Open file action, in UTF-8 bytes, the cap every other import has; a longer one is refused before it is parsed. Anything but a whole number above 0 is reported and the cap stays."
  },
  "rows-cap": {
    prop: "rowsCap",
    values: "whole number above 0",
    default: "500",
    category: "O",
    notes:
      "The host's row cap the form is tried and tested under: the canvas, Try it (the browser's checks and the WebAssembly validator's), a journey's preview and the form's tests hold a data grid or a repeating section to it, as the host's form (rows-cap) and server (rowsCap) do. Never written to the definition, and a grid's own maxRows above 500 still reads as 500. Anything but a whole number above 0 is reported and the cap stays."
  },
  theme: {
    prop: "theme",
    values: "builder theme id",
    default: "default",
    category: "D",
    notes:
      "The builder's own look: an id the host registers, default (the built-in light look), or the built-in dark one, datum-dark, which counts as the dark scheme unless the author remembered a choice or the page sets scheme."
  },
  "load-fonts": {
    prop: "loadFonts",
    values: "boolean attribute",
    default: "off",
    category: "O",
    notes:
      "Loads the builder's own fonts (Geist and Geist Mono) from beside the bundle. A binding's files come through the assets property."
  },
  "pdf-theme": {
    prop: "pdfTheme",
    values: "PDF theme id",
    default: "default",
    category: "D",
    notes: "The theme the PDF preview is drawn with."
  },
  layout: {
    prop: "layout",
    values: "page | contained",
    default: "page",
    category: "D",
    notes: "contained fills its parent's box with % heights."
  },
  locale: {
    prop: "locale",
    values: "BCP 47 tag",
    default: "the form's default locale",
    category: "D",
    notes: "The locale the canvas and inspector resolve labels in."
  },
  "data-sources": {
    prop: "dataSources",
    values: "JSON of a data source set",
    default: "none",
    category: "O",
    notes: "Sources the Data workspace and canvas can use."
  },
  "data-source-ids": {
    prop: "dataSourceIds",
    values: "space or comma list of ids",
    default: "none",
    category: "O",
    notes: "Ids the Data workspace offers when the sources themselves are not given."
  },
  "validation-codes": {
    prop: "validationCodes",
    values: "JSON list of host validation codes",
    default: "none",
    category: "O",
    notes: "Server-side codes the Logic workspace can name."
  },
  "component-types": {
    prop: "componentTypeFilter",
    values: "space or comma list of types; a leading - drops a type, a trailing * matches a prefix",
    default: "every type",
    category: "O",
    notes:
      "Restricts the palette. Exclusions win over inclusions. The componentTypes property is a different thing (custom types)."
  },
  pdf: {
    prop: "pdf",
    values: "auto | URL of the PDF module",
    default: "auto",
    category: "D",
    notes:
      "How the PDF side's executor arrives: auto fetches it as a chunk of this bundle on the first preview, a URL loads it from that module. Whether the PDF side exists is the features list's: features=\"-pdf\" leaves out the PDF mode and the PDF seed. A page-built executor is the pdfSupport property. Held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent (auto), unless allow-origins lists that origin; the property may name any."
  },
  "pdf-pages": {
    prop: "pdfPages",
    values: "auto | off | URL",
    default: "auto",
    category: "D",
    notes:
      "Where the page imagery for template areas loads from; off draws on blank sheets. A template resolver is the pdfTemplates property. Held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent (auto), unless allow-origins lists that origin; the property may name any."
  },
  "pdf-integrity": {
    prop: "pdfIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset",
    category: "O",
    notes:
      "Holds the PDF executor to a hash: the module pdf names, or for auto datum-pdf.js beside the bundle in place of the bundle's own chunk, is fetched, its bytes checked, and those bytes imported from a blob: URL (list blob: in script-src under a Content Security Policy), on every load and retry. A module that does not match is never run, and the preview or download fails saying why."
  },
  "pdf-pages-integrity": {
    prop: "pdfPagesIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset",
    category: "O",
    notes:
      "Holds the page imagery to a hash: the module pdf-pages names, or datum-pdf-pages.js beside the PDF module, is fetched, checked and imported from a blob: URL. One that does not match is never run and the area editor draws blank sheets, saying why."
  },
  "pdf-manifest": {
    prop: "pdfManifest",
    values: "auto | URL of integrity.json",
    default: "auto: ../integrity.json from the PDF module (the npm package's layout, as the CDNs serve it)",
    category: "O",
    notes:
      "Where the package's integrity manifest is; read only with pdf-manifest-integrity. Resolved against the page when set. Not held to the page's origin: the file is held to a hash."
  },
  "pdf-manifest-integrity": {
    prop: "pdfManifestIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset (the files are fetched unchecked)",
    category: "O",
    notes:
      "Holds integrity.json to a hash, then every file the PDF modules fetch to the hash it lists: the fonts, the pdf.js worker (started from a blob: URL, so list blob: in worker-src), its standard fonts, CMaps and wasm image decoders. A file it does not list or whose bytes differ is refused. pdf.js's ICC profiles and its decoders' JavaScript fallbacks have no hook and are not loaded in this mode."
  },
  values: { prop: "values", values: "JSON of sample answers", default: "none", category: "O", notes: "Seeds Try it." },
  translations: {
    prop: "translations",
    values:
      "JSON of a translation catalog: locale, then kind (form, components, chrome, journeys, pdf), then the owner's id, then the property tree, with string leaves",
    default: "none",
    category: "O",
    notes:
      "The host's catalog: the previews use it, and the Languages workspace shows the texts it overrides read-only. The form's own translations are the definition's translations map, edited in the Languages workspace."
  },
  mode: {
    prop: "mode",
    values: "form | pdf | journeys",
    default: "form",
    category: "D",
    notes: "The builder mode shown first; setMode() changes it."
  },
  "persist-panels": {
    prop: "persistPanels",
    values: "storage key",
    default: "off",
    category: "O",
    notes: "Remembers which panels are open under this key."
  },
  "file-actions": {
    prop: "fileActions",
    values: "auto | none | off | space or comma list of new, open, download",
    default: "all three",
    category: "J",
    notes:
      "Which of the builder's own file actions show. Save is not one of them: save or the fileActions property turns it on, whatever this names."
  },
  save: {
    prop: "save",
    values: "boolean attribute | URL",
    default: "off",
    category: "J",
    notes:
      "Puts Save in the ⋮ menu and on Ctrl/Cmd+S. Choosing it asks about an edit still in the inspector, then fires datum-builder-save with the definition. Bare, it sends nothing: the page stores the form in a listener and hands the work to detail.waitUntil(promise), so the item reads Saving… until it settles and a rejection's message shows beside the menu. With an address (save=\"/api/forms/x\"), the builder also sends the form there itself: the definition as JSON (content-type application/json) by save-method, any 2xx answer counting as saved, anything else, an unreachable server or 30 seconds without an answer shown beside the menu as the reason it was not saved; detail.waitUntil(promise) has the request wait on the page's own work, and preventDefault() leaves the request out. A relative URL reads against the page once, as the attribute is set, so a <base> added later does not move it; the property then gives the absolute URL. The address is held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent, unless allow-origins lists that origin; the property may name any. Once it succeeds the form as sent is the saved one (dirty clears). A request that needs headers of its own, credentials on another origin or a revision check is a bare save with a listener, or the fileActions.save function; a fileActions.save function wins over this attribute. The property is false, true (bare) or the address."
  },
  "save-method": {
    prop: "saveMethod",
    values: "PUT | POST",
    default: "PUT",
    category: "O",
    notes: "The request an address in save is sent by. Any other word is reported as datum-error and the method stays."
  },
  "save-label": {
    prop: "saveLabel",
    values: "text",
    default: "Save",
    category: "O",
    notes: "Save's name in the ⋮ menu (Save draft, Publish), whichever Save it is; a fileActions.saveLabel wins."
  },
  workspace: {
    prop: "workspace",
    values: "form | logic | data | languages | journeys | pdf | print",
    default: "form",
    category: "D",
    notes: "The workspace shown first; setWorkspace() switches through the unsaved-edits guard."
  },
  workspaces: {
    prop: "workspaces",
    values: "space or comma list of workspaces",
    default: "absent: every workspace",
    category: "O",
    notes:
      "The only workspaces the bar offers; hidden-workspaces and features still take away from it. A list of pdf or journeys alone is that designer on its own: the builder opens on it, the form's documents leave the bar, and a loading card stands in until its code is in. It does not remove the other workspaces' code."
  },
  "layout-id": {
    prop: "layoutId",
    values: "layout id",
    default: "the definition's default layout, else the first",
    category: "D",
    notes: "Which of the definition's PDF layouts is on the page in the PDF workspace."
  },
  "hidden-workspaces": {
    prop: "hiddenWorkspaces",
    values: "space or comma list of workspaces",
    default: "none hidden",
    category: "O",
    notes: "Leaves workspaces off the bar. It does not remove their code."
  },
  "full-window": {
    prop: "fullWindow",
    values: "boolean attribute",
    default: "off",
    category: "D",
    notes: "Present: the builder covers the whole browser window; the bar's button toggles it."
  },
  "no-full-window": {
    prop: "(attribute only)",
    values: "boolean attribute",
    default: "off",
    category: "D",
    notes: "Removes the bar's full-window control."
  },
  scheme: {
    prop: "scheme",
    values: "light | dark",
    default: "light, or the scheme the author last chose from the ⋮ menu on this origin",
    category: "D",
    notes:
      "The builder's own colour scheme: dark applies the studio look's dark palette to the shell, every panel and every workspace surface (Logic, Data, Languages, the overviews, the command palette), as theme=\"datum-dark\" does. The ⋮ menu's Dark mode switch changes it and remembers the choice under localStorage; an attribute set by the page wins over the memory. While dark, the form on the canvas is drawn in Datum's dark look, or under the dark variant of the design-system binding it is drawn with where that binding names one; a binding that names none stays a light form on a white sheet."
  },
  "no-scheme-toggle": {
    prop: "(attribute only)",
    values: "boolean attribute",
    default: "off",
    category: "D",
    notes: "Removes Dark mode from the ⋮ menu; scheme still sets the look."
  },
  wasm: {
    prop: "wasm",
    values: "auto | off | URL of the sandbox module",
    default: "auto",
    category: "J",
    notes:
      "The sandbox Try it validates with; nothing is fetched until the author turns the validator on in Try it. A serverChecks property wins over it. Held to the page's origin: a URL on another origin is reported as datum-error and the attribute is treated as absent (auto), unless allow-origins lists that origin; the property may name any."
  },
  "wasm-integrity": {
    prop: "wasmIntegrity",
    values: "sha256-, sha384- or sha512- digests, space-separated",
    default: "unset",
    category: "O",
    notes:
      "Holds the sandbox module wasm names to a hash, as the form's wasm-integrity does: fetched, checked, and imported from a blob: URL (list blob: in script-src under a Content Security Policy). A module that does not match is never run, and Try it says the validator is unavailable."
  },
  "allow-origins": {
    prop: "(attribute only)",
    values: "space-separated origins, each written as a URL (https://cdn.example)",
    default: "none: the page's own origin only",
    category: "O",
    notes:
      "The other origins the wasm, pdf, pdf-pages and save attributes may name. A word that names no origin (*, a bare host) is reported as datum-error and left out. Changing it applies an attribute it now allows and drops one it no longer does."
  },
  "leave-guard": {
    prop: "(attribute only)",
    values: "on | off",
    default: "on",
    category: "D",
    notes:
      "Leaving the page with unsaved work (a reload, a link, a closed tab) has the browser ask first, in its own words: the form differs from the saved one, or an edit is still held in a panel. off leaves that to a page that keeps the work some other way. Read when the page is about to go, so it can change at any time."
  },
  features: {
    prop: "features",
    values:
      "space or comma list of logic, data, languages, translations, journeys, pdf, print, variables, header-footer, data-model, palette, try-it, tests, json, binding-picker, advanced-fields, agent; presets all, minimal; -name leaves one out",
    default: "absent: every feature but agent",
    category: "O",
    notes:
      "Present means only the listed parts exist, besides the Form workspace with its canvas, inspector and component palette; minimal is that alone, so minimal logic is the form plus Logic. The list is the master: hidden-workspaces, hidden-panels, component-types and file-actions can only take more away, and a pdf that names an executor for a side the list omits is ignored with one console warning, as is a workspace for one (the form opens). -journeys leaves the Journeys mode out; the definition's journeys pass through untouched. translations is the pointer line under a component's texts, which says how much of it each language has and opens the Languages workspace on it, tests the Tests panel, print the Print workspace (the form's print settings beside a preview of the printed form, a lazy chunk), json the JSON view and editor, binding-picker the binding picker (the binding property still sets the binding), advanced-fields the inspector's component id and data key. agent is opt-in: not part of all; write all agent to add it (the agent tools over the builder, a lazy chunk: twenty-four tools besides the session pair). A part that is left out fetches none of its chunks. A word with a minus in front takes that part out: all -pdf is every part but the PDF side, and so is -pdf alone, since a list of only exclusions starts from all; an exclusion wins wherever it stands. A word that names nothing (a mistyped exclusion included) is reported as datum-error and left out, and a list holding one never starts from all. Changing it after connect rebuilds the sides, workspaces, strip, bar and inspector, except an agent-only change, which only registers or withdraws the agent tools."
  },
  "managed-settings": {
    prop: "managedSettings",
    values: "space or comma list of inspector property paths, or answersFree for data.answersFree",
    default: "none managed",
    category: "O",
    notes:
      "Settings the host owns: the inspector shows Managed by the site. in place of each box and never touches the stored value."
  },
  "hidden-panels": {
    prop: "hiddenPanels",
    values:
      "space or comma list of panel ids: form, chrome, components, fields, outline, variables, tests, view, settings",
    default: "none hidden",
    category: "O",
    notes:
      "Leaves strip panels off, as hidden-workspaces does workspaces; works with or without features, which it can only restrict. A hidden panel is never loaded and never the open one, remembered or not: the workspace's own opens instead."
  },
  "server-checks": {
    prop: "serverChecks",
    values: "URL",
    default: "none",
    category: "J",
    notes: "Not an attribute: the property takes a function, which no URL reduces to; wasm is the declarative form.",
    pending: "descoped"
  }
};

/**
 * show-mode-switch and hidden-mode-ids are not read by anything in the source;
 * the builder's mode bar is controlled by hidden-workspaces and
 * the element's hiddenModeIds field. They are not documented as attributes.
 */

/** Configuration with no attribute at all (section 5a/5b "none" rows). */
export const JS_ONLY = [
  {
    element: "datum-form",
    prop: "plugins",
    notes:
      "Plugins for this form alone, beside those the page registered with plugins.register: FormPlugin objects whose components join the catalogue, whose validators run after the field constraints, and whose hooks, submission handlers, PDF renditions, sandbox modules and data sources the form takes up. A property only. Assigning rebuilds the form and keeps the answers typed so far."
  },
  {
    element: "datum-form",
    prop: "componentDefinitions",
    notes:
      "Component types beyond the standard catalogue, each drawn by its definition's adapter; a type with a standard one's name replaces it. Assigning rebuilds the form and keeps the answers typed so far."
  },
  {
    element: "datum-form",
    prop: "themes, pluginRegistry",
    notes:
      "The registries the element resolves through: themes for the pdf-theme id, pluginRegistry for the page's plugins. Each is the page's shared one (the themes and plugins exports) unless a host hands the element its own. A plugin registered after the element connected is taken up: the form is rebuilt, and the answers typed so far stay."
  },
  {
    element: "datum-form",
    prop: "binding, assets, colorScheme",
    notes:
      "The design-system binding the form is drawn by (a LiveBinding, or the id of one registered with bindings.register; Datum's when left out), the files that binding needs (stylesheets, fonts, scripts), and light or dark."
  },
  {
    element: "datum-form",
    prop: "dataSources, messages, texts, values",
    notes: "Object forms of the attributes of the same name; the property takes functions where the attribute cannot."
  },
  {
    element: "datum-form",
    prop: "signingProviders, pdfSigner, pdfSignature, signing",
    notes: "Functions: a passkey provider, a hardware-token signer."
  },
  {
    element: "datum-form",
    prop: "serverValidator, draftStore, wasmValidationHost, wasmPlugins, wasmExternalData",
    notes: "Custom objects behind validate-url, draft and wasm."
  },
  {
    element: "datum-form",
    prop: "pdfSupport, pdfTemplates",
    notes: "A loaded PDF module and a template resolver behind pdf."
  },
  {
    element: "datum-form",
    prop: "ready",
    notes:
      "Read-only promise: resolves after datum-ready for the current definition (at once when the form is ready already), rejects with the build error (the journeys runtime that did not arrive, a definition the runtime refused), is not rejected by a build a newer request replaced, and is a fresh promise after the next build or Retry. With no definition it settles once one is set and built."
  },
  {
    element: "datum-form-builder",
    prop: "fileActions.save",
    notes: "The Save callback and its label, for a save the save attribute cannot express; it wins over it."
  },
  {
    element: "datum-form-builder",
    prop: "plugins",
    notes:
      "Plugins for this builder alone, beside those the page registered with plugins.register: their components join the catalogue and, through the palette entry each declares, the palette; their data sources reach the canvas and the picker; their validators, hooks, handlers, renditions and sandbox modules reach the previews. A property only. Assigning reseeds the builder."
  },
  {
    element: "datum-form-builder",
    prop: "componentTypes",
    notes:
      "Palette entries for component types of your own, appended to the standard palette: a list of { type, label, icon?, group? }. A later entry with the same type replaces an earlier one's label and group. A type needs a definition too (componentDefinitions or a plugin) to draw; without an entry here or a plugin's own palette entry it draws but is not on the palette. The component-types attribute (componentTypeFilter) then narrows the whole palette."
  },
  {
    element: "datum-form-builder",
    prop: "componentDefinitions",
    notes:
      "Component types beyond the standard catalogue (a type with a standard one's name replaces it). A type is offered on the palette only when an entry exists for it, from componentTypes or a plugin's palette entry."
  },
  {
    element: "datum-form-builder",
    prop: "icons",
    notes:
      "The icon set the builder's chrome draws with. Unset, the set the page registered with setDefaultIconSet, else Datum's own drawings. Setting it repaints in place."
  },
  {
    element: "datum-form-builder",
    prop: "themes, pluginRegistry",
    notes:
      "The registries the builder resolves through: themes for the theme and pdf-theme ids, pluginRegistry for the page's plugins. Each is the page's shared one unless a host hands the element its own. A theme or plugin registered after the element connected is taken up without reseeding the form."
  },
  {
    element: "datum-form-builder",
    prop: "binding, assets",
    notes:
      "The design-system binding the canvas draws the form with, and its files; the canvas's picker offers each binding registered with bindings.register."
  },
  {
    element: "datum-form-builder",
    prop: "formulaFunctions, formulaReferenceHref",
    notes: "Extra FEEL functions and the link their help opens."
  },
  {
    element: "datum-form-builder",
    prop: "textLocale, textCatalog",
    notes: "The builder's own UI language and its catalog."
  },
  {
    element: "datum-form-builder",
    prop: "pdfConfiguration, journeyConfiguration",
    notes: "Object forms of pdf and journeys."
  },
  { element: "datum-form-builder", prop: "serverChecks", notes: "The object behind wasm." }
];

/** Methods and events outside the attributes. */
export const METHODS = {
  "datum-form": [
    "validate()",
    "submit()",
    "submitAndDownload()",
    "setErrors()",
    "setNotice()",
    "reset()",
    "print()",
    "setLocale()",
    "hasDraft()",
    "saveDraft()",
    "restoreDraft()",
    "clearDraft()",
    "renderPdf()",
    "downloadPdf()",
    "pdfLayouts()",
    "journeys()",
    "presentationValues()",
    "nextPage()",
    "previousPage()",
    "goToPage()",
    "agentTools()",
    "executeAgentTool()"
  ],
  "datum-form-builder": [
    "markSaved()",
    "setWorkspace()",
    "setMode()",
    "undo()",
    "redo()",
    "openPalette()",
    "registerCommands()",
    "hasUnsavedChanges()",
    "localeChangesSinceSave()",
    "markLocalesSaved()",
    "requestLeave()",
    "triedAnswers()",
    "clearTriedAnswers()",
    "featureEnabled()",
    "agentTools()",
    "executeAgentTool()"
  ]
};

export const EVENTS = {
  "datum-form": [
    [
      "datum-submit",
      "An accepted submission; detail carries the answers, and detail.submissionKey the attempt's key, which the page sends beside the document ({ document, submissionKey }) and again unchanged when it retries the delivery. detail.trigger is \"agent\" when a browser assistant's submit tool started it, and detail.agent (an AgentProvenance) says which answers the assistant's tools wrote last; both are absent where the element's tools were never live: a form that has only ever been sealed adds none."
    ],
    ["datum-change", "A settled value change."],
    ["datum-validated", "Validation finished."],
    [
      "datum-error",
      "A problem the page should know of: { code, message, cause? }. The code names the cause (definition.load, definition.too-large, sandbox.unavailable); the message is words to show. An unreadable definition, a sandbox that never loaded."
    ],
    [
      "datum-binding-error",
      "The binding or its files failed: detail.hook says where (assets: a stylesheet or script of the design system could not be had, with detail.url, and an alert takes the form's place; binding: an id nobody registered; render, ready, focus and self-check: a hook of the binding), detail.message why. Bubbles and is composed."
    ],
    [
      "datum-form-action",
      "A button was pressed whose action the element does not act on itself; the page hears it and decides. detail is { componentId, action, signature?, journey? }: the button's id, its configured action as written, its signature option. The element handles submit and download buttons, a journey's own Submit, and a pdf button while it can make a PDF (as datum-submit, datum-download and datum-pdf), and stops those; any other action, and a pdf button when no PDF module is set, reaches the page here."
    ],
    ["datum-download", "Cancelable; an accepted submission saved as a file."],
    [
      "datum-pdf",
      "Cancelable; a PDF was made (the PDF button, downloadPdf() or a browser assistant's download_pdf tool); cancelling takes the file over, so the page sends it where it wants. detail.trigger is \"agent\" for the assistant's tool, and detail.agent is the AgentProvenance account, absent where the element's tools were never live: a form that has only ever been sealed adds none."
    ],
    ["datum-print", "Cancelable; print() routed elsewhere if cancelled."],
    [
      "datum-ready",
      "The form is built and drawn; one microtask after the definition lands for a plain form, one chunk load later for the first journey form on a page. The ready promise settles with it."
    ],
    ["datum-page-change", "The journey moved to another page."],
    ["datum-locale-applied", "A locale took effect; detail.locale is its code."],
    [
      "datum-locale-rejected",
      "The person picked a language in the form's own switcher that the form does not declare. detail is { locale, message }: the code picked and the runtime's reason. The switcher has been put back to the form's current language, and nothing else changes."
    ],
    ["datum-wasm-ready", "The validation sandbox loaded."],
    ["datum-wasm-validated", "The sandbox finished a check."],
    [
      "datum-agent-action",
      "With the agent feature: a browser assistant's tool call finished. detail names the tool, its outcome and what it changed; see Assistants."
    ],
    [
      "datum-agent-session",
      "With the agent feature: an assistant's session began, ended, was stopped or went idle; detail.phase says which."
    ],
    [
      "datum-agent-tools",
      "With the agent feature: the tools were registered, sealed or withdrawn; detail.registered, detail.access and, when not registered, detail.reason say which."
    ],
    [
      "datum-warning",
      "Something taken, but not whole: detail.code draft.dropped says restoreDraft() left out answers the form cannot hold (an object or a list in a single-valued field), with detail.count and detail.addresses (the first few); the rest is restored."
    ]
  ],
  "datum-form-builder": [
    ["datum-builder-change", "The definition changed."],
    [
      "datum-builder-file-action",
      "A New, Open, Download or Save action was taken. detail.trigger is \"agent\" when a browser assistant's save tool asked for the Save, so a host's save can tell who asked."
    ],
    [
      "datum-builder-save",
      'The Save the save attribute turned on was chosen (cancelable). detail.definition is the form to store, detail.localeChanges the languages changed since the last save, detail.trigger "agent" when a browser assistant asked; detail.waitUntil(promise) has the save wait on the page\'s work and fail with its rejection, and preventDefault() leaves out the request to the address in save. Not fired for a fileActions.save function.'
    ],
    ["datum-builder-workspace-change", "The workspace changed."],
    ["datum-builder-dirty-change", "Unsaved changes began or ended."],
    ["datum-builder-mode-change", "The builder mode changed."],
    ["datum-builder-binding-change", "The canvas's binding changed: detail.bindingId."],
    ["datum-builder-full-window-change", "Full window opened or closed."],
    [
      "datum-builder-scheme-change",
      'The builder\'s colour scheme changed once the builder was up, from the Dark mode switch in the ⋮ menu or a change to the scheme attribute: detail.scheme is light or dark. The scheme attribute follows a change made from the menu. Choosing a theme (theme="datum-dark") does not raise it.'
    ],
    [
      "datum-agent-action",
      "With the agent feature: a browser assistant's tool call finished. detail names the tool, its outcome and what it changed; see Assistants."
    ],
    [
      "datum-agent-session",
      "With the agent feature: an assistant's session began, ended, was stopped or went idle; detail.phase says which."
    ],
    [
      "datum-agent-tools",
      "With the agent feature: the tools were registered, sealed or withdrawn; detail.registered, detail.access and, when not registered, detail.reason say which."
    ],
    ["datum-pdf-layout-change", "A PDF layout was edited."],
    ["datum-pdf-layout-select", "A PDF layout was selected."],
    ["datum-pdf-designer-ready", "The PDF designer is ready."],
    [
      "datum-journey-change",
      "A journey was edited. A page or journey given another id reports reason page-rename or journey-rename with renamed ({ journeyId, from, to }); the form's tests follow it by themselves, so a host forwards nothing."
    ],
    ["datum-journey-select", "A journey was selected."],
    [
      "datum-error",
      "A problem the page should know of: { code, message, cause? }, the code naming the cause (definition.invalid, definition.too-large, attribute.origin-refused). A definition refused (unreadable, too large, or arriving while another source is loading), an attribute refused (another origin)."
    ],
    [
      "datum-warning",
      "Something taken, but not whole: detail.code translations.dropped says a loaded form's unusable translation entries were left out, with detail.count and detail.addresses (the first few); Save writes the rest. detail.code src.superseded says a src response arrived after the author edited and was not loaded over the edits."
    ]
  ]
};

export const THEMES_NOTE =
  "The form is drawn by a binding (the binding property, bindings.register). Builder-shell themes (theme on the builder; datum-dark ships) and PDF themes (pdf-theme; default and datum-plain ship) are named by id: register others with builderThemes.register or pdfThemes.register before the element connects; an unknown id is reported as datum-error.";
