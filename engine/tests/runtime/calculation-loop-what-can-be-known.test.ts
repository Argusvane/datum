// The loop check catches what can be known before a form runs. Where which column of a section a
// calculation reads cannot be known (a function, a built-in or a plugin's, handed the section's
// rows or one of its entries, a `pluck` whose key is worked out, an answer that is the rows or an
// entry), it reads every column; and a `defaultValue` is followed as a calculation is. Both sides
// refuse such a loop when the form is opened: the browser will not open it, and the kernel answers
// `formula.invalid` whatever it is sent. A form where nothing feeds back opens, and is accepted:
// - which calls read a section whole (`kernelCalculationWholeSections`);
// - the forms both sides refuse, and the forms both sides open and accept.
import { describe, expect, it } from "vitest";

import type { Expression } from "../../form-engine/core/expressions/expression.js";
import { kernelParseFormula } from "../../form-engine/core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormulaFunctionRegistry } from "../../form-engine/registry/formula-functions/formula-function-registry.js";
import { kernelCalculationWholeSections } from "../../form-engine/core/rules/dependencies/calculation-cycle.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/** A plugin's function over a section's rows: the total of their `n`. */
function lineTotal(args: unknown[]): unknown {
  const rows = args[0];
  if (!Array.isArray(rows)) {
    return undefined;
  }
  let total = 0;
  for (const row of rows as Array<Record<string, unknown>>) {
    total += typeof row.n === "number" ? row.n : 0;
  }
  return total;
}

const SIGNATURES = [...formulaFunctionSignatures(), { name: "lineTotal", min: 1, max: 1 }];

const formOf = (...children: unknown[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as unknown as FormDefinition;

const field = (id: string, rules?: Record<string, unknown>, type = "number") => ({
  id,
  type,
  configuration: { label: id },
  ...(rules !== undefined ? { rules } : {})
});

const grid = (content: unknown[]) => ({
  id: "lines",
  type: "dataGrid",
  configuration: { label: "Lines" },
  collection: { collectionPath: "lines" },
  children: { content }
});

function open(definition: FormDefinition): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  const formulaFunctions = new FormulaFunctionRegistry();
  formulaFunctions.register(
    { name: "lineTotal", params: ["rows"], summary: "", example: "", evaluate: lineTotal },
    "test-plugin"
  );
  return new FormRuntime(definition, { submissionModes: modes, today: "2026-12-04", formulaFunctions } as never);
}

function serverErrors(
  definition: FormDefinition,
  values: Record<string, unknown>
): Array<{ code: string; where?: unknown }> {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today: "2026-12-04" } as never,
    [],
    { lineTotal },
    SIGNATURES
  );
  return outcome.errors.map((error) => ({
    code: error.code,
    ...(error.code === "formula.invalid" ? { where: error.parameters?.where } : {})
  }));
}

function tree(formula: string): Expression {
  const parsed = kernelParseFormula(formula, SIGNATURES);
  if (!parsed.ok || parsed.expression === undefined) {
    throw new Error(`does not parse: ${formula}`);
  }
  return parsed.expression;
}

