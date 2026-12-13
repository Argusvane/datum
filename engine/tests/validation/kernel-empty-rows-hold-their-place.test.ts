// @vitest-environment jsdom
// `rowIndex()` and `rowCount()` count the entries holding a submitted answer, in the browser and on
// the server, in rules and calculations alike: a row left empty, or one whose every answer the
// hidden-value policy withheld, is no entry to either (and so not to the values a server stores).
// A grid's `rows.min` still counts every row the person had: the browser posts such a row as `{}`.
// A row whose answers were all withheld is a row all the same, to the server as to the browser: its
// cells are checked up to the grid's row cap, and a submission past the cap is refused.
import { afterEach, describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { createInProcessWasmValidationHost } from "../../form-engine/validation/wasm/in-process-host.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";
import { stringifyComponentPath } from "../../form-engine/core/tree/component-path.js";
import { runtimeOf, unmountAll } from "../live-chrome-harness.js";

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
    values: outcome.values as Record<string, unknown>
  };
}

const browserCodes = (runtime: FormRuntime): string[] =>
  runtime
    .errors()
    .map((error) => `${error.componentId}:${error.code}:${error.path ? stringifyComponentPath(error.path) : ""}`)
    .sort();

/** The values the browser posts: rows whole, an empty row as `{}` (what `submit` sends). */
function envelopeOf(runtime: FormRuntime): Record<string, unknown> {
  const inner = runtime as unknown as {
    withRowsWhole(values: Record<string, unknown>, drawn: Record<string, unknown>): Record<string, unknown>;
    drawnRowsView(): Record<string, unknown>;
  };
  return inner.withRowsWhole(runtime.submittableValues(), inner.drawnRowsView());
}

const SUBMIT_CONTEXT = {
  form: { id: "f", version: "1" },
  client: { runtimeVersion: "0", rendererVersion: "0", schemaVersion: "1" }
};

describe("an empty middle row is no entry, on both sides", () => {
  const definition = formOf([
    {
      id: "items",
      type: "repeatingSection",
      configuration: { label: "Items" },
      collection: { itemFields: ["qty", "share", "pos"] },
      children: {
        content: [
          { id: "qty", type: "number", configuration: { label: "Qty" } },
          { id: "share", type: "number", configuration: { label: "Share" }, rules: { value: "row.qty / rowCount()" } },
          {
            id: "pos",
            type: "number",
            configuration: { label: "Line" },
            rules: { value: "if row.qty != null then rowIndex()" }
          }
        ]
      }
    } as unknown as ComponentNode,
    { id: "maxshare", type: "number", configuration: { label: "Max" }, rules: { value: 'max(pluck(items, "share"))' } },
    { id: "note", type: "text", configuration: { label: "Note" }, rules: { requiredWhen: "maxshare > 4" } }
  ]);

  function filled(sandboxed: boolean): FormRuntime {
    const modes = new SubmissionModeRegistry();
    modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
    const runtime = new FormRuntime(definition, {
      submissionModes: modes,
      today: "2026-12-04",
      validationPipeline: new ValidationPipeline([createFieldConstraintsStage(definition.root)]),
      ...(sandboxed ? { wasmValidationHost: createInProcessWasmValidationHost([]) } : {})
    } as never);
    const rows = runtime as unknown as { addRow(path: string): number };
    rows.addRow("items");
    rows.addRow("items");
    rows.addRow("items");
    runtime.setValue("items[0].qty", 9);
    runtime.setValue("items[2].qty", 9);
    return runtime;
  }

  it("works out rowIndex() and rowCount() over the entries holding an answer", async () => {
    const runtime = filled(false);
    await runtime.validate();
    expect(browserCodes(runtime)).toEqual(["note:required:note"]);
    const sent = envelopeOf(runtime);
    expect(sent["items"]).toEqual([{ qty: 9, share: 4.5, pos: 1 }, {}, { qty: 9, share: 4.5, pos: 2 }]);
    const judged = server(definition, sent);
    expect(judged.errors).toEqual(["note:required:note"]);
    runtime.setValue("note", "two lines");
    await runtime.validate();
    expect(browserCodes(runtime)).toEqual([]);
    const accepted = server(definition, envelopeOf(runtime));
    expect(accepted.errors).toEqual([]);
    expect(accepted.values).toMatchObject({ "items[2].share": 4.5, "items[2].pos": 2, maxshare: 4.5 });
  });

  it("is accepted end to end through the in-page sandbox", async () => {
    const runtime = filled(true);
    runtime.setValue("note", "two lines");
    expect(await runtime.validate()).toEqual([]);
    const result = await runtime.submit("submit", SUBMIT_CONTEXT);
    expect(result.accepted).toBe(true);
  });
});

