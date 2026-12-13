// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";
import type { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { stringifyComponentPath } from "../../form-engine/core/tree/component-path.js";
import { runtimeOf, settled, unmountAll } from "../live-chrome-harness.js";
import { mountDatum } from "../live-datum-kit.js";

/**
 * Rules on a cell of a repeating section or a data grid are read per entry: `row.` binds the
 * entry the cell sits in, so a cell is shown, required and read-only row by row, its answer left
 * out only in the rows where it is hidden, and the server judges each row the same way.
 */

afterEach(unmountAll);

const formOf = (children: ComponentNode[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as FormDefinition;

function server(definition: FormDefinition, values: Record<string, unknown>) {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today: "2026-12-04" } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return {
    errors: outcome.errors.map((error) => `${error.componentId}:${error.code}:${error.path ?? ""}`).sort(),
    values: outcome.values
  };
}

const codesOf = (runtime: FormRuntime): string[] =>
  runtime
    .errors()
    .map((error) => `${error.componentId}:${error.code}:${error.path ? stringifyComponentPath(error.path) : ""}`)
    .sort();

function sectionOf(kind: "dataGrid" | "repeatingSection", cells: unknown[]): ComponentNode {
  return (kind === "dataGrid"
    ? {
        id: "items",
        type: "dataGrid",
        configuration: { label: "Lines" },
        collection: { collectionPath: "items" },
        children: { content: cells }
      }
    : {
        id: "items",
        type: "repeatingSection",
        configuration: { label: "Lines" },
        collection: { itemFields: ["a", "b"] },
        children: { content: cells }
      }) as unknown as ComponentNode;
}

function addRows(runtime: FormRuntime, count: number): void {
  for (let at = 0; at < count; at += 1) {
    (runtime as unknown as { addRow(path: string): number }).addRow("items");
  }
}

for (const kind of ["dataGrid", "repeatingSection"] as const) {
  describe(`per-row rules on a cell (${kind})`, () => {
    it("shows a cell in the rows its visibleWhen holds for, and submits its answer only there", async () => {
      const definition = formOf([
        sectionOf(kind, [
          { id: "a", type: "checkbox", configuration: { label: "Has a second ID" } },
          { id: "b", type: "text", configuration: { label: "Second ID" }, rules: { visibleWhen: "row.a" } }
        ])
      ]);
      const runtime = runtimeOf(definition);
      addRows(runtime, 2);
      runtime.setValue("items[0].a", false);
      runtime.setValue("items[0].b", "HIDDEN-0");
      runtime.setValue("items[1].a", true);
      runtime.setValue("items[1].b", "SHOWN-1");

      expect(runtime.rowState("items[0]", "b")?.visible).toBe(false);
      expect(runtime.rowState("items[1]", "b")?.visible).toBe(true);
      const sent = runtime.submittableValues();
      expect(sent).not.toHaveProperty("items[0].b");
      expect(sent["items[1].b"]).toBe("SHOWN-1");
      expect(runtime.printableValues()).not.toHaveProperty("items[0].b");
      expect(runtime.printableValues()["items[1].b"]).toBe("SHOWN-1");

      const judged = server(definition, runtime.formValues());
      expect(judged.errors).toEqual([]);
      expect(judged.values).not.toHaveProperty("items[0].b");
      expect(judged.values?.["items[1].b"]).toBe("SHOWN-1");

      // Drawn per row: the hidden cell in row 1, the shown one in row 2 (the presentation tree
      // the readonly copy, the print and the Check answers page all read).
      const m = await mountDatum(definition, { runtime });
      await settled(m.form);
      const cell = (path: string) => m.root.querySelector(`.datum-live-field[data-value-path="${path}"]`);
      expect(cell("items[1].b")).not.toBeNull();
      expect(cell("items[0].b")).toBeNull();
      const values = Array.from(m.root.querySelectorAll<HTMLInputElement>("input")).map((input) => input.value);
      expect(values).toContain("SHOWN-1");
      expect(values).not.toContain("HIDDEN-0");
    });

    it("holds a cell to its requiredWhen in the rows it holds for, on both sides", async () => {
      const definition = formOf([
        sectionOf(kind, [
          { id: "a", type: "checkbox", configuration: { label: "Needs a reason" } },
          { id: "b", type: "text", configuration: { label: "Reason" }, rules: { requiredWhen: "row.a" } }
        ])
      ]);
      const runtime = runtimeOf(definition);
      addRows(runtime, 2);
      runtime.setValue("items[0].a", false);
      runtime.setValue("items[1].a", true);
      expect(runtime.rowRequired("items[0]", "b")).toBe(false);
      expect(runtime.rowRequired("items[1]", "b")).toBe(true);
      await runtime.validate();
      expect(codesOf(runtime)).toEqual(["b:required:items[1].b"]);
      expect(server(definition, runtime.submittableValues()).errors).toEqual(["b:required:items[1].b"]);

      runtime.setValue("items[1].b", "because");
      await runtime.validate();
      expect(codesOf(runtime)).toEqual([]);
      expect(server(definition, runtime.submittableValues()).errors).toEqual([]);
    });

    it("does not hold a required cell hidden in a row, and holds it where it shows", async () => {
      const definition = formOf([
        sectionOf(kind, [
          { id: "a", type: "checkbox", configuration: { label: "Has a second ID" } },
          {
            id: "b",
            type: "text",
            configuration: { label: "Second ID", required: true },
            rules: { visibleWhen: "row.a" }
          }
        ])
      ]);
      const runtime = runtimeOf(definition);
      addRows(runtime, 2);
      runtime.setValue("items[0].a", false);
      runtime.setValue("items[1].a", true);
      await runtime.validate();
      expect(codesOf(runtime)).toEqual(["b:required:items[1].b"]);
      expect(server(definition, runtime.submittableValues()).errors).toEqual(["b:required:items[1].b"]);
    });

    it("makes a cell read-only and disabled per row", () => {
      const definition = formOf([
        sectionOf(kind, [
          { id: "a", type: "checkbox", configuration: { label: "Lock" } },
          {
            id: "b",
            type: "text",
            configuration: { label: "Note" },
            rules: { readonlyWhen: "row.a", enabledWhen: "not(row.a)" }
          }
        ])
      ]);
      const runtime = runtimeOf(definition);
      addRows(runtime, 2);
      runtime.setValue("items[0].a", true);
      runtime.setValue("items[1].a", false);
      expect(runtime.rowState("items[0]", "b")).toMatchObject({ readonly: true, disabled: true, visible: true });
      expect(runtime.rowState("items[1]", "b")).toMatchObject({ readonly: false, disabled: false, visible: true });
    });
  });
}

describe("per-row rules: rowIndex(), a group hidden in a row, and a column-level reading", () => {
  it("reads rowIndex() for the entry, and hides a group's cells in the rows the group is hidden", () => {
    const definition = formOf([
      {
        id: "items",
        type: "repeatingSection",
        configuration: { label: "People" },
        collection: { collectionPath: "people" },
        children: {
          content: [
            { id: "name", type: "text", configuration: { label: "Name" } },
            {
              id: "extra",
              type: "fieldset",
              configuration: { label: "More" },
              rules: { visibleWhen: "rowIndex() > 1" },
              children: { content: [{ id: "note", type: "text", configuration: { label: "Note", required: true } }] }
            }
          ]
        }
      } as unknown as ComponentNode
    ]);
    const runtime = runtimeOf(definition);
    runtime.setValues({ "people[0].name": "A", "people[1].name": "B" });
    expect(runtime.rowState("people[0]", "note")?.visible).toBe(false);
    expect(runtime.rowState("people[1]", "note")?.visible).toBe(true);
    const judged = server(definition, runtime.submittableValues());
    expect(judged.errors).toEqual(["note:required:people[1].note"]);
  });
});

/** A section of lines whose cells carry a per-row Validate rule (see the describe below). */
function checkedSectionOf(kind: "dataGrid" | "repeatingSection"): FormDefinition {
  return formOf([
    sectionOf(kind, [
      {
        id: "qty",
        type: "number",
        configuration: { label: "Quantity", messages: { rule: "No more than the maximum" } },
        rules: { validWhen: "row.qty <= row.max" }
      },
      { id: "max", type: "number", configuration: { label: "Maximum" } },
      { id: "show", type: "checkbox", configuration: { label: "Has a note" } },
      {
        id: "note",
        type: "text",
        configuration: { label: "Note" },
        rules: { visibleWhen: "row.show", validWhen: 'component != "bad"' }
      },
      {
        id: "tag",
        type: "text",
        configuration: { label: "Tag" },
        rules: { validWhen: 'rowIndex() < rowCount() or component = "last"' }
      },
      {
        id: "code",
        type: "text",
        configuration: { label: "Code" },
        rules: { validWhen: { formula: 'row.code = "ok"', run: "server" } }
      }
    ])
  ]);
}

for (const kind of ["dataGrid", "repeatingSection"] as const) {
  describe(`a per-row validWhen on a cell (${kind})`, () => {
    it("refuses each failing row at its own key, on both sides, and skips the row where the cell is hidden", async () => {
      const definition = checkedSectionOf(kind);
      const runtime = runtimeOf(definition);
      addRows(runtime, 3);
      runtime.setValues({
        "items[0].qty": 5,
        "items[0].max": 3,
        "items[0].show": false,
        "items[0].note": "bad",
        "items[0].tag": "x",
        "items[0].code": "ok",
        "items[1].qty": 2,
        "items[1].max": 3,
        "items[1].show": true,
        "items[1].note": "bad",
        "items[1].tag": "y",
        "items[1].code": "no",
        "items[2].qty": 1,
        "items[2].max": 1,
        "items[2].show": true,
        "items[2].note": "fine",
        "items[2].tag": "z",
        "items[2].code": "ok"
      });
      await runtime.validate();
      // The server-scoped check is the server's alone; the hidden row's note is never judged.
      expect(codesOf(runtime)).toEqual(["note:rule:items[1].note", "qty:rule:items[0].qty", "tag:rule:items[2].tag"]);
      const sent = runtime.submittableValues();
      expect(server(definition, sent).errors).toEqual([
        "code:rule:items[1].code",
        "note:rule:items[1].note",
        "qty:rule:items[0].qty",
        "tag:rule:items[2].tag"
      ]);
      // A forged answer in the row where the note is hidden is withheld, not judged.
      expect(server(definition, { ...sent, "items[0].note": "bad" }).errors).toContain("qty:rule:items[0].qty");
      expect(server(definition, { ...sent, "items[0].note": "bad" }).errors).not.toContain("note:rule:items[0].note");

      // The live form draws each row's error on that row's cell only.
      const m = await mountDatum(definition, { runtime });
      await settled(m.form);
      const cell = (path: string) =>
        m.root.querySelector(`.datum-live-field[data-value-path="${path}"]`)?.textContent ?? "";
      expect(cell("items[0].qty")).toContain("No more than the maximum");
      expect(cell("items[1].qty")).not.toContain("No more than the maximum");
      expect(cell("items[2].qty")).not.toContain("No more than the maximum");

      // Fixed: both sides accept every row.
      runtime.setValues({
        "items[0].qty": 3,
        "items[1].note": "good",
        "items[2].tag": "last",
        "items[1].code": "ok"
      });
      await runtime.validate();
      expect(codesOf(runtime)).toEqual([]);
      expect(server(definition, runtime.submittableValues()).errors).toEqual([]);
    });

    it("does not check an empty answer, and counts only the rows holding an answer", async () => {
      const definition = checkedSectionOf(kind);
      const runtime = runtimeOf(definition);
      addRows(runtime, 2);
      runtime.setValues({ "items[0].max": 3, "items[0].tag": "only" });
      await runtime.validate();
      // `qty` is empty, so not checked; row 2 holds no answer, so row 1 is the last by rowCount().
      expect(codesOf(runtime)).toEqual(["tag:rule:items[0].tag"]);
      expect(server(definition, runtime.submittableValues()).errors).toEqual(["tag:rule:items[0].tag"]);
      runtime.setValue("items[1].tag", "last");
      await runtime.validate();
      expect(codesOf(runtime)).toEqual([]);
      expect(server(definition, runtime.submittableValues()).errors).toEqual([]);
    });
  });
}