describe("the sections a calculation reads whole", () => {
  const collections = { lines: "order.lines", items: "items" };
  const whole = (formula: string): string[] => kernelCalculationWholeSections(tree(formula), collections);

  it("are those a plugin's function is handed, reached as a pluck reaches its rows", () => {
    expect(whole("lineTotal(lines)")).toEqual(["lines"]);
    expect(whole("lineTotal(reverse(lines)) + lineTotal(if a then items else lines)")).toEqual(["lines", "items"]);
    expect(whole("1 + lineTotal(coalesce(items, lines))")).toEqual(["items", "lines"]);
    expect(whole("lineTotal(other)")).toEqual([]);
  });

  it("are those a pluck reads by a key worked out, in every branch", () => {
    expect(whole("sum(pluck(lines, key))")).toEqual(["lines"]);
    expect(whole('sum(pluck(items, concat("a", key)))')).toEqual(["items"]);
    expect(whole("if a then 0 else sum(pluck(lines, key))")).toEqual(["lines"]);
  });

  it("are those a built-in is handed, its rows or one of its entries, in every branch", () => {
    for (const formula of [
      "count(sort(lines))",
      "sum(lines)",
      "max(reverse(lines))",
      "avg(lines, 1)",
      'join(lines, ",")',
      "contains(lines, 1)",
      "indexOf(distinct(lines), 1)",
      "any(selected(lines))",
      "text(lines.0)",
      "sum(first(lines))",
      "isNumber(last(lines))",
      'concat("a", if x then lines else "")',
      "count(first(lines))",
      "len(last(lines))",
      "empty(lines.0)",
      "count(selected(coalesce(lines.0, 1)))",
      'pluck(sort(lines), "n")',
      "len(append(other, lines))",
      "if x then 0 else min(lines)"
    ]) {
      expect(whole(formula), formula).toEqual(["lines"]);
    }
    expect(whole("sum(lines) + count(first(items))")).toEqual(["lines", "items"]);
  });

  it("are those a rule's answer is: a section's rows or one of its entries", () => {
    expect(whole("first(lines)")).toEqual(["lines"]);
    expect(whole("lines")).toEqual(["lines"]);
    expect(whole("lines.0")).toEqual(["lines"]);
    expect(whole("if x then last(reverse(items)) else coalesce(lines, 0)")).toEqual(["items", "lines"]);
    expect(whole("append(items, first(lines))")).toEqual(["items", "lines"]);
  });

  it("are those a plugin's function is handed as an entry too", () => {
    expect(whole("lineTotal(lines.0)")).toEqual(["lines"]);
    expect(whole("lineTotal(append(items, first(lines)))")).toEqual(["items", "lines"]);
  });

  it("are none for a count of the rows, a key written out, nor a section's column", () => {
    for (const formula of [
      "count(lines)",
      "len(lines)",
      "empty(lines)",
      "count(selected(reverse(lines)))",
      "len(distinct(coalesce(lines, items)))",
      "empty(if x then lines else items)",
      'sum(pluck(lines, "n"))',
      'first(sort(pluck(lines, "n")))',
      'join(reverse(pluck(lines, "n")), ",")',
      'count(pluck(first(lines), "n"))',
      "pluck(lines, 1)",
      "lines.0.n",
      "lineTotal(row.n)",
      "lineTotal(other)",
      "sum(other.0)",
      "first(other)",
      "count(lines) = 2",
      "rowCount()"
    ]) {
      expect(whole(formula), formula).toEqual([]);
    }
  });
});

describe("a loop the check can know before the form runs", () => {
  const refused: Array<[string, FormDefinition, string]> = [
    [
      "a plugin's function over a section a cell reads back",
      formOf(field("total", { value: "lineTotal(lines)" }), grid([field("n", { value: "total + 1" })])),
      "rules:total:value"
    ],
    [
      "a plugin's function over a section, read back by another column",
      formOf(
        field("total", { value: "lineTotal(reverse(lines))" }),
        grid([field("qty"), field("share", { value: "row.qty / total" })])
      ),
      "rules:total:value"
    ],
    [
      "a pluck whose key is worked out",
      formOf(
        field("key", undefined, "text"),
        field("total", { value: "sum(pluck(lines, key))" }),
        grid([field("qty"), field("n", { value: "total + row.qty" })])
      ),
      "rules:total:value"
    ],
    ["a default that reads itself", formOf(field("a", { defaultValue: "a + 1" })), "rules:a:defaultValue"],
    [
      "a default fed by a calculation it feeds",
      formOf(field("a", { defaultValue: "b + 1" }), field("b", { value: "a * 2" })),
      "rules:a:defaultValue"
    ],
    [
      "a default over a column that reads it back",
      formOf(field("total", { defaultValue: 'sum(pluck(lines, "n"))' }), grid([field("n", { value: "total + 1" })])),
      "rules:total:defaultValue"
    ],
    [
      "a default of a cell fed by another cell of its row",
      formOf(grid([field("m", { value: "row.n + 1" }), field("n", { defaultValue: "row.m" })])),
      "rules:m:value"
    ],
    [
      "a built-in over the section's rows a cell reads back",
      formOf(field("total", { value: "count(sort(lines))" }), grid([field("n", { value: "total + 1" })])),
      "rules:total:value"
    ],
    [
      "a built-in over an entry of the section, read back by another column",
      formOf(
        field("total", { value: "sum(first(reverse(lines)))" }),
        grid([field("qty"), field("share", { value: "row.qty / total" })])
      ),
      "rules:total:value"
    ],
    [
      "a cell over an entry of its own section",
      formOf(grid([field("qty"), field("n", { value: "if empty(first(lines)) then 0 else row.qty" })])),
      "rules:n:value"
    ],
    [
      "a cell that counts the ticked answers of an entry of its own section",
      formOf(grid([field("n", { value: "count(lines.0)" })])),
      "rules:n:value"
    ],
    [
      "a plugin's function over an entry of the section a cell reads back",
      formOf(field("total", { value: "lineTotal(lines.0)" }), grid([field("n", { value: "total + 1" })])),
      "rules:total:value"
    ]
  ];

  for (const [name, definition, where] of refused) {
    it(`is refused when the form is opened, and by the kernel whatever is sent: ${name}`, () => {
      expect(() => open(definition)).toThrow(/Calculation rule cycle detected/);
      expect(serverErrors(definition, {})).toEqual([{ code: "formula.invalid", where }]);
      expect(serverErrors(definition, { "lines[0].n": 1, "lines[0].m": 2, total: 1, a: 1, b: 2 })).toEqual([
        { code: "formula.invalid", where }
      ]);
    });
  }

  // The answer is a whole entry, which a number field does not hold: the kernel also says so of the
  // answer it works out once the entry is there.
  it("is refused when the form is opened, and by the kernel whatever is sent: an answer that is an entry", () => {
    const definition = formOf(
      field("head", { value: "last(lines)" }),
      grid([field("n", { value: "count(selected(head))" })])
    );
    expect(() => open(definition)).toThrow("head -> n -> head");
    expect(serverErrors(definition, {})).toEqual([{ code: "formula.invalid", where: "rules:head:value" }]);
    expect(serverErrors(definition, { "lines[0].n": 1 })).toContainEqual({
      code: "formula.invalid",
      where: "rules:head:value"
    });
  });

  it("names the components in the loop on both sides", () => {
    const definition = (refused[0] as [string, FormDefinition, string])[1];
    expect(() => open(definition)).toThrow("total -> n -> total");
    const outcome = runKernel(
      { formId: "f", values: {}, locale: "en", form: definition.root, today: "2026-12-04" } as never,
      [],
      { lineTotal },
      SIGNATURES
    );
    expect(outcome.errors[0]?.parameters?.message).toBe("the calculations do not settle: total -> n -> total");
  });
});

