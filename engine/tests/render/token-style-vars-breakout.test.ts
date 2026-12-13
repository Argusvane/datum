import { describe, expect, it } from "vitest";

import { parseCssRules } from "../../form-engine/render/core/css-rules.js";
import { buildThemeStyleVars, responsiveTokensCss } from "../../form-engine/render/core/token-style-vars.js";

/*
 * A theme token's value, name or media query cannot leave its declaration: one that would close
 * the declaration, the rule or the style element, open a comment or a string it does not close,
 * or name a script URL or an @import, is dropped from the theme vars and the responsive CSS.
 */

const BREAKOUTS = [
  "red; } body { display:none",
  "red}",
  "red</style><script>alert(1)</script>",
  "red<!--",
  '"unterminated',
  "'a\nb'",
  "calc(1px",
  "a)",
  "[x",
  "red /* x",
  "red */",
  "red\\",
  "url(javascript:alert(1))",
  "url( 'JAVASCRIPT:alert(1)')",
  "url(data:text/html,x)",
  "@import 'x'",
  "red;"
];

describe("theme token values that would leave their declaration", () => {
  it.each(BREAKOUTS)("drops %j from the theme vars and the responsive css", (value) => {
    expect(buildThemeStyleVars({ tokens: { x: value } })).toEqual({});
    expect(responsiveTokensCss({ responsiveTokens: [{ media: "(min-width: 1px)", tokens: { x: value } }] })).toBe("");
    expect(responsiveTokensCss({ responsiveTokens: [{ media: value, tokens: { x: "red" } }] })).toBe("");
  });

  it("drops a name that is not a custom-property identifier", () => {
    expect(buildThemeStyleVars({ tokens: { "x: red; } body {": "red", "--a b": "red", __proto__x: "red" } })).toEqual({
      "--__proto__x": "red"
    });
  });

  it("keeps what passes as one declaration inside one rule", () => {
    for (const value of ["u\\72l(javascript:alert(1))", "\\7d red", "red !important", 'var(--a, "x")']) {
      const css = responsiveTokensCss({ responsiveTokens: [{ media: "(min-width: 1px)", tokens: { x: value } }] });
      expect(parseCssRules(css), value).toHaveLength(1);
    }
  });
});
