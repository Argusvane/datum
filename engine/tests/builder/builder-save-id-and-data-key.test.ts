import { describe, expect, it } from "vitest";

import { findDataKeyProblems } from "../../form-engine/core/tree/data-scope.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { contactRequestController, contactRequestRoot } from "../fixtures/agent-builder.js";

/**
 * An inspector Save writes a new id and a new data key together, so where the answer lands is
 * checked with both: the id against the edited key, the key against the edited id. Checked
 * apart, each passed against the other's committed value, and a Save could put two answers in
 * one place.
 */
function root(): ComponentNode {
  const form = contactRequestRoot();
  form.children!.content = [
    { id: "contact", type: "text", configuration: { label: "Contact", dataKey: "email" } },
    { id: "other", type: "text", configuration: { label: "Other", dataKey: "other_key" } }
  ];
  return form;
}

const clashes = (form: ComponentNode): string[] =>
  findDataKeyProblems(form)
    .filter((problem) => problem.code !== "invalid-key")
    .map((problem) => problem.path);

describe("an inspector Save of a new id and a new data key", () => {
  it("is refused when the cleared key leaves the answer under a new id another component stores at", () => {
    const ctrl = contactRequestController({ root: root(), tests: null });
    ctrl.select("other");
    ctrl.setDraftId("other", "email");
    expect(ctrl.idError).toBeUndefined();
    ctrl.setDraftProperty("other", "dataKey", "");
    expect(ctrl.dataKeyError).toMatch(/one place/);
    expect(
      ctrl
        .problemsOf("other")
        .map((problem) => problem.target)
        .sort()
    ).toEqual(["dataKey", "id"]);
    expect(ctrl.commitDraft("other")).toBe(false);
    expect(ctrl.idError).toMatch(/one place/);
    expect(clashes(ctrl.snapshot())).toEqual([]);
    expect(ctrl.canUndo()).toBe(false);
  });

  it("is refused in the other order too: the key cleared first, then the id typed", () => {
    const ctrl = contactRequestController({ root: root(), tests: null });
    ctrl.select("other");
    ctrl.setDraftProperty("other", "dataKey", "");
    expect(ctrl.dataKeyError).toBeUndefined();
    ctrl.setDraftId("other", "email");
    expect(ctrl.idError).toMatch(/one place/);
    expect(ctrl.commitDraft("other")).toBe(false);
    expect(clashes(ctrl.snapshot())).toEqual([]);
  });

  it("is saved when the new key moves the answer away from the id it clashed under", () => {
    const form = root();
    form.children!.content![1]!.configuration = { label: "Other" };
    const ctrl = contactRequestController({ root: form, tests: null });
    ctrl.select("other");
    // Alone, the new id would store the answer at `email`, where `contact` stores its own.
    ctrl.setDraftId("other", "email");
    expect(ctrl.idError).toMatch(/one place/);
    ctrl.setDraftProperty("other", "dataKey", "other_key");
    ctrl.setDraftId("other", "email");
    expect(ctrl.idError).toBeUndefined();
    expect(ctrl.commitDraft("other")).toBe(true);
    expect(ctrl.getProperty("email", "dataKey")).toBe("other_key");
    expect(clashes(ctrl.snapshot())).toEqual([]);
    ctrl.undo();
    expect(ctrl.getProperty("other", "label")).toBe("Other");
    expect(ctrl.getProperty("other", "dataKey")).toBeUndefined();
  });

  it("leaves the committed tree alone while the id is checked: a repeating section's collection path stays", () => {
    const form = contactRequestRoot();
    form.children!.content!.push({
      id: "items",
      type: "repeatingSection",
      collection: { collectionPath: "items" },
      configuration: { label: "Items" },
      children: { content: [] }
    } as ComponentNode);
    const ctrl = contactRequestController({ root: form, tests: null });
    ctrl.select("items");
    ctrl.setDraftId("items", "things");
    ctrl.discardDraft("items");
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "items")!.collection).toEqual({
      collectionPath: "items"
    });
  });
  it("leaves the committed tree alone when a Save renames a repeating section: Undo puts its collection path back", () => {
    const form = contactRequestRoot();
    form.children!.content!.push({
      id: "items",
      type: "repeatingSection",
      collection: { collectionPath: "items" },
      configuration: { label: "Items" },
      children: { content: [] }
    } as ComponentNode);
    const ctrl = contactRequestController({ root: form, tests: null });
    ctrl.select("items");
    ctrl.setDraftProperty("items", "label", "Things");
    ctrl.setDraftId("items", "things");
    expect(ctrl.commitDraft("items")).toBe(true);
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "things")!.collection).toEqual({
      collectionPath: "things"
    });
    ctrl.undo();
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "items")!.collection).toEqual({
      collectionPath: "items"
    });
    ctrl.redo();
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "things")!.collection).toEqual({
      collectionPath: "things"
    });
  });

  it("leaves the committed tree alone when a Save renames a row field: Undo puts the section's row fields back", () => {
    const form = contactRequestRoot();
    form.children!.content!.push({
      id: "items",
      type: "repeatingSection",
      collection: { collectionPath: "items", itemFields: ["sku"] },
      configuration: { label: "Items" },
      children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
    } as ComponentNode);
    const ctrl = contactRequestController({ root: form, tests: null });
    ctrl.select("sku");
    ctrl.setDraftProperty("sku", "label", "Code");
    ctrl.setDraftId("sku", "code");
    expect(ctrl.commitDraft("sku")).toBe(true);
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "items")!.collection!.itemFields).toEqual([
      "code"
    ]);
    ctrl.undo();
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "items")!.collection!.itemFields).toEqual([
      "sku"
    ]);
  });
});
