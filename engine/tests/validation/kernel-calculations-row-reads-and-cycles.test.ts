// What a calculation reads, followed into and out of a repeating section:
// - a row calculation reading a cell hidden in its own entry (`row.qty`) is worked out over no
//   answer, in the browser and on the server, and a forged envelope carrying the hidden answer
//   does not get it read;
// - a calculation cycle the browser refuses to open the form for is refused on the server too,
//   whatever results were sent;
// - `clientDerived` lists a calculation that reads a value taken on trust through a section.
import { describe, expect, it } from "vitest";

import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

const formOf = (children: unknown[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as unknown as FormDefinition;

function browserOf(definition: FormDefinition): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    today: "2026-12-04",
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(definition.root)])
  } as never);
}

function server(definition: FormDefinition, values: Record<string, unknown>) {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today: "2026-12-04" } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return {
    codes: outcome.errors.map((error) => `${error.path ?? error.componentId ?? ""}:${error.code}`),
    values: outcome.values as Record<string, unknown>,
    clientDerived: (outcome as { clientDerived?: string[] }).clientDerived ?? []
  };
}

describe("a row calculation reading a cell hidden in its own entry", () => {
  const definition = formOf([
    {
      id: "items",
      type: "repeatingSection",
      configuration: { label: "Items" },
      collection: { itemFields: ["show", "qty", "total"] },
      children: {
        content: [
          { id: "show", type: "checkbox", configuration: { label: "Itemise" } },
          { id: "qty", type: "number", configuration: { label: "Qty" }, rules: { visibleWhen: "row.show" } },
          { id: "total", type: "number", configuration: { label: "Total" }, rules: { value: "row.qty * 10" } }
        ]
      }
    }
  ]);

  it("is worked out over no answer on both sides", async () => {
    const browser = browserOf(definition);
    (browser as unknown as { addRow(path: string): number }).addRow("items");
    browser.setValue("items[0].show", true);
    browser.setValue("items[0].qty", 50);
    expect(browser.submittableValues()).toMatchObject({ "items[0].total": 500 });
    browser.setValue("items[0].show", false);
    await browser.validate();
    const sent = browser.submittableValues();
    expect(sent).toEqual({ "items[0].show": false });
    expect(server(definition, sent)).toMatchObject({ codes: [], values: sent });
  });

  it("does not read the hidden answer a forged envelope carries", () => {
    const forged = server(definition, { "items[0].show": false, "items[0].qty": 50, "items[0].total": 500 });
    expect(forged.values).toEqual({ "items[0].show": false });
  });
});

describe("a calculation cycle", () => {
  const definition = formOf([
    { id: "x", type: "number", configuration: { label: "X" } },
    { id: "a", type: "number", configuration: { label: "A" }, rules: { value: "if b > 100 then x * 2 else x" } },
    { id: "b", type: "number", configuration: { label: "B" }, rules: { value: "a" } }
  ]);

  it("is one the browser refuses to open the form for", () => {
    expect(() => browserOf(definition)).toThrow(/cycle/);
  });

  it("is refused on the server whichever result is sent", () => {
    for (const values of [
      { x: 60, a: 60, b: 60 },
      { x: 60, a: 120, b: 120 }
    ]) {
      expect(server(definition, values).codes).toEqual([":formula.invalid"]);
    }
  });
});

describe("clientDerived through a section", () => {
  it("lists a section total over an entry calculation kept as sent, and what reads it", () => {
    const definition = formOf([
      {
        id: "items",
        type: "repeatingSection",
        configuration: { label: "Items" },
        collection: { itemFields: ["qty", "total"] },
        children: {
          content: [
            { id: "qty", type: "number", configuration: { label: "Qty" } },
            {
              id: "total",
              type: "number",
              configuration: { label: "Total" },
              rules: { value: { formula: "row.qty * 10", run: "browser" } }
            }
          ]
        }
      },
      {
        id: "grand",
        type: "number",
        configuration: { label: "Grand" },
        rules: { value: 'sum(pluck(items, "total"))' }
      },
      { id: "grand2", type: "number", configuration: { label: "Grand 2" }, rules: { value: "grand + 0" } }
    ]);
    const run = server(definition, { "items[0].qty": 50, "items[0].total": 1 });
    expect(run.values).toMatchObject({ "items[0].total": 1, grand: 1, grand2: 1 });
    expect(run.clientDerived).toEqual(["grand", "grand2", "items[0].total"]);
  });

  it("lists an entry calculation over a form calculation kept as sent", () => {
    const definition = formOf([
      { id: "rate", type: "number", configuration: { label: "Rate" }, rules: { value: "host.rate" } },
      {
        id: "items",
        type: "repeatingSection",
        configuration: { label: "Items" },
        collection: { itemFields: ["qty", "total", "plain"] },
        children: {
          content: [
            { id: "qty", type: "number", configuration: { label: "Qty" } },
            { id: "total", type: "number", configuration: { label: "Total" }, rules: { value: "row.qty * rate" } },
            { id: "plain", type: "number", configuration: { label: "Plain" }, rules: { value: "row.qty * 2" } }
          ]
        }
      }
    ]);
    const run = server(definition, { rate: 0.01, "items[0].qty": 50, "items[1].qty": 5 });
    expect(run.clientDerived).toEqual(["rate", "items[0].total", "items[1].total"]);
  });
});
