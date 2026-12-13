import { describe, expect, it } from "vitest";

import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";

/*
 * A write past a collection's last row adds the rows up to it, each holding a key per field. A
 * prefill written key by key grows the collection once per row; each growth reads only the rows it
 * added, and leaves the collection as one list of those rows written whole would: every row with
 * every field, the rows before it keeping their keys.
 */

const FIELDS = ["sku", "qty", "note"];

function open(type: "repeatingSection" | "dataGrid"): FormRuntime {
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
          {
            id: "items",
            type,
            configuration: { label: "Items", ...(type === "dataGrid" ? { initialRows: 1 } : {}) },
            collection: { collectionPath: "items" },
            children: {
              content: [
                { id: "sku", type: "text", configuration: { label: "SKU" } },
                { id: "qty", type: "number", configuration: { label: "Qty" } },
                { id: "note", type: "text", configuration: { label: "Note" } }
              ]
            }
          }
        ]
      }
    }
  } as unknown as FormDefinition;
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, { submissionModes: modes, validationPipeline: new ValidationPipeline([]) });
}

/** The state's keys for the collection's entries, in the order the state holds them. */
const entryKeysOf = (runtime: FormRuntime): string[] =>
  Object.keys(runtime.state().values).filter((key) => key.startsWith("items["));

describe("rows added by a write past the last row", () => {
  for (const type of ["repeatingSection", "dataGrid"] as const) {
    it(`gives every row added a key per field, and leaves the rows before it as they were (${type})`, () => {
      const runtime = open(type);
      const opened = runtime.entryKeys("items");
      // Out of order, with gaps: row 4 first, then row 1, then row 6 one field at a time.
      runtime.setValues({ "items[4].qty": 4, "items[1].sku": "B" });
      runtime.setValue("items[6].note", "last");
      runtime.setValue("items[6].sku", "G");

      const rows = runtime.rows("items");
      expect(rows).toHaveLength(7);
      for (const row of rows) {
        expect(Object.keys(row)).toEqual(FIELDS);
      }
      expect(rows[1]).toEqual({ sku: "B", qty: undefined, note: undefined });
      expect(rows[4]).toEqual({ sku: undefined, qty: 4, note: undefined });
      expect(rows[6]).toEqual({ sku: "G", qty: undefined, note: "last" });
      // Every row's every field is a key of the answers, each row once.
      const keys = entryKeysOf(runtime);
      expect(new Set(keys).size).toBe(keys.length);
      expect([...keys].sort()).toEqual(
        Array.from({ length: 7 }, (_, row) => FIELDS.map((field) => `items[${row}].${field}`))
          .flat()
          .sort()
      );
      // The rows there before the writes keep their keys; each row has its own.
      const entries = runtime.entryKeys("items");
      expect(entries.slice(0, opened.length)).toEqual(opened);
      expect(new Set(entries).size).toBe(7);

      // A row added after the growth is written from the collection's own rows: they hold every field too.
      runtime.addRow("items", { sku: "H" });
      const after = runtime.rows("items");
      expect(after).toHaveLength(8);
      expect(after.slice(0, 7)).toEqual(rows);
      expect(after[7]).toEqual({ sku: "H", qty: undefined, note: undefined });
      expect(entryKeysOf(runtime)).toHaveLength(8 * FIELDS.length);
    });
  }

  it("leaves the same rows as the list written whole", () => {
    const byKey = open("repeatingSection");
    const whole = open("repeatingSection");
    const list = Array.from({ length: 40 }, (_, row) => ({ sku: `S${row}`, qty: row, note: `n${row}` }));
    const keys: Record<string, unknown> = {};
    list.forEach((row, index) => {
      for (const field of FIELDS) {
        keys[`items[${index}].${field}`] = row[field as keyof typeof row];
      }
    });
    byKey.setValues(keys);
    whole.setValues({ items: list });
    expect(byKey.rows("items")).toEqual(whole.rows("items"));
    expect(byKey.submittableValues()).toEqual(whole.submittableValues());
  });
});
