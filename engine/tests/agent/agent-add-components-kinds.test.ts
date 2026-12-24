import { describe, expect, it } from "vitest";
import { agentBuilder } from "../fixtures/agent-builder.js";

/** A node of the snapshot as the walk reads it. */
interface TreeNode {
  id: string;
  configuration?: Record<string, unknown>;
  children?: Record<string, TreeNode[]>;
}

/** An add_components or replace_form result as these tests read it. */
interface AddResult {
  ok: boolean;
  code?: string;
  warnings?: string[];
  details: { problems: Array<{ key: string }> };
}

function nodeOf(builder: ReturnType<typeof agentBuilder>, id: string): TreeNode | undefined {
  const walk = (node: TreeNode): TreeNode | undefined => {
    if (node.id === id) {
      return node;
    }
    for (const child of Object.values(node.children ?? {}).flat()) {
      const found = walk(child);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return walk(builder.controller.snapshot() as unknown as TreeNode);
}

const ROUTES: Array<[string, (components: unknown[]) => Record<string, unknown>]> = [
  ["add_components", (components) => ({ components })],
  ["replace_form", (components) => ({ components, keep: ["submit"] })]
];

describe.each(ROUTES)("%s refuses a configuration value of the wrong shape for its property", (tool, input) => {
  it.each([["yes"], [1], [{}], ["no"]])(
    "configuration.required <- %j is bad-input and nothing changes",
    async (value) => {
      const builder = agentBuilder();
      const before = JSON.stringify(builder.controller.snapshot());
      const result = (await builder.execute(
        tool,
        input([{ type: "text", id: "fresh", label: "Fresh", configuration: { required: value } }])
      )) as unknown as AddResult;
      expect(result.ok).toBe(false);
      expect(result.code).toBe("bad-input");
      expect(result.details.problems[0]?.key).toBe("components[0].configuration.required");
      expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
    }
  );

  it.each([
    ["min", "abc"],
    ["max", true],
    ["max", "1e999"]
  ])("a number's configuration.%s <- %j is bad-input", async (key, value) => {
    const builder = agentBuilder();
    const result = (await builder.execute(
      tool,
      input([{ type: "number", id: "qty", label: "Qty", configuration: { [key]: value } }])
    )) as unknown as AddResult;
    expect(result.ok).toBe(false);
    expect(result.code).toBe("bad-input");
    expect(result.details.problems[0]?.key).toBe(`components[0].configuration.${key}`);
  });

  it.each([
    ["label", { en: "Name", fr: "Nom" }],
    ["label", 42],
    ["description", ["Help"]],
    ["placeholder", { en: "Type here" }]
  ])("configuration.%s <- %j is bad-input, and the hint names the languages tool", async (key, value) => {
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const result = (await builder.execute(
      tool,
      input([{ type: "text", id: "fresh", configuration: { [key]: value } }])
    )) as unknown as AddResult;
    expect(result.code).toBe("bad-input");
    expect(result.details.problems).toEqual([
      {
        key: `components[0].configuration.${key}`,
        expected: "a string, in the form's default language (translations are written with the languages tool)"
      }
    ]);
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
  });

  it("options in the configuration are still read once, as strings or pairs", async () => {
    const builder = agentBuilder();
    const result = (await builder.execute(
      tool,
      input([
        {
          type: "select",
          id: "pick",
          label: "Pick",
          configuration: { options: ["One", { value: "two", label: "Two" }] }
        }
      ])
    )) as unknown as AddResult;
    expect(result.ok).toBe(true);
    expect(nodeOf(builder, "pick")?.configuration?.options).toEqual([
      { value: "one", label: "One" },
      { value: "two", label: "Two" }
    ]);
    expect(result.warnings?.filter((warning) => warning.includes("pick"))).toHaveLength(1);
  });

  it("the documented coercions still land, with the same warning", async () => {
    const builder = agentBuilder();
    const result = (await builder.execute(
      tool,
      input([{ type: "number", id: "qty", label: "Qty", configuration: { required: "TRUE", min: "3" } }])
    )) as unknown as AddResult;
    expect(result.ok).toBe(true);
    expect(nodeOf(builder, "qty")?.configuration?.required).toBe(true);
    expect(nodeOf(builder, "qty")?.configuration?.min).toBe(3);
    expect(result.warnings).toContain('coerced: qty.required "TRUE" was written as true.');
    expect(result.warnings).toContain('coerced: qty.min "3" was written as 3.');
  });

  it("a right-shaped configuration passes unchanged", async () => {
    const builder = agentBuilder();
    const result = (await builder.execute(
      tool,
      input([{ type: "number", id: "qty", label: "Qty", configuration: { required: true, min: 1, max: 9 } }])
    )) as unknown as AddResult;
    expect(result.ok).toBe(true);
    expect(nodeOf(builder, "qty")?.configuration).toMatchObject({ required: true, min: 1, max: 9 });
  });
});
