// The Logic view's `calculation-cycle` finding: calculations that feed one another, named to the
// author before the form is opened. It is read through the runtime's own static check, so a loop
// is named exactly when `new FormRuntime(...)` would refuse the form: among the form's
// calculations, among the cells of one row, and between a total and the column it totals.
import { describe, expect, it } from "vitest";

import { buildLogicModel } from "../form-engine/builder/logic/logic-model.js";
import type { LogicDiagnostic } from "../form-engine/builder/logic/logic-types.js";
import type { ComponentNode, FormDefinition } from "../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../form-engine/runtime/browser/form-runtime.js";

function field(id: string, label: string, rules?: Record<string, unknown>): ComponentNode {
  return { id, type: "number", configuration: { label }, ...(rules ? { rules } : {}) } as ComponentNode;
}

function grid(content: ComponentNode[]): ComponentNode {
  return {
    id: "lines",
    type: "dataGrid",
    configuration: { label: "Lines" },
    collection: { collectionPath: "lines" },
    children: { content }
  } as ComponentNode;
}

function form(children: ComponentNode[]): ComponentNode {
  return { id: "form", type: "form", configuration: {}, children: { default: children } };
}

function cycles(root: ComponentNode): LogicDiagnostic[] {
  return buildLogicModel(root).diagnostics.filter((diagnostic) => diagnostic.code === "calculation-cycle");
}

function opens(root: ComponentNode): true | string {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  const definition = { id: "f", version: "1", schemaVersion: "1", root } as unknown as FormDefinition;
  try {
    new FormRuntime(definition, { submissionModes: modes, today: "2026-12-04" } as never);
    return true;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("calculation cycles", () => {
  it("finds two fields calculated from each other", () => {
    const root = form([
      field("a", "Alpha", { value: "b + 1" }),
      field("b", "Beta", { value: "a + 1" }),
      field("c", "Gamma", { value: "a * 2" })
    ]);
    expect(cycles(root)).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Alpha and Beta are calculated from each other, so the form cannot open.",
        ruleIds: ["form:a:value", "form:b:value"]
      }
    ]);
  });

  it("finds a field calculated from its own value, and lists three in a ring once", () => {
    expect(cycles(form([field("x", "Ex", { value: "x + 1" })]))).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Ex is calculated from its own value, so the form cannot open.",
        ruleIds: ["form:x:value"]
      }
    ]);
    const ring = cycles(
      form([field("a", "A", { value: "b" }), field("b", "B", { defaultValue: "c" }), field("c", "C", { value: "a" })])
    );
    expect(ring).toHaveLength(1);
    expect(ring[0]?.message).toBe("A, B, and C are calculated from each other, so the form cannot open.");
    expect(ring[0]?.ruleIds).toEqual(["form:a:value", "form:b:defaultValue", "form:c:value"]);
  });

  it("finds a loop among the cells of one row", () => {
    expect(cycles(form([grid([field("n", "Count", { value: "row.n + 1" })])])).map((one) => one.message)).toEqual([
      "Count is calculated from its own value, so the form cannot open."
    ]);
    expect(
      cycles(
        form([
          grid([
            field("qty", "Qty"),
            field("net", "Net", { value: "row.gross - 1" }),
            field("gross", "Gross", { value: "row.net + row.qty" })
          ])
        ])
      ).map((one) => one.message)
    ).toEqual(["Net and Gross are calculated from each other, so the form cannot open."]);
  });

  it("finds a loop between a total and the column it totals", () => {
    const root = form([
      field("total", "Total", { value: 'sum(pluck(lines, "n"))' }),
      grid([field("qty", "Qty"), field("n", "Line amount", { value: "total + 1" })])
    ]);
    expect(cycles(root)).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Total and Line amount are calculated from each other, so the form cannot open.",
        ruleIds: ["form:total:value", "form:n:value"]
      }
    ]);
  });

  it("names every loop, in document order", () => {
    const root = form([
      field("a", "A", { value: "b" }),
      field("total", "Total", { value: 'sum(pluck(lines, "n"))' }),
      field("b", "B", { value: "a" }),
      grid([field("n", "N", { value: "total" }), field("m", "M", { value: "row.m" })])
    ]);
    expect(cycles(root).map((one) => one.message)).toEqual([
      "A and B are calculated from each other, so the form cannot open.",
      "Total and N are calculated from each other, so the form cannot open.",
      "M is calculated from its own value, so the form cannot open."
    ]);
  });

  it("finds none in a line's share of a total over another column, nor in a chain", () => {
    expect(
      cycles(
        form([
          field("total", "Total", { value: 'sum(pluck(lines, "amount"))' }),
          grid([field("amount", "Amount"), field("share", "Share", { value: "row.amount / total" })])
        ])
      )
    ).toEqual([]);
    expect(cycles(form([field("a", "A"), field("b", "B", { value: "a" }), field("c", "C", { value: "b" })]))).toEqual(
      []
    );
  });

  it("names a loop exactly when the runtime refuses to open the form", () => {
    const share = [field("amount", "Amount"), field("share", "Share", { value: "row.amount / total" })];
    const forms: ComponentNode[] = [
      form([field("a", "A", { value: "b" }), field("b", "B", { value: "a" })]),
      form([field("a", "A", { value: "a" })]),
      form([field("a", "A", { defaultValue: "b" }), field("b", "B", { value: "a" })]),
      form([grid([field("n", "N", { value: "row.n + 1" })])]),
      form([field("total", "Total", { value: 'sum(pluck(lines, "n"))' }), grid([field("n", "N", { value: "total" })])]),
      form([
        field("total", "Total", { value: 'sum(pluck(reverse(lines), "n"))' }),
        grid([field("n", "N", { value: "total" })])
      ]),
      form([field("head", "Head", { value: "lines.0.n" }), grid([field("n", "N", { value: "head" })])]),
      form([grid([field("n", "N", { value: 'sum(pluck(lines, "n"))' })])]),
      // No loop: a share of a total over another column, a count of the rows, a key worked out,
      // a rule the browser does not run, a formula that does not parse.
      form([field("total", "Total", { value: 'sum(pluck(lines, "amount"))' }), grid(share)]),
      form([field("total", "Total", { value: "count(lines)" }), grid([field("n", "N", { value: "total" })])]),
      form([
        field("key", "Key"),
        field("total", "Total", { value: "sum(pluck(lines, key))" }),
        grid([field("n", "N", { value: "total" })])
      ]),
      form([field("a", "A", { value: { formula: "b", run: "server" } }), field("b", "B", { value: "a" })]),
      form([field("a", "A", { value: "b +" }), field("b", "B", { value: "a" })]),
      form([field("a", "A"), field("b", "B", { value: "a" })])
    ];
    const refused: boolean[] = [];
    for (const root of forms) {
      const opened = opens(root);
      const found = cycles(root);
      if (opened === true) {
        expect(found, JSON.stringify(root)).toEqual([]);
      } else if (/Calculation rule cycle detected/.test(opened)) {
        expect(found.length, JSON.stringify(root)).toBeGreaterThan(0);
      } else {
        // Refused for another reason (a formula that does not parse): no loop is named.
        expect(found, JSON.stringify(root)).toEqual([]);
      }
      refused.push(opened !== true && /Calculation rule cycle detected/.test(opened));
    }
    expect(refused).toEqual([true, true, true, true, true, true, true, true, false, false, false, false, false, false]);
  });
});
