// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  adoptRootStyles,
  keepRootStylesFirst,
  rootStyleMarkup,
  setRootStyles
} from "../../form-engine/render/web-component/root-styles.js";
import { hideConstructedSheets } from "../setup/constructed-sheets.js";

/*
 * The builder's stylesheets as constructed sheets adopted into its roots: a page whose
 * Content-Security-Policy has a style-src without 'unsafe-inline' refuses every <style> a script
 * writes, so none is written where the root can adopt a sheet.
 */

function shadowRoot(): ShadowRoot {
  const host = document.createElement("div");
  document.body.append(host);
  return host.attachShadow({ mode: "open" });
}

const textOf = (sheet: CSSStyleSheet): string => Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");

afterEach(() => {
  document.body.innerHTML = "";
});

describe("root styles, adopted", () => {
  it("adopts a root's rules and writes no <style>, one sheet per text shared by every root of the document", () => {
    const first = shadowRoot();
    const second = shadowRoot();
    expect(rootStyleMarkup(first, "panel", ".a { color: red; }")).toBe("");
    expect(rootStyleMarkup(second, "panel", ".a { color: red; }")).toBe("");
    first.innerHTML = `<p class="a">x</p>`;
    expect(first.querySelectorAll("style")).toHaveLength(0);
    expect(first.adoptedStyleSheets).toHaveLength(1);
    expect(textOf(first.adoptedStyleSheets[0]!)).toBe(".a { color: red; }");
    // Not parsed again for the second root, nor for a repaint of the first.
    expect(second.adoptedStyleSheets[0]).toBe(first.adoptedStyleSheets[0]);
    const sheet = first.adoptedStyleSheets[0];
    rootStyleMarkup(first, "panel", ".a { color: red; }");
    expect(first.adoptedStyleSheets).toEqual([sheet]);
  });

  it("keeps the parts in the order first given, ahead of the sheets something else adopted", () => {
    const root = shadowRoot();
    const foreign = new CSSStyleSheet();
    foreign.replaceSync(".cm { color: blue; }");
    root.adoptedStyleSheets = [foreign];
    setRootStyles(root, "shell", ".shell { color: red; }");
    setRootStyles(root, "icons", ".icon { color: green; }");
    expect(root.adoptedStyleSheets.map(textOf)).toEqual([
      ".shell { color: red; }",
      ".icon { color: green; }",
      ".cm { color: blue; }"
    ]);
    // A part given new text stays where it was; one taken away is gone.
    setRootStyles(root, "shell", ".shell { color: black; }");
    expect(root.adoptedStyleSheets.map(textOf)).toEqual([
      ".shell { color: black; }",
      ".icon { color: green; }",
      ".cm { color: blue; }"
    ]);
    setRootStyles(root, "icons", undefined);
    expect(root.adoptedStyleSheets.map(textOf)).toEqual([".shell { color: black; }", ".cm { color: blue; }"]);
    // CodeMirror adopts its sheet at the front: the root's own go back ahead of it.
    const late = new CSSStyleSheet();
    late.replaceSync(".late { color: gray; }");
    root.adoptedStyleSheets = [late, ...root.adoptedStyleSheets];
    keepRootStylesFirst(root);
    expect(root.adoptedStyleSheets.map(textOf)).toEqual([
      ".shell { color: black; }",
      ".late { color: gray; }",
      ".cm { color: blue; }"
    ]);
  });

  it("rewrites a varying part's own sheet in place rather than keeping a sheet per value", () => {
    const root = shadowRoot();
    setRootStyles(root, "width", ":host { --w: 10px; }", { varying: true });
    const sheet = root.adoptedStyleSheets[0];
    setRootStyles(root, "width", ":host { --w: 20px; }", { varying: true });
    expect(root.adoptedStyleSheets).toEqual([sheet]);
    expect(textOf(sheet!)).toBe(":host { --w: 20px; }");
    const other = shadowRoot();
    setRootStyles(other, "width", ":host { --w: 20px; }", { varying: true });
    expect(other.adoptedStyleSheets[0]).not.toBe(sheet);
  });

  it("adopts into a document, after the page's own sheets", () => {
    const before = document.adoptedStyleSheets.length;
    setRootStyles(document, "map", ".map { color: red; }");
    expect(document.adoptedStyleSheets).toHaveLength(before + 1);
    expect(document.querySelectorAll("style")).toHaveLength(0);
    setRootStyles(document, "map", undefined);
    expect(document.adoptedStyleSheets).toHaveLength(before);
  });
});

describe("root styles, where sheets cannot be adopted", () => {
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    restore = undefined;
  });

  it("writes the rules as <style> elements instead", () => {
    restore = hideConstructedSheets();
    const root = shadowRoot();
    expect(adoptRootStyles(root, "panel", ".a { color: red; }")).toBe(false);
    expect(rootStyleMarkup(root, "panel", ".a { color: red; }")).toBe("<style>.a { color: red; }</style>");
    setRootStyles(root, "mode", ".m { color: red; }");
    setRootStyles(root, "mode", ".m { color: blue; }");
    expect(Array.from(root.querySelectorAll("style"), (style) => style.textContent)).toEqual([".m { color: blue; }"]);
    setRootStyles(root, "mode", undefined);
    expect(root.querySelectorAll("style")).toHaveLength(0);
  });
});
