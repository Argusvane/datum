// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { kernelRegexRisky } from "../../form-engine/core/expressions/compile.js";
import { definitionOf, runtimeOf, settled, unmountAll, wrapper } from "../live-chrome-harness.js";
import { mountDatum } from "../live-datum-kit.js";

/*
 * A field `pattern` the runtime reads as runaway (catastrophic backtracking) is not written to
 * the input's native `pattern` attribute: the browser runs that attribute against the value on
 * every change, `novalidate` or not, and could hang the page. A safe pattern is still written,
 * as a hint for the browser that Datum's own check owns.
 */

afterEach(unmountAll);

async function patternAttributeOf(pattern: string, value: string): Promise<string | null> {
  const definition = definitionOf([{ id: "name", type: "text", configuration: { label: "Name", pattern } }]);
  const runtime = runtimeOf(definition);
  runtime.setValue("name", value);
  const m = await mountDatum(definition, { runtime });
  await settled(m.form);
  return (wrapper(m.root, "name").querySelector("input") as HTMLInputElement).getAttribute("pattern");
}

describe("a field pattern on Datum's text box", () => {
  it("leaves out a pattern the runtime reads as runaway", async () => {
    const risky = "(a+)+b";
    expect(kernelRegexRisky(risky)).toBe(true);
    expect(await patternAttributeOf(risky, "a".repeat(26) + "!")).toBeNull();
  });

  it("writes a safe pattern", async () => {
    const safe = "[A-Z]{2}[0-9]{4}";
    expect(kernelRegexRisky(safe)).toBe(false);
    expect(await patternAttributeOf(safe, "AB1234")).toBe(safe);
  });
});
