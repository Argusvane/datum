/**
 * The stylesheets an element draws its shadow root (or a document) with, as constructed sheets.
 *
 * A page whose Content-Security-Policy has a `style-src` without `'unsafe-inline'` refuses every
 * `<style>` element a script writes, and every `style="…"` attribute: the element would draw
 * unstyled. A constructed sheet adopted into the root is not inline style, so it applies under
 * that policy. Where a browser cannot adopt sheets the rules go back to `<style>` elements, which
 * such a browser has no policy to refuse anyway.
 *
 * Each root holds named parts (a surface's own rules, its icon set's, a mode's), adopted in the
 * order each was first given and ahead of every sheet something else adopted into the same root
 * (CodeMirror's, a host's), where the root's own `<style>` elements stood in the cascade. One
 * sheet is made per stylesheet text per document and shared by every root that draws with it, so
 * a panel that repaints, or a builder mounted again, does not parse its rules again.
 */

type StyleRoot = ShadowRoot | Document;

/** The made sheets of a document, by their text: a constructed sheet can only be adopted by roots of the document that made it. */
const sharedSheets = new WeakMap<Document, Map<string, CSSStyleSheet>>();
/** Every sheet made here, to tell them from the sheets something else adopted into the same root. */
const madeHere = new WeakSet<CSSStyleSheet>();

interface RootPart {
  readonly text: string;
  readonly sheet: CSSStyleSheet;
  /** The root's own sheet (a varying part's), not one shared per text. */
  readonly own: boolean;
}

/** Each root's parts, in the order they were first given. */
const rootParts = new WeakMap<StyleRoot, Map<string, RootPart>>();

/** The marker on the `<style>` element a part becomes where sheets cannot be adopted. */
const FALLBACK_MARKER = "data-datum-root-style";

function ownerDocumentOf(root: StyleRoot): Document {
  return root.nodeType === 9 ? (root as Document) : (root as ShadowRoot).ownerDocument;
}

function sheetConstructorOf(doc: Document): typeof CSSStyleSheet | undefined {
  const view = doc.defaultView as (Window & { CSSStyleSheet?: typeof CSSStyleSheet }) | null;
  const made = view?.CSSStyleSheet ?? (typeof CSSStyleSheet === "function" ? CSSStyleSheet : undefined);
  return typeof made === "function" && typeof (made.prototype as { replaceSync?: unknown }).replaceSync === "function"
    ? made
    : undefined;
}

/** Whether constructed sheets can be adopted into `root`. */
export function canAdoptRootStyles(root: StyleRoot): boolean {
  return (
    Array.isArray((root as { adoptedStyleSheets?: unknown }).adoptedStyleSheets) &&
    sheetConstructorOf(ownerDocumentOf(root)) !== undefined
  );
}

/** The document's sheet for `text`, made on first use. */
function sharedSheet(doc: Document, text: string): CSSStyleSheet {
  let byText = sharedSheets.get(doc);
  if (!byText) {
    byText = new Map();
    sharedSheets.set(doc, byText);
  }
  let sheet = byText.get(text);
  if (!sheet) {
    const Sheet = sheetConstructorOf(doc)!;
    sheet = new Sheet();
    sheet.replaceSync(text);
    madeHere.add(sheet);
    byText.set(text, sheet);
  }
  return sheet;
}

/** A sheet of the root's own, for a part whose text changes as it goes (a measured width): kept out of the shared cache. */
function ownSheet(doc: Document, text: string, previous: RootPart | undefined): CSSStyleSheet {
  if (previous?.own) {
    previous.sheet.replaceSync(text);
    return previous.sheet;
  }
  const Sheet = sheetConstructorOf(doc)!;
  const sheet = new Sheet();
  sheet.replaceSync(text);
  madeHere.add(sheet);
  return sheet;
}

/** Puts the root's parts first, in order, and keeps every sheet something else adopted after them. */
function place(root: StyleRoot): void {
  const own = [...(rootParts.get(root)?.values() ?? [])].map((part) => part.sheet);
  const current = root.adoptedStyleSheets;
  const next = [...own, ...current.filter((sheet) => !madeHere.has(sheet))];
  if (next.length !== current.length || next.some((sheet, index) => sheet !== current[index])) {
    root.adoptedStyleSheets = next;
  }
}

export interface RootStyleOptions {
  /** The part's text changes as it goes (a measured width): its sheet is the root's own and is rewritten in place, not one shared per text. */
  varying?: boolean;
}

/**
 * Sets the root's `part` to `css` (removes it for `undefined` or an empty text) and adopts the
 * root's parts. Whether it could: `false` where the root cannot adopt sheets, and nothing changed.
 */
export function adoptRootStyles(
  root: StyleRoot,
  part: string,
  css: string | undefined,
  options: RootStyleOptions = {}
): boolean {
  const text = css ?? "";
  try {
    if (!canAdoptRootStyles(root)) {
      return false;
    }
    const parts = rootParts.get(root) ?? new Map<string, RootPart>();
    const previous = parts.get(part);
    if (text === "") {
      parts.delete(part);
    } else if (previous?.text !== text) {
      const doc = ownerDocumentOf(root);
      const own = options.varying === true;
      parts.set(part, { text, own, sheet: own ? ownSheet(doc, text, previous) : sharedSheet(doc, text) });
    }
    rootParts.set(root, parts);
    place(root);
    return true;
  } catch {
    // A root that refuses the sheet (one from another document).
    return false;
  }
}

/**
 * {@link adoptRootStyles}, or, where the root cannot adopt sheets, the part as a marked `<style>`
 * element at the end of the root (a document's head). Never throws.
 */
export function setRootStyles(
  root: StyleRoot,
  part: string,
  css: string | undefined,
  options: RootStyleOptions = {}
): void {
  if (adoptRootStyles(root, part, css, options)) {
    return;
  }
  const text = css ?? "";
  try {
    const existing = [...root.querySelectorAll<HTMLStyleElement>(`style[${FALLBACK_MARKER}]`)].find(
      (style) => style.getAttribute(FALLBACK_MARKER) === part
    );
    if (text === "") {
      existing?.remove();
      return;
    }
    if (existing) {
      if (existing.textContent !== text) {
        existing.textContent = text;
      }
      return;
    }
    const doc = ownerDocumentOf(root);
    const style = doc.createElement("style");
    style.setAttribute(FALLBACK_MARKER, part);
    style.textContent = text;
    (root.nodeType === 9
      ? ((doc.head as HTMLHeadElement | null) ?? (doc.documentElement as HTMLElement | null))
      : root
    )?.append(style);
  } catch {
    // A detached or foreign root keeps what it has.
  }
}

/**
 * The style markup for a root an element writes whole with `innerHTML`: the rules are adopted
 * as the root's `part` and the markup is empty, or, where the root cannot adopt sheets, a `<style>`
 * holding them for the caller to write with the rest.
 */
export function rootStyleMarkup(root: StyleRoot, part: string, css: string): string {
  return adoptRootStyles(root, part, css) ? "" : `<style>${css}</style>`;
}

/**
 * Puts the root's parts back ahead of the sheets adopted since: CodeMirror adopts its sheet at
 * the front of the root it mounts in, and the root's own rules must stay ahead of it, as its
 * `<style>` elements were.
 */
export function keepRootStylesFirst(root: DocumentOrShadowRoot | Node | null | undefined): void {
  if (!root || !rootParts.has(root as StyleRoot)) {
    return;
  }
  try {
    place(root as StyleRoot);
  } catch {
    // Nothing to put back.
  }
}
