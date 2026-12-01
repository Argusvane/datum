import { describe, expect, it } from "vitest";

import { findDataKeyProblems } from "../form-engine/core/tree/data-scope.js";
import type { ComponentNode } from "../form-engine/core/schema/types.js";
import { agentBuilder, contactRequestController, contactRequestRoot } from "./fixtures/agent-builder.js";

/**
 * `setProperty` and `setProperties` refuse a `dataKey` or `scopeData` write that would put two
 * components' answers in one place, as a rename, an add and an inspector Save already do. The
 * tree, the history and the open draft stay as they were.
 */
const clashes = (root: ComponentNode): string[] => findDataKeyProblems(root).filter((problem) => problem.code !== "invalid-key").map((problem) => problem.code);

/** contact-request with a scoped container `home` holding `city`, and a top-level `town` stored as `city`. */
function homeRoot(): ComponentNode {
  const root = contactRequestRoot();
  root.children!.content!.splice(0, 0,
    { id: "home", type: "container", configuration: { scopeData: true }, children: { content: [{ id: "city", type: "text", configuration: { label: "City" } }] } },
    { id: "town", type: "text", configuration: { label: "Town", dataKey: "city" } }
  );
  return root;
}

describe("a direct write that moves an answer onto another's", () => {
  it("is refused by setProperty for a dataKey, and nothing is written", () => {
    const ctrl = contactRequestController();
    const before = structuredClone(ctrl.snapshot());
    expect(() => ctrl.setProperty("email", "dataKey", "full_name")).toThrow(/one place/);
    expect(ctrl.snapshot()).toEqual(before);
    expect(ctrl.canUndo()).toBe(false);
    expect(clashes(ctrl.snapshot())).toEqual([]);
  });

  it("is refused by setProperty for a container's scopeData", () => {
    const ctrl = contactRequestController({ root: homeRoot() });
    expect(clashes(ctrl.snapshot())).toEqual([]);
    expect(() => ctrl.setProperty("home", "scopeData", false)).toThrow(/one place/);
    expect(ctrl.getProperty("home", "scopeData")).toBe(true);
    expect(clashes(ctrl.snapshot())).toEqual([]);
  });

  it("is refused by setProperties, with no half of the batch written", () => {
    const ctrl = contactRequestController();
    const before = structuredClone(ctrl.snapshot());
    expect(() =>
      ctrl.setProperties([
        { componentId: "email", propertyPath: "label", value: "Your email" },
        { componentId: "email", propertyPath: "dataKey", value: "full_name" }
      ])
    ).toThrow(/one place/);
    expect(ctrl.snapshot()).toEqual(before);
    expect(ctrl.canUndo()).toBe(false);
  });

  it("still writes a key that clashes with nothing, and a batch that swaps two keys", () => {
    const ctrl = contactRequestController();
    ctrl.setProperty("email", "dataKey", "email_address");
    ctrl.setProperties([
      { componentId: "full_name", propertyPath: "dataKey", value: "email" },
      { componentId: "email", propertyPath: "dataKey", value: "full_name" }
    ]);
    expect(clashes(ctrl.snapshot())).toEqual([]);
    expect(ctrl.getProperty("email", "dataKey")).toBe("full_name");
  });

  it("is a data-path-conflict for the agent's set_properties", async () => {
    const builder = agentBuilder();
    const result = await builder.execute("set_properties", { edits: [{ componentId: "email", propertyPath: "dataKey", value: "full_name" }] });
    expect(result.ok).toBe(false);
    expect(clashes(builder.controller.snapshot())).toEqual([]);
  });
});
