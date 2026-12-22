import { describe, expect, it } from "vitest";

import { PROPERTIES_STYLES } from "../../form-engine/builder/web-component/builder-shared.js";
import { printStyles } from "../../form-engine/builder/print/print-styles.js";

/** The declarations every rule for `selector` inside a forced-colors block of `css` gives it, whitespace folded. */
function forcedColorRules(css: string, selector: string): string[] {
  const flat = css.replace(/\s+/g, " ");
  const rules: string[] = [];
  for (let at = flat.indexOf("@media (forced-colors: active)"); at >= 0;) {
    const open = flat.indexOf("{", at);
    // The block ends at the brace that closes it: count the rules' own braces on the way.
    let depth = 0;
    let end = open;
    for (; end < flat.length; end += 1) {
      if (flat[end] === "{") depth += 1;
      if (flat[end] === "}" && --depth === 0) break;
    }
    const block = flat.slice(open + 1, end);
    for (const match of block.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (match[1]!.trim() === selector) {
        rules.push(match[2]!.trim());
      }
    }
    at = flat.indexOf("@media (forced-colors: active)", end);
  }
  return rules;
}

describe('the "?" beside a setting\'s name', () => {
  it("keeps an edge in forced colours on the inspector and on the Print card alike", () => {
    // With no background of its own in forced colours, the chip is only seen by its border.
    const edge = "border: var(--db-border-w) solid ButtonText;";
    expect(forcedColorRules(PROPERTIES_STYLES, ".property-help-toggle")).toContain(edge);
    expect(forcedColorRules(printStyles(), ".property-help-toggle")).toContain(edge);
  });
});
