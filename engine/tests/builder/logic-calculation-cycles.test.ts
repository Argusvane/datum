// The Logic view's `calculation-cycle` finding: calculations that feed one another, named to the
// author before the form is opened. It is read through the runtime's own static check, so a loop
// is named exactly when `new FormRuntime(...)` would refuse the form: among the form's
// calculations and defaults, among the cells of one row, between a total and the column it
// totals, and through every column of a section a function handed its rows or an entry (a
// built-in or a plugin's) or a worked-out key reads.
import { describe, expect, it } from "vitest";

import { buildLogicModel } from "../../form-engine/builder/logic/logic-model.js";
import type { LogicDiagnostic } from "../../form-engine/builder/logic/logic-types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";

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

  it("finds a loop through a plugin's function over a section, and none where nothing feeds back", () => {
    const signatures = [...formulaFunctionSignatures(), { name: "lineTotal", min: 1, max: 1 }];
    const looped = form([
      field("total", "Total", { value: "lineTotal(lines)" }),
      grid([field("qty", "Qty"), field("n", "Line amount", { value: "total + row.qty" })])
    ]);
    expect(
      buildLogicModel(looped, { signatures }).diagnostics.filter((one) => one.code === "calculation-cycle")
    ).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Total and Line amount are calculated from each other, so the form cannot open.",
        ruleIds: ["form:total:value", "form:n:value"]
      }
    ]);
    // The same function read by a field nothing in the section reads back.
    const unrelated = form([
      field("total", "Total", { value: "lineTotal(lines)" }),
      field("tax", "Tax", { value: "total / 10" }),
      grid([field("qty", "Qty"), field("n", "Line amount", { value: "row.qty * 2" })])
    ]);
    expect(
      buildLogicModel(unrelated, { signatures }).diagnostics.filter((one) => one.code === "calculation-cycle")
    ).toEqual([]);
  });

  it("finds a loop through a built-in handed a section's rows or an entry, and none through a count of the rows", () => {
    expect(
      cycles(
        form([
          field("total", "Total", { value: "count(sort(lines))" }),
          grid([field("qty", "Qty"), field("n", "Line amount", { value: "total + row.qty" })])
        ])
      )
    ).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Total and Line amount are calculated from each other, so the form cannot open.",
        ruleIds: ["form:total:value", "form:n:value"]
      }
    ]);
    expect(
      cycles(
        form([
          grid([field("qty", "Qty"), field("n", "Line amount", { value: "if empty(first(lines)) then 0 else 1" })])
        ])
      )
    ).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Line amount is calculated from its own value, so the form cannot open.",
        ruleIds: ["form:n:value"]
      }
    ]);
    expect(
      cycles(
        form([
          field("total", "Total", { value: "count(reverse(lines))" }),
          grid([field("qty", "Qty"), field("n", "Line amount", { value: "total + row.qty" })])
        ])
      )
    ).toEqual([]);
  });

  it("finds a default that feeds itself, naming its defaultValue rule", () => {
    expect(cycles(form([field("a", "Alpha", { defaultValue: "a + 1" })]))).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Alpha is calculated from its own value, so the form cannot open.",
        ruleIds: ["form:a:defaultValue"]
      }
    ]);
    expect(
      cycles(
        form([
          field("total", "Total", { defaultValue: 'sum(pluck(lines, "n"))' }),
          grid([field("n", "Line amount", { value: "total + 1" })])
        ])
      )
    ).toEqual([
      {
        code: "calculation-cycle",
        severity: "error",
        message: "Total and Line amount are calculated from each other, so the form cannot open.",
        ruleIds: ["form:total:defaultValue", "form:n:value"]
      }
    ]);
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
      // A key worked out may name any column, so every column is read.
      form([
        field("key", "Key"),
        field("total", "Total", { value: "sum(pluck(lines, key))" }),
        grid([field("n", "N", { value: "total" })])
      ]),
      // A default that feeds itself: through a column, and through a cell of its own row.
      form([
        field("total", "Total", { defaultValue: 'sum(pluck(lines, "n"))' }),
        grid([field("n", "N", { value: "total" })])
      ]),
      form([grid([field("m", "M", { value: "row.n + 1" }), field("n", "N", { defaultValue: "row.m" })])]),
      // A built-in handed the rows or an entry, and an answer that is an entry, read every column.
      form([field("total", "Total", { value: "sum(lines)" }), grid([field("n", "N", { value: "total" })])]),
      form([grid([field("n", "N", { value: "count(last(lines))" })])]),
      form([field("head", "Head", { value: "lines.0" }), grid([field("n", "N", { value: "count(head)" })])]),
      // No loop: a share of a total over another column (also through built-ins over that
      // column), a count of the rows, a default read by a calculation it does not feed, a rule the
      // browser does not run, a formula that does not parse.
      form([field("total", "Total", { value: 'sum(pluck(lines, "amount"))' }), grid(share)]),
      form([field("total", "Total", { value: 'first(sort(pluck(lines, "amount")))' }), grid(share)]),
      form([field("total", "Total", { value: "count(lines)" }), grid([field("n", "N", { value: "total" })])]),
      form([field("rate", "Rate", { defaultValue: "0.1" }), field("tax", "Tax", { value: "rate * 100" })]),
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
    expect(refused).toEqual([
      ...[true, true, true, true, true, true, true, true, true, true, true, true, true, true],
      ...[false, false, false, false, false, false, false]
    ]);
  });
});
