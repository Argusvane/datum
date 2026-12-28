import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { writeDragPayload, type BuilderDragPayload } from "../../form-engine/builder/drag-drop/html5-drag-drop.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { LiveBinding } from "../../form-engine/render/live/contract.js";
import { createDatumBinding } from "../../form-engine/render/live/datum/options.js";

/*
 * `idError`, `cssClassError`, `cssClassWarning` and `dataKeyError` are the selection's: whatever
 * moves the selection, they say what is wrong with the component now selected and never keep the
 * last one's message.
 */

const def = (type: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition =>
  ({ type, version: "1.0.0", defaultConfiguration: {}, ...extra }) as ComponentDefinition;

function controller(): BuilderController {
  return new BuilderController({
    initialRoot: {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "flagged", type: "text", configuration: { cssClass: "wide" } },
          { id: "plain", type: "text", configuration: {} }
        ]
      }
    },
    componentDefinitions: [def("form", { children: { slots: [{ id: "content", multiple: true }] } }), def("text")],
    binding: { ...createDatumBinding(), id: "classes-test", cssClasses: ["narrow"] } as LiveBinding
  });
}

function transferOf(payload: BuilderDragPayload) {
  const held = new Map<string, string>();
  const transfer = {
    setData: (type: string, value: string) => void held.set(type, value),
    getData: (type: string) => held.get(type) ?? ""
  };
  writeDragPayload(transfer, payload);
  return transfer;
}

const WARNING = '"wide" is not one of the binding\'s classes.';
const messages = (ctrl: BuilderController) => [
  ctrl.idError,
  ctrl.cssClassError,
  ctrl.cssClassWarning,
  ctrl.dataKeyError
];
const NONE = [undefined, undefined, undefined, undefined];

/** Selects the flagged component; its draft takes an id that another one holds, unless `draft` is false. */
function withFlagged(draft = true): BuilderController {
  const ctrl = controller();
  ctrl.select("flagged");
  if (draft) {
    ctrl.setDraftId("flagged", "plain");
    expect(ctrl.idError).toBeDefined();
  }
  expect(ctrl.cssClassWarning).toBe(WARNING);
  return ctrl;
}

describe("the selection's messages follow the selection", () => {
  it.each<[string, (ctrl: BuilderController) => void, string | undefined]>([
    ["select", (ctrl) => ctrl.select("plain"), "plain"],
    ["add", (ctrl) => ctrl.add("text", "root", "content", { id: "added" }), "added"],
    [
      "a move of another component",
      (ctrl) => void ctrl.move("plain", { parentId: "root", slotId: "content", index: 0 }),
      "plain"
    ],
    ["remove", (ctrl) => ctrl.remove("flagged"), undefined]
  ])("%s drops the last component's", (_name, act, selected) => {
    const ctrl = withFlagged();
    act(ctrl);
    expect(ctrl.selectedComponentId()).not.toBe("flagged");
    if (selected !== undefined) {
      expect(ctrl.selectedComponentId()).toBe(selected);
    }
    expect(messages(ctrl)).toEqual(NONE);
  });

  it("a dropped template drops the last component's", () => {
    // No draft: a drop over unsaved edits waits for the author's answer.
    const ctrl = withFlagged(false);
    ctrl.applyDrop(transferOf(ctrl.dragPayloadForType("text")), "root", "content", 0);
    expect(ctrl.selectedComponentId()).not.toBe("flagged");
    expect(messages(ctrl)).toEqual(NONE);
  });

  it("a move onto the flagged component brings its own", () => {
    const ctrl = withFlagged();
    ctrl.select("plain");
    ctrl.move("flagged", { parentId: "root", slotId: "content", index: 2 });
    expect(ctrl.selectedComponentId()).toBe("flagged");
    expect(ctrl.idError).toBeDefined();
    expect(ctrl.cssClassWarning).toBe(WARNING);
  });
});
