import { describe, expect, it } from "vitest";
import { compactCss, compactCssPieces, readsAsCss, stripCssLiterals } from "../scripts/strip-css-literals.js";

const run = (code: string): string => stripCssLiterals(code, "/repo/engine/form-engine/x.ts")?.code ?? code;

/*
 * The plain-text note the agent's map_fields tool returns, as written in its source: a sentence that
 * names a call with braces and a colon, `end_session { undo: true }`, after a clause ending in `;`.
 */
const AGENT_NOTE =
  'const note = `${mapped === 1 ? "The mapping is" : `The ${mapped} mappings are`} one step on the PDF layout\'s own undo history: the person undoes it in the PDF designer; end_session { undo: true } takes it back while it is the latest there.`;';

describe("strip-css-literals", () => {
  it("drops comments and the whitespace CSS does not need in a CSS literal", () => {
    const code = [
      "export const STYLES = `",
      "  /*",
      "   * Why the panel is a column.",
      "   */",
      "  .panel { display: flex; } /* trailing */",
      "    .body {",
      "      overflow: auto;",
      "    }",
      "`;"
    ].join("\n");
    expect(run(code)).toBe("export const STYLES = ` .panel{display:flex}.body{overflow:auto}`;");
  });

  it("leaves code that holds `/*` alone: accept lists, regular expressions, globs", () => {
    const code = [
      'const accept = "image/*";',
      "const glob = `src/**/*.ts`;",
      'const html = `<input type="file" accept="image/*"> /* not css */`;',
      "const re = /a\\/*b/;"
    ].join("\n");
    expect(run(code)).toBe(code);
  });

  it("keeps substitutions, and a space beside one unless punctuation stands on the other side", () => {
    const code =
      "const css = (accent: string) => `\n  /* accent */\n  .a { color: ${accent}; }\n  .b { border: 1px solid ${accent}; }\n`;";
    expect(run(code)).toBe("const css = (accent: string) => ` .a{color:${accent}}.b{border:1px solid ${accent}}`;");
  });

  it("keeps the descendant space between a substituted selector and the text beside it", () => {
    expect(compactCssPieces(["\n  ", " .b {\n  color: red;\n}\n.c ", " {\n  gap: 0;\n}"])).toEqual([
      " ",
      " .b{color:red}.c ",
      "{gap:0}"
    ]);
    expect(compactCssPieces([".a > ", ", ", " > .b { gap: 0; }"])).toEqual([".a>", ",", ">.b{gap:0}"]);
    // The `;` ends the declaration before the substitution, which may hold another one.
    expect(compactCssPieces([".a { color: red; ", " }"])).toEqual([".a{color:red;", "}"]);
  });

  it("never strips a comment that runs across a substitution, nor the spacing inside it", () => {
    const code = "const css = (x: string) => `\n  .a { color: red; } /* starts ${x} ends */\n`;";
    expect(run(code)).toBe("const css = (x: string) => ` .a{color:red}/* starts ${x} ends */ `;");
  });

  it("leaves markup, script and plain text literals exactly as written", () => {
    const markup = "const m = `\n  <style>\n    /* c */\n    .a { color: red; }\n  </style>\n  <div>x</div>\n`;";
    const script = "const s = `\n  function f() {\n    /* c */\n    return { a: 1; };\n  }\n`;";
    const python = 'const p = `\ndef handler(request):\n    /* c */\n    return {"ok": True}\n`;';
    const text = "const t = `Line one\n    Line two`;";
    for (const code of [markup, script, python, text]) expect(run(code)).toBe(code);
  });

  it("leaves a sentence that names a call in braces as written", () => {
    expect(run(AGENT_NOTE)).toBe(AGENT_NOTE);
    expect(
      readsAsCss([
        "",
        " one step on the PDF layout's own undo history: the person undoes it in the PDF designer; end_session { undo: true } takes it back while it is the latest there."
      ])
    ).toBe(false);
  });

  it("classifies by braces, declarations and what each `;` ends", () => {
    expect(readsAsCss([".a { color: red; }"])).toBe(true);
    expect(readsAsCss(["color: red;"])).toBe(false);
    expect(readsAsCss(["{ a }"])).toBe(false);
    expect(readsAsCss([":host { --db-x: 1px; }"])).toBe(true);
    expect(readsAsCss(["@layer base; .a { color: red; }"])).toBe(true);
    expect(readsAsCss([":host { display: block; ", " color: red; }"])).toBe(true);
    expect(readsAsCss(["@page { ", "margin: ", "; ", " }"])).toBe(true);
    expect(readsAsCss(['.a { content: "x; y"; background: url(data:a;b); }'])).toBe(true);
    // A clause before a `;` that is no declaration, and a quote that never closes, are prose.
    expect(readsAsCss(["Say it once; then { a: b; } again"])).toBe(false);
    expect(readsAsCss(["Say it once; then { a: b; }"])).toBe(false);
    expect(readsAsCss([".a { color: red; } it's { b: c; }"])).toBe(false);
    // A sentence that goes on after the braces it names is prose; a substitution or a comment after
    // the last rule is not.
    expect(readsAsCss(["Call end_session { undo: true; } to take it back."])).toBe(false);
    expect(readsAsCss([".a { color: red; }\n", "\n/* the end */\n"])).toBe(true);
  });

  it("returns nothing for a module with no CSS literal, and maps what it changes", () => {
    expect(stripCssLiterals("export const a = 1;", "/x.ts")).toBeUndefined();
    const result = stripCssLiterals("const s = `\n  /* c */\n  .a { color: red; }\n`;", "/x.ts");
    expect(result?.literals).toBe(1);
    expect(result?.saved).toBeGreaterThan(0);
    expect(result?.map.mappings.length).toBeGreaterThan(0);
  });

  it("keeps a selector list's meaning when its separators go", () => {
    expect(compactCss(".a,\n    .b {\n      color: red;\n    }")).toBe(".a,.b{color:red}");
  });

  it("drops the space around { } ; , > and after a declaration's colon, and the ; before }", () => {
    expect(compactCss(".a > .b , .c {\n  color : red ;\n  gap: 1px ;\n}\n.d { margin: 0; }")).toBe(
      ".a>.b,.c{color :red;gap:1px}.d{margin:0}"
    );
  });

  it("keeps the spaces that carry meaning: descendants, value lists, calc() operators", () => {
    expect(compactCss(".a .b :focus { border: 1px solid red; }")).toBe(".a .b :focus{border:1px solid red}");
    expect(compactCss(".a:not(.b) .c { width: calc(100% - 2 * var(--g, 4px)); }")).toBe(
      ".a:not(.b) .c{width:calc(100% - 2 * var(--g,4px))}"
    );
    expect(compactCss(".a { margin: calc(1px + -2px) auto !important; }")).toBe(
      ".a{margin:calc(1px + -2px) auto !important}"
    );
    expect(compactCss(".a ~ .b + .c { gap: 0; }")).toBe(".a ~ .b + .c{gap:0}");
  });

  it("keeps the space before a media query's parenthesis and around its `and`", () => {
    expect(compactCss("@media (min-width: 600px) and (hover: hover) {\n  .a { gap: 0; }\n}")).toBe(
      "@media (min-width:600px) and (hover:hover){.a{gap:0}}"
    );
    expect(compactCss("@container panel (width > 30em) { .a { gap: 0; } }")).toBe(
      "@container panel (width>30em){.a{gap:0}}"
    );
  });

  it("leaves quoted strings and url() exactly as written", () => {
    expect(compactCss('.a::before { content: " ; { } , > : "; font-family: "Segoe UI", sans-serif; }')).toBe(
      '.a::before{content:" ; { } , > : ";font-family:"Segoe UI",sans-serif}'
    );
    expect(compactCss(".a { background: url(a , b.png) , url( 'c ; d.png' ); }")).toBe(
      ".a{background:url(a , b.png),url( 'c ; d.png' )}"
    );
    expect(compactCss('[data-x="a , b"] > .b { gap: 0; }')).toBe('[data-x="a , b"]>.b{gap:0}');
  });

  it("follows a string or url() that runs across a substitution", () => {
    expect(compactCssPieces(['.wrap[data-open="', '"] > .a { content: "', ' , x"; }'])).toEqual([
      '.wrap[data-open="',
      '"]>.a{content:"',
      ' , x"}'
    ]);
    expect(compactCssPieces([".a { background: url(", " , x) ; }"])).toEqual([".a{background:url(", " , x)}"]);
  });

  it("keeps a literal holding a backslash to comments and line breaks", () => {
    expect(compactCss(".a\\\\:b {\n  color: red;\n}")).toBe(".a\\\\:b {\ncolor: red;\n}");
  });
});
