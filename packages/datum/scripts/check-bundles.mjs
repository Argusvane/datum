// Guards what each bundle carries: the
// renderer module without any PDF layer, its pipeline in a lazy chunk beside it; the builder
// module with the designer but the executor and pdf.js each in a lazy chunk; the PDF module
// with the executor; pdf.js in the page imagery module and nowhere the renderer reaches; the
// sandbox in its own module and nowhere else; the two programs a server evaluates as plain
// scripts. A design-system binding, a component library or an icon set is a package of its own
// that builds and checks its own bundle; this package depends on none, so none can ride in
// these. Run after the builds, before the types.
//
// Guard plug-ins: every scripts/guards/*.mjs (sorted by name; none is fine) is
// imported and run after the checks below, so a feature adds its guards and budgets in a file of
// its own. A guard default-exports `function (ctx)` with ctx = { dist, files, read, chunksOf,
// expect, sizeKb, entryText, entryKb, sourcesOf, coreOf } (sizeKb(name) is a file's size in KB)
// and may export `budgets`, an object of file name -> KB. For each name the budget in force is the
// minimum of BUDGETS_KB's number and every guard's override; a guard raising a budget above the
// base is reported as a problem.
//
// The entry and its core chunk (Vite 8 / Rolldown): the build gathers the modules an
// entry and its lazy chunks share into ONE chunk per entry, datum-form-core-<hash>.js and
// datum-builder-core-<hash>.js, which the entry imports statically on load (vite.config.ts,
// scripts/build-bundles.mjs), where Rollup kept them inside the entry file. The initial payload of
// a bundle is therefore the pair, so: `entryText("datum-form.js")` is the entry's text plus its
// core chunk's (every "the entry carries X" check reads it), `entryKb("datum-form.js")` is the
// pair's size (the pair's gzip is what the gzip gates below hold), `sourcesOf(name)` is a file's source
// map's module paths (an entry's: the pair's), and `chunksOf` never lists a core chunk as a lazy
// one. `read("datum-form.js")` is still the entry file alone.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { gzipSync } from "fflate";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { CORE_CHUNK, bundleReaders, effectiveBudgets, loadGuards, runGuards } from "./guards/lib/loader.mjs";

const dist = join(fileURLToPath(new URL(".", import.meta.url)), "..", "dist");
const files = readdirSync(dist).filter((name) => name.endsWith(".js") && !name.includes("vite-browser-external"));
const read = (name) => readFileSync(join(dist, name), "utf8");
/** The programs written beside the bundles for a server's own QuickJS: plain scripts, never modules or chunks. */
const PROGRAMS = ["datum-sandbox-program.js", "datum-pdf-program.js"];
const isPlainScript = (text) => !/^\s*(import|export)\s/m.test(text);

// One distinctive string per layer.
const PIPELINE = "mapping.unresolved"; // render/pdf/pdf-template.ts — the PDF render pipeline
const DESIGNER = "datum-pdf-schematic"; // the PDF designer's template-mode dialog (its page viewer's classes; the shell's stylesheet names them too, so the renderer check below is the one it serves)
const PDF_DESIGNER_CHUNK = "data-add-custom"; // the PDF designer's Add popover (pdf-designer-panels.ts): spelled by the designer's lazy chunk alone, never by the module
const KERNEL = "PDFAcroForm"; // pdf-lib, inside the executor
const SANDBOX = "__datum_register"; // the QuickJS sandbox program (quickjs-wasm-host)
const CODE_EDITOR = "cm-lineNumbers"; // CodeMirror, the builder's JSON boxes (json-viewer.ts), a lazy chunk
const FORMULA_EDITOR = "f-field ref-chip unknown"; // the formula editor's unknown-field mark classes as its JS spells them (builder/formula/formula-editor.ts; the shared .ref-chip look between them): a lazy chunk beside CodeMirror's, never eager. The hosts' sheets (FORMULA_EDITOR_STYLES, eager by design) spell it ".f-field.unknown", so the string with the spaces is the editor's alone
const FORMULA_DOCS = "The first argument that is not null or missing."; // the function table's words (core function-docs.ts): the builder's, never the runtime's
const PDFJS = "GlobalWorkerOptions"; // pdf.js, inside the page imagery module
const SIGNER = "Adobe.PPKLite"; // the signature dictionary the kernel writes: the signature pass, inside the executor
const JOURNEY_DIAGNOSTICS = "condition.reads-later-page"; // diagnoseJourneys: a lazy chunk `debug` loads, never in a bundle
const JOURNEY_DESIGNER = "data-journey-add-stakes"; // the Journeys designer's add popover (journey-designer-panels.ts): a lazy chunk the builder's Journeys mode loads
const JOURNEY_STEP_VIEW = "journey.step.takeOffBar"; // the Step view's inspector words (step-view.ts): it lives in the designer's chunk, never in the module or its core
const JOURNEY_MAP = "datum-journey-map"; // the journey flow map's root class: a lazy chunk the designer loads on the first Map
const JOURNEY_PREVIEW = "data-journey-try-session"; // the Journey card's marker: the journey Try it runs, a lazy chunk the designer loads ahead of Try it
const JOURNEY_AUTHORING = "journey.designer.own.fillsField"; // "Fills form field" (journey-authoring-texts-en.ts): the page-only fields' chunk the designer loads before it builds a journey
const LOGIC_SURFACE = "flow-step--conditional"; // the Logic surface's page-flow strip: a lazy chunk the builder loads on first opening Logic
const DATA_SURFACE = "data-data-row"; // the Data surface's table rows: a lazy chunk the builder loads on first opening Data
const LANGUAGES_SURFACE = "data-languages-cell"; // the Languages surface's text cells: a lazy chunk the builder loads on first opening Languages
const OVERVIEW_SURFACE = "data-overview-open"; // the Journeys and PDF overviews' Open: a lazy chunk the builder loads on first opening either
// Try it's panel: a lazy chunk the builder loads on the first Try it. Its WebAssembly
// part's attribute, spelled only in try-it.ts: `try-card` is the journey try session's too (its
// Journey card wears the panel's card look).
const TRY_IT = "data-try-wasm";
const COMMAND_PALETTE = "data-palette-input"; // the command palette's box: a lazy chunk the builder loads on its first opening
const ENTRY_NAMES = ["datum-form", "datum-builder", "datum-pdf", "datum-pdf-pages", "datum-wasm"];

// A default build removes every source map once this check has run inside it
// (scripts/strip-source-maps.mjs), and the checks below read them. On such a folder there is
// nothing to judge: say so once, instead of one problem per missing map and the false alarms
// that follow from reading no sources.
if (files.length > 0 && !readdirSync(dist).some((name) => name.endsWith(".js.map"))) {
  console.error(
    "check-bundles: dist has no source maps, so the checks cannot run on it. A default build runs them before it removes the maps; to run check-bundles on its own, build with DATUM_SOURCE_MAPS=1."
  );
  process.exit(1);
}

const problems = [];
const expect = (condition, message) => {
  if (!condition) {
    problems.push(message);
  }
};
// A bundle's lazy chunks: `<base>-<name>-<hash>.js`, never another entry (`datum-pdf-pages.js` is not a `datum-pdf` chunk), a program,
// nor the entry's own core chunk (the shared-module chunk the entry imports statically on load: part of its initial payload, read with the entry).
const chunksOf = (base) =>
  files.filter(
    (name) =>
      name.startsWith(`${base}-`) &&
      !ENTRY_NAMES.some((entry) => entry !== base && name.startsWith(`${entry}.`)) &&
      !PROGRAMS.includes(name) &&
      !CORE_CHUNK.test(name)
  );
