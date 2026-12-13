import { describe, expect, it } from "vitest";

import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { agentBuilder, contactRequestRoot, okOf } from "../fixtures/agent-builder.js";
import { tableRoot } from "../fixtures/agent-builder-try-fakes.js";

/**
 * A formula reads a field by its component id, never by where its answer is stored: a data key
 * changes only the value path. The assistant's formula check flags a data path as it flags a
 * name no field has, and names the id that holds it, while every name the runtime reads (an id,
 * a part of a field's answer, `row.`, `ancestor.`, `host.`, a section's id, a field the same
 * batch adds) stays clean.
 */

/** contact-request with a data-scoping container `billing` (`billing.street`) and a field stored under its own key (`phone`). */
function keyedRoot(): ComponentNode {
  const root = contactRequestRoot();
  (root.children?.content as ComponentNode[]).splice(
    2,
    0,
    {
      id: "billing",
      type: "container",
      configuration: { dataKey: "billing" },
      children: {
        content: [{ id: "billing_street", type: "text", configuration: { label: "Street", dataKey: "street" } }]
      }
    },
    { id: "phone_number", type: "text", configuration: { label: "Phone", dataKey: "phone" } }
  );
  return root;
}

type Lint = { code: string; message: string; suggestion?: string; formula: string; start: number; end: number };

async function lintsOf(formula: string): Promise<Lint[]> {
  const builder = agentBuilder({ root: keyedRoot() });
  const result = okOf<{ lints: Lint[] }>(
    await builder.execute("set_properties", {
      edits: [{ componentId: "email", propertyPath: "rules.visibleWhen", value: formula }]
    })
  );
  return result.lints;
}

describe("the assistant's formula names: component ids, never data paths", () => {
  it("is what the runtime reads: a data path reads nothing, the id reads the answer", () => {
    const visible = (formula: string): boolean | undefined => {
      const root = keyedRoot();
      (root.children?.content as ComponentNode[]).push({
        id: "probe",
        type: "text",
        configuration: { label: "Probe" },
        rules: { visibleWhen: formula }
      });
      const runtime = new FormRuntime({ id: "f", version: "1", schemaVersion: "1", root } as never, {
        submissionModes: new SubmissionModeRegistry(),
        validationPipeline: new ValidationPipeline([])
      });
      // Answers are written where they are stored.
      runtime.setValue("billing.street", "Main St");
      runtime.setValue("phone", "555");
      return runtime.effectiveState("probe")?.visible;
    };
    expect(visible('billing_street = "Main St"')).toBe(true);
    expect(visible('billing.street = "Main St"')).toBe(false);
    expect(visible('phone_number = "555"')).toBe(true);
    expect(visible('phone = "555"')).toBe(false);
  });

  it("flags a data path as an unknown field and names the id that holds it", async () => {
    const lints = await lintsOf('billing.street = "Main St" or phone = "555"');
    expect(lints.map((lint) => [lint.code, lint.formula.slice(lint.start, lint.end), lint.suggestion])).toEqual([
      ["unknownField", "billing.street", "billing_street"],
      ["unknownField", "phone", "phone_number"]
    ]);
    expect(lints[0]!.message).toBe("No field is called billing.street. Did you mean billing_street?");
    expect(lints[1]!.message).toBe("No field is called phone. Did you mean phone_number?");
  });

  it("leaves every name the runtime reads clean", async () => {
    for (const formula of [
      'billing_street = "Main St"',
      'phone_number = "555"',
      'host.region = "ON"',
      'email != null and topic = "other"'
    ]) {
      expect(await lintsOf(formula), formula).toEqual([]);
    }
  });

  it("leaves a table's names clean: its id, a pluck key, row. and ancestor. reads", async () => {
    const root = tableRoot();
    const items = (root.children?.content as ComponentNode[]).find((node) => node.id === "items")!;
    // The table's answers are stored under `lines`, a row's quantity under `quantity`: its entries' own keys.
    items.collection = { collectionPath: "lines" };
    (items.children?.content as ComponentNode[])[0]!.configuration = { label: "Qty", dataKey: "quantity" };
    const builder = agentBuilder({ root });
    const set = okOf<{ lints: Lint[] }>(
      await builder.execute("set_properties", {
        edits: [
          {
            componentId: "email",
            propertyPath: "rules.visibleWhen",
            value: 'count(items) > 0 and sum(pluck(items, "quantity")) > 2'
          },
          {
            componentId: "note",
            propertyPath: "rules.requiredWhen",
            value: 'row.quantity > 1 and ancestor.topic = "other"'
          }
        ]
      })
    );
    expect(set.lints).toEqual([]);
    const lines = okOf<{ lints: Lint[] }>(
      await builder.execute("set_properties", {
        edits: [{ componentId: "email", propertyPath: "rules.visibleWhen", value: "count(lines) > 0" }]
      })
    );
    expect(lines.lints.map((lint) => [lint.formula.slice(lint.start, lint.end), lint.suggestion])).toEqual([
      ["lines", "items"]
    ]);
  });

  it("flags a data path in the components a batch adds, naming the new id", async () => {
    const builder = agentBuilder({ root: keyedRoot() });
    const result = okOf<{ lints: Lint[]; warnings?: string[] }>(
      await builder.execute("add_components", {
        components: [
          { type: "text", id: "ship_city", label: "City", dataKey: "city" },
          { type: "text", id: "note", label: "Note", rules: { visibleWhen: 'city = "Paris" or ship_city = "Lyon"' } }
        ]
      })
    );
    expect(result.lints.map((lint) => [lint.formula.slice(lint.start, lint.end), lint.suggestion])).toEqual([
      ["city", "ship_city"]
    ]);
  });

  it("is a warning in check_form, with the id in its fix", async () => {
    const root = keyedRoot();
    (root.children?.content as ComponentNode[])[0]!.rules = { visibleWhen: 'billing.street = "Main St"' };
    const builder = agentBuilder({ root });
    const result = okOf<{ findings: Array<{ area: string; code: string; severity: string; fix: string }> }>(
      await builder.execute("check_form", {})
    );
    const found = result.findings.filter((finding) => finding.area === "formula");
    expect(found).toEqual([
      expect.objectContaining({
        code: "unknownField",
        severity: "warning",
        fix: expect.stringContaining("(did you mean billing_street?)")
      })
    ]);
  });
});
