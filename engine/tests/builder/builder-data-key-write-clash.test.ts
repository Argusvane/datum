import { describe, expect, it } from "vitest";

import { findDataKeyProblems } from "../../form-engine/core/tree/data-scope.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { agentBuilder, contactRequestController, contactRequestRoot, refusalOf } from "../fixtures/agent-builder.js";

/**
 * `setProperty` and `setProperties` refuse a `dataKey` or `scopeData` write that would put two
 * components' answers in one place, as a rename, an add and an inspector Save already do. The
 * tree, the history and the open draft stay as they were.
 */
const clashes = (root: ComponentNode): string[] =>
  findDataKeyProblems(root)
    .filter((problem) => problem.code !== "invalid-key")
    .map((problem) => problem.code);

/** contact-request with a scoped container `home` holding `city`, and a top-level `town` stored as `city`. */
function homeRoot(): ComponentNode {
  const root = contactRequestRoot();
  root.children!.content!.splice(
    0,
    0,
    {
      id: "home",
      type: "container",
      configuration: { scopeData: true },
      children: { content: [{ id: "city", type: "text", configuration: { label: "City" } }] }
    },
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

  it("is refused by setProperties for a children map, recorded, and nothing is written", () => {
    const ctrl = contactRequestController();
    const before = structuredClone(ctrl.snapshot());
    const children = structuredClone(
      ctrl.snapshot().children!.content!.find((node) => node.id === "details")!.children!
    );
    children.content!.find((node) => node.id === "message")!.configuration = { label: "Message", dataKey: "full_name" };
    expect(() =>
      ctrl.setProperties([{ componentId: "details", target: "children", propertyPath: "children", value: children }])
    ).toThrow(/one place/);
    expect(ctrl.snapshot()).toEqual(before);
    expect(ctrl.canUndo()).toBe(false);
    // Unrecorded, it follows a step made elsewhere, and is not this write's to refuse.
    ctrl.setProperties([{ componentId: "details", target: "children", propertyPath: "children", value: children }], {
      unrecorded: true
    });
    expect(clashes(ctrl.snapshot())).toEqual(["duplicate-path"]);
  });

  it("is a data-path-conflict for the agent's set_properties, and the controller's own refusal reads as one", async () => {
    const builder = agentBuilder();
    const edits = [{ componentId: "email", propertyPath: "dataKey", value: "full_name" }];
    const refused = refusalOf(await builder.execute("set_properties", { edits }));
    expect(refused.code).toBe("data-path-conflict");
    expect((refused.details as { problems: Array<{ componentIds: string[] }> }).problems[0]?.componentIds).toEqual([
      "full_name",
      "email"
    ]);
    expect(clashes(builder.controller.snapshot())).toEqual([]);
    // The tool checks the write on a copy of its own before it reaches the controller, so the
    // controller is asked directly: it refuses too, in the words the tool maps to the same code.
    expect(() => builder.controller.setProperties(edits)).toThrow(/would store their answers in one place/);
    expect(builder.controller.canUndo()).toBe(false);
  });
});

describe("an inspector Save of a container's scopeData that moves an answer onto another's", () => {
  it("is refused, the problem under the switch, and nothing is written", () => {
    const ctrl = contactRequestController({ root: homeRoot() });
    const before = structuredClone(ctrl.snapshot());
    ctrl.select("home");
    ctrl.setDraftProperty("home", "scopeData", false);
    expect(ctrl.dataKeyError).toMatch(/one place/);
    expect(ctrl.problemsOf("home")).toEqual([{ target: "scopeData", message: expect.stringMatching(/one place/) }]);
    expect(ctrl.commitDraft("home")).toBe(false);
    expect(ctrl.snapshot()).toEqual(before);
    expect(ctrl.canUndo()).toBe(false);
    expect(ctrl.draftProperty("home", "scopeData")).toBe(false);
  });

  it("is refused the same way with a new id in the same Save", () => {
    const ctrl = contactRequestController({ root: homeRoot() });
    const before = structuredClone(ctrl.snapshot());
    ctrl.select("home");
    ctrl.setDraftProperty("home", "scopeData", false);
    ctrl.setDraftId("home", "house");
    expect(ctrl.commitDraft("home")).toBe(false);
    expect(ctrl.snapshot()).toEqual(before);
  });

  it("is saved once nothing else stores at the place it moves to", () => {
    const root = homeRoot();
    root.children!.content!.splice(1, 1);
    const ctrl = contactRequestController({ root });
    ctrl.select("home");
    ctrl.setDraftProperty("home", "scopeData", false);
    expect(ctrl.dataKeyError).toBeUndefined();
    expect(ctrl.problemsOf("home")).toEqual([]);
    expect(ctrl.commitDraft("home")).toBe(true);
    expect(ctrl.getProperty("home", "scopeData")).toBe(false);
  });
});
