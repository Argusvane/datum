import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode, ComponentRules } from "../../form-engine/core/schema/types.js";
import { standardFieldCapabilities } from "../../form-engine/registry/capabilities/field-capabilities.js";

/**
 * Undo all the way back gives the tree and translations the controller started from, and Redo
 * all the way forward the ones it ended on, over the steps that write more than one place at
 * once: a removal that clears its references, and a Save that renames a component and moves its
 * data key together. An empty data key (`""`) comes back as written, not as no key.
 */

const holder = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {}, children: { content: [] } }),
  capabilities: [],
  children: { slots: [{ id: "content", multiple: true }] }
});
const field = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {} }),
  capabilities: standardFieldCapabilities()
});
const DEFINITIONS: ComponentDefinition[] = [holder("form"), holder("container"), field("text"), field("number")];

function controller(): BuilderController {
  return new BuilderController({
    initialRoot: {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          {
            id: "group",
            type: "container",
            configuration: { label: "Group", dataKey: "" },
            children: {
              content: [
                { id: "amount", type: "number", configuration: { label: "Amount", dataKey: "items" } },
                {
                  id: "total",
                  type: "number",
                  configuration: { label: "Total" },
                  rules: { visibleWhen: "amount > 1" } as ComponentRules
                }
              ]
            }
          },
          {
            id: "note",
            type: "text",
            configuration: { label: "Note" },
            rules: { requiredWhen: "amount = 2 and total > 0", visibleWhen: "amount > 0" } as ComponentRules
          }
        ]
      }
    },
    componentDefinitions: DEFINITIONS,
    localization: { defaultLocale: "en", supportedLocales: [{ code: "en" }, { code: "fr" }] },
    translations: {
      fr: { components: { amount: { label: "Montant" }, total: { label: "Total" }, note: { label: "Remarque" } } }
    } as never
  });
}

const state = (ctrl: BuilderController): string => JSON.stringify([ctrl.snapshot(), ctrl.translations() ?? null]);

/** A Save from the inspector: rules typed into the draft, the id renamed and, when given, the data key moved, all landed as one step. */
function save(ctrl: BuilderController, id: string, to: string, dataKey?: string): void {
  ctrl.select(id);
  ctrl.setDraftRules(id, { visibleWhen: "note > 1" } as ComponentRules);
  ctrl.setDraftId(id, to);
  if (dataKey !== undefined) {
    ctrl.setDraftProperty(id, "dataKey", dataKey);
  }
  expect(ctrl.commitDraft(id)).toBe(true);
}

function find(root: ComponentNode, id: string): ComponentNode | undefined {
  if (root.id === id) {
    return root;
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      const found = find(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

const configurationOf = (ctrl: BuilderController, id: string): Record<string, unknown> =>
  find(ctrl.snapshot(), id)!.configuration as Record<string, unknown>;

/** Undoes every step the history holds, checks the start, redoes them all, checks the end. */
function undoAllAndBack(ctrl: BuilderController, start: string): void {
  const end = state(ctrl);
  let undone = 0;
  while (ctrl.canUndo()) {
    ctrl.undo();
    undone += 1;
  }
  expect(state(ctrl)).toBe(start);
  for (let step = 0; step < undone; step += 1) {
    ctrl.redo();
  }
  expect(state(ctrl)).toBe(end);
  expect(ctrl.canRedo()).toBe(false);
}

describe("undo all the way back", () => {
  it("gives the start after a removal with its references and a Save that renames and moves the data key", () => {
    const ctrl = controller();
    const start = state(ctrl);
    ctrl.remove("total", { removeReferences: true });
    save(ctrl, "amount", "qty_2", "lines");
    // The rule that read the removed field went with it; the one that reads the renamed field follows it.
    expect(find(ctrl.snapshot(), "note")!.rules).toEqual({ visibleWhen: "qty_2 > 0" });
    undoAllAndBack(ctrl, start);
  });

  it("gives the start when a Save comes after an earlier removal was undone and redone", () => {
    const ctrl = controller();
    const start = state(ctrl);
    save(ctrl, "group", "grp_1", "k_amount_1");
    ctrl.remove("amount", { removeReferences: true });
    ctrl.undo();
    save(ctrl, "amount", "qty_2", "items");
    ctrl.remove("qty_2", { removeReferences: true });
    ctrl.undo();
    ctrl.redo();
    save(ctrl, "grp_1", "g2", "");
    undoAllAndBack(ctrl, start);
  });

  it("puts an empty data key back as empty, not as no key", () => {
    const ctrl = controller();
    const start = state(ctrl);
    ctrl.setProperty("group", "dataKey", "box");
    ctrl.undo();
    expect(configurationOf(ctrl, "group")).toHaveProperty("dataKey", "");
    save(ctrl, "group", "grp_1", "items_box");
    expect(configurationOf(ctrl, "grp_1").dataKey).toBe("items_box");
    ctrl.undo();
    expect(configurationOf(ctrl, "group")).toHaveProperty("dataKey", "");
    ctrl.redo();
    ctrl.setProperty("amount", "dataKey", "");
    ctrl.remove("total", { removeReferences: true });
    expect(configurationOf(ctrl, "amount")).toHaveProperty("dataKey", "");
    ctrl.undo();
    ctrl.undo();
    expect(configurationOf(ctrl, "amount").dataKey).toBe("items");
    ctrl.redo();
    expect(configurationOf(ctrl, "amount")).toHaveProperty("dataKey", "");
    save(ctrl, "amount", "qty_2", "items");
    undoAllAndBack(ctrl, start);
    expect(configurationOf(ctrl, "grp_1")).toHaveProperty("dataKey", "items_box");
  });
});
