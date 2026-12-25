// What a binding's checks of its form-level hooks start from (the language selector, the host's
// receipt, a summary's echo, a journey page's heading level: what the conformance suite's host does
// not mount). Each hook is called with a state, drawn by lit-html into jsdom, and read. The binding is
// the built bundle (datumBinding.bundle: run `npm run build` first), given lit the way a host gives it.
//
//   const { binding, draw, words, check, assert, finish } = await hookChecks(import.meta.url, "uswds hook checks", { words: { required: "*" } });
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { loadBindingPackage, REPO_ROOT } from "../lib/binding-package.mjs";
import { assert, createResults } from "./results.mjs";

const PAGE_GLOBALS = [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "ShadowRoot",
  "CSSStyleSheet",
  "Comment",
  "Text",
  "DocumentFragment",
  "MutationObserver"
];

/**
 * The binding whose tests/ folder holds the script at `scriptUrl`, created over jsdom.
 *   words  the renderer's words the checks read, by key (any other key answers itself)
 *   datum  Datum's binding as far as the hooks reach it, from lit's `html`
 */
export async function hookChecks(scriptUrl, name, { words: known = {}, datum = () => ({}) } = {}) {
  const pkg = loadBindingPackage(resolve(dirname(fileURLToPath(scriptUrl)), ".."));
  const { window } = new JSDOM("<!doctype html><body></body>");
  for (const key of PAGE_GLOBALS) globalThis[key] = window[key] ?? globalThis[key];

  const engineRequire = createRequire(join(REPO_ROOT, "engine", "package.json"));
  const importLit = (path) => import(pathToFileURL(engineRequire.resolve(path)).href);
  const { html, svg, nothing, render } = await importLit("lit-html");
  const { ifDefined } = await importLit("lit-html/directives/if-defined.js");
  const { live } = await importLit("lit-html/directives/live.js");
  const { ref } = await importLit("lit-html/directives/ref.js");
  const lit = {
    html,
    svg,
    nothing,
    live,
    repeat: () => undefined,
    ifDefined,
    ref,
    unsafeSVG: () => undefined
  };
  const module = await import(pathToFileURL(pkg.bundleFile).href);
  const words = Object.assign((key) => known[key] ?? key, { plural: (key) => key });

  return {
    /** The bundle's exports. */
    module,
    binding: module.createBinding(lit, { components: {}, ...datum(html) }),
    words,
    /** Draws a template into an element of its own. */
    draw(template) {
      const host = document.createElement("div");
      render(template, host);
      return host;
    },
    /** A text field's state as the renderer hands it to an adapter, with `extra` over it. */
    state: (extra = {}) => ({
      key: "f",
      componentId: "f",
      type: "text",
      base: "text",
      kind: "text",
      id: "f",
      name: "f",
      valuePath: "f",
      label: "City",
      labelId: "f__label",
      hideLabel: false,
      value: "",
      answer: "",
      required: false,
      readOnly: false,
      disabled: false,
      invalid: false,
      errors: [],
      notices: [],
      describedBy: [],
      pending: false,
      busy: undefined,
      overLimit: false,
      locale: "en",
      dir: "ltr",
      classNames: [],
      reveal: [],
      mode: "interactive",
      words,
      text: () => undefined,
      model: {},
      ...extra
    }),
    /** An adapter's handlers, answering nothing. */
    on: { input: () => undefined, parts: () => undefined, commit: () => undefined },
    assert,
    ...createResults(name)
  };
}