for (const kind of ["dataGrid", "repeatingSection"] as const) {
  describe(`a row whose answers are all withheld is no entry, on both sides (${kind})`, () => {
    const definition = formOf([
      { id: "brief", type: "checkbox", configuration: { label: "Brief" } } as ComponentNode,
      {
        id: "items",
        type: kind,
        configuration: { label: "Lines" },
        collection: { collectionPath: "items" },
        children: {
          content: [
            { id: "note", type: "text", configuration: { label: "Note" }, rules: { visibleWhen: "not(brief)" } },
            { id: "tag", type: "text", configuration: { label: "Tag" }, rules: { validWhen: "rowIndex() = 2" } },
            {
              id: "x",
              type: "text",
              configuration: { label: "Second line detail" },
              rules: { visibleWhen: "rowIndex() = 2" }
            }
          ]
        }
      } as unknown as ComponentNode
    ]);

    it("judges the second row as the first, and stores what the browser sent", async () => {
      const runtime = runtimeOf(definition);
      runtime.setValues({ "items[0].note": "typed before brief", "items[1].tag": "second", "items[1].x": "detail" });
      runtime.setValue("brief", true);
      await runtime.validate();
      expect(browserCodes(runtime)).toEqual(["tag:rule:items[1].tag"]);
      const sent = envelopeOf(runtime);
      expect(sent["items"]).toEqual([{}, { tag: "second" }]);
      const judged = server(definition, sent);
      expect(judged.errors).toEqual(["tag:rule:items[1].tag"]);
      // The same answers as flat keys, as a server stores them, are judged the same way.
      expect(server(definition, { brief: true, "items[1].tag": "second" }).errors).toEqual(["tag:rule:items[1].tag"]);
      // A forged answer in the first row is withheld and moves nothing.
      expect(server(definition, { brief: true, "items[0].note": "x", "items[1].tag": "second" }).errors).toEqual([
        "tag:rule:items[1].tag"
      ]);
      // Fixed: both accept, and the server keeps the row's answers.
      runtime.setValue("items[1].tag", "");
      runtime.setValue("items[1].tag", undefined);
      await runtime.validate();
      expect(browserCodes(runtime)).toEqual([]);
      expect(server(definition, envelopeOf(runtime)).errors).toEqual([]);
    });
  });
}

describe("a grid's rows whose every cell is hidden", () => {
  const definition = formOf([
    { id: "brief", type: "checkbox", configuration: { label: "Brief" } } as ComponentNode,
    {
      id: "items",
      type: "dataGrid",
      configuration: { label: "Lines", minRows: 2, initialRows: 2 },
      collection: { collectionPath: "items" },
      children: {
        content: [{ id: "note", type: "text", configuration: { label: "Note" }, rules: { visibleWhen: "not(brief)" } }]
      }
    } as unknown as ComponentNode
  ]);

  it("are posted as {} and do not count toward rows.min, which counts the rows that hold an answer", async () => {
    const runtime = runtimeOf(definition);
    runtime.setValues({ "items[0].note": "a", "items[1].note": "b" });
    runtime.setValue("brief", true);
    await runtime.validate();
    const sent = envelopeOf(runtime);
    expect(sent["items"]).toEqual([{}, {}]);
    expect(server(definition, sent).errors).toEqual(browserCodes(runtime));
    expect(server(definition, sent).errors.some((error) => error.includes("rows.min"))).toBe(true);
  });
});

describe("a grid cell's per-row validWhen after many rows of withheld answers", () => {
  const definition = formOf([
    { id: "brief", type: "checkbox", configuration: { label: "Brief" } } as ComponentNode,
    {
      id: "items",
      type: "dataGrid",
      configuration: { label: "Lines" },
      collection: { collectionPath: "items" },
      children: {
        content: [
          { id: "note", type: "text", configuration: { label: "Note" }, rules: { visibleWhen: "not(brief)" } },
          { id: "qty", type: "number", configuration: { label: "Qty" }, rules: { validWhen: "component <= 5" } }
        ]
      }
    } as unknown as ComponentNode
  ]);

  const sent = (withheldRows: number): Record<string, unknown> => {
    const values: Record<string, unknown> = { brief: true };
    for (let at = 0; at < withheldRows; at += 1) {
      values[`items[${at}].note`] = "withheld";
    }
    values[`items[${withheldRows}].qty`] = 999;
    return values;
  };

  it("is read in the last row a grid may hold", () => {
    expect(server(definition, sent(499)).errors).toEqual(["qty:rule:items[499].qty"]);
  });

  it("is not passed over in a row past the cap: such rows are rows, and too many are refused", () => {
    // A row whose every answer is withheld is a row the person had (the browser posts it as
    // `{}`), so 500 of them and one more are 501 rows: refused, never accepted unchecked.
    expect(server(definition, sent(500)).errors).toEqual(["items:rows.max:items"]);
  });
});
