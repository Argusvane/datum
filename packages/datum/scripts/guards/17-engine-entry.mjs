// The engine entry, datum-engine.js (src/engine.ts): the form runtime with no element, for plain
// Node, a web worker or a test runner without a DOM. What the guard holds:
//   - it is one file: no chunk of its own, no static or dynamic import of another file;
//   - its source map names no element module (any *-element.ts), no part of the live renderer or a
//     binding (render/live/, bindings/, lit-html), no drawing pipeline (render/pdf/, render/print/),
//     no builder surface, and of this package's own sources only the DOM-free ones listed below;
//   - its text names no DOM global (document, window, customElements, HTMLElement) at all, so
//     nothing reads one when the module loads (tests/engine-entry.test.ts imports it in plain Node);
//     the one sentence of prose that names "document" (the server validator's refusal, which means
//     the envelope) is read out first;
//   - it carries the journeys runtime (the eager engine, by its name), statically, and none of the
//     journey's drawing: no render kit, no page module, no Check answers list;
//   - it carries neither the validation sandbox nor the PDF kernel.
// The other bundles are built apart from it (vite.config.ts, scripts/build-bundles.mjs), so
// adding it moves none of their bytes.

/**
 * This package's sources the entry may reach: the runtime factory and what it is built from, and
 * the fetch-only journey server validator (with its error class), which the element's bundle
 * reaches by dynamic import and this entry statically.
 */
