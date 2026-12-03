/**
 * The sheets the live renderer adopts into the form's root itself: its own structure, the
 * binding's CSS and the binding's fallback tokens, and how they are adopted and taken away again
 * (`mount.ts` adopts them at mount and undoes it on unmount).
 */
import type { LiveBinding } from "./contract.js";

/** The renderer's own structure; the look is the binding's. */
const STRUCTURE_CSS = `
:host { display: block; }
.datum-live[data-settling] { visibility: hidden; }
.datum-live-container { display: contents; }
.datum-live-fallback { display: contents; }
.datum-live-field { min-width: 0; }
.datum-live-unknown { border: 1px dashed currentColor; padding: 0.5rem 0.75rem; }
.datum-live-unknown > p { margin: 0; }
.datum-live-sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.datum-live-source-note { margin: 0.25rem 0 0; font-size: var(--font-size-error, 12px); }
.datum-live-worked-out { margin: 0.25rem 0 0; font-size: var(--font-size-hint, 12px); color: var(--color-muted, #536b7f); }
.datum-live-source-note[data-source-error] { color: var(--color-error, #c53a3a); }
`;

/** The sheets the renderer adopts itself: its structure, the binding's own CSS, its fallback tokens for what Datum draws. */
export function ownSheetsCss(binding: LiveBinding, datum: LiveBinding): string[] {
  const out = [STRUCTURE_CSS];
  if (datum !== binding && datum.css) {
    out.push(datum.css);
  }
  if (binding.css) {
    out.push(binding.css);
  }
  const tokens = Object.entries(binding.fallbackTokens ?? {}).filter(
    ([name, value]) => /^--[A-Za-z0-9_-]+$/.test(name) && !/[;{}]/.test(value)
  );
  if (datum !== binding && tokens.length > 0) {
    out.push(`[data-fallback] { ${tokens.map(([name, value]) => `${name}: ${value};`).join(" ")} }`);
  }
  return out;
}

/**
 * Adopts `sheets` into the root (constructable sheets where the browser has them, else `<style>`
 * elements placed first, where lit's part never reaches). Returns what undoes it.
 */
export function adoptOwnSheets(root: ShadowRoot, sheets: readonly string[]): () => void {
  const adoptable =
    typeof CSSStyleSheet === "function" &&
    "adoptedStyleSheets" in root &&
    typeof (CSSStyleSheet.prototype as { replaceSync?: unknown }).replaceSync === "function";
  if (adoptable) {
    try {
      const made = sheets.map((css) => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        return sheet;
      });
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, ...made];
      return () => {
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => !made.includes(sheet));
      };
    } catch {
      // A browser that has the property but refuses the sheet: the elements below.
    }
  }
  const owner = root.ownerDocument ?? document;
  const elements = sheets.map((css) => {
    const style = owner.createElement("style");
    style.setAttribute("data-datum-live", "");
    style.textContent = css;
    return style;
  });
  root.prepend(...elements);
  return () => {
    for (const element of elements) {
      element.remove();
    }
  };
}
