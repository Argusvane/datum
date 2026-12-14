/**
 * The sheets shared across forms: one constructed sheet per `(document, url, integrity, rewrite
 * options)`, counted and released with the last form that names it, and one document font sheet
 * per binding (`assets.ts` re-exports `acquireFontSheet`).
 */
import { composedCss, keyOf } from "./assets-compose.js";
import { absolute, AssetLoadError, checkedIntegrity, documentBase } from "./assets-errors.js";
import { constructSheet, rewriteKey, shadowSheet, type RewriteOptions } from "./assets-rewrite.js";
import type { AssetSource } from "./contract.js";
import { messageOf } from "../core/thrown.js";

// ── Shared sheets, counted ─────────────────────────────────────────────────────────────────

interface SheetEntry {
  users: number;
  made: Promise<{ sheet: CSSStyleSheet; faces: string[] }>;
}

/** Constructed sheets by `(url, integrity, rewrite options)`, per document (a constructed sheet is adopted only in its own). */
let sheetsByDocument = new WeakMap<Document, Map<string, SheetEntry>>();

function sheetsOf(doc: Document): Map<string, SheetEntry> {
  let sheets = sheetsByDocument.get(doc);
  if (!sheets) {
    sheets = new Map();
    sheetsByDocument.set(doc, sheets);
  }
  return sheets;
}

/** One user's hold on a shared sheet: `release` gives it back, and the last release forgets it. */
export function acquireSheet(
  doc: Document,
  source: AssetSource,
  options: RewriteOptions
): { key: string; made: SheetEntry["made"]; release(): void } {
  const address = absolute(source.url, documentBase(doc));
  const key = keyOf(address, source.integrity, rewriteKey(options));
  const sheets = sheetsOf(doc);
  let entry = sheets.get(key);
  if (!entry) {
    const integrity = checkedIntegrity(source.integrity, "Stylesheet", address);
    const made = composedCss(address, integrity).then((text) => {
      try {
        return shadowSheet(text, doc, options, address);
      } catch (thrown) {
        throw new AssetLoadError(`Stylesheet ${address} could not be adopted (${messageOf(thrown)}).`, address);
      }
    });
    const fresh: SheetEntry = { users: 0, made };
    entry = fresh;
    sheets.set(key, fresh);
    made.catch(() => {
      if (sheets.get(key) === fresh) {
        sheets.delete(key);
      }
    });
  }
  entry.users += 1;
  const held = entry;
  let released = false;
  return {
    key,
    made: held.made,
    release() {
      if (released) {
        return;
      }
      released = true;
      held.users -= 1;
      if (held.users <= 0 && sheets.get(key) === held) {
        sheets.delete(key);
      }
    }
  };
}

// ── The document's font sheet, one per binding ─────────────────────────────────────────────

interface FontSheet {
  users: number;
  faces: Set<string>;
  /** A constructed sheet in `document.adoptedStyleSheets`, or a `<style>` in the head where the document has none. */
  sheet?: CSSStyleSheet;
  element?: HTMLStyleElement;
}

let fontSheetsByDocument = new WeakMap<Document, Map<string, FontSheet>>();

/** Whether `target` takes constructed sheets (jsdom's shadow roots and documents do not). */
export function hasAdoptedSheets(target: Document | ShadowRoot): boolean {
  return Array.isArray((target as { adoptedStyleSheets?: unknown }).adoptedStyleSheets);
}

/**
 * The one page-level sheet a binding adds: its faces and nothing else. A face declared inside a
 * shadow root is never registered, so the faces a design system's stylesheets declare are
 * declared here, once per binding however many forms use it, and taken away with the last form.
 */
export function acquireFontSheet(
  doc: Document,
  bindingId: string
): { add(faces: readonly string[]): void; release(): void } {
  let sheets = fontSheetsByDocument.get(doc);
  if (!sheets) {
    sheets = new Map();
    fontSheetsByDocument.set(doc, sheets);
  }
  const all = sheets;
  let entry = all.get(bindingId);
  if (!entry) {
    entry = { users: 0, faces: new Set() };
    all.set(bindingId, entry);
  }
  entry.users += 1;
  const held = entry;
  let released = false;
  return {
    add(faces) {
      if (released) {
        return;
      }
      const fresh = faces.filter((face) => !held.faces.has(face));
      if (fresh.length === 0) {
        return;
      }
      for (const face of fresh) {
        held.faces.add(face);
      }
      if (hasAdoptedSheets(doc)) {
        if (!held.sheet) {
          held.sheet = constructSheet(doc);
          doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, held.sheet];
        }
        for (const face of fresh) {
          try {
            held.sheet.insertRule(face, held.sheet.cssRules.length);
          } catch {
            // A face this browser cannot read is one it would not have used.
          }
        }
        return;
      }
      let element = held.element;
      if (!element) {
        element = doc.createElement("style");
        element.setAttribute("data-datum-binding-fonts", bindingId);
        ((doc.head as HTMLHeadElement | null) ?? doc.documentElement).append(element);
        held.element = element;
      }
      element.textContent = [...held.faces].join("\n");
    },
    release() {
      if (released) {
        return;
      }
      released = true;
      held.users -= 1;
      if (held.users > 0 || all.get(bindingId) !== held) {
        return;
      }
      all.delete(bindingId);
      const sheet = held.sheet;
      if (sheet && hasAdoptedSheets(doc)) {
        doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
      }
      held.element?.remove();
    }
  };
}

/** Forgets every shared sheet and font sheet (what is adopted stays). For tests (`resetAssetCaches`). */
export function resetSheetCaches(): void {
  sheetsByDocument = new WeakMap();
  fontSheetsByDocument = new WeakMap();
}
