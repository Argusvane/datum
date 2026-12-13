import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { collectNodes, findNode, walkNodes } from "../../form-engine/core/tree/walk.js";

/**
 * The whole-tree walks: every node in document order (the node, then each slot's components in
 * slot order, each followed by its own subtree), a visit that ends the walk, the first node with
 * an id, and what a malformed or deep tree does to them. Then the controller's read of one
 * committed node.
 */

const leaf = (id: string, type = "text"): ComponentNode => ({ id, type, configuration: {} });

/** root → header[title], content[a[a1, a2], b], footer[c]: document order root, title, a, a1, a2, b, c. */
function sample(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: {},
    children: {
      header: [leaf("title")],
      content: [
        { id: "a", type: "group", configuration: {}, children: { content: [leaf("a1"), leaf("a2")] } },
        leaf("b")
      ],
      footer: [leaf("c")]
    }
  };
}

const ids = (nodes: readonly ComponentNode[]): string[] => nodes.map((node) => node.id);

describe("walkNodes", () => {
  it("visits the root, then each slot's components in slot order, each before its next sibling", () => {
    const seen: string[] = [];
    walkNodes(sample(), (node) => {
      seen.push(node.id);
    });
    expect(seen).toEqual(["root", "title", "a", "a1", "a2", "b", "c"]);
  });

  it("ends the walk at the visit that returns false", () => {
    const seen: string[] = [];
    walkNodes(sample(), (node) => {
      seen.push(node.id);
      return node.id !== "a1";
    });
    expect(seen).toEqual(["root", "title", "a", "a1"]);
  });

  it("goes on past a visit that returns true or nothing", () => {
    const seen: string[] = [];
    walkNodes(sample(), (node) => {
      seen.push(node.id);
      return node.id === "a" ? true : undefined;
    });
    expect(seen).toHaveLength(7);
  });

  it("passes over a slot that is no list and a member that is no object", () => {
    const root = {
      id: "root",
      type: "form",
      children: {
        odd: "not a list",
        none: null,
        content: [null, 7, "x", leaf("kept"), undefined],
        count: 3
      }
    } as unknown as ComponentNode;
    const seen: string[] = [];
    expect(() =>
      walkNodes(root, (node) => {
        seen.push(node.id);
      })
    ).not.toThrow();
    expect(seen).toEqual(["root", "kept"]);
  });

  it("walks nothing for a root that is no object, and a node whose children are no record has none", () => {
    const seen: string[] = [];
    walkNodes(undefined as unknown as ComponentNode, (node) => {
      seen.push(node.id);
    });
    walkNodes({ id: "only", type: "text", children: "x" } as unknown as ComponentNode, (node) => {
      seen.push(node.id);
    });
    expect(seen).toEqual(["only"]);
  });

  it("does not walk a node again below itself (a cycle), so the walk ends", () => {
    const root: ComponentNode = { id: "root", type: "form", configuration: {}, children: { content: [] } };
    const child: ComponentNode = { id: "child", type: "group", configuration: {}, children: { content: [root] } };
    root.children!["content"]!.push(child);
    expect(ids(collectNodes(root))).toEqual(["root", "child"]);
  });

  it("walks one node object placed in two slots at each place, in document order", () => {
    const shared = leaf("x", "panel");
    const root: ComponentNode = {
      id: "p",
      type: "panel",
      configuration: {},
      children: { a: [shared, leaf("between")], b: [shared] }
    };
    const nodes = collectNodes(root);
    expect(ids(nodes)).toEqual(["p", "x", "between", "x"]);
    expect(nodes[1]).toBe(shared);
    expect(nodes[3]).toBe(shared);
    expect(findNode(root, "x")).toBe(shared);
    const stopped: string[] = [];
    walkNodes(root, (node) => {
      stopped.push(node.id);
      return node.id !== "between";
    });
    expect(stopped).toEqual(["p", "x", "between"]);
  });

  it("walks a shared node that holds children in full at each place", () => {
    const shared: ComponentNode = {
      id: "s",
      type: "group",
      configuration: {},
      children: {
        content: [leaf("s1"), { id: "s2", type: "group", configuration: {}, children: { content: [leaf("s3")] } }]
      }
    };
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [shared, leaf("mid")],
        footer: [{ id: "f", type: "group", configuration: {}, children: { content: [shared] } }]
      }
    };
    expect(ids(collectNodes(root))).toEqual(["root", "s", "s1", "s2", "s3", "mid", "f", "s", "s1", "s2", "s3"]);
  });

  it("ends a cycle reached through a shared node at each place it is reached", () => {
    const shared: ComponentNode = { id: "s", type: "group", configuration: {}, children: { content: [] } };
    shared.children!["content"]!.push(shared);
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: { a: [shared], b: [shared] }
    };
    expect(ids(collectNodes(root))).toEqual(["root", "s", "s"]);
  });

  it("walks a tree nested far past the call stack's depth", () => {
    const depth = 50_000;
    const root: ComponentNode = { id: "n0", type: "group", configuration: {}, children: { content: [] } };
    let at = root;
    for (let level = 1; level < depth; level += 1) {
      const next: ComponentNode = { id: `n${level}`, type: "group", configuration: {}, children: { content: [] } };
      at.children!["content"]!.push(next);
      at = next;
    }
    expect(collectNodes(root)).toHaveLength(depth);
    expect(findNode(root, `n${depth - 1}`)).toBe(at);
  });
});

