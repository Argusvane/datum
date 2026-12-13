import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { canLeaveSlot, canReorderInSlot } from "../../form-engine/builder/tree-editor/slot-constraints.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { agentBuilder, refusalOf } from "../fixtures/agent-builder.js";

/**
 * A slot's `min` and `allowReorder` hold, as its `max` and `allowedTypes` do: a slot keeps at
 * least `min` children (a move out of it or a delete that would leave fewer is refused), and a
 * slot with `allowReorder: false` keeps its children in their order. Each refusal is said where
 * a refused drop is (`dropError`), and the places a component may move to leave out a slot it
 * may not leave.
 */

const leaf = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {} }),
  capabilities: []
});

const group = (type: string, slots: NonNullable<ComponentDefinition["children"]>["slots"]): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({
    id: type,
    type,
    configuration: {},
    children: Object.fromEntries(slots.map((slot) => [slot.id, []]))
  }),
  capabilities: [],
  children: { slots }
});

const DEFINITIONS: ComponentDefinition[] = [
  group("form", [{ id: "content", multiple: true }]),
  leaf("text"),
  group("panel", [{ id: "content", multiple: true }]),
  // Keeps at least two children.
  group("pair", [{ id: "items", multiple: true, min: 2 }]),
  // Keeps its children in their order.
  group("ranked", [{ id: "items", multiple: true, allowReorder: false }])
];

const text = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } });

function controller(): BuilderController {
  return new BuilderController({
    initialRoot: {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "two", type: "pair", configuration: {}, children: { items: [text("a"), text("b")] } },
          { id: "three", type: "pair", configuration: {}, children: { items: [text("c"), text("d"), text("e")] } },
          { id: "order", type: "ranked", configuration: {}, children: { items: [text("x"), text("y"), text("z")] } },
          { id: "box", type: "panel", configuration: {}, children: { content: [] } }
        ]
      }
    },
    componentDefinitions: DEFINITIONS
  });
}

const childIds = (ctrl: BuilderController, parentId: string, slotId: string): string[] => {
  const find = (node: ComponentNode): ComponentNode | undefined =>
    node.id === parentId
      ? node
      : Object.values(node.children ?? {})
          .flat()
          .map(find)
          .find(Boolean);
  return (find(ctrl.snapshot())?.children?.[slotId] ?? []).map((child) => child.id);
};

describe("a slot's min", () => {
  it("lets a child go only while the slot keeps its min", () => {
    const pair = { id: "p", type: "pair", configuration: {} } as ComponentNode;
    const resolve = (type: string) => DEFINITIONS.find((definition) => definition.type === type);
    expect(canLeaveSlot(pair, "items", 3, resolve)).toEqual({ ok: true });
    expect(canLeaveSlot(pair, "items", 2, resolve)).toEqual({
      ok: false,
      reason: "Slot items needs at least 2 children"
    });
  });

  it("refuses a move out of a slot at its min, with the reason, and offers no other place", () => {
    const ctrl = controller();
    expect(ctrl.move("a", { parentId: "box", slotId: "content", index: 0 })).toBe(false);
    expect(ctrl.dropError).toBe("Slot items needs at least 2 children");
    expect(childIds(ctrl, "two", "items")).toEqual(["a", "b"]);
    expect(ctrl.moveTargets("a").map((target) => target.parentId)).toEqual(["two"]);
    // A slot above its min gives one up.
    expect(ctrl.moveTargets("c").map((target) => target.parentId)).toContain("box");
    expect(ctrl.moveTo("c", "box", 0)).toBe(true);
    expect(ctrl.moveTo("d", "box", 0)).toBe(false);
    expect(childIds(ctrl, "three", "items")).toEqual(["d", "e"]);
  });

  it("refuses a delete that would leave the slot short, saying why", () => {
    const ctrl = controller();
    expect(() => ctrl.remove("a")).toThrow("Slot items needs at least 2 children");
    expect(ctrl.requestRemoveComponents(["c", "d"])).toBe(true);
    // One of the three may go; the second listed stays.
    expect(childIds(ctrl, "three", "items")).toEqual(["d", "e"]);
    expect(ctrl.dropError).toBe("Slot items needs at least 2 children");
    // The whole container still goes, its slot with it.
    expect(ctrl.requestRemoveComponents(["two"])).toBe(true);
    expect(childIds(ctrl, "root", "content")).not.toContain("two");
  });
});

describe("a slot's allowReorder", () => {
  it("is false only where the slot says so", () => {
    const resolve = (type: string) => DEFINITIONS.find((definition) => definition.type === type);
    expect(canReorderInSlot({ id: "o", type: "ranked", configuration: {} } as ComponentNode, "items", resolve)).toEqual(
      { ok: false, reason: "Slot items does not allow reordering its children" }
    );
    expect(
      canReorderInSlot({ id: "p", type: "panel", configuration: {} } as ComponentNode, "content", resolve)
    ).toEqual({ ok: true });
  });

  it("refuses a move to another position in the slot, by drop, Move up or Move to, with the reason", () => {
    const ctrl = controller();
    expect(ctrl.moveBy("y", 1)).toBe(false);
    expect(ctrl.dropError).toBe("Slot items does not allow reordering its children");
    expect(ctrl.move("x", { parentId: "order", slotId: "items", index: 3 })).toBe(false);
    expect(ctrl.moveTo("z", "order", 0)).toBe(false);
    expect(childIds(ctrl, "order", "items")).toEqual(["x", "y", "z"]);
    // Leaving the slot is no reorder.
    expect(ctrl.moveTo("z", "box", 0)).toBe(true);
    expect(childIds(ctrl, "order", "items")).toEqual(["x", "y"]);
  });
});

describe("an assistant's move and remove meet the same slot rules", () => {
  it("is refused with the slot's own reason", async () => {
    const builder = agentBuilder({ controller: controller() });
    const out = refusalOf(await builder.execute("move_component", { componentId: "a", parentId: "box" }));
    expect(out.message).toMatch(/slot items needs at least 2 children/i);
    const reorder = refusalOf(
      await builder.execute("move_component", { componentId: "x", parentId: "order", index: 2 })
    );
    expect(reorder.message).toMatch(/slot items does not allow reordering its children/i);
    const removed = refusalOf(await builder.execute("remove_components", { componentIds: ["a"] }));
    expect(removed.message).toMatch(/slot items needs at least 2 children/i);
  });
});
