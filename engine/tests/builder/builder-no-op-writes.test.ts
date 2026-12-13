import { describe, expect, it } from "vitest";

import { contactRequestController, contactRequestRoot } from "../fixtures/agent-builder.js";

/**
 * A direct write that leaves the component as it was is no edit: it makes no undo entry for the
 * author to step through, and no mutation is heard. `commitDraft` already skips a Save that
 * changes nothing; `setProperty`, `setProperties` and `setRules` do the same.
 */
describe("a direct write that changes nothing", () => {
  const watched = () => {
    const ctrl = contactRequestController();
    const mutations: unknown[] = [];
    ctrl.on("mutation", (event) => mutations.push(event));
    return { ctrl, mutations };
  };

  it("makes no undo entry through setProperty", () => {
    const { ctrl, mutations } = watched();
    ctrl.setProperty("email", "label", "Email");
    ctrl.setProperty("topic", "options", [
      { label: "Sales", value: "sales" },
      { value: "support", label: "Support" },
      { value: "other", label: "Other" }
    ]);
    expect(ctrl.canUndo()).toBe(false);
    expect(mutations).toEqual([]);
  });

  it("makes no undo entry through setRules, whatever order the rule's keys are in", () => {
    const { ctrl, mutations } = watched();
    ctrl.setRules("message", { requiredWhen: 'topic = "other"' });
    ctrl.setRules("email", undefined);
    ctrl.setRules("email", {});
    // A caller outside TypeScript (a host's script, JSON read back) can spell a rule as undefined.
    ctrl.setRules("email", { visibleWhen: undefined } as unknown as Parameters<typeof ctrl.setRules>[1]);
    expect(ctrl.canUndo()).toBe(false);
    expect(ctrl.snapshot().children!.content!.find((node) => node.id === "email")).not.toHaveProperty("rules");
    expect(mutations).toEqual([]);
  });

  it("makes no undo entry through setProperties", () => {
    const { ctrl, mutations } = watched();
    ctrl.setProperties([
      { componentId: "email", propertyPath: "label", value: "Email" },
      { componentId: "message", propertyPath: "requiredWhen", value: 'topic = "other"', target: "rules" }
    ]);
    expect(ctrl.canUndo()).toBe(false);
    expect(mutations).toEqual([]);
  });

  it("still records a write that changes something, and a null where nothing was", () => {
    const { ctrl, mutations } = watched();
    ctrl.setProperty("email", "label", "Email address");
    ctrl.setProperty("email", "placeholder", null);
    ctrl.setRules("message", { requiredWhen: 'topic = "sales"' });
    ctrl.setProperties([
      { componentId: "email", propertyPath: "label", value: "Email address" },
      { componentId: "full_name", propertyPath: "label", value: "Name" }
    ]);
    expect(mutations).toHaveLength(4);
    ctrl.undo();
    expect(ctrl.getProperty("full_name", "label")).toBe("Full name");
    ctrl.undo();
    expect(ctrl.snapshot().children?.content?.[3]?.children?.content?.[0]?.rules).toEqual({
      requiredWhen: 'topic = "other"'
    });
    ctrl.undo();
    ctrl.undo();
    expect(ctrl.getProperty("email", "label")).toBe("Email");
    expect(ctrl.canUndo()).toBe(false);
  });

  it("still keeps an open draft in step, as a write that changes something does", () => {
    const { ctrl, mutations } = watched();
    ctrl.select("email");
    ctrl.setDraftRules("email", { visibleWhen: "true" });
    ctrl.setDraftProperty("email", "label", "Typed");
    ctrl.setRules("email", undefined);
    ctrl.setProperty("email", "label", "Email");
    expect(ctrl.draftRules("email")).toBeUndefined();
    expect(ctrl.draftProperty("email", "label")).toBe("Email");
    ctrl.select("full_name");
    ctrl.setDraftProperty("full_name", "label", "Typed");
    ctrl.setDraftRules("full_name", { visibleWhen: "true" });
    ctrl.setProperties([
      { componentId: "full_name", propertyPath: "label", value: "Full name" },
      { componentId: "full_name", propertyPath: "visibleWhen", value: undefined, target: "rules" }
    ]);
    expect(ctrl.draftProperty("full_name", "label")).toBe("Full name");
    expect(ctrl.draftRules("full_name")).toBeUndefined();
    expect(ctrl.canUndo()).toBe(false);
    expect(mutations).toEqual([]);
  });
});

/**
 * A Save compares the draft with the tree by what it means, as the pending-changes check does:
 * a draft whose configuration differs only in the order of its keys (the form's Frame set to
 * Not set and back puts `frame` after `header`) changes nothing in the tree, and a Save that
 * changes only what lies beside it (the form's identity) makes no tree edit to undo.
 */
describe("a Save whose configuration differs only in the order of its keys", () => {
  const framed = () => {
    const root = contactRequestRoot();
    root.configuration = { chrome: { frame: "card", header: [{ id: "h", text: "Header" }] }, title: "Contact request" };
    return contactRequestController({ root });
  };

  it("is nothing pending", () => {
    const ctrl = framed();
    ctrl.select("root");
    ctrl.setDraftProperty("root", "chrome.frame", "");
    ctrl.setDraftProperty("root", "chrome.frame", "card");
    expect(ctrl.hasPendingChanges("root")).toBe(false);
  });

  it("with an identity change saves the identity and leaves nothing to undo, as the identity alone does", () => {
    const identityOnly = framed();
    identityOnly.select("root");
    identityOnly.setDraftIdentity({ id: "contact-request-2", version: "1.0.0", schemaVersion: "1" });
    expect(identityOnly.commitDraft("root")).toBe(true);

    const ctrl = framed();
    const before = JSON.stringify(ctrl.snapshot());
    ctrl.select("root");
    ctrl.setDraftProperty("root", "chrome.frame", "");
    ctrl.setDraftProperty("root", "chrome.frame", "card");
    ctrl.setDraftIdentity({ id: "contact-request-2", version: "1.0.0", schemaVersion: "1" });
    expect(ctrl.commitDraft("root")).toBe(true);
    expect(ctrl.identity()?.id).toBe("contact-request-2");
    expect(JSON.stringify(ctrl.snapshot())).toBe(before);
    expect(ctrl.canUndo()).toBe(identityOnly.canUndo());
  });
});
