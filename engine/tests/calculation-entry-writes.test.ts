import { describe, expect, it } from "vitest";

import type { FormDefinition } from "../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../form-engine/runtime/browser/form-runtime.js";
import { ValidationPipeline } from "../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../form-engine/validation/wasm/portable-kernel.js";
import { formulaFunctionSignatures } from "../form-engine/core/expressions/function-table.js";

/*
 * A calculation that writes an entry's answer (`items[3].t1`, which no component owns) is read by
 * the calculations after it in the same pass: the next link of a chain in the same row, a total
 * over the section, and a row reading that total. The pass brings only the entries written up to
 * date, and must read what reading every answer again would: each step's answers are checked
 * against the sums worked out here, and against the kernel's own working out of the same inputs.
 */

const num = (id: string, rules?: Record<string, unknown>) => ({
  id,
  type: "number",
  configuration: { label: id },
  ...(rules !== undefined ? { rules } : {})
});

function open(): FormRuntime {
  const definition = {
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          num("total", { value: 'sum(pluck(items, "t2"))' }),
          num("entries", { value: "count(items)" }),
          {
            id: "items",
            type: "repeatingSection",
            configuration: { label: "Items" },
            collection: { collectionPath: "items" },
            children: {
              content: [
                num("qty"),
                num("price"),
                num("t1", { value: "row.qty * row.price" }),
                num("t2", { value: "row.t1 + 1" }),
                num("share", { value: "row.t2 / total" }),
                num("big", { value: "if row.qty > 2 then row.t2" })
              ]
            }
          }
        ]
      }
    }
  } as unknown as FormDefinition;
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    today: "2026-12-04",
    validationPipeline: new ValidationPipeline([])
  });
}

/** What the calculations come to over rows of `qty` and `price`, worked out here. */
function expected(rows: Array<{ qty?: number; price?: number }>): Record<string, unknown> {
  const t2 = rows.map((row) => (row.qty ?? NaN) * (row.price ?? NaN) + 1);
  const total = t2.filter((value) => Number.isFinite(value)).reduce((sum, value) => sum + value, 0);
  const out: Record<string, unknown> = { total, entries: rows.length };
  rows.forEach((row, index) => {
    // A calculation that comes to no number submits nothing.
    out[`items[${index}].t2`] = Number.isFinite(t2[index]) ? t2[index] : undefined;
    out[`items[${index}].share`] = Number.isFinite(t2[index]) ? (t2[index] as number) / total : undefined;
    out[`items[${index}].big`] = (row.qty ?? 0) > 2 ? t2[index] : undefined;
  });
  return out;
}

function worked(runtime: FormRuntime, keys: readonly string[]): Record<string, unknown> {
  const values = runtime.submittableValues();
  const json = JSON.parse(JSON.stringify(values)) as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, json[key]]));
}

function kernelWorked(runtime: FormRuntime, keys: readonly string[]): Record<string, unknown> {
  const inputs = Object.fromEntries(
    Object.entries(runtime.submittableValues()).filter(([key]) => /^items\[\d+\]\.(qty|price)$/.test(key))
  );
  const outcome = runKernel(
    { formId: "f", values: inputs, locale: "en", form: runtime.definition().root, today: "2026-12-04" } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  ) as { values?: Record<string, unknown> };
  const json = JSON.parse(JSON.stringify(outcome.values ?? {})) as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, json[key]]));
}

describe("calculations that write an entry's answer, read again in the same pass", () => {
  it("settle a chain in each row, a total over the rows and the rows reading that total, step by step", () => {
    const runtime = open();
    const rows: Array<{ qty?: number; price?: number }> = [
      { qty: 1, price: 2 },
      { qty: 3, price: 4 },
      { qty: 5, price: 0.5 },
      { qty: 2, price: 10 }
    ];
    runtime.addRows("items", rows);
    const check = (): void => {
      const want = expected(rows);
      const keys = Object.keys(want);
      const got = worked(runtime, keys);
      expect(got).toEqual(JSON.parse(JSON.stringify(want)));
      expect(kernelWorked(runtime, keys)).toEqual(got);
    };
    check();
    runtime.setValue("items[1].qty", 7);
    rows[1] = { qty: 7, price: 4 };
    check();
    // A row's chain goes empty, and its answer under `big` goes with it.
    runtime.setValue("items[2].qty", undefined);
    rows[2] = { price: 0.5 };
    check();
    runtime.setValue("items[3].qty", 4);
    rows[3] = { qty: 4, price: 10 };
    check();
    runtime.removeRow("items", 0);
    rows.splice(0, 1);
    check();
    runtime.addRow("items", { qty: 6, price: 1.5 });
    rows.push({ qty: 6, price: 1.5 });
    check();
    runtime.setValues({ "items[0].price": 2, "items[3].qty": 1 });
    rows[0] = { qty: 7, price: 2 };
    rows[3] = { qty: 1, price: 1.5 };
    check();
  });
});
