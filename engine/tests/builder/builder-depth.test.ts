import { describe, expect, it } from "vitest";
import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { standardFieldCapabilities } from "../../form-engine/registry/capabilities/field-capabilities.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { kernelStructureLimits } from "../../form-engine/core/expressions/definition-structure.js";
import { kernelComponentTooDeep } from "../../form-engine/core/expressions/compile.js";

const DEFS: ComponentDefinition[] = [
  {
    type: "form",
    version: "1.0.0",
    createDefault: () => ({ id: "form", type: "form", configuration: {} }),
    capabilities: [],
    children: { slots: [{ id: "content", multiple: true }] }
  },
  {
    type: "group",
    version: "1.0.0",
    createDefault: () => ({ id: "group", type: "group", configuration: {} }),
    capabilities: [],
    children: { slots: [{ id: "content", multiple: true }] }
  },
  {
    type: "text",
    version: "1.0.0",
    createDefault: () => ({ id: "text", type: "text", configuration: { label: "Text" } }),
    capabilities: standardFieldCapabilities()
  }
];
const make = () =>
  new BuilderController({
    initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
    componentDefinitions: DEFS
  });
const group = (id: string): ComponentNode => ({ id, type: "group", configuration: {}, children: { content: [] } });
// The kernel's own depth rule, the one check and Open refuse a form by (structure checks do not report depth).
const tooDeep = (c: BuilderController): boolean => kernelComponentTooDeep(c.snapshot(), undefined) !== undefined;
const chain = (c: BuilderController, tag: string, length: number): void => {
  let parent = "root";
  for (let i = 0; i < length; i += 1) {
    expect(c.insertComponents([{ node: group(`${tag}${i}`), parentId: parent, slotId: "content" } as never]).ok).toBe(
      true
    );
    parent = `${tag}${i}`;
  }
};

describe("the builder keeps a form within the depth the server reads", () => {
  it("insertComponents stops at the limit, with a reason and nothing placed", () => {
    const c = make();
    let parent = "root";
    let made = 0;
    let refusal = "";
    for (let i = 0; i < kernelStructureLimits().depth + 5; i += 1) {
      const result = c.insertComponents([{ node: group(`g${i}`), parentId: parent, slotId: "content" } as never]);
      if (!result.ok) {
        refusal = result.error ?? "";
        break;
      }
      parent = `g${i}`;
      made += 1;
    }
    expect(made).toBeLessThan(kernelStructureLimits().depth);
    expect(refusal).toMatch(/levels deep/);
    expect(c.dropError).toMatch(/levels deep/);
    expect(tooDeep(c)).toBe(false);
  });
  it("add stops at the limit too", () => {
    const c = make();
    chain(c, "x", kernelStructureLimits().depth - 2);
    const last = `x${kernelStructureLimits().depth - 3}`;
    c.add("group", last, "content");
    expect(tooDeep(c)).toBe(false);
  });
  it("move refuses a subtree that would nest past the limit", () => {
    const c = make();
    chain(c, "x", 20);
    chain(c, "y", 20);
    expect(c.move("x0", { parentId: "y19", slotId: "content", index: 0 })).toBe(false);
    expect(tooDeep(c)).toBe(false);
    expect(c.snapshot().children?.content?.map((n) => n.id)).toEqual(["x0", "y0"]);
  });
  it("a move that stays within the limit still lands", () => {
    const c = make();
    chain(c, "x", 3);
    chain(c, "y", 3);
    expect(c.move("x0", { parentId: "y2", slotId: "content", index: 0 })).toBe(true);
  });
});

