import { describe, expect, it } from "vitest";

import { ComponentTree } from "../form-engine/core/tree/component-tree.js";
import { agentBuilder, contactRequestController, contactRequestRoot } from "./fixtures/agent-builder.js";

/**
 * A property path steps into a list only by an index written as one, not far past the list's
 * end. A write to `options.length` cut the list short and its Undo put back only the
 * length (a list of nulls), and a write far past the end made a list of holes that took seconds
 * to compare; both are refused before anything is written.
 */
const options = (ctrl: ReturnType<typeof contactRequestController>): unknown => ctrl.getProperty("topic", "options");

describe("a write whose path steps into a list", () => {
  it("is refused for a segment that is not an index, and nothing is written", () => {
    const ctrl = contactRequestController();
    const before = structuredClone(options(ctrl));
    expect(() => ctrl.setProperty("topic", "options.length", 1)).toThrow(/not an index/);
    expect(() => ctrl.setProperty("topic", "options.01.label", "x")).toThrow(/not an index/);
    expect(() => ctrl.setPropertyUnrecorded("topic", "options.length", 1)).toThrow(/not an index/);
    expect(() => ctrl.setProperties([{ componentId: "topic", propertyPath: "options.length", value: 1 }])).toThrow(
      /not an index/
    );
    expect(options(ctrl)).toEqual(before);
    expect(ctrl.canUndo()).toBe(false);
  });

  it("is refused for the agent's set_properties, the list left whole", async () => {
    const builder = agentBuilder();
    const before = structuredClone(options(builder.controller));
    const result = await builder.execute("set_properties", {
      edits: [{ componentId: "topic", propertyPath: "options.length", value: 1 }]
    });
    expect(result.ok).toBe(false);
    expect(options(builder.controller)).toEqual(before);
  });

  it("is refused past the end of the list, at once", () => {
    const ctrl = contactRequestController();
    const started = Date.now();
    expect(() => ctrl.setProperty("topic", "options.20000000", { value: "x", label: "X" })).toThrow(/past the end/);
    expect(Date.now() - started).toBeLessThan(1000);
    expect((options(ctrl) as unknown[]).length).toBe(3);
  });

  it("still writes an entry, and appends one just past the end that Undo takes away", () => {
    const ctrl = contactRequestController();
    ctrl.setProperty("topic", "options.1.label", "Help");
    ctrl.setProperty("topic", "options.3", { value: "press", label: "Press" });
    expect((options(ctrl) as Array<{ label: string }>).map((option) => option.label)).toEqual([
      "Sales",
      "Help",
      "Other",
      "Press"
    ]);
    ctrl.undo();
    ctrl.undo();
    expect(options(ctrl)).toEqual(options(contactRequestController()));
  });

  it("is refused by the tree itself", () => {
    const tree = new ComponentTree(contactRequestRoot());
    expect(() => tree.setConfigurationValue("topic", "options.length", 1)).toThrow(/not an index/);
    expect(() => tree.setConfigurationValue("topic", "options.5000", {})).toThrow(/past the end/);
    expect((tree.getConfigurationValue("topic", "options") as unknown[]).length).toBe(3);
  });
});
