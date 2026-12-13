import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { ComponentTree } from "../../form-engine/core/tree/component-tree.js";
import { AGENT_BUILDER_DEFINITIONS, AGENT_BUILDER_PALETTE, agentBuilder, okOf } from "../fixtures/agent-builder.js";

/**
 * A slot is a key of a node's `children`, read as a key of its own. Slot ids come from the tree,
 * a type's declared slots, a container's configuration and the callers of the builder's tools;
 * read off the plain `children` object, a name every object has (`toString`, `valueOf`,
 * `constructor`) answered the prototype's member, a function, which the tree view, the agent's
 * outline and the tree's own edits then threw on.
 */

const field = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } });

function rootWith(nodes: ComponentNode[]): ComponentNode {
  return { id: "form", type: "form", configuration: {}, children: { content: nodes } };
}

describe("the component tree", () => {
  it("reads a slot named like an object's member as empty, and fills it as a key of its own", () => {
    const tree = new ComponentTree(
      rootWith([{ id: "box", type: "fieldset", configuration: {}, children: { content: [] } }])
    );
    for (const slot of ["toString", "constructor", "valueOf"]) {
      expect(tree.childrenOf("box", slot), slot).toEqual([]);
    }
    tree.insert(field("a"), "box", "toString");
    expect(tree.childrenOf("box", "toString").map((node) => node.id)).toEqual(["a"]);
    tree.insert(field("b"), "form", "content");
    tree.move("b", "box", "valueOf", 0);
    const box = tree.find("box") as ComponentNode;
    expect(Object.keys(box.children ?? {})).toEqual(["content", "toString", "valueOf"]);
    expect(tree.childrenOf("box", "valueOf").map((node) => node.id)).toEqual(["b"]);
    expect(tree.locate("b")).toMatchObject({ parentId: "box", slotId: "valueOf", index: 0 });
  });
});

describe("a type that declares a slot named like an object's member", () => {
  const definitions: ComponentDefinition[] = [
    ...AGENT_BUILDER_DEFINITIONS,
    {
      type: "odd-box",
      version: "1.0.0",
      capabilities: [],
      createDefault: () => ({ id: "odd-box", type: "odd-box", configuration: {}, children: { content: [] } }),
      children: {
        slots: [
          { id: "content", multiple: true },
          { id: "valueOf", multiple: true }
        ]
      }
    }
  ];
  const root = (): ComponentNode =>
    rootWith([{ id: "odd", type: "odd-box", configuration: {}, children: { content: [field("inside")] } }]);

  it("is drawn by the tree view with that slot empty", () => {
    const controller = new BuilderController({
      initialRoot: root(),
      componentDefinitions: definitions,
      componentTypes: AGENT_BUILDER_PALETTE
    });
    const odd = controller.treeView().slots[0]?.children[0];
    expect(odd?.slots.map((slot) => [slot.slotId, slot.children.map((child) => child.id)])).toEqual([
      ["content", ["inside"]],
      ["valueOf", []]
    ]);
  });

  it("is read by the agent's outline", async () => {
    const controller = new BuilderController({
      initialRoot: root(),
      componentDefinitions: definitions,
      componentTypes: AGENT_BUILDER_PALETTE
    });
    const builder = agentBuilder({ controller });
    const form = okOf<{ nodes: Array<{ id: string }> }>(await builder.execute("get_form", {}));
    expect(form.nodes.map((node) => node.id)).toEqual(["form", "odd", "inside"]);
  });
});
