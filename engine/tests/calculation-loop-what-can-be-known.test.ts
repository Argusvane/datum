// The loop check catches what can be known before a form runs. Where which column of a section a
// calculation reads cannot be known (a plugin's function handed the section's rows, a `pluck`
// whose key is worked out), it reads every column; and a `defaultValue` is followed as a
// calculation is. Both sides refuse such a loop when the form is opened: the browser will not
// open it, and the kernel answers `formula.invalid` whatever it is sent. A form where nothing
// feeds back opens, and is accepted:
// - which calls read a section whole (`kernelCalculationWholeSections`, `kernelExprBuiltIn`);
// - the forms both sides refuse, and the forms both sides open and accept.
import { describe, expect, it } from "vitest";

import type { Expression } from "../form-engine/core/expressions/expression.js";
import { kernelParseFormula } from "../form-engine/core/expressions/formula.js";
import { formulaFunctionSignatures } from "../form-engine/core/expressions/function-table.js";
import type { FormDefinition } from "../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../form-engine/core/submission/submission-modes.js";
import { FormulaFunctionRegistry } from "../form-engine/registry/formula-functions/formula-function-registry.js";
import { kernelCalculationWholeSections } from "../form-engine/rules/dependencies/calculation-cycle.js";
import { kernelExprBuiltIn } from "../form-engine/rules/evaluator/evaluator.js";
import { FormRuntime } from "../form-engine/runtime/browser/form-runtime.js";
import { runKernel } from "../form-engine/validation/wasm/portable-kernel.js";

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

  it("are none for a built-in handed a section, nor a key written out", () => {
    for (const formula of [
      "count(lines)",
      "len(lines)",
      "empty(lines)",
      'sum(pluck(lines, "n"))',
      "pluck(lines, 1)",
      "first(lines)",
      "sort(lines)",
      "lineTotal(row.n)",
      "lineTotal(lines.0)"
    ]) {
      expect(whole(formula), formula).toEqual([]);
    }
  });

  it("tell a plugin's function from a built-in by the evaluator's own names", () => {
    for (const { name } of formulaFunctionSignatures()) {
      expect(kernelExprBuiltIn(name), name).toBe(true);
    }
    expect(kernelExprBuiltIn("lineTotal")).toBe(false);
    expect(kernelExprBuiltIn("toString")).toBe(false);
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
