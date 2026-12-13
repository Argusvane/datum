import { describe, expect, it } from "vitest";

import { ComponentTree } from "../../form-engine/core/tree/component-tree.js";
import { agentBuilder, contactRequestController, contactRequestRoot } from "../fixtures/agent-builder.js";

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

/**
 * Clearing a draft's value whose path steps into a list (`options.0.hint`) removes it, so a value
 * set and cleared again leaves nothing to save. The list keeps every entry at its index: an
 * entry left empty stays an entry, unless it is the last one and the form holds no entry there
 * (the draft made it), and a list the draft made goes once its last entry has.
 */
describe("a draft's value cleared under a list entry", () => {
  type Ctrl = ReturnType<typeof contactRequestController>;
  const draftOf = (ctrl: Ctrl, id: string, path: string): unknown => ctrl.draftProperty(id, path);

  for (const [name, clear] of [
    ["an empty text", ""],
    ["undefined", undefined]
  ] as const) {
    it(`by ${name} goes, the entry as the form holds it and nothing left to save`, () => {
      const ctrl = contactRequestController();
      ctrl.select("topic");
      ctrl.setDraftProperty("topic", "options.0.hint", "x");
      expect(ctrl.hasPendingChanges("topic")).toBe(true);
      ctrl.setDraftProperty("topic", "options.0.hint", clear);
      expect(draftOf(ctrl, "topic", "options")).toEqual(options(contactRequestController()));
      expect(ctrl.hasPendingChanges("topic")).toBe(false);
    });
  }

  it("leaves the entry's other members", () => {
    const ctrl = contactRequestController();
    ctrl.select("topic");
    ctrl.setDraftProperty("topic", "options.1.hint", "x");
    ctrl.setDraftProperty("topic", "options.1.note", "y");
    ctrl.setDraftProperty("topic", "options.1.hint", "");
    expect(draftOf(ctrl, "topic", "options.1")).toEqual({ value: "support", label: "Support", note: "y" });
    expect(ctrl.hasPendingChanges("topic")).toBe(true);
  });

  it("takes off an entry the draft made at the end of the list, and a list the draft made", () => {
    const ctrl = contactRequestController();
    ctrl.select("topic");
    ctrl.setDraftProperty("topic", "options.3.hint", "x");
    expect((draftOf(ctrl, "topic", "options") as unknown[]).length).toBe(4);
    ctrl.setDraftProperty("topic", "options.3.hint", undefined);
    expect(draftOf(ctrl, "topic", "options")).toEqual(options(contactRequestController()));
    expect(ctrl.hasPendingChanges("topic")).toBe(false);

    ctrl.select("email");
    ctrl.setDraftProperty("email", "items.0.label", "x");
    ctrl.setDraftProperty("email", "items.0.label", "");
    expect(draftOf(ctrl, "email", "items")).toBeUndefined();
    expect(ctrl.hasPendingChanges("email")).toBe(false);
  });

  it("leaves an entry the draft made that is not the last in its place, with no hole", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftProperty("email", "items.0.label", "x");
    ctrl.setDraftProperty("email", "items.1.label", "y");
    ctrl.setDraftProperty("email", "items.0.label", "");
    const items = draftOf(ctrl, "email", "items") as unknown[];
    expect(items).toEqual([{}, { label: "y" }]);
    expect(Object.keys(items)).toEqual(["0", "1"]);
    expect(0 in items).toBe(true);
    expect(JSON.stringify(items)).not.toContain("null");
    // The last one cleared takes the empty one before it along, and then the list.
    ctrl.setDraftProperty("email", "items.1.label", "");
    expect(draftOf(ctrl, "email", "items")).toBeUndefined();
    expect(ctrl.hasPendingChanges("email")).toBe(false);
  });

  it("keeps an entry the form holds even when it is the last one and left empty", () => {
    const ctrl = contactRequestController();
    ctrl.setProperty("email", "items", [{}]);
    ctrl.select("email");
    ctrl.setDraftProperty("email", "items.0.label", "x");
    ctrl.setDraftProperty("email", "items.0.label", "");
    expect(draftOf(ctrl, "email", "items")).toEqual([{}]);
    expect(ctrl.hasPendingChanges("email")).toBe(false);
  });

  it("saves nothing after a set and a clear", () => {
    const ctrl = contactRequestController();
    ctrl.select("topic");
    ctrl.setDraftProperty("topic", "options.0.hint", "x");
    ctrl.setDraftProperty("topic", "options.0.hint", "");
    ctrl.setDraftProperty("topic", "options.3.hint", "x");
    ctrl.setDraftProperty("topic", "options.3.hint", "");
    ctrl.commitDraft("topic");
    expect(ctrl.canUndo()).toBe(false);
    expect(options(ctrl)).toEqual(options(contactRequestController()));
  });

  it("still takes the objects a clear empties along a path through objects", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftProperty("email", "extra.inner.note", "x");
    expect(draftOf(ctrl, "email", "extra")).toEqual({ inner: { note: "x" } });
    ctrl.setDraftProperty("email", "extra.inner.note", "");
    expect(draftOf(ctrl, "email", "extra")).toBeUndefined();
    expect(ctrl.hasPendingChanges("email")).toBe(false);
  });

  it("removes nothing for a path that ends at a list entry, so the list keeps every entry", () => {
    const ctrl = contactRequestController();
    ctrl.select("topic");
    ctrl.setDraftProperty("topic", "options.3", { value: "press", label: "Press" });
    ctrl.setDraftProperty("topic", "options.3", undefined);
    expect((draftOf(ctrl, "topic", "options") as unknown[]).length).toBe(4);
  });
});
