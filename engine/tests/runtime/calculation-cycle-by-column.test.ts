// A calculation that reads a section reads the column it names, and a loop through that column's
// calculation is a calculation cycle like any other: the browser will not open the form, and the
// kernel refuses whatever it is sent. A read that names no column is followed nowhere, so a form
// that settles is never refused for one:
// - which reads name a column (`kernelCalculationColumnShapes`);
// - the forms both sides refuse, and the forms both sides open and accept.
import { describe, expect, it } from "vitest";

import type { Expression } from "../../form-engine/core/expressions/expression.js";
import { kernelParseFormula } from "../../form-engine/core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { kernelCalculationColumnShapes } from "../../form-engine/core/rules/dependencies/calculation-cycle.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

const formOf = (...children: unknown[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as unknown as FormDefinition;

const field = (id: string, value?: unknown) => ({
  id,
  type: "number",
  configuration: { label: id },
  ...(value !== undefined ? { rules: { value } } : {})
});

const grid = (content: unknown[], collectionPath = "lines") => ({
  id: "lines",
  type: "dataGrid",
  configuration: { label: "Lines" },
  collection: { collectionPath },
  children: { content }
});

function open(definition: FormDefinition): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, { submissionModes: modes, today: "2026-12-04" } as never);
}

function serverCodes(definition: FormDefinition, values: Record<string, unknown>): string[] {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today: "2026-12-04" } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return outcome.errors.map((error) => error.code);
}

function tree(formula: string): Expression {
  const parsed = kernelParseFormula(formula, formulaFunctionSignatures());
  if (!parsed.ok || parsed.expression === undefined) {
    throw new Error(`does not parse: ${formula}`);
  }
  return parsed.expression;
}

const path = (name: string): Expression => ({ kind: "path", path: name });
const call = (name: string, ...args: Expression[]): Expression => ({ kind: "call", name, args });
const text = (value: string): Expression => ({ kind: "literal", value });

describe("the columns a calculation reads of a section", () => {
  const collections = { lines: "order.lines", items: "items" };
  const shapes = (expression: Expression): string[] => kernelCalculationColumnShapes(expression, collections);

  it("are those a pluck names by a written key, at the section's collection path", () => {
    expect(shapes(tree('sum(pluck(lines, "n"))'))).toEqual(["order.lines[].n"]);
    expect(shapes(tree('sum(pluck(lines, "n")) + max(pluck(items, "qty"))'))).toEqual([
      "order.lines[].n",
      "items[].qty"
    ]);
    expect(shapes(tree('pluck(lines, "address.city")'))).toEqual(["order.lines[].address.city"]);
    expect(shapes(tree('pluck(other, "n")'))).toEqual([]);
  });

  it("are read through the calls that hand the rows on as they are, in every branch", () => {
    expect(shapes(tree('pluck(reverse(distinct(selected(lines))), "n")'))).toEqual(["order.lines[].n"]);
    expect(shapes(tree('pluck(if a then lines else items, "n")'))).toEqual(["order.lines[].n", "items[].n"]);
    expect(shapes(tree('pluck(coalesce(lines, items), "n")'))).toEqual(["order.lines[].n", "items[].n"]);
    expect(shapes(tree('pluck(append(lines, first(items)), "n")'))).toEqual(["order.lines[].n", "items[].n"]);
    expect(shapes(call("pluck", call("append", path("lines"), path("items.0")), text("n")))).toEqual([
      "order.lines[].n",
      "items[].n"
    ]);
    expect(shapes(tree('if a then 1 else sum(pluck(lines, "n"))'))).toEqual(["order.lines[].n"]);
  });

  // A formula spells the second (`lines.0.n`); the first only a tree handed over compiled.
  it("are an entry's answer read by its key or by its place in the list", () => {
    expect(shapes(path("order.lines[0].n"))).toEqual(["order.lines[].n"]);
    expect(shapes(path("items[12].address.city"))).toEqual(["items[].address.city"]);
    expect(shapes(path("lines.0.n"))).toEqual(["order.lines[].n"]);
    expect(shapes(path("lines.3.n.deep"))).toEqual(["order.lines[].n"]);
  });

  it("are none for a read that names no column", () => {
    for (const formula of [
      "count(lines)",
      "len(lines)",
      "empty(lines)",
      "first(lines)",
      "pluck(lines, key)",
      'pluck(first(lines), "n")',
      'pluck(sort(lines), "n")',
      "lines"
    ]) {
      expect(shapes(tree(formula)), formula).toEqual([]);
    }
    // The item appended is one entry, not a list: a section there hands on no row.
    expect(shapes(tree('pluck(append(items, lines), "n")'))).toEqual(["items[].n"]);
    expect(shapes(call("myPlugin", path("lines"), text("n")))).toEqual([]);
    expect(shapes(path("lines.0"))).toEqual([]);
    expect(shapes(path("lines.n"))).toEqual([]);
    expect(shapes(path("lines.01.n"))).toEqual([]);
    expect(shapes(path("lines[x].n"))).toEqual([]);
    expect(shapes(path("row.0.n"))).toEqual([]);
    expect(shapes(path("ancestor.lines[0].n"))).toEqual([]);
  });
});