describe("a section or a default read where nothing feeds back", () => {
  const legal: Array<[string, FormDefinition, Record<string, unknown>]> = [
    [
      "a plugin's function over a section read by a field the section does not read",
      formOf(
        field("total", { value: "lineTotal(lines)" }),
        field("tax", { value: "total / 10" }),
        grid([field("qty"), field("n", { value: "row.qty * 2" })])
      ),
      { total: 8, tax: 0.8, "lines[0].qty": 1, "lines[0].n": 2, "lines[1].qty": 3, "lines[1].n": 6 }
    ],
    [
      "a pluck whose key is worked out, over a section that reads nothing back",
      formOf(field("key", undefined, "text"), field("total", { value: "sum(pluck(lines, key))" }), grid([field("n")])),
      { key: "n", total: 3, "lines[0].n": 1, "lines[1].n": 2 }
    ],
    [
      "a default read by a calculation it does not feed",
      formOf(field("rate", { defaultValue: "0.1" }), field("tax", { value: "rate * 100" })),
      { rate: 0.2, tax: 20 }
    ],
    [
      "a default of a cell read from another cell of its row",
      formOf(grid([field("qty"), field("n", { defaultValue: "row.qty * 2" })])),
      { "lines[0].qty": 1, "lines[0].n": 5 }
    ],
    [
      "built-ins over one column that a cell of another column reads back",
      formOf(
        field("total", { value: 'first(sort(pluck(lines, "amount")))' }),
        grid([field("amount"), field("share", { value: "row.amount / total" })])
      ),
      { total: 2, "lines[0].amount": 4, "lines[0].share": 2, "lines[1].amount": 2, "lines[1].share": 1 }
    ],
    [
      "a count of the section's rows that a cell reads back",
      formOf(
        field("total", { value: "count(selected(reverse(lines)))" }),
        grid([field("qty"), field("n", { value: "row.qty * total" })])
      ),
      { total: 2, "lines[0].qty": 1, "lines[0].n": 2, "lines[1].qty": 3, "lines[1].n": 6 }
    ],
    [
      "a built-in over an entry of a section, read by a field the section does not read",
      formOf(
        field("filled", { value: "if empty(first(lines)) then 0 else 1" }),
        field("tax", { value: "filled * 10" }),
        grid([field("qty")])
      ),
      { filled: 1, tax: 10, "lines[0].qty": 1 }
    ]
  ];

  for (const [name, definition, values] of legal) {
    it(`opens in the browser and is accepted by the kernel: ${name}`, () => {
      expect(() => open(definition)).not.toThrow();
      expect(serverErrors(definition, values)).toEqual([]);
      expect(serverErrors(definition, {}).map((error) => error.code)).not.toContain("formula.invalid");
    });
  }
});
