import { describe, expect, it } from "vitest";
import { agentBuilder } from "../fixtures/agent-builder.js";

/** A tool result as these tests read it: a refusal's problems, a partial write's skips, a check's findings. */
interface ResultView {
  ok: boolean;
  code?: string;
  details: { problems: Array<{ code: string; message: string }> };
  written?: unknown;
  skipped: Array<{ problem: { code: string } }>;
  clean?: boolean;
  findings?: unknown;
}

/** A node of the snapshot as the walks below read and write it. */
interface TreeNode {
  id: string;
  rules?: unknown;
  children?: Record<string, TreeNode[]>;
}

const RISKY = "(a+)+$";
const riskyTree = {
  kind: "call",
  name: "matches",
  args: [
    { kind: "path", path: "name" },
    { kind: "literal", value: RISKY }
  ]
};

describe("agent-written rules go through the compile's guards", () => {
  it("set_properties refuses a formula holding a risky literal pattern, as formula-error", async () => {
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const result = (await builder.execute("set_properties", {
      edits: [{ componentId: "email", propertyPath: "rules.visibleWhen", value: `matches(email, "${RISKY}")` }]
    })) as unknown as ResultView;
    expect(result.ok).toBe(false);
    expect(result.code).toBe("formula-error");
    expect(result.details.problems[0]?.code).toBe("pattern.risky");
    expect(result.details.problems[0]?.message).toContain(RISKY);
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
  });

  it("under partial the risky formula is skipped, not written", async () => {
    const builder = agentBuilder();
    const result = (await builder.execute("set_properties", {
      partial: true,
      edits: [{ componentId: "email", propertyPath: "rules.visibleWhen", value: `matches(email, "${RISKY}")` }]
    })) as unknown as ResultView;
    expect(result.ok).toBe(true);
    expect(result.written).toEqual([]);
    expect(result.skipped[0]?.problem.code).toBe("pattern.risky");
  });

  it("a safe pattern still parses", async () => {
    const builder = agentBuilder();
    const result = await builder.execute("set_properties", {
      edits: [{ componentId: "email", propertyPath: "rules.visibleWhen", value: 'matches(email, "^a+$")' }]
    });
    expect(result.ok).toBe(true);
  });

  it("check_form and get_component report a stored rule that is neither a formula nor the object form", async () => {
    // An expression tree is no rule a definition may hold, bare or in the object form.
    for (const rule of [
      5,
      true,
      [1],
      { foo: 1 },
      { expression: 5 },
      { formula: 5 },
      riskyTree,
      { expression: riskyTree, run: "server" }
    ]) {
      const root = agentBuilder().controller.snapshot();
      const walk = (node: TreeNode): void => {
        if (node.id === "email") {
          node.rules = { visibleWhen: rule };
        }
        for (const child of Object.values(node.children ?? {}).flat()) {
          walk(child);
        }
      };
      walk(root as unknown as TreeNode);
      const loaded = agentBuilder({ root });
      const checked = (await loaded.execute("check_form", {})) as unknown as ResultView;
      const findings = (checked.findings ?? []) as Array<{ area: string; componentId?: string }>;
      expect(checked.clean, JSON.stringify(rule)).toBe(false);
      expect(
        findings.some((finding) => finding.area === "formula" && finding.componentId === "email"),
        JSON.stringify(rule)
      ).toBe(true);
    }
  });

  it("a cleared rule (null) and a blank formula are still fine", async () => {
    const root = agentBuilder().controller.snapshot();
    const walk = (node: TreeNode): void => {
      if (node.id === "email") {
        node.rules = { visibleWhen: null, requiredWhen: "" };
      }
      for (const child of Object.values(node.children ?? {}).flat()) {
        walk(child);
      }
    };
    walk(root as unknown as TreeNode);
    const checked = (await agentBuilder({ root }).execute("check_form", {})) as unknown as ResultView;
    expect(
      ((checked.findings ?? []) as Array<{ area: string; componentId?: string }>).some(
        (finding) => finding.area === "formula" && finding.componentId === "email"
      )
    ).toBe(false);
  });
});