const PACKAGE_SOURCES = new Set([
  "src/engine.ts",
  "src/runtime-factory.ts",
  "src/runtime-components.ts",
  "src/standard-components.ts",
  "src/plugins.ts",
  "src/support.ts",
  "src/server-validator.ts",
  "src/server-validator-error.ts"
]);
/** The journeys runtime's modules the entry must carry: the eager engine and what only it reaches. */
const JOURNEY_SOURCES = [
  "engine/form-engine/runtime/browser/journey-engine-eager.ts",
  "engine/form-engine/runtime/browser/journey/journey-navigation.ts",
  "engine/form-engine/runtime/browser/journey/journey-server-checks.ts",
  "engine/form-engine/core/journey/journey-path.ts"
];
/** The eager engine's name, read back by the runtime: the journeys runtime is in the file. */
const JOURNEY_ENGINE = "datum-journey-engine-eager";
/** Prose in the file that names a DOM global's word without reading it. */
const PROSE = ["No document to post to"];
const FORBIDDEN = [
  [/-element\.ts$/, "an element module"],
  [/^engine\/form-engine\/render\/web-component\//, "a module of the form element's"],
  [/^engine\/form-engine\/render\/live\//, "the live renderer or a binding"],
  [/^bindings\//, "a design-system binding"],
  [/(^|\/)node_modules\/lit(-html)?\//, "lit-html"],
  [/^engine\/form-engine\/render\/(pdf|print)\//, "a drawing pipeline (PDF or print)"],
  [
    /^engine\/form-engine\/builder\/(web-component|journey-designer|pdf-designer|logic|data|languages|try-it|chrome|variables)\//,
    "a builder surface"
  ],
  [/^engine\/form-engine\/agent\//, "the agent tools"],
  [
    /^engine\/form-engine\/render\/core\/journey-(render|review)/,
    "a journey's drawing (the render kit or the Check answers list)"
  ],
  [/^src\/journey-(engine|review)-(chunk|loader)\.ts$/, "the element's journeys chunk or its loader"]
];
const DOM_GLOBALS = ["document", "window", "customElements", "HTMLElement"];
const SANDBOX = "__datum_register"; // the QuickJS sandbox program (check-bundles.mjs SANDBOX)
const KERNEL = "PDFAcroForm"; // pdf-lib (check-bundles.mjs KERNEL)

// Measured with the journeys runtime in: 315,512 B (308.1 KB), plus 3 KB, rounded up. Raised by
// 1 KB for a journey route that reads as never taken when its condition cannot be read, and the
// route sites the server runs (CI measured 312.2 KB).
// Raised by 2 KB more for a section read as the list of its entries, its reads in the
// dependency graph and the row bounds the browser works out from rule text (313.9 KB measured).
// Raised to 322 for the fixed locked defaults put back while a field is locked, the drop of a
// wrong-shaped draft or prefill answer, the row-scoped hidden-value policy and the choice-shape check
// (318.7 KB measured), plus 3 KB.
// Raised to 330 for rules read per row, calculations from judged answers, locked cells held per entry and
// the wrong-shape check per row cell and choice (326.5 KB measured), plus 3 KB, rounded up.
// Raised to 334 for what a differential suite of the browser against the validation program found: row
// calculations that read their place, a row cycle refused when the form opens, and a hidden field judged
// by what the submission carries (338,299 B, 330.4 KB measured), plus 3 KB, rounded up.
// Raised to 338 for the decisions taken on the two validators: a grid's least rows counted among the
// rows that hold an answer, a choice of no options refusing any answer, text of invisible characters
// read as blank, power() worked out one way, a cycle through a section's column found by the column,
// and the host's row cap (343,015 B, 335.0 KB measured), plus 3 KB.
// Raised to 343 for the third round of decisions: calculation loops caught when a form opens, a
// calculation reading a key no component owns refused, a lock only the server decides worded on its
// own, rows past the row cap left uncounted and the options a host draws for a choice (347,734 B,
// 339.6 KB measured), plus 3 KB, rounded up.
// Raised to 347 when the runtime's answer-shape rules, its submission signing, envelopes and handlers
// became classes of their own beside FormRuntime: the same code reached through a field, and each
// class's constructor (351,750 B, 343.5 KB measured), plus 3 KB, rounded up.
// Raised to 351 when FormRuntime's validation became classes of their own, each reading the runtime
// through a host object (347.3 KB measured), plus 3 KB, rounded up.
export const budgets = { "datum-engine.js": 351 };

export default function guard({ files, read, expect, sourcesOf }) {
  const name = "datum-engine.js";
  expect(files.includes(name), `dist/${name} is missing; scripts/build-bundles.mjs builds it (--mode engine)`);
  if (!files.includes(name)) {
    return;
  }
  expect(
    !files.some((file) => file.startsWith("datum-engine-")),
    "datum-engine.js has chunks beside it; the entry is one file (vite.config.ts codeSplitting: false)"
  );
  const text = PROSE.reduce((left, prose) => left.split(prose).join(""), read(name));
  expect(!/\bimport\s*\(/.test(text), "datum-engine.js imports a file at run time; the entry is one file");
  expect(
    !/(?:from|import)\s*["'`]\.{0,2}\//.test(text),
    "datum-engine.js imports another file statically; the entry is one file"
  );
  for (const global of DOM_GLOBALS) {
    expect(
      !new RegExp(`(?<![A-Za-z0-9_$."'\`])${global}(?![A-Za-z0-9_$"'\`:])`).test(text),
      `datum-engine.js names the DOM global ${global}; the entry must load and run with no DOM`
    );
  }
  expect(!text.includes(SANDBOX), "datum-engine.js carries the validation sandbox; it is datum-wasm.js's alone");
  expect(!text.includes(KERNEL), "datum-engine.js carries the PDF kernel; it is datum-pdf.js's");
  expect(
    text.includes(JOURNEY_ENGINE),
    "datum-engine.js does not carry the journeys runtime; src/engine.ts builds every runtime with EagerJourneyEngine"
  );
  const sources = sourcesOf(name);
  for (const source of JOURNEY_SOURCES) {
    expect(
      sources.includes(source),
      `datum-engine.js.map does not name ${source}; the journeys runtime is part of the entry`
    );
  }
  for (const source of sources) {
    if (source.startsWith("src/")) {
      expect(
        PACKAGE_SOURCES.has(source),
        `datum-engine.js.map names ${source}; the entry reaches only the runtime factory and its DOM-free sources (guards/17-engine-entry.mjs)`
      );
      continue;
    }
    for (const [pattern, what] of FORBIDDEN) {
      expect(!pattern.test(source), `datum-engine.js.map names ${source}, ${what}; drawing stays behind the element`);
    }
  }
}