const { coreOf, entryText, entryKb, sourcesOf } = bundleReaders({ dist, files, read, expect });

// The entries' initial payload: the entry and its core chunk (see the header).
const form = entryText("datum-form.js");
expect(
  !form.includes(PIPELINE),
  "datum-form.js (with its core chunk) carries the PDF pipeline; it must stay in a lazy chunk"
);
expect(!form.includes(DESIGNER), "datum-form.js (with its core chunk) carries the PDF designer");
expect(!form.includes(KERNEL), "datum-form.js (with its core chunk) carries the PDF executor");
expect(
  !form.includes(CODE_EDITOR),
  "datum-form.js (with its core chunk) carries the builder's JSON editor (CodeMirror); the renderer never shows JSON"
);
expect(
  chunksOf("datum-form").filter((name) => read(name).includes(PIPELINE)).length === 1,
  "exactly one datum-form-*.js chunk should carry the PDF pipeline"
);
expect(!form.includes(PDFJS), "datum-form.js (with its core chunk) carries pdf.js; only the builder draws pages");
// The formulas ride with the runtime: the parser and the compile step are allowed in
// datum-form.js, since a definition is compiled where it is loaded. The authoring side is not:
// the formula editor (a lazy chunk of the builder's) and the function table's summaries and
// examples (the builder's and the docs') stay out of the renderer.
expect(
  !form.includes(FORMULA_EDITOR),
  "datum-form.js (with its core chunk) carries the formula editor; it belongs in the builder's lazy chunk"
);
expect(
  !form.includes(FORMULA_DOCS),
  "datum-form.js (with its core chunk) carries the function table's summaries (function-docs.ts); the runtime needs names and arity alone"
);
for (const name of chunksOf("datum-form")) {
  expect(
    !read(name).includes(FORMULA_EDITOR),
    `${name} carries the formula editor; the renderer never edits a formula`
  );
}
expect(
  !form.includes(DATA_SURFACE),
  "datum-form.js (with its core chunk) carries the builder's Data surface; the renderer never builds a form from a model"
);
for (const name of chunksOf("datum-form")) {
  expect(!read(name).includes(PDFJS), `${name} carries pdf.js; the renderer never draws pages`);
}
// The journey diagnostics are an author's check: `debug` loads them from a chunk of
// their own, so a form being filled never downloads them.
expect(
  !form.includes(JOURNEY_DIAGNOSTICS),
  "datum-form.js (with its core chunk) carries the journey diagnostics; they belong in a lazy chunk `debug` loads (src/journey-diagnostics.ts)"
);
expect(
  chunksOf("datum-form").filter((name) => read(name).includes(JOURNEY_DIAGNOSTICS)).length === 1,
  "exactly one datum-form-*.js chunk should carry the journey diagnostics"
);
// The Journeys designer is the builder's: the renderer neither carries it nor emits
// a chunk of it, though the engine's root it imports re-exports the mode that loads it.
expect(
  !form.includes(JOURNEY_DESIGNER),
  "datum-form.js (with its core chunk) carries the Journeys designer; it is a lazy chunk of the builder's"
);
expect(
  !form.includes(JOURNEY_STEP_VIEW),
  "datum-form.js (with its core chunk) carries the Journeys Step view; it is a lazy chunk of the builder's"
);
for (const name of chunksOf("datum-form")) {
  expect(
    !read(name).includes(JOURNEY_DESIGNER),
    `${name} carries the Journeys designer; the renderer never designs a journey`
  );
  expect(
    !read(name).includes(JOURNEY_STEP_VIEW),
    `${name} carries the Journeys Step view; the renderer never designs a journey`
  );
}
// The journey flow map is the builder's too, a chunk of its own behind the designer's.
expect(
  !form.includes(JOURNEY_MAP),
  "datum-form.js (with its core chunk) carries the journey flow map; it is a lazy chunk of the builder's"
);
for (const name of chunksOf("datum-form")) {
  expect(!read(name).includes(JOURNEY_MAP), `${name} carries the journey flow map; the renderer never draws one`);
}
// So is the journey Try it runs, a chunk of its own behind the designer's.
expect(
  !form.includes(JOURNEY_PREVIEW),
  "datum-form.js (with its core chunk) carries the journey try session; it is a lazy chunk of the builder's"
);
expect(
  !form.includes(TRY_IT),
  "datum-form.js (with its core chunk) carries Try it's panel; it is a lazy chunk of the builder's"
);
for (const name of chunksOf("datum-form")) {
  expect(
    !read(name).includes(JOURNEY_PREVIEW),
    `${name} carries the journey try session; the renderer never tries a journey`
  );
}
// No binding bundle is built here at all: a design-system package builds its own.
for (const prefix of ["datum-binding"]) {
  expect(
    !files.some((name) => name.startsWith(prefix)),
    `dist/ holds a ${prefix}*.js: this package builds no binding bundle; a design-system binding is a package of its own (bindings/<id>)`
  );
}
// Size budgets: the renderer carries no theme and no component library and the
// builder no icon library, so these are budgets the next package cannot grow, each measured after its split and
// given slack. The two entries are held to the gzip gates below; the sandbox module and the lazy
// chunks have budgets of their own. The classic scripts are minified and are not held to these.
// The minify pass prints UTF-8 unescaped: with esbuild's ASCII default it escapes every non-ASCII
// character and takes datum-wasm.js from 761 to 885 KB.
const guards = await loadGuards(join(dist, "..", "scripts", "guards"));
const BASE_BUDGETS_KB = {
  // The two entries (datum-form.js, datum-builder.js) are held to the gzip gates below, not to a size here.
  // datum-wasm.js: the module's bytes on disk (minified, uncompressed), so no compressor and no machine
  // enters the number: the same commit builds the same file under any Node and on any platform, and the
  // size here is the size CI reads. It carries the sandbox's security code, the validation kernel and
  // the form-test driver for the `test` op. The budget is the measurement plus 3 KB, rounded up:
  // measured 1,013,567 B (989.8 KB), so 993 KB: 3 KB more than the 990 it replaces, which left 193 B,
  // so the next small fix to the sandbox would have tripped it, not an import that crept in.
  // Raised to 1000 for rules read per row, calculations worked out from judged answers only and locked
  // cells held per entry (996.3 KB measured), plus 3 KB, rounded up.
  // Raised to 1004 for what a differential suite of the browser against the validation program found:
  // a row calculation's reads of its place among the rows, a cycle through the cells of one row, and a
  // row whose answers were all withheld read as an empty row (measured 1,024,358 B, 1000.4 KB), plus
  // 3 KB, rounded up.
  // Raised to 1007 for the decisions taken on the two validators: the judgement run again without the
  // withheld answers (a changed outcome is refused as unsettled), a grid's least rows counted among the
  // filled ones, a repeating section held to the host's row cap, a choice of no options, text of
  // invisible characters read as blank and a cycle found by a section's column (measured 1,027,843 B,
  // 1003.8 KB), plus 3 KB, rounded up.
  // Raised to 1013 for the third round of decisions on the two validators: the calculation loops caught when a form opens (a plugin or a worked-out pluck key over a section, a default that feeds itself), a calculation that reads a key no component owns refused, a lock only the server decides worded as field.lockedByServer, rows past the row cap left out of the filled-row count, and the options a host draws for a choice (measured
  // 1,033,666 B, 1009.4 KB), plus 3 KB, rounded up.
  "datum-wasm.js": 1013,
  // The two PDF modules are one file each (vite.config.ts), so pdf-integrity and pdf-pages-integrity
  // can import the bytes they checked from a blob: URL. Measured with the integrity check inlined
  // (src/integrity.ts: the font, worker and data checks against the manifest): datum-pdf.js
  // 1,620,899 B (1582.9 KB), 8,191 B more than as an entry with a chunk beside it; datum-pdf-pages.js
  // 511,671 B (499.7 KB), 4,511 B more. Each plus 3 KB, rounded up. datum-pdf.js raised by 1 KB
  // for the kernel's journey route compile and its r‖s reading of a certificate's signature (CI
  // measured 1586.2 KB).
  // Raised to 1590 for the same in the PDF program, and its section reads for a layout condition (CI measured
  // 1588.6 KB). Raised to 1597 for the answer isolates in the bidi pass, the image size check before decoding
  // and the wider attachment gate (CI measured 1593.5 KB), plus 3 KB. Raised to 1608 for the strict image
  // structure walk (one IHDR first, no APNG, the IDAT inflated in steps against its bound through fflate's
  // streaming Unzlib, the JPEG segment walk) and the page split of a table row or label column taller than a
  // page: about 7.3 KB minified in the kernel, the engine's PDF modules a little smaller without the answer
  // mask (measured locally 1604.8 KB), plus 3 KB. Raised to 1624 for the third renderer review: the
  // running bands and anchored boxes cut at their edge, the kernel's own line breaks for a long multi-line
  // widget's appearance, the JPEG frame read as pdf-lib's embedder reads it, the weighed image budget, and the
  // engine's cut of unlisted choice labels, expression results and template sources to limits.answerChars —
  // measured locally 1620.6 KB in a checkout that also carried the PDF signature verification and the
  // validation kernel's work of the same branch, plus 3 KB. Raised to 1631 for a section's cell rules read
  // per entry in the PDF (the program's per-entry states through the shared fold's row plan, row states and
  // row requiredness, and the render model drawing each row by its entry's state) and the unlisted choice
  // answer drawn as text rather than as a fillable option: measured locally 1627.3 KB in a checkout that
  // also carried the validation kernel's per-row work of the same branch, plus 3 KB, rounded up.
  // Raised to 1637 for the validation kernel's share of the decisions taken on the two validators (the
  // filled-row count, the row cap, a choice of no options, blank text, the column cycle), which the PDF
  // executor carries with the shared fold: measured 1,672,703 B, 1633.5 KB, plus 3 KB, rounded up.
  // Raised to 1642 for the validation kernel's share of the third round of decisions on the two
  // validators, which the PDF executor carries with the shared fold: measured 1,677,964 B, 1638.6 KB,
  // plus 3 KB, rounded up.
  // Raised to 1646 for the PDF render model's entries cached per collection and print's cached date and
  // number formatters, which the PDF executor carries: measured 1642.1 KB, plus 3 KB, rounded up.
  "datum-pdf.js": 1646,
  "datum-pdf-pages.js": 503
};
const BUDGETS_KB = effectiveBudgets(BASE_BUDGETS_KB, guards, problems);
// The validation kernel is the sandbox's: <datum-form> never runs it in-process,
// so it stays out of the renderer (WasmValidationHost's in-process adapter is an
// explicit import for that reason).
expect(
  !form.includes("is not a usable journey"),
  "datum-form.js (with its core chunk) carries the validation kernel; WasmValidationHost's in-process adapter has been imported by the renderer"
);
for (const [name, budget] of Object.entries(BUDGETS_KB)) {
  const kb = statSync(join(dist, name)).size / 1024;
  expect(
    kb <= budget,
    `${name} is ${kb.toFixed(1)} KB, over its ${budget} KB budget; a component library, an icon library or another eager import has crept in`
  );
}
// Each entry's initial payload, the entry plus its core chunk, gzipped file by file (a page fetches
// them as two files), is held to a gate in bytes. The compressor is fflate at level 9, a JavaScript
// deflate pinned in package.json, not node:zlib: Node's zlib is whatever zlib the Node binary carries.
// The official builds (CI's, and nvm's or the installer's) carry Chromium's fork; a distribution's
// build may link the system's instead (Homebrew's on macOS links Apple's 1.2.12), which compresses the
// same bytes to a different size (here 1,584 B smaller for the builder's pair, 703 B for the form's),
// so one gate passed on a laptop and failed on CI. The bundles themselves are the same everywhere
// (same chunk hashes); fflate makes their measure the same too, on any platform and any Node. Its
// level 9 compresses about 4% less than zlib's, so these numbers run higher than a server's gzip; the
// gate is about growth, which it tracks the same.
// Each gate is the pair as fflate measured it when the compressor was pinned (datum-form.js 221,473 B,
// datum-builder.js 557,564 B), plus the headroom the zlib gate had left on CI then (369 B and
// 2,599 B), so the pin neither tightened nor loosened either gate. A gate is raised only deliberately,
// with the measurement and the reason, never to fit a measurement.
// datum-form.js raised to 222,500 for the password mask, the risky-pattern check on the native
// `pattern` hint, the html id prefix and the grid's row-key presses (CI measured 222,102 B).
// Raised to 226,200 and datum-builder.js to 562,600 for the files refused before storage and worded as
// field errors, the id prefix over aria references, the fixed locked defaults, the drop of wrong-shaped
// draft answers, the row-scoped hidden-value policy and the choice-shape check, less the answer mask
// (measured 225,725 B and 562,163 B).
// datum-builder.js raised to 565,600 for the builder issue fixes: the edit guards (slots, reserved ids,
// size and language caps), the history cap, the `$` placeholder names, the nested translation exchange,
// XLIFF reading and the Tests panel's stale results (measured 565,076 B).
// Raised to 229,700 and 569,000 for rules read per row, calculations from judged answers, locked defaults
// held per entry and after a late host context, the wrong-shape check per row cell and choice, the bounded
// html id prefix and the files counted in flight (measured 229,116 B and 568,425 B).
// datum-builder.js raised to 569,900 for what an audit of the two validators changed in the browser: the
// rows posted as `{}`, a row calculation's `row.` reads counted against withheld cells, the settle loop,
// the entry-key reading and the calculation reads shared with the validation program, and the host context
// read with its problems by kind (measured 569,329 B; datum-form.js measured 229,629 B, under its gate).
// datum-form.js raised to 230,300 for a property path written one way in the tree, the builder's drafts
// and the agent tools: a write is checked against every list it steps into or would make before anything
// is written, and a read steps into a list only by an entry's index (measured 229,733 B; datum-builder.js
// measured 568,810 B, under its gate).
// Raised again to 230,700 for the browser's side of what a differential suite of the browser against the
// validation program found: a row calculation worked out again when its place among the rows changes, a
// row cycle refused when the form opens, a component's state read per row for a hidden-field error, the
// put-back of withheld answers by what was worked out, a grid's cells checked only up to its maximum, and
// a hidden field judged by what the submission carries (measured with the above 230,168 B;
// datum-builder.js measured 569,502 B, under its gate).
// Both raised for the decisions taken on the two validators, in the browser: a grid's least rows counted
// among the rows that hold a defined cell's answer, the host's row cap on grids and repeating sections,
// a choice of no options refusing any answer, text of invisible characters read as blank, power() worked
// out one way, a sandbox host of another ABI refused, and, in the builder, a calculation cycle through a
// section's column shown in the Logic view (measured datum-form.js 231,903 B, datum-builder.js 571,824 B;
// each gate set about 500 B above).
// Both raised for the second round of those decisions: a row counted as filled only by an answer
// `required` would accept, the too-few-rows error sent to the first row not filled, the host's choice to
// let a sandbox host that states no ABI version run, and the host's row cap carried into the builder's
// preview, Try it, the Tests panel, the journey preview and the agent tools (measured datum-form.js
// 232,331 B, datum-builder.js 572,708 B; each gate set about 500 B above).
// Both raised for the third round of decisions on the two validators: the calculation loops caught when a form opens (a plugin or a worked-out pluck key over a section, a default that feeds itself), a calculation that reads a key no component owns refused, a lock only the server decides worded as field.lockedByServer, rows past the row cap left out of the filled-row count, and the options a host draws for a choice, with the builder's
// notes for a choice with no options and for a calculation reading an unowned key (measured
// datum-form.js 233,832 B, datum-builder.js 574,495 B; each gate set about 500 B above).
// Both raised for a round of renderer and runtime fixes: a version range read as all its comparators,
// one plugin version per id, a toolbar's failed print or PDF told as datum-error, input states moved
// with their rows, a throwing event listener kept from cutting a change short, and own-name entity
// lookups (measured datum-form.js 234,634 B, datum-builder.js 575,193 B; each gate set about 500 B above).
// datum-builder.js raised for the canvas's quick add: the + on a component's bottom edge, its styles
// and words, and the loader of its card, which is a lazy chunk of its own (measured 575,833 B; gate set
// about 500 B above).
// datum-builder.js raised for the selection toolbar attached to the selected component (placed by
// measuring, so eager), its Add after and the A key, and the + before the first component in a slot
// (measured 576,935 B; gate set about 500 B above).
// datum-builder.js raised for fixes to the bar and the canvas: the bar measured for a cut name or
// controls that overlap (it folds its workspaces then), the phone strip put in its drawn order, the
// + of a container and each + named for its place, and a + the selection toolbar covers moved
// clear of it, all measured on a resize or a draw, so eager (measured 579,000 B; gate set about 500 B above).
// datum-builder.js raised when the runtime moved from its core chunk into the entry: no lazy chunk
// shares it once the PDF service reads the calendar day from the core, so the core chunk's rule leaves
// it in the entry. A page loads the same modules; the two files, compressed apart, are 488 B larger
// together (measured 579,844 B; gate set about 500 B above).
// Both raised when the runtime's answer-shape rules, its submission signing, envelopes and handlers
// became classes of their own beside FormRuntime: the same code reached through a field, and each
// class's constructor (measured datum-form.js 235,362 B, datum-builder.js 580,442 B; each gate set
// about 500 B above).
// Both raised when FormRuntime's validation became classes of their own in runtime/browser/validation:
// the runs, the go-on attempts, the server's errors and the run's context, each reading the runtime
// through a host object (measured datum-form.js 236,398 B, datum-builder.js 581,379 B; each gate set
// about 500 B above).
// Both raised when the form and builder elements' private features became collaborator classes in
// src/form/ and src/builder/, each reading its element through a host object (measured datum-form.js
// 237,252 B, datum-builder.js 582,455 B; each gate set about 500 B above). Kept where they were when
// the last minify pass moved from esbuild to Oxc (scripts/vite-bundle.ts), which took the pairs to
// 228,502 B and 561,944 B: the room that left is for the features to come, not a gate to lower.
const GZIP_GATE = { "datum-form.js": 237_750, "datum-builder.js": 582_950 };
const pairGzip = (name) =>
  [name, ...coreOf(name.replace(/\.js$/, ""))].reduce(
    (total, part) => total + gzipSync(readFileSync(join(dist, part)), { level: 9, mtime: 0 }).length,
    0
  );
