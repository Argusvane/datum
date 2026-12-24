import { describe, expect, it } from "vitest";

import {
  EditComponentCommand,
  SetPropertyCommand,
  TreeEditor
} from "../../form-engine/builder/tree-editor/tree-editor.js";
import { contactRequestController, contactRequestRoot } from "../fixtures/agent-builder.js";

/**
 * A value written with no undo entry (a PDF layout's or a journey's name, kept in step with its
 * catalog through `setPropertyUnrecorded`) is not taken back by an Undo or Redo of an earlier
 * step that replaced the whole configuration (an inspector Save). That step sets back only the
 * paths it changed.
 */
describe("an unrecorded write made after a whole-configuration step", () => {
  it("survives the Undo and the Redo of an inspector Save", () => {
    const ctrl = contactRequestController();
    ctrl.setPropertyUnrecorded("root", "name", "Old");
    ctrl.select("root");
    ctrl.setDraftProperty("root", "title", "New title");
    expect(ctrl.commitDraft("root")).toBe(true);
    ctrl.setPropertyUnrecorded("root", "name", "New");

    ctrl.undo();
    expect(ctrl.getProperty("root", "title")).toBe("Contact request");
    expect(ctrl.getProperty("root", "name")).toBe("New");

    ctrl.setPropertyUnrecorded("root", "name", "Newer");
    ctrl.redo();
    expect(ctrl.getProperty("root", "title")).toBe("New title");
    expect(ctrl.getProperty("root", "name")).toBe("Newer");
  });

  it("leaves the configuration exactly as it was, key order included, when nothing was written since", () => {
    const ctrl = contactRequestController();
    const before = JSON.stringify(ctrl.snapshot());
    ctrl.select("topic");
    ctrl.setDraftProperty("topic", "label", "Subject");
    ctrl.setDraftProperty("topic", "options", [{ value: "sales", label: "Sales" }]);
    ctrl.setDraftRules("topic", { visibleWhen: "not(empty(email))" });
    expect(ctrl.commitDraft("topic")).toBe(true);
    ctrl.undo();
    expect(JSON.stringify(ctrl.snapshot())).toBe(before);
  });

  it("survives the Undo of a replaced configuration", () => {
    const editor = new TreeEditor(contactRequestRoot());
    const tree = editor.componentTree();
    editor.execute(
      new EditComponentCommand(tree, "email", { label: "Email address", required: true }, tree.getRules("email"))
    );
    editor.executeUnrecorded(new SetPropertyCommand(tree, "email", "hint", "We never share it"));
    editor.undo();
    expect(tree.getConfiguration("email")).toEqual({ label: "Email", required: true, hint: "We never share it" });
    editor.redo();
    expect(tree.getConfiguration("email")).toEqual({
      label: "Email address",
      required: true,
      hint: "We never share it"
    });
  });

  it("survives the Undo of a Save made over a component with no configuration at all", () => {
    const root = contactRequestRoot();
    delete root.configuration;
    const ctrl = contactRequestController({ root });
    ctrl.select("root");
    ctrl.setDraftProperty("root", "title", "New title");
    expect(ctrl.commitDraft("root")).toBe(true);
    ctrl.setPropertyUnrecorded("root", "name", "New");
    ctrl.undo();
    expect(ctrl.getProperty("root", "title")).toBeUndefined();
    expect(ctrl.getProperty("root", "name")).toBe("New");
    ctrl.redo();
    expect(ctrl.getProperty("root", "title")).toBe("New title");
    expect(ctrl.getProperty("root", "name")).toBe("New");
  });

  it("survives the Undo of a step that added a block an unrecorded write has since added to", () => {
    const editor = new TreeEditor(contactRequestRoot());
    const tree = editor.componentTree();
    editor.execute(
      new EditComponentCommand(
        tree,
        "email",
        { label: "Email", required: true, chrome: { frame: "card" } },
        tree.getRules("email")
      )
    );
    editor.executeUnrecorded(new SetPropertyCommand(tree, "email", "chrome.name", "Kept"));
    editor.undo();
    expect(tree.getConfiguration("email")).toEqual({ label: "Email", required: true, chrome: { name: "Kept" } });
  });
});