/** A form whose `tag` branch runs one group per level from 2 to `deepest` (the root is level 1), the last one empty, beside an empty group `shallow` at level 2. */
const formWithBranch = (tag: string, deepest: number): BuilderController => {
  let node: ComponentNode = group(`${tag}${deepest}`);
  for (let level = deepest - 1; level >= 2; level -= 1) {
    node = { id: `${tag}${level}`, type: "group", configuration: {}, children: { content: [node] } };
  }
  return new BuilderController({
    initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [node, group("shallow")] } },
    componentDefinitions: DEFS
  });
};
/** A chain of `length` groups, `tag`0 the outermost. */
const nestedChain = (tag: string, length: number): ComponentNode => {
  let node: ComponentNode = group(`${tag}${length - 1}`);
  for (let i = length - 2; i >= 0; i -= 1) {
    node = { id: `${tag}${i}`, type: "group", configuration: {}, children: { content: [node] } };
  }
  return node;
};
const ids = (node: ComponentNode): string[] => [
  node.id,
  ...Object.values(node.children ?? {})
    .flat()
    .flatMap(ids)
];

describe("the builder counts component depth as the kernel does", () => {
  const limit = kernelStructureLimits().depth;

  it("accepts an empty container at the deepest level", () => {
    const c = formWithBranch("p", limit - 1);
    c.add("group", `p${limit - 1}`, "content", { id: "edge" });
    expect(c.dropError).toBeUndefined();
    expect(ids(c.snapshot())).toContain("edge");
    expect(tooDeep(c)).toBe(false);
    expect(
      c.insertComponents([{ node: group("edge2"), parentId: `p${limit - 1}`, slotId: "content" } as never]).ok
    ).toBe(true);
    expect(tooDeep(c)).toBe(false);
  });

  it("refuses a component under an empty container at the deepest level, which the kernel accepted", () => {
    const c = formWithBranch("p", limit);
    expect(tooDeep(c)).toBe(false);
    c.add("text", `p${limit}`, "content", { id: "under" });
    expect(c.dropError).toMatch(/levels deep/);
    expect(ids(c.snapshot())).not.toContain("under");
    const result = c.insertComponents([
      { node: nestedChain("z", 40), parentId: "shallow", slotId: "content" } as never
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/levels deep/);
    expect(tooDeep(c)).toBe(false);
  });

  it("refuses an edit that nests past the limit even when the form already had a too-deep branch", () => {
    const c = formWithBranch("d", limit + 3);
    expect(tooDeep(c)).toBe(true);
    // A deep chain elsewhere, past the limit but no deeper than the branch already was.
    const elsewhere = c.insertComponents([
      { node: nestedChain("z", limit), parentId: "shallow", slotId: "content" } as never
    ]);
    expect(elsewhere.ok).toBe(false);
    expect(elsewhere.error).toMatch(/levels deep/);
    // Another component in the too-deep branch, or one deeper than it.
    c.add("text", `d${limit + 1}`, "content", { id: "beside" });
    expect(c.dropError).toMatch(/levels deep/);
    c.add("text", `d${limit + 3}`, "content", { id: "below" });
    expect(c.dropError).toMatch(/levels deep/);
    expect(ids(c.snapshot())).not.toContain("z0");
    expect(ids(c.snapshot())).not.toContain("beside");
    expect(ids(c.snapshot())).not.toContain("below");
    // The problem the form already had does not hold up an edit within the limit.
    c.add("text", "shallow", "content", { id: "fine" });
    expect(ids(c.snapshot())).toContain("fine");
  });

  it("setProperties refuses a children map that nests past the limit", () => {
    const c = formWithBranch("p", limit - 1);
    const children = {
      content: [
        {
          id: "a",
          type: "group",
          configuration: {},
          children: { content: [{ id: "b", type: "text", configuration: {} }] }
        }
      ]
    };
    expect(() =>
      c.setProperties([{ componentId: `p${limit - 1}`, propertyPath: "children", value: children, target: "children" }])
    ).toThrow(/levels deep/);
    expect(ids(c.snapshot())).not.toContain("a");
    expect(tooDeep(c)).toBe(false);
    // An empty container at the deepest level is within it.
    c.setProperties([
      { componentId: `p${limit - 1}`, propertyPath: "children", value: { content: [group("a")] }, target: "children" }
    ]);
    expect(ids(c.snapshot())).toContain("a");
    expect(tooDeep(c)).toBe(false);
  });
});