for (const [name, gate] of Object.entries(GZIP_GATE)) {
  const gzip = pairGzip(name);
  expect(
    gzip <= gate,
    `${name} (with its core chunk) is ${gzip} B gzip (fflate), ${gzip - gate} B over its gate of ${gate} B; an eager import has crept in, or the gate needs a deliberate raise`
  );
}
// The renderer's lazy PDF pipeline has a budget of its own: the chunk a form's Preview PDF loads,
// which the engine's side-effect-free marking keeps to what it uses. It holds the theme and layout
// logic, the PDF render caps, the attachment-type sniff, the decoded-length size check and the
// structural sniffer, the component style checks, the value-path model index, the stored-answer
// fallback of the choice renditions and the attachment refusal by name, and the cut of an unlisted
// choice label, an expression result and a template source to limits.answerChars, and the
// schema's rendition catalogue, which left the first load with the inspector fields. Measured 95.8 KB at
// the last raise; lazy chunks get measured + 2, rounded up.
const FORM_PDF_CHUNK_BUDGET_KB = 98;
// The builder's Journeys designer chunk, the one the Journeys side loads when it is first opened:
// the designer, its Step view, the Check answers step, the findings wording and the preview
// surface's session, surface and styles; the runtime it builds comes from datum-builder.js. The
// journey diagnostics it shows are a chunk of their own it shares with `debug`. The page-only
// fields went to a chunk of their own and the preview to another, which keeps this one in budget.
// Raised by 3 KB for the copy hook, the structure caps, the route findings, the page count over
// unwritten trees and the input-method keys in its New box: 81.9 KB measured on one machine,
// against 79.8 KB on main.
const JOURNEY_DESIGNER_CHUNK_BUDGET_KB = 84; // measured 77,047 B (75.2 KB) plus 2 KB, rounded up; then the raise above
// The PDF designer's chunk, which the PDF mode loads the first time a layout is opened, Preview
// PDF or Add is used: the designers over a custom layout and a populated form, the PDF component
// table and its English, the page viewer, the Preview dialog, the Add popover, the template
// planners (pdf-designer-chunk.ts) and the value maps with their stale-entry checks. It is split
// out of datum-builder.js, which keeps the PDF mode as a thin shell: the table of PDF component
// English, the faces and the property tables sit in the chunk because the shell imports no module
// that holds them. Measured 115,797 B (113.1 KB), plus 2 KB, rounded up.
// Raised by 1 KB for the template root's own check, its area ids kept apart from the root, and
// a text block's expression followed on a rename (115.1 KB measured on one machine, 113.6 on main).
const PDF_DESIGNER_CHUNK_BUDGET_KB = 117;
// The journey try session's chunk, which the designer's chunk loads ahead of Try it: the session
// that keeps the runtime current, its Submit and checks, the Journey card's markup; the runtime it
// builds comes from datum-builder.js, the page names and the tree's placement from the designer's
// chunk, already on the page. The canvas draws the form it runs. Measured about 9.8 KB, budgeted at 12.
// Raised to 13 when the session took the host's row cap into the runtime it builds: main had grown to
// 12,253 B, and the cap brings it to 12,291 B, over 12 KB.
const JOURNEY_PREVIEW_CHUNK_BUDGET_KB = 13;
// The page-only fields' chunk, which the designer's chunk loads before it builds a journey's
// controller (whose types are fixed when it is built): the palette's page-only groups and the
// worked-out value, the form's definitions derived for a presentation, the own "Fills form field"
// and its choices, "Ask differently here...". Split out so the designer's chunk stays well within
// its budget. Measured about 15.5 KB, budgeted at 18.
const JOURNEY_AUTHORING_CHUNK_BUDGET_KB = 18;
// The journey flow map's chunk, which the designer's chunk loads the first time Map is chosen: its
// model, layered layout, SVG, styles and surface (editing in place: Add step, New rule, the
// selection bar), the layout the most of it; its graph facts come from the diagnostics chunk the
// designer shares with `debug`. Measured 83,243 B (81.3 KB), rounded up to 83.
const JOURNEY_MAP_CHUNK_BUDGET_KB = 83;
// Try it's chunk, which the canvas loads the first time the form is tried: the panel's markup and
// styles, the checks, the Submit and Preview PDF logic, a mode's session (its submit, checks and
// errors), the Recording control, Assert this's snapshot, Show me's givens, the agent-driven run
// seams and the chunk's own English table. Measured 39,872 B (38.9 KB), plus 3 KB, rounded up.
const TRY_IT_CHUNK_BUDGET_KB = 42;
for (const name of chunksOf("datum-form").filter((chunk) => read(chunk).includes(PIPELINE))) {
  expect(
    statSync(join(dist, name)).size <= FORM_PDF_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${FORM_PDF_CHUNK_BUDGET_KB} KB budget; the renderer's PDF pipeline chunk has taken in more than the pipeline`
  );
}

