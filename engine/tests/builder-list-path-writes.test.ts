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

  it("reads a list's entries by index and nothing else of it", () => {
    const ctrl = contactRequestController();
    expect(ctrl.getProperty("topic", "options.1.label")).toBe("Support");
    expect(ctrl.getProperty("topic", "options.length")).toBeUndefined();
    expect(ctrl.getProperty("topic", "options.01.label")).toBeUndefined();
    expect(ctrl.getProperty("topic", "label.constructor")).toBeUndefined();
  });

  it("is refused by the tree itself", () => {
    const tree = new ComponentTree(contactRequestRoot());
    expect(() => tree.setConfigurationValue("topic", "options.length", 1)).toThrow(/not an index/);
    expect(() => tree.setConfigurationValue("topic", "options.5000", {})).toThrow(/past the end/);
    expect((tree.getConfigurationValue("topic", "options") as unknown[]).length).toBe(3);
  });
});

/**
 * A path whose list is not there yet makes the list: `items.0.label` on a component with no
 * `items` writes `items: [{ label }]`, in the tree and in an open draft alike, so the draft
 * holds what the tree does and its Save writes the list back, not an object keyed "0".
 */
describe("a write whose path steps into a list that is not there", () => {
  const items = (ctrl: ReturnType<typeof contactRequestController>): unknown => ctrl.getProperty("email", "items");

  it("makes the list in the tree", () => {
    const ctrl = contactRequestController();
    ctrl.setProperty("email", "items.0.label", "x");
    expect(items(ctrl)).toEqual([{ label: "x" }]);
    ctrl.undo();
    expect(items(ctrl)).toBeUndefined();
  });

  for (const [name, write] of [
    [
      "setProperty",
      (ctrl: ReturnType<typeof contactRequestController>) => ctrl.setProperty("email", "items.0.label", "x")
    ],
    [
      "setProperties",
      (ctrl: ReturnType<typeof contactRequestController>) =>
        ctrl.setProperties([{ componentId: "email", propertyPath: "items.0.label", value: "x" }])
    ]
  ] as const) {
    it(`by ${name} leaves an open draft holding the same list, nothing pending once the draft's own edit is undone, and Save keeps the list`, () => {
      const ctrl = contactRequestController();
      ctrl.select("email");
      ctrl.setDraftProperty("email", "label", "Changed");
      write(ctrl);
      expect(ctrl.draftProperty("email", "items")).toEqual([{ label: "x" }]);
      ctrl.setDraftProperty("email", "label", "Email");
      expect(ctrl.hasPendingChanges("email")).toBe(false);
      ctrl.setDraftProperty("email", "label", "Changed");
      ctrl.commitDraft("email");
      expect(items(ctrl)).toEqual([{ label: "x" }]);
      expect(ctrl.getProperty("email", "label")).toBe("Changed");
    });
  }

  it("by the agent's set_properties, as the controller makes it", async () => {
    const builder = agentBuilder();
    const result = await builder.execute("set_properties", {
      edits: [{ componentId: "email", propertyPath: "items.0.label", value: "x" }]
    });
    expect(result.ok).toBe(true);
    expect(builder.controller.getProperty("email", "items")).toEqual([{ label: "x" }]);
  });

  it("is refused, nothing made, for a numeric segment that is not an index of the list it would make", () => {
    const ctrl = contactRequestController();
    expect(() => ctrl.setProperty("email", "items.01.label", "x")).toThrow(/not an index/);
    expect(items(ctrl)).toBeUndefined();
    const tree = new ComponentTree(contactRequestRoot());
    expect(() => tree.setConfigurationValue("email", "a.b.items.01", "x")).toThrow(/not an index/);
    expect(tree.getConfigurationValue("email", "a")).toBeUndefined();
  });

  it("by a draft makes the list on Save", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftProperty("email", "items.0.label", "x");
    expect(ctrl.draftProperty("email", "items")).toEqual([{ label: "x" }]);
    ctrl.commitDraft("email");
    expect(items(ctrl)).toEqual([{ label: "x" }]);
  });
});
