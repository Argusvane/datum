// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { definitionOf, runtimeOf, settled, unmountAll } from "./live-chrome-harness.js";
import { mountDatum } from "./live-datum-kit.js";

/*
 * A password answer is masked on Check answers, print and the PDF, and the live form never shows
 * it back in clear either: Datum's text box draws it as `type="password"`, interactive or
 * read-only.
 */

afterEach(unmountAll);

// Datum has no adapter of its own for `password`: a definition maps it to its text box through `kinds`.
const definition = definitionOf([{ id: "pw", type: "password", configuration: { label: "Password" } }], {
  kinds: { password: "text" }
});

describe("a password drawn live", () => {
  for (const mode of ["interactive", "readonly"] as const) {
    it(`draws a password box, ${mode}`, async () => {
      const runtime = runtimeOf(definition);
      runtime.setValue("pw", "hunter2");
      const m = await mountDatum(definition, { runtime, mode });
      await settled(m.form);
      const box = Array.from(m.root.querySelectorAll("input")).find((input) => input.value === "hunter2");
      expect(box).toBeDefined();
      expect(box!.type).toBe("password");
    });
  }

  it("still draws a text field as text", async () => {
    const definition = definitionOf([{ id: "name", type: "text", configuration: { label: "Name" } }]);
    const runtime = runtimeOf(definition);
    runtime.setValue("name", "Ada");
    const m = await mountDatum(definition, { runtime });
    await settled(m.form);
    expect(m.root.querySelector("input")?.type).toBe("text");
  });
});