describe("a loop between a calculation and the column of a section it reads", () => {
  const refused: Array<[string, FormDefinition]> = [
    [
      "a total over a column that reads the total",
      formOf(field("total", 'sum(pluck(lines, "n"))'), grid([field("qty"), field("n", "total + 1")]))
    ],
    [
      "a section kept at another path than its id",
      formOf(field("total", 'sum(pluck(lines, "n"))'), grid([field("n", "total + 1")], "order_lines"))
    ],
    [
      "a column that reads the total through another cell of its row",
      formOf(
        field("total", 'sum(pluck(lines, "n"))'),
        grid([field("qty"), field("m", "total * row.qty"), field("n", "row.m + 1")])
      )
    ],
    [
      "a total reached through a second form calculation",
      formOf(
        field("total", 'sum(pluck(reverse(lines), "n"))'),
        field("tax", "total / 10"),
        grid([field("n", "tax + 1")])
      )
    ],
    ["a cell that totals its own column", formOf(grid([field("qty"), field("n", 'sum(pluck(lines, "n")) + 1')]))],
    [
      "a field that reads one entry's cell by its place in the list",
      formOf(field("head", "lines.0.n"), grid([field("n", "head + 1")]))
    ]
  ];

  for (const [name, definition] of refused) {
    it(`is refused when the form is opened, and by the kernel whatever is sent: ${name}`, () => {
      expect(() => open(definition)).toThrow(/Calculation rule cycle detected/);
      expect(serverCodes(definition, {})).toEqual(["formula.invalid"]);
      expect(serverCodes(definition, { "lines[0].n": 1, "order_lines[0].n": 1, total: 1 })).toEqual([
        "formula.invalid"
      ]);
    });
  }

  it("names the calculations in the loop", () => {
    expect(() => open((refused[0] as [string, FormDefinition])[1])).toThrow("total -> n -> total");
  });
});

describe("a section read where no loop is", () => {
  const legal: Array<[string, FormDefinition, Record<string, unknown>]> = [
    [
      "a line's share of a total over another column",
      formOf(
        field("total", 'sum(pluck(lines, "amount"))'),
        grid([field("amount"), field("share", "row.amount / total")])
      ),
      { total: 4, "lines[0].amount": 1, "lines[0].share": 0.25, "lines[1].amount": 3, "lines[1].share": 0.75 }
    ],
    [
      "a share of a total over a calculated column",
      formOf(
        field("total", 'sum(pluck(lines, "amount"))'),
        grid([field("qty"), field("amount", "row.qty * 2"), field("share", "row.amount / total")])
      ),
      {
        total: 8,
        "lines[0].qty": 1,
        "lines[0].amount": 2,
        "lines[0].share": 0.25,
        "lines[1].qty": 3,
        "lines[1].amount": 6,
        "lines[1].share": 0.75
      }
    ],
    [
      "a count of the rows read by a calculated cell",
      formOf(field("rows", "count(lines)"), grid([field("qty"), field("each", "row.qty / rows")])),
      { rows: 2, "lines[0].qty": 1, "lines[0].each": 0.5, "lines[1].qty": 3, "lines[1].each": 1.5 }
    ]
  ];

  for (const [name, definition, values] of legal) {
    it(`opens in the browser and is accepted by the kernel: ${name}`, () => {
      expect(() => open(definition)).not.toThrow();
      expect(serverCodes(definition, values)).toEqual([]);
      expect(serverCodes(definition, {})).not.toContain("formula.invalid");
    });
  }
});
