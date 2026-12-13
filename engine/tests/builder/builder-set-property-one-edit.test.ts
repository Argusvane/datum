import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { BuilderController, type BuilderChangeEvent } from "../../form-engine/builder/controller/builder-controller.js";
import { addressOf, readTranslation } from "../../form-engine/core/localization/translations.js";
import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * `setProperty` writes one property exactly as `setProperties` writes a batch of that one edit:
 * the same refusals in the same words, nothing written by a refused one, no entry for a value
 * the component already has (an open draft still kept in step), one undo entry otherwise with
 * a grid's fold and the translations it deletes in it, the ids it renames and the answers it
 * moves announced with its change. Each case below is made both ways and compared, and what
 * `setProperty` does is stated as well.
 */

const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/customer-intake.translations.json", import.meta.url), "utf8")
) as FormDefinition;

function controller(): BuilderController {
  const root = structuredClone(fixture.root);
  root.children!.content!.push({
    id: "g",
    type: "grid",
    configuration: { columns: 2 },
    children: {
      column_1: [{ id: "a", type: "text", configuration: { label: "A" } }],
      column_2: [{ id: "b", type: "text", configuration: { label: "B" } }]
    }
  });
  return new BuilderController({
    initialRoot: root,
    componentDefinitions: AGENT_BUILDER_DEFINITIONS,
    ...(fixture.localization ? { localization: structuredClone(fixture.localization) } : {}),
    translations: structuredClone(fixture.translations)
  });
}

interface Write {
  componentId: string;
  propertyPath: string;
  value: unknown;
}

const ways = {
  setProperty: (ctrl: BuilderController, write: Write) =>
    ctrl.setProperty(write.componentId, write.propertyPath, write.value),
  setProperties: (ctrl: BuilderController, write: Write) => ctrl.setProperties([write])
};

/**
 * Everything a write can be seen to do: what it threw, the tree, the map, the history, what was
 * heard. Each state is copied as it is seen: a snapshot shares its settings objects with the tree.
 */
function observe(way: keyof typeof ways, write: Write, prepare: (ctrl: BuilderController) => void = () => undefined) {
  const ctrl = controller();
  prepare(ctrl);
  const state = () => structuredClone({ root: ctrl.snapshot(), translations: ctrl.translations() });
  const before = state();
  const changes: BuilderChangeEvent[] = [];
  const mutations: string[] = [];
  ctrl.on("change", (event) => changes.push(event));
  ctrl.on("mutation", (event) => mutations.push(`${event.action}:${event.commandId}`));
  let error: string | undefined;
  try {
    ways[way](ctrl, write);
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
  }
  const after = state();
  const heard = changes.map(({ reason, renamedIds, dataMoved }) => ({ reason, renamedIds, dataMoved }));
  const draft = ctrl.hasPendingChanges(write.componentId)
    ? ctrl.draftProperty(write.componentId, write.propertyPath)
    : undefined;
  const written = [...mutations];
  const undoable = ctrl.canUndo();
  if (undoable) {
    ctrl.undo();
  }
  const undone = state();
  return { error, before, after, heard, mutations: written, draft, undoable, undone };
}

function both(write: Write, prepare?: (ctrl: BuilderController) => void) {
  const single = observe("setProperty", write, prepare);
  expect(single).toEqual(observe("setProperties", write, prepare));
  return single;
}

