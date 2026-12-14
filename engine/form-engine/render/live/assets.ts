/**
 * The design system's own files, as the host serves them (`LiveAssets`): stylesheets adopted
 * into the form's shadow root, `@font-face` rules lifted to one document sheet per binding, and
 * the design system's scripts loaded once per page. Datum ships none of these files and reads no
 * version from them: the host names the addresses, and moves to another release by changing one.
 *
 * A stylesheet goes through four steps:
 * 1. fetched (`fetch()`, so it must be same-origin or served with CORS; `integrity` checked by
 *    the fetch), once per page per `(url, integrity)`;
 * 2. composed as text: every relative address (a `url()` in any case, a string in
 *    `image-set()`; none inside a comment or another string) resolved against the sheet's own
 *    address (a constructed sheet has no base of its own for text inlined from elsewhere), and
 *    the leading `@import` rules replaced by the text they name where they stand among the
 *    `@layer` statements, kept under their `layer`, `supports()` and media conditions (a
 *    constructed sheet drops `@import`);
 * 3. parsed by the browser into a constructed sheet, and its rules rewritten in place over the
 *    parsed `cssRules`: selectors that open with the page (`html`, `body`, `:root`, also inside a
 *    leading `:where()`/`:is()`) name the shadow host instead, page-only declarations on the bare
 *    page elements go, nested rules and grouping rules are walked the same way, `@font-face` rules
 *    are taken out, and `rem` lengths are rewritten when the design system expects another root
 *    font size than the page has;
 * 4. adopted into the root ahead of the renderer's own sheets, so the renderer's structure and
 *    the binding's CSS win a tie.
 * One constructed sheet per `(document, url, integrity, rewrite options)` is shared by every form
 * that names it and released with the last of them.
 *
 * A stylesheet or script that cannot be had (network, CORS, an HTTP error, integrity) fails the
 * mount loudly: {@link AssetLoadError} carries the address, the renderer puts an alert in the
 * form's place and emits `datum-binding-error {hook: "assets", url}`. A font sheet that cannot be
 * had is reported the same way but does not stop the form: text falls back to another face.
 *
 * Where the browser has Trusted Types, a script's address is set through Datum's own
 * `datum-assets` policy (made on the first script, passing only the addresses asked for here),
 * so a page that enforces them allows that name rather than a `default` policy.
 *
 * The steps live in modules beside this one: the error and the address checks
 * (`assets-errors.ts`), fetching and composing a sheet's text (`assets-compose.ts`), rewriting its
 * parsed rules (`assets-rewrite.ts`), the shared sheets and the font sheet (`assets-sheets.ts`)
 * and the scripts (`assets-scripts.ts`). This module adopts a binding's files into one root, and
 * re-exports what it exported before.
 */
import { composedCss, resetFetchedTexts } from "./assets-compose.js";
import { absolute, AssetLoadError, checkedIntegrity, documentBase } from "./assets-errors.js";
import { constructSheet, fontFacesOf, remRatio, type RewriteOptions } from "./assets-rewrite.js";
import { loadScript, resetScriptCaches } from "./assets-scripts.js";
import { acquireFontSheet, acquireSheet, hasAdoptedSheets, resetSheetCaches } from "./assets-sheets.js";
import type { LiveAssets } from "./contract.js";
import { messageOf } from "../core/thrown.js";

export { AssetLoadError } from "./assets-errors.js";
export { importWrappers, leadingImports, resolveUrls } from "./assets-compose.js";
export { remAsVariable, rewriteSelectorList, shadowSheet, type RewriteOptions } from "./assets-rewrite.js";
export { acquireFontSheet } from "./assets-sheets.js";
export { loadScript } from "./assets-scripts.js";

// ── Adopting a binding's files into one root ───────────────────────────────────────────────

export interface AdoptOptions {
  /** The binding the files are for: its font sheet is shared by every form drawn with it. */
  bindingId: string;
  /** The root font size in px the design system's stylesheets expect (`designSystem.rootFontSize`). */
  expectedRootFontSize?: number;
  /** A font sheet that could not be had: reported, never failing the form. */
  onFontError?(error: AssetLoadError): void;
}

export interface AdoptedAssets {
  /** The sheets adopted into the root, in order. */
  readonly sheets: readonly CSSStyleSheet[];
  /** Takes the sheets out of the root and gives back the shared sheets and the font sheet; once. */
  release(): void;
}

/** The rem rewrite for a design system's expectation and the host's page; the page is the browser's 16px when the host does not say. */
function rewriteOptionsFor(assets: LiveAssets, expected: number | undefined): RewriteOptions {
  return expected === undefined ? {} : { rem: { expected, actual: assets.rootFontSize ?? 16 } };
}

