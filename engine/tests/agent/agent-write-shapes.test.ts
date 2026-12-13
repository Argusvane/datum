import { describe, expect, it, vi } from "vitest";

import { agentBuilder, okOf, refusalOf } from "../fixtures/agent-builder.js";

/**
 * Two shapes the builder's writes let through to the controller, which then threw and the call
 * answered `internal`: a path that steps into a list by something that is not an index
 * (`options.length`, `options.01`), and a value nested past the 320 levels the builder opens, which
 * the controller refuses at the write (an `add_components` dry run said it would be fine, and past
 * a few thousand levels the copy of the value overflowed the stack). Both are refused before
 * anything is written, the first as `bad-input` at the path, the second as `structure-limit`.
 */

function nested(levels: number): unknown {
  let value: unknown = "deep";
  for (let level = 0; level < levels; level += 1) {
    value = { inner: value };
  }
  return value;
}

describe("a path into a list by something that is not an index", () => {
  it.each(["options.length", "options.x", "options.01", "options.-1", "options.0.value.length"])(
    "%s is bad-input at the path",
    async (propertyPath) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const builder = agentBuilder();
      const before = JSON.stringify(builder.controller.snapshot());
      const refused = refusalOf(
        await builder.execute("set_properties", { edits: [{ componentId: "topic", propertyPath, value: 0 }] })
      );
      expect(refused.code, JSON.stringify(refused)).toBe("bad-input");
      expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
    }
  );

  it("writes an index one past the end, as before", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "topic", propertyPath: "options.3", value: { value: "billing", label: "Billing" } }]
      })
    );
  });
});

describe("a value nested past the levels the builder opens", () => {
  it.each([400, 5000])("%i levels is structure-limit and nothing is written", async (levels) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const edits = [{ componentId: "email", propertyPath: "meta", value: nested(levels) }];
    const refused = refusalOf(await builder.execute("set_properties", { edits }));
    expect(refused).toMatchObject({ code: "structure-limit", details: { limit: { name: "levels", max: 320 } } });
    expect(refused.message).toMatch(/^The form nests more than 320 levels deep/);
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
  });

  it("writes a value nested well inside the cap", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "email", propertyPath: "meta", value: nested(100) }]
      })
    );
  });
});

describe("add_components with a setting nested past the levels the builder opens", () => {
  it.each([
    [400, true],
    [400, false],
    [5000, true],
    [5000, false]
  ])("%i levels (dryRun %s) is structure-limit and nothing is written", async (levels, dryRun) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const refused = refusalOf(
      await builder.execute("add_components", {
        dryRun,
        components: [{ type: "text", id: "deep", label: "Deep", configuration: { meta: nested(levels) } }]
      })
    );
    expect(refused).toMatchObject({ code: "structure-limit", details: { limit: { name: "levels", max: 320 } } });
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
  });
});