describe("setProperty writes one property as a one-edit setProperties does", () => {
  it("makes no entry and is not heard for a value the component already has", () => {
    const seen = both({ componentId: "fullName", propertyPath: "label", value: "Full name" });
    expect(seen.error).toBeUndefined();
    expect(seen.after).toEqual(seen.before);
    expect(seen.undoable).toBe(false);
    expect(seen.heard).toEqual([]);
    expect(seen.mutations).toEqual([]);
  });

  it("still keeps an open draft in step for a value the component already has, and is heard", () => {
    const seen = both({ componentId: "fullName", propertyPath: "label", value: "Full name" }, (ctrl) => {
      ctrl.select("fullName");
      ctrl.setDraftProperty("fullName", "label", "Name");
      ctrl.setDraftProperty("fullName", "placeholder", "Jane");
    });
    expect(seen.undoable).toBe(false);
    expect(seen.draft).toBe("Full name");
    expect(seen.heard).toEqual([{ reason: "edit", renamedIds: undefined, dataMoved: undefined }]);
  });

  it("writes a change as one entry that Undo takes back, heard as an edit", () => {
    const seen = both({ componentId: "fullName", propertyPath: "label", value: "Name" });
    expect(seen.after.root).not.toEqual(seen.before.root);
    expect(seen.mutations).toEqual(["execute:SET_PROPERTY"]);
    expect(seen.heard).toEqual([{ reason: "edit", renamedIds: undefined, dataMoved: undefined }]);
    expect(seen.undone).toEqual(seen.before);
  });

  it("takes the translations of an option it deletes in the same entry", () => {
    const seen = both({
      componentId: "contact",
      propertyPath: "options",
      value: [
        { value: "email", label: "Email" },
        { value: "sms", label: "Text message" }
      ]
    });
    expect(
      readTranslation(seen.before.translations, "fr-CA", addressOf.option("contact", "phone", "label"))
    ).toBeDefined();
    expect(
      readTranslation(seen.after.translations, "fr-CA", addressOf.option("contact", "phone", "label"))
    ).toBeUndefined();
    expect(seen.mutations).toHaveLength(1);
    expect(seen.undone).toEqual(seen.before);
  });

  it("announces the id of an option whose value it retypes, its translations moved with it", () => {
    const seen = both({ componentId: "contact", propertyPath: "options.1.value", value: "mobile" });
    expect(seen.heard).toHaveLength(1);
    expect(seen.heard[0]?.renamedIds).toEqual([
      { kind: "components", owner: "contact", within: "options", from: "phone", to: "mobile" }
    ]);
    expect(
      readTranslation(seen.after.translations, "fr-CA", addressOf.option("contact", "mobile", "label"))
    ).toBeDefined();
    expect(seen.undone).toEqual(seen.before);
  });

  it("folds a grid's removed column into the last one in the same entry", () => {
    const seen = both({ componentId: "g", propertyPath: "columns", value: 1 });
    const grid = seen.after.root.children!.content!.find((node) => node.id === "g")!;
    expect(
      Object.fromEntries(Object.entries(grid.children!).map(([slot, nodes]) => [slot, nodes.map((n) => n.id)]))
    ).toEqual({ column_1: ["a", "b"] });
    expect(seen.mutations).toHaveLength(1);
    expect(seen.undone).toEqual(seen.before);
  });

  it("moves the answers a data key moves, announced with the change, in one entry", () => {
    const seen = both({ componentId: "fullName", propertyPath: "dataKey", value: "name" });
    expect(seen.heard.at(-1)?.dataMoved).toEqual([{ from: "fullName", to: "name" }]);
    expect(seen.undone).toEqual(seen.before);
  });

  describe("refuses, writing nothing and making no entry", () => {
    const refused = (write: Write, message: RegExp | string): void => {
      const seen = both(write);
      expect(seen.error).toMatch(message);
      expect(seen.after).toEqual(seen.before);
      expect(seen.undoable).toBe(false);
      expect(seen.heard).toEqual([]);
    };

    it("a component the form has not", () => {
      refused({ componentId: "nope", propertyPath: "label", value: "x" }, "Component not found: nope");
    });

    it("a path through a prototype", () => {
      refused(
        { componentId: "fullName", propertyPath: "__proto__.x", value: 1 },
        'Invalid property path "__proto__.x": "__proto__" is a reserved name.'
      );
    });

    it("a path into a list by anything but an index", () => {
      refused({ componentId: "contact", propertyPath: "options.length", value: 1 }, /is not an index of the list/);
    });

    it("a header or footer part id the form's other parts already use", () => {
      refused(
        { componentId: "root", propertyPath: "chrome.footer.0.id", value: "welcome" },
        /The part id "welcome" is used twice/
      );
    });

    it("a page id no translation could be keyed by", () => {
      refused(
        { componentId: "fullName", propertyPath: "pageId", value: "constructor" },
        /"constructor" cannot be a page id/
      );
    });

    it("a data key that puts the answer where another component's is", () => {
      refused(
        { componentId: "fullName", propertyPath: "dataKey", value: "contact" },
        "fullName and contact would store their answers in one place, contact. Give one of them another data key."
      );
    });
  });

  it("names a path through a prototype before a component the form has not", () => {
    expect(() => controller().setProperty("nope", "__proto__.x", 1)).toThrow(
      'Invalid property path "__proto__.x": "__proto__" is a reserved name.'
    );
  });
});