/** How many live placements hold each adopted sheet, per root. */
const placedCounts = new WeakMap<ShadowRoot, Map<CSSStyleSheet, number>>();

function placeSheets(root: ShadowRoot, sheets: readonly CSSStyleSheet[]): () => void {
  if (sheets.length === 0) {
    return () => undefined;
  }
  if (hasAdoptedSheets(root)) {
    // Ahead of what the root holds already: the renderer's structure and the binding's own CSS
    // come after the design system's and win a tie.
    root.adoptedStyleSheets = [...sheets, ...root.adoptedStyleSheets.filter((sheet) => !sheets.includes(sheet))];
    // Shared sheets are counted per root: a mount that is undone late (unmounted while its
    // stylesheets were loading) must not take a sheet out from under the mount that replaced it.
    let counts = placedCounts.get(root);
    if (counts === undefined) {
      counts = new Map();
      placedCounts.set(root, counts);
    }
    for (const sheet of sheets) {
      counts.set(sheet, (counts.get(sheet) ?? 0) + 1);
    }
    const held = counts;
    return () => {
      const gone = sheets.filter((sheet) => {
        const left = (held.get(sheet) ?? 1) - 1;
        if (left > 0) {
          held.set(sheet, left);
          return false;
        }
        held.delete(sheet);
        return true;
      });
      if (gone.length > 0) {
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => !gone.includes(sheet));
      }
    };
  }
  // A root without adoptedStyleSheets: the parsed rules as <style> elements, first.
  const owner = root.ownerDocument;
  const elements = sheets.map((sheet) => {
    const style = owner.createElement("style");
    style.setAttribute("data-datum-binding-sheet", "");
    style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
    return style;
  });
  root.prepend(...elements);
  return () => {
    for (const element of elements) {
      element.remove();
    }
  };
}

/**
 * Loads a binding's files for one shadow root and resolves when the form can be drawn with them:
 * every script has run and every stylesheet is adopted, so a form is never shown half-dressed.
 * Rejects with an {@link AssetLoadError} naming the file when a stylesheet or script cannot be
 * had, having given back whatever it took. Fonts load beside the rest: a font sheet that is slow
 * never holds the form back, and one that fails is reported through `onFontError`.
 */
export async function adoptInto(root: ShadowRoot, assets: LiveAssets, options: AdoptOptions): Promise<AdoptedAssets> {
  const doc = root.ownerDocument;
  const base = documentBase(doc);
  const rewrite = rewriteOptionsFor(assets, options.expectedRootFontSize);
  const ratio = remRatio(rewrite);
  const fonts = acquireFontSheet(doc, options.bindingId);
  const holds: Array<ReturnType<typeof acquireSheet>> = [];
  let unplace: () => void = () => undefined;
  let released = false as boolean;
  const release = (): void => {
    if (released) {
      return;
    }
    released = true;
    unplace();
    for (const hold of holds) {
      hold.release();
    }
    fonts.release();
  };

  for (const source of assets.fonts ?? []) {
    void (async () => {
      let address: string | undefined;
      try {
        address = absolute(source.url, base);
        const text = await composedCss(address, checkedIntegrity(source.integrity, "Font sheet", address));
        if (!released) {
          fonts.add(fontFacesOf(text, doc, address));
        }
      } catch (thrown) {
        if (!released) {
          options.onFontError?.(
            thrown instanceof AssetLoadError ? thrown : new AssetLoadError(messageOf(thrown), address)
          );
        }
      }
    })();
  }

  try {
    const seen = new Set<string>();
    for (const source of assets.stylesheets ?? []) {
      const hold = acquireSheet(doc, source, rewrite);
      if (seen.has(hold.key)) {
        hold.release();
        continue;
      }
      seen.add(hold.key);
      holds.push(hold);
    }
    const [made] = await Promise.all([
      Promise.all(holds.map((hold) => hold.made)),
      Promise.all((assets.scripts ?? []).map((script) => loadScript(script, doc)))
    ]);
    fonts.add(made.flatMap((entry) => entry.faces));
    const sheets = made.map((entry) => entry.sheet);
    if (ratio !== undefined && sheets.length > 0) {
      const scale = constructSheet(doc);
      scale.replaceSync(`:host { --datum-rem: calc(1rem * ${ratio}); }`);
      sheets.unshift(scale);
    }
    unplace = placeSheets(root, sheets);
    return { sheets, release };
  } catch (thrown) {
    release();
    throw thrown instanceof AssetLoadError ? thrown : new AssetLoadError(messageOf(thrown));
  }
}

/** Forgets every fetched text, shared sheet, font sheet, script load and script policy (what is adopted stays). For tests. */
export function resetAssetCaches(): void {
  resetFetchedTexts();
  resetSheetCaches();
  resetScriptCaches();
}