const builder = entryText("datum-builder.js");
// The PDF designer is a chunk the PDF mode loads on demand (pdf-designer-loader.ts):
// the builder is still the HTML and PDF builder, its module carrying the mode, the catalog and the
// conditions, and the classic script carrying the designer inline.
expect(
  !builder.includes(PDF_DESIGNER_CHUNK),
  "datum-builder.js (with its core chunk) carries the PDF designer's panels statically; they must stay in the lazy chunk the PDF mode loads"
);
const pdfDesignerChunks = chunksOf("datum-builder").filter((name) => read(name).includes(PDF_DESIGNER_CHUNK));
expect(pdfDesignerChunks.length === 1, "exactly one datum-builder-*.js chunk should carry the PDF designer");
for (const name of pdfDesignerChunks) {
  expect(
    statSync(join(dist, name)).size <= PDF_DESIGNER_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${PDF_DESIGNER_CHUNK_BUDGET_KB} KB budget; the PDF designer's chunk has taken in more than the designer`
  );
  expect(
    !read(name).includes(KERNEL) && !read(name).includes(PDFJS),
    `${name} carries the PDF executor or pdf.js; each is a chunk of its own`
  );
}
expect(
  read("datum-builder.iife.js").includes(PDF_DESIGNER_CHUNK),
  "datum-builder.iife.js should carry the PDF designer inline"
);
// The data-model import belongs to the Data workspace: it rides the Data surface's chunk.
{
  const surface = chunksOf("datum-builder").find((name) => read(name).includes(DATA_SURFACE));
  expect(
    surface !== undefined && read(surface).includes("data-data-close"),
    "the Data surface's chunk should carry the data surface markup"
  );
}
expect(
  !builder.includes(COMMAND_PALETTE),
  "datum-builder.js (with its core chunk) carries the command palette statically; it must stay in the lazy chunk its first opening loads"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(COMMAND_PALETTE)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the command palette"
);
// Try it: the panel's cards, checks and the controller behind them, a chunk the canvas
// loads the first time the form is tried. The module names the panel only as [data-try-panel].
expect(
  !builder.includes(TRY_IT),
  "datum-builder.js (with its core chunk) carries Try it's panel statically; it must stay in the lazy chunk the first Try it loads"
);
const tryItChunks = chunksOf("datum-builder").filter((name) => read(name).includes(TRY_IT));
expect(tryItChunks.length === 1, "exactly one datum-builder-*.js chunk should carry Try it's panel");
for (const name of tryItChunks) {
  expect(
    statSync(join(dist, name)).size <= TRY_IT_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${TRY_IT_CHUNK_BUDGET_KB} KB budget; Try it's chunk has taken in more than the panel`
  );
}
expect(read("datum-builder.iife.js").includes(TRY_IT), "datum-builder.iife.js should carry Try it's panel inline");
for (const name of chunksOf("datum-form")) {
  expect(!read(name).includes(TRY_IT), `${name} carries Try it's panel; the renderer never tries a form`);
}
expect(
  !builder.includes(OVERVIEW_SURFACE),
  "datum-builder.js (with its core chunk) carries the Journeys and PDF overviews statically; they must stay in the lazy chunk those workspaces load"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(OVERVIEW_SURFACE)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the Journeys and PDF overviews"
);
expect(
  !builder.includes(DATA_SURFACE),
  "datum-builder.js (with its core chunk) carries the Data surface statically; it must stay in the lazy chunk Data loads"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(DATA_SURFACE)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the Data surface"
);
expect(
  !builder.includes(LANGUAGES_SURFACE),
  "datum-builder.js (with its core chunk) carries the Languages surface statically; it must stay in the lazy chunk Languages loads"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(LANGUAGES_SURFACE)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the Languages surface"
);
expect(
  !builder.includes(LOGIC_SURFACE),
  "datum-builder.js (with its core chunk) carries the Logic surface statically; it must stay in the lazy chunk Logic loads"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(LOGIC_SURFACE)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the Logic surface"
);
// The JSON boxes' editor (CodeMirror) is a chunk the panels load on first use (json-viewer-loader.ts).
expect(
  !builder.includes(CODE_EDITOR),
  "datum-builder.js (with its core chunk) carries the JSON editor (CodeMirror) statically; it must stay in the lazy chunk the JSON boxes load"
);
// Since the formula editor shares CodeMirror, the library sits in a shared chunk the
// two editors' chunks import, and the JSON viewer's own theme names ".cm-lineNumbers" too, so
// the sentinel is in the shared chunk and the viewer's: lazy chunks only (checked just above),
// never more than those two.
{
  const carriers = chunksOf("datum-builder").filter((name) => read(name).includes(CODE_EDITOR));
  expect(
    carriers.length >= 1 && carriers.length <= 2,
    "one or two datum-builder-*.js chunks should carry the JSON editor (CodeMirror): the shared library chunk and the JSON viewer's"
  );
}
// The formula editor is the builder's, in exactly one chunk: CodeMirror's own
// (shared with the JSON boxes) or one beside it. The eager pieces (the printer, the field list,
// the textarea fallback and its loader) stay in the module; the editor's classes do not.
expect(
  !builder.includes(FORMULA_EDITOR),
  "datum-builder.js (with its core chunk) carries the formula editor statically; it must stay in the lazy chunk the formula boxes load (formula-editor-loader.ts)"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(FORMULA_EDITOR)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the formula editor"
);
expect(
  !builder.includes(JOURNEY_DIAGNOSTICS),
  "datum-builder.js (with its core chunk) carries the journey diagnostics statically; `<datum-form debug>` and the Journeys designer load them from a lazy chunk"
);
// The Journeys designer: the mode, its catalog and the bar's control are in the
// module; the tree mapping, the Step view, the generator and the findings are a chunk it loads on
// first opening the side — one chunk, and the diagnostics in one chunk shared with `debug`'s.
expect(
  !builder.includes(JOURNEY_DESIGNER),
  "datum-builder.js (with its core chunk) carries the Journeys designer statically; it must stay in a lazy chunk the mode loads"
);
const journeyDesignerChunks = chunksOf("datum-builder").filter((name) => read(name).includes(JOURNEY_DESIGNER));
expect(journeyDesignerChunks.length === 1, "exactly one datum-builder-*.js chunk should carry the Journeys designer");
// The Step view (the one place a step is edited): the
// designer's chunk carries its words and its three modules (step-view, the canvas adapter, the history);
// the module and its core carry neither, and no other lazy chunk does.
expect(
  !builder.includes(JOURNEY_STEP_VIEW),
  "datum-builder.js (with its core chunk) carries the Journeys Step view's words statically; it must stay in the designer's lazy chunk"
);
expect(
  journeyDesignerChunks.every((name) => read(name).includes(JOURNEY_STEP_VIEW)),
  "the Journeys designer's chunk should carry the Step view's words"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(JOURNEY_STEP_VIEW)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the Journeys Step view"
);
expect(
  read("datum-builder.iife.js").includes(JOURNEY_STEP_VIEW),
  "datum-builder.iife.js should carry the Journeys Step view inline"
);
{
  const STEP_VIEW_SOURCE = /engine\/form-engine\/builder\/journey-designer\/step-(view|canvas-adapter|history)\.ts$/;
  expect(
    !sourcesOf("datum-builder.js").some((source) => STEP_VIEW_SOURCE.test(source)),
    "datum-builder.js.map names the Step view's sources; they belong in the designer's lazy chunk"
  );
  for (const name of journeyDesignerChunks) {
    const bundled = new Set(
      sourcesOf(name)
        .filter((source) => STEP_VIEW_SOURCE.test(source))
        .map((source) => /step-[a-z-]+/.exec(source)?.[0])
    );
    expect(
      bundled.size === 3,
      `${name}.map should name the Step view's three sources (step-view, step-canvas-adapter, step-history); it names ${[...bundled].join(", ") || "none"}`
    );
  }
  // A chunk with no source map of its own (the bundler's runtime) names no source.
  for (const name of chunksOf("datum-builder").filter(
    (chunk) => !journeyDesignerChunks.includes(chunk) && existsSync(join(dist, `${chunk}.map`))
  )) {
    expect(
      !sourcesOf(name).some((source) => STEP_VIEW_SOURCE.test(source)),
      `${name}.map names the Step view's sources; they belong in the designer's chunk alone`
    );
  }
}
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(JOURNEY_DIAGNOSTICS)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the journey diagnostics, shared by the designer and `<datum-form>`'s `debug`"
);
for (const name of journeyDesignerChunks) {
  expect(
    statSync(join(dist, name)).size <= JOURNEY_DESIGNER_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${JOURNEY_DESIGNER_CHUNK_BUDGET_KB} KB budget; the Journeys designer's chunk has taken in more than the designer`
  );
}
// The classic script has no chunks: it carries the designer inline, so a page without modules has journeys too.
expect(
  read("datum-builder.iife.js").includes(JOURNEY_DESIGNER),
  "datum-builder.iife.js should carry the Journeys designer inline"
);
// The journey flow map: neither in the module nor in the designer's chunk, which loads
// it; one chunk of its own, the diagnostics still in one shared chunk (checked above); inline in
// the classic script. The module names the map's surface only as [data-journey-map].
expect(
  !builder.includes(JOURNEY_MAP),
  "datum-builder.js (with its core chunk) carries the journey flow map statically; it must stay in a lazy chunk the designer loads"
);
for (const name of journeyDesignerChunks) {
  expect(
    !read(name).includes(JOURNEY_MAP),
    `${name} carries the journey flow map; it is a chunk of its own the designer loads on the first Map`
  );
}
const journeyMapChunks = chunksOf("datum-builder").filter((name) => read(name).includes(JOURNEY_MAP));
expect(journeyMapChunks.length === 1, "exactly one datum-builder-*.js chunk should carry the journey flow map");
for (const name of journeyMapChunks) {
  expect(
    !read(name).includes(JOURNEY_DESIGNER),
    `${name} carries the Journeys designer; the map is lent the words it needs`
  );
  expect(
    statSync(join(dist, name)).size <= JOURNEY_MAP_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${JOURNEY_MAP_CHUNK_BUDGET_KB} KB budget; the journey flow map's chunk has taken in more than the map`
  );
}
expect(
  read("datum-builder.iife.js").includes(JOURNEY_MAP),
  "datum-builder.iife.js should carry the journey flow map inline"
);
// The journey Try it runs: neither in the module nor in the
// designer's chunk, which loads it; one chunk of its own, carrying neither the designer
// (the designer lends it what it reads of it) nor the map; inline in the classic script. It
// words the Try panel's Journey card, a `try-card` like the panel's own, which the try-it chunk
// draws around it.
expect(
  !builder.includes(JOURNEY_PREVIEW),
  "datum-builder.js (with its core chunk) carries the journey try session statically; it must stay in a lazy chunk the designer loads"
);
for (const name of journeyDesignerChunks) {
  expect(
    !read(name).includes(JOURNEY_PREVIEW),
    `${name} carries the journey try session; it is a chunk of its own the designer loads ahead of Try it`
  );
}
const journeyPreviewChunks = chunksOf("datum-builder").filter((name) => read(name).includes(JOURNEY_PREVIEW));
expect(journeyPreviewChunks.length === 1, "exactly one datum-builder-*.js chunk should carry the journey try session");
for (const name of journeyPreviewChunks) {
  expect(
    !read(name).includes(JOURNEY_DESIGNER),
    `${name} carries the Journeys designer; the designer lends the try session what it reads of it`
  );
  expect(
    !read(name).includes(JOURNEY_MAP),
    `${name} carries the journey flow map; the map and the try session are chunks of their own`
  );
  expect(
    statSync(join(dist, name)).size <= JOURNEY_PREVIEW_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${JOURNEY_PREVIEW_CHUNK_BUDGET_KB} KB budget; the journey try session's chunk has taken in more than the session`
  );
}
for (const name of journeyMapChunks) {
  expect(
    !read(name).includes(JOURNEY_PREVIEW),
    `${name} carries the journey try session; the map never runs a journey`
  );
}
expect(
  read("datum-builder.iife.js").includes(JOURNEY_PREVIEW),
  "datum-builder.iife.js should carry the journey try session inline"
);
// The page-only fields: neither in the module nor in the designer's chunk,
// which loads them; one chunk of its own, carrying neither the designer (the designer
// lends it what it reads of it), the map nor the preview; inline in the classic script.
expect(
  !builder.includes(JOURNEY_AUTHORING),
  "datum-builder.js (with its core chunk) carries the page-only fields statically; they must stay in a lazy chunk the designer loads"
);
for (const name of [...journeyDesignerChunks, ...journeyMapChunks, ...journeyPreviewChunks]) {
  expect(
    !read(name).includes(JOURNEY_AUTHORING),
    `${name} carries the page-only fields; they are a chunk of their own the designer loads`
  );
}
const journeyAuthoringChunks = chunksOf("datum-builder").filter((name) => read(name).includes(JOURNEY_AUTHORING));
expect(journeyAuthoringChunks.length === 1, "exactly one datum-builder-*.js chunk should carry the page-only fields");
for (const name of journeyAuthoringChunks) {
  expect(
    !read(name).includes(JOURNEY_DESIGNER),
    `${name} carries the Journeys designer; the designer lends the page-only fields what they read of it`
  );
  expect(
    !read(name).includes(JOURNEY_STEP_VIEW),
    `${name} carries the Journeys Step view; it is in the designer's chunk`
  );
  expect(!read(name).includes(JOURNEY_MAP), `${name} carries the journey flow map`);
  expect(!read(name).includes(JOURNEY_PREVIEW), `${name} carries the Journeys preview`);
  expect(
    statSync(join(dist, name)).size <= JOURNEY_AUTHORING_CHUNK_BUDGET_KB * 1024,
    `${name} is over its ${JOURNEY_AUTHORING_CHUNK_BUDGET_KB} KB budget; the page-only fields' chunk has taken in more than their authoring`
  );
}
expect(
  read("datum-builder.iife.js").includes(JOURNEY_AUTHORING),
  "datum-builder.iife.js should carry the page-only fields inline"
);
// A lazy chunk that failed to load is loaded again. A browser keeps a failed
// import of a URL for the page's life, so the builder's module asks for a chunk through the
// function vite.config.ts appends (`retryableChunkImports`), under a new URL after a failure: no
// bare import("./…") is left in it. And a chunk asked for again under a new URL is the one its
// own chunks must read, so none the designer loads imports the designer's chunk.
for (const name of ["datum-builder.js", ...coreOf("datum-builder"), ...chunksOf("datum-builder")]) {
  expect(
    !/\bimport\(\s*["'`]\.\//.test(read(name)),
    `${name} loads a chunk by a bare import(); a failed load of it would never load again (vite.config.ts retryableChunkImports)`
  );
}
for (const name of [...journeyMapChunks, ...journeyPreviewChunks, ...journeyAuthoringChunks]) {
  for (const designer of journeyDesignerChunks) {
    expect(
      !read(name).includes(designer),
      `${name} imports the Journeys designer's chunk (${designer}); a designer loaded again after a failed load would leave it unable to load — the designer lends it what it reads`
    );
  }
}
expect(
  !builder.includes(KERNEL),
  "datum-builder.js (with its core chunk) carries the PDF executor statically; it must stay in a lazy chunk"
);
expect(
  chunksOf("datum-builder").filter((name) => read(name).includes(KERNEL)).length === 1,
  "exactly one datum-builder-*.js chunk should carry the PDF executor"
);
expect(
  !builder.includes(PDFJS),
  "datum-builder.js (with its core chunk) carries pdf.js statically; it must stay in a lazy chunk"
);
const builderPageChunks = chunksOf("datum-builder").filter((name) => read(name).includes(PDFJS));
expect(builderPageChunks.length === 1, "exactly one datum-builder-*.js chunk should carry pdf.js (the page imagery)");
expect(
  builderPageChunks.every((name) => !read(name).includes(KERNEL)),
  "the builder's pdf.js chunk must not carry the PDF executor too"
);

const pdf = read("datum-pdf.js");
expect(pdf.includes(KERNEL), "datum-pdf.js should carry the PDF executor");
expect(pdf.includes("createPdfSupport"), "datum-pdf.js should export createPdfSupport");
expect(!pdf.includes(CODE_EDITOR), "datum-pdf.js carries the builder's JSON editor (CodeMirror)");
expect(!pdf.includes(FORMULA_EDITOR), "datum-pdf.js carries the builder's formula editor");

expect(!pdf.includes(PDFJS), "datum-pdf.js carries pdf.js; page imagery is the builder's module");

// The page imagery module: pdf.js and its factory, no executor, and its assets beside it.
const pdfPages = read("datum-pdf-pages.js");
expect(pdfPages.includes(PDFJS), "datum-pdf-pages.js should carry pdf.js");
expect(pdfPages.includes("createPdfPageRasterizer"), "datum-pdf-pages.js should export createPdfPageRasterizer");
expect(!pdfPages.includes(KERNEL), "datum-pdf-pages.js carries the PDF executor; it only draws pages");
expect(existsSync(join(dist, "pdfjs", "pdf.worker.min.mjs")), "dist/pdfjs/pdf.worker.min.mjs is missing (copy-assets)");
expect(existsSync(join(dist, "pdfjs", "standard_fonts")), "dist/pdfjs/standard_fonts/ is missing (copy-assets)");
// The two PDF modules are one file each: pdf-integrity and pdf-pages-integrity import the bytes they
// checked from a blob: URL, which has no folder for a relative import, so neither may import a chunk
// (statically or lazily), and neither has chunks of its own. Each carries the manifest check its
// files are held to.
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'`]\.\.?\//;
const INTEGRITY_CHECK = "the integrity manifest lists no"; // src/integrity.ts, fetchListed
for (const [name, text] of [
  ["datum-pdf.js", pdf],
  ["datum-pdf-pages.js", pdfPages]
]) {
  expect(
    !RELATIVE_IMPORT.test(text),
    `${name} imports a file by a relative URL; it must be one file, so a page can import it from a blob: URL of the bytes it checked`
  );
  expect(text.includes(INTEGRITY_CHECK), `${name} should carry the integrity manifest check (src/integrity.ts) inline`);
}
expect(
  chunksOf("datum-pdf").length === 0 && chunksOf("datum-pdf-pages").length === 0,
  `the PDF modules have chunks (${[...chunksOf("datum-pdf"), ...chunksOf("datum-pdf-pages")].join(", ")}); each must be one file`
);
// The checks are a lazy chunk of the elements' bundles: a page that pins nothing never loads them.
expect(
  !form.includes(INTEGRITY_CHECK),
  "datum-form.js (with its core chunk) carries the integrity checks; they belong in the lazy integrity chunk"
);
expect(
  !builder.includes(INTEGRITY_CHECK),
  "datum-builder.js (with its core chunk) carries the integrity checks; they belong in the lazy integrity chunk"
);
expect(
  !read("datum-pdf-program.js").includes(PDFJS),
  "datum-pdf-program.js carries pdf.js; a server never draws pages"
);

// The sandbox lives in datum-wasm.js alone: not in a bundle, not in a chunk, not in a classic script.
// Its program is also written out by itself (datum-sandbox-program.js) for a server's own QuickJS
// to evaluate: a plain script with both entry points, not a module.
const wasm = read("datum-wasm.js");
expect(wasm.includes(SANDBOX), "datum-wasm.js should carry the QuickJS sandbox");
expect(wasm.includes("createWasmValidationHost"), "datum-wasm.js should export createWasmValidationHost");
const program = read("datum-sandbox-program.js");
expect(
  program.includes(SANDBOX) && program.includes("__datum_run"),
  "datum-sandbox-program.js should carry the sandbox program's entry points"
);
expect(
  isPlainScript(program),
  "datum-sandbox-program.js must be a plain script a QuickJS context evaluates, not a module"
);
for (const name of files.filter((name) => name !== "datum-wasm.js" && name !== "datum-sandbox-program.js")) {
  expect(!read(name).includes(SANDBOX), `${name} carries the QuickJS sandbox; it belongs in datum-wasm.js alone`);
}

// The PDF program beside the bundles: the executor with its own entry points, as a
// plain script, for a server that renders the same PDF in a QuickJS of its own.
const pdfProgram = read("datum-pdf-program.js");
expect(
  pdfProgram.includes(KERNEL) && pdfProgram.includes("__datum_pdf") && pdfProgram.includes("__datum_pdf_register"),
  "datum-pdf-program.js should carry the PDF program's executor and entry points"
);
expect(
  isPlainScript(pdfProgram),
  "datum-pdf-program.js must be a plain script a QuickJS context evaluates, not a module"
);
expect(
  !pdfProgram.includes(SANDBOX),
  "datum-pdf-program.js carries the validation sandbox; the two programs ship apart"
);
// Signing is the executor's: in the program and the lazy PDF chunk, never in the classic form bundle.
expect(
  pdfProgram.includes(SIGNER),
  "datum-pdf-program.js should carry the signature pass; a stale copy lacks the signing step"
);
expect(
  !form.includes(SIGNER),
  "datum-form.js (with its core chunk) carries the PDF signature pass; it belongs in the executor's chunk"
);
expect(pdf.includes(SIGNER), "datum-pdf.js should carry the signature pass beside the executor");

// The agent chunks' source maps: the text sentinels above and in guard 15 say what a file
// spells, the maps say which sources went into it. A map lists every module a chunk bundled, so a leak that renames its
// strings (Rollup minifies internal names) still shows up here. `engine/form-engine/` prefixes are matched without the
// leading ../ the maps carry.
{
  // The planner and the languages model are shared chunks: never in the entry or the main agent chunk.
  const PLANNER = "engine/form-engine/builder/data/data-model-plan.ts";
  const LANGUAGES_MODEL = "engine/form-engine/builder/languages/languages-model.ts";
  const mainAgent = chunksOf("datum-builder").filter((name) => /^datum-builder-agent-[^/]+\.js$/.test(name));
  const bodyAgents = chunksOf("datum-builder").filter(
    (name) => name.startsWith("datum-builder-agentpart-") && name.endsWith(".js")
  );
  const formAgent = chunksOf("datum-form").filter((name) => /^datum-form-agent-[^/]+\.js$/.test(name));
  expect(
    mainAgent.length === 1 && formAgent.length === 1 && bodyAgents.length === 3,
    `expected one main agent chunk per bundle and three builder body chunks; found ${mainAgent.length} builder, ${formAgent.length} form, ${bodyAgents.length} body`
  );
  // The entries carry the agent loader only: no tool, registrar, binding or element host.
  for (const entry of ["datum-builder.js", "datum-form.js"]) {
    const leaked = sourcesOf(entry).filter(
      (source) =>
        /engine\/form-engine\/agent\//.test(source) ||
        /^src\/(agent|agent-host|agent-ui|agent-attach)\.ts$/.test(source) ||
        /^src\/builder\/agent/.test(source)
    );
    expect(
      leaked.length === 0,
      `${entry}.map names agent sources (${leaked.slice(0, 3).join(", ")}); the agent layer is the lazy chunks'`
    );
  }
  for (const source of [PLANNER, LANGUAGES_MODEL]) {
    expect(
      !sourcesOf("datum-builder.js").includes(source),
      `datum-builder.js.map names ${source}; it is a shared chunk the agent and its surface load`
    );
    for (const name of mainAgent) {
      expect(
        !sourcesOf(name).includes(source),
        `${name}.map names ${source}; the main agent chunk reaches it through its loader`
      );
    }
  }
  const MAIN_AGENT_FORBIDDEN = [
    /^engine\/form-engine\/builder\/data-model\//,
    /^engine\/form-engine\/builder\/try-it\/try-it\.ts$/,
    /^engine\/form-engine\/agent\/answers\//,
    /\/agentpart-[a-z]+\.ts$/,
    // The body-only helpers (<area>-*.ts) and the mode modules with their designers: a value import from tools.ts would drag one in.
    /^engine\/form-engine\/agent\/builder\/(try|languages|documents)-[a-z-]+\.ts$/,
    /^engine\/form-engine\/builder\/pdf-designer\//,
    /^engine\/form-engine\/builder\/journey-designer\//,
    /(pdf|journey)-builder-mode\.ts$/
  ];
  for (const name of mainAgent) {
    const leaked = sourcesOf(name).filter((source) => MAIN_AGENT_FORBIDDEN.some((pattern) => pattern.test(source)));
    expect(
      leaked.length === 0,
      `${name}.map names ${leaked.slice(0, 3).join(", ")}; the main builder agent chunk carries the catalogue, never a body, a mode, Try it or the renderer's answers code`
    );
  }
  for (const name of formAgent) {
    const leaked = sourcesOf(name).filter(
      (source) =>
        /engine\/form-engine\/agent\/builder\//.test(source) ||
        source === "engine/form-engine/render/pdf/pdf-layout-selection.ts"
    );
    expect(
      leaked.length === 0,
      `${name}.map names ${leaked.slice(0, 3).join(", ")}; the form agent chunk carries neither the builder's tools nor the PDF layout selection`
    );
  }
  // A body chunk bundles its own module, the helpers only it imports (<area>-*.ts) and, for Try it, the renderer's answers code.
  for (const name of bodyAgents) {
    const area = /^datum-builder-agentpart-([a-z]+)-/.exec(name)?.[1];
    const allowed = [
      new RegExp(`^engine/form-engine/agent/builder/agentpart-${area}\\.ts$`),
      new RegExp(`^engine/form-engine/agent/builder/${area}-[a-z-]+\\.ts$`),
      ...(area === "try" ? [/^engine\/form-engine\/agent\/answers\//] : [])
    ];
    const stray = sourcesOf(name).filter((source) => !allowed.some((pattern) => pattern.test(source)));
    expect(
      stray.length === 0,
      `${name}.map names ${stray.slice(0, 3).join(", ")}; a body chunk carries its own module and helpers only (a shared module belongs in a shared chunk)`
    );
  }
}

// Core holds no binding and no plugin: a package that describes itself ("datumBinding",
// "datumPlugin") is a bundle of its own, registered by the page, so this package and the engine may
// not depend on one (an import of it would land in these bundles).
for (const owner of [join(dist, ".."), join(dist, "..", "..", "..", "engine")]) {
  const manifest = JSON.parse(readFileSync(join(owner, "package.json"), "utf8"));
  for (const name of Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies
  })) {
    const file = join(owner, "node_modules", name, "package.json");
    if (!existsSync(file)) continue;
    const linked = JSON.parse(readFileSync(file, "utf8"));
    expect(
      !linked.datumBinding && !linked.datumPlugin,
      `${manifest.name} depends on ${name}, a binding or plugin package: core depends on none (a page registers it from its own bundle)`
    );
  }
}

await runGuards(
  guards,
  {
    dist,
    files,
    read,
    chunksOf,
    expect,
    sizeKb: (name) => statSync(join(dist, name)).size / 1024,
    entryText,
    entryKb,
    sourcesOf,
    coreOf
  },
  problems
);

for (const name of files.sort()) {
  console.log(
    `check-bundles: ${name.padEnd(44)} ${String(Math.round(statSync(join(dist, name)).size / 1024)).padStart(6)} KB`
  );
}
for (const name of ["datum-form.js", "datum-builder.js"]) {
  console.log(
    `check-bundles: ${`${name} + core`.padEnd(44)} ${String(Math.round(entryKb(name))).padStart(6)} KB, ${pairGzip(name)} B gzip (fflate; gated at ${GZIP_GATE[name]} B)`
  );
}
if (problems.length > 0) {
  console.error(`check-bundles: ${problems.join("; ")}`);
  process.exit(1);
}
console.log("check-bundles: ok");