describe("findNode", () => {
  it("answers the root itself and a node deep in a later slot", () => {
    const root = sample();
    expect(findNode(root, "root")).toBe(root);
    expect(findNode(root, "a2")?.id).toBe("a2");
    expect(findNode(root, "c")).toBe(root.children!["footer"]![0]);
  });

  it("answers the first node in document order when an id is held twice", () => {
    const first = { ...leaf("twin"), configuration: { which: "first" } };
    const second = { ...leaf("twin"), configuration: { which: "second" } };
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [{ id: "g", type: "group", configuration: {}, children: { content: [first] } }],
        footer: [second]
      }
    };
    expect(findNode(root, "twin")).toBe(first);
  });

  it("answers undefined for an id the tree does not hold", () => {
    expect(findNode(sample(), "missing")).toBeUndefined();
  });
});

describe("collectNodes", () => {
  it("lists the tree's own nodes in document order, the root first", () => {
    const root = sample();
    const nodes = collectNodes(root);
    expect(ids(nodes)).toEqual(["root", "title", "a", "a1", "a2", "b", "c"]);
    expect(nodes[0]).toBe(root);
  });

  it("lists only the node for a leaf", () => {
    expect(ids(collectNodes(leaf("solo")))).toEqual(["solo"]);
  });
});

const def = (type: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition =>
  ({ type, version: "1.0.0", capabilities: [], ...extra }) as unknown as ComponentDefinition;

describe("BuilderController.snapshotNode", () => {
  const controller = (): BuilderController =>
    new BuilderController({
      initialRoot: sample(),
      componentDefinitions: [
        def("form", {
          children: {
            slots: [
              { id: "header", multiple: true },
              { id: "content", multiple: true },
              { id: "footer", multiple: true }
            ]
          }
        }),
        def("group", { children: { slots: [{ id: "content", multiple: true }] } }),
        def("text")
      ]
    });

  it("answers the committed node with its subtree, as the snapshot holds it", () => {
    const ctrl = controller();
    expect(ctrl.snapshotNode("a")).toEqual(findNode(ctrl.snapshot(), "a"));
    expect(ids(collectNodes(ctrl.snapshotNode("a")!))).toEqual(["a", "a1", "a2"]);
    expect(ctrl.snapshotNode("root")).toEqual(ctrl.snapshot());
  });

  it("answers undefined for an id the form does not hold", () => {
    expect(controller().snapshotNode("missing")).toBeUndefined();
  });

  it("answers a copy: changing its nodes or slots leaves the form's tree as it was", () => {
    const ctrl = controller();
    const copy = ctrl.snapshotNode("a")!;
    copy.children!["content"]!.pop();
    copy.type = "text";
    expect(ctrl.snapshotNode("a")?.type).toBe("group");
    expect(ids(collectNodes(ctrl.snapshotNode("a")!))).toEqual(["a", "a1", "a2"]);
    expect(ctrl.snapshotNode("a")).not.toBe(ctrl.snapshotNode("a"));
  });

  it("answers the committed node, not a draft of it", () => {
    const ctrl = controller();
    ctrl.select("b");
    ctrl.setDraftProperty("b", "label", "Drafted");
    expect(ctrl.draftProperty("b", "label")).toBe("Drafted");
    expect(ctrl.snapshotNode("b")?.configuration).toEqual({});
  });
});
