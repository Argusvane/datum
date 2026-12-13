import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { contactRequestController, contactRequestRoot } from "../fixtures/agent-builder.js";

/**
 * A rename follows the old id into an open draft's rules, and a removal with its references
 * clears them from one, as it does in the tree. That rewrite is a part of the step: Undo puts the
 * draft's rules back as they were and Redo rewrites them again, so a draft never keeps reading an
 * id the form no longer has, nor loses a rule for good.
 */
describe("an open draft's rules through the Undo and Redo of the step that rewrote them", () => {
  it("follow a rename back and forth", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(full_name))" });
    ctrl.renameId("full_name", "name");
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(name))" });
    ctrl.undo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(full_name))" });
    ctrl.redo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(name))" });
    expect(ctrl.commitDraft("email")).toBe(true);
  });

  it("come back when a removal's references are undone, and go again on Redo", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(full_name))", requiredWhen: "true" });
    ctrl.remove("full_name", { removeReferences: true });
    expect(ctrl.draftRules("email")).toEqual({ requiredWhen: "true" });
    ctrl.undo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(full_name))", requiredWhen: "true" });
    ctrl.redo();
    expect(ctrl.draftRules("email")).toEqual({ requiredWhen: "true" });
  });

  it("keep what the author typed after the step, the renamed reads followed back", () => {
    const ctrl = contactRequestController();
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(full_name))" });
    ctrl.renameId("full_name", "name");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(name))", requiredWhen: "true" });
    ctrl.undo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(full_name))", requiredWhen: "true" });
  });

  it("follow a row key a data key moved, back and forth", () => {
    const def = (type: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition =>
      ({ type, version: "1.0.0", capabilities: [], ...extra }) as unknown as ComponentDefinition;
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          {
            id: "orders",
            type: "group",
            configuration: {},
            collection: { collectionPath: "orders" },
            children: {
              content: [
                { id: "ref", type: "text", configuration: { dataKey: "sku" } },
                { id: "qty", type: "text", configuration: {} }
              ]
            }
          }
        ]
      }
    };
    const ctrl = new BuilderController({
      initialRoot: root,
      componentTypes: [{ type: "text", label: "Text" }],
      componentDefinitions: [
        def("form", { children: { slots: [{ id: "content", multiple: true }] } }),
        def("group", { children: { slots: [{ id: "content", multiple: true }] } }),
        def("text")
      ]
    });
    ctrl.select("qty");
    ctrl.setDraftRules("qty", { visibleWhen: 'row.sku == "x"' });
    ctrl.setProperty("ref", "dataKey", "code");
    expect(ctrl.draftRules("qty")).toEqual({ visibleWhen: 'row.code == "x"' });
    ctrl.undo();
    expect(ctrl.draftRules("qty")).toEqual({ visibleWhen: 'row.sku == "x"' });
    ctrl.redo();
    expect(ctrl.draftRules("qty")).toEqual({ visibleWhen: 'row.code == "x"' });
  });

  it("keep the author's own edit of a rule the tree holds too when a rename is undone", () => {
    const root = contactRequestRoot();
    root.children!.content!.find((node) => node.id === "email")!.rules = { visibleWhen: "not(empty(full_name))" };
    const ctrl = contactRequestController({ root });
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(full_name)) and true" });
    ctrl.renameId("full_name", "name");
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(name)) and true" });
    ctrl.undo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(full_name)) and true" });
    ctrl.redo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(name)) and true" });
  });

  it("keep the author's own edit of a rule the tree holds too when a removal is undone", () => {
    const root = contactRequestRoot();
    root.children!.content!.find((node) => node.id === "email")!.rules = { visibleWhen: "not(empty(full_name))" };
    const ctrl = contactRequestController({ root });
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(full_name)) and true", requiredWhen: "true" });
    ctrl.remove("full_name", { removeReferences: true });
    ctrl.undo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(full_name)) and true", requiredWhen: "true" });
  });

  it("follow a rename back into a draft opened after it, keeping the rest of what was typed", () => {
    const ctrl = contactRequestController();
    ctrl.renameId("full_name", "name");
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "not(empty(name))" });
    ctrl.undo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(full_name))" });
    ctrl.redo();
    expect(ctrl.draftRules("email")).toEqual({ visibleWhen: "not(empty(name))" });
    ctrl.undo();
    expect(ctrl.commitDraft("email")).toBe(true);
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "email")!.rules).toEqual({
      visibleWhen: "not(empty(full_name))"
    });
  });
});
