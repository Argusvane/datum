import { describe, expect, it } from "vitest";

import { buildRenderOutput } from "../../form-engine/render/core/render-orchestrator.js";
import { ComponentTree } from "../../form-engine/core/tree/component-tree.js";
import { FormStateStore } from "../../form-engine/core/state/form-state.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { DataSourceResolver } from "../../form-engine/render/core/component-options.js";
import type { FormError } from "../../form-engine/core/errors/form-error.js";
import type { EffectiveNodeState } from "../../form-engine/core/state/effective-state.js";

/**
 * Where a grid's too-few-rows error (`rows.min`) goes: the first control that can take focus in
 * the first drawn row that is not filled, as validation counts a filled row (a cell with an
 * answer `required` would accept); the grid itself, whose Add button the renderer focuses, only
 * when no such row is drawn. Every other error of the grid's own keeps the grid.
 */

const resolver: DataSourceResolver = { resolveDataSource: async () => undefined };

const root = (cells: ComponentNode[]): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "name", type: "text", configuration: { label: "Name" } },
      {
        id: "lines",
        type: "dataGrid",
        configuration: { label: "Lines", minRows: 2 },
        collection: { collectionPath: "items" },
        children: { content: cells }
      }
    ]
  }
});

const CELLS: ComponentNode[] = [
  { id: "sent", type: "tickbox", configuration: { label: "Sent" } },
  { id: "sku", type: "text", configuration: { label: "Sku" } },
  { id: "qty", type: "number", configuration: { label: "Qty" } }
];

const rowsError = (code: string): FormError => ({
  id: "e1",
  code,
  componentId: "lines",
  path: { segments: [{ key: "items" }] },
  stage: "field-constraints",
  source: "client",
  parameters: { min: 2, max: 2, count: 1 }
});

async function targetOf(
  values: Record<string, unknown>,
  options: {
    code?: string;
    cells?: ComponentNode[];
    kinds?: Record<string, string>;
    rowStateOf?: (entry: string, componentId: string) => EffectiveNodeState | undefined;
  } = {}
) {
  const form = root(options.cells ?? CELLS);
  const output = await buildRenderOutput({
    mode: "interactive",
    root: form,
    state: { ...new FormStateStore("en").snapshot(), values },
    resolver,
    errors: [rowsError(options.code ?? "rows.min")],
    componentTree: new ComponentTree(form),
    kinds: options.kinds ?? { tickbox: "checkbox" },
    ...(options.rowStateOf !== undefined ? { rowStateOf: options.rowStateOf } : {})
  });
  const entry = output.meta.errorSummary.entries[0];
  return {
    entry: [entry?.componentId, entry?.targetPath],
    focus: [output.meta.firstErrorFocus?.targetComponentId, output.meta.firstErrorFocus?.targetPath]
  };
}

describe("where a grid's too-few-rows error goes", () => {
  it("goes to the first control of the first drawn row that is not filled", async () => {
    // Row 1 holds an answer; row 2 holds blank text and an unticked box (read as a checkbox through `kinds`).
    const values = {
      "items[0].sent": false,
      "items[0].sku": "a",
      "items[0].qty": undefined,
      "items[1].sent": false,
      "items[1].sku": "  ",
      "items[1].qty": undefined
    };
    expect(await targetOf(values)).toEqual({ entry: ["lines", "items[1].sent"], focus: ["lines", "items[1].sent"] });
    // The first row is the unfilled one when none holds an answer.
    expect((await targetOf({ "items[0].sku": "", "items[0].sent": false, "items[0].qty": undefined })).entry).toEqual([
      "lines",
      "items[0].sent"
    ]);
  });

  it("reads each cell by its type through the kinds map: an unticked box of a mapped type fills no row", async () => {
    const values = { "items[0].sent": false, "items[0].sku": undefined, "items[0].qty": undefined };
    expect((await targetOf(values)).entry).toEqual(["lines", "items[0].sent"]);
    // Without the map the type is not a checkbox: `false` is an answer like any other, and the row is filled.
    expect((await targetOf(values, { kinds: {} })).entry).toEqual(["lines", "lines"]);
    expect((await targetOf({ ...values, "items[0].sent": true })).entry).toEqual(["lines", "lines"]);
  });

  it("goes to the grid when every drawn row is filled, or none is drawn", async () => {
    const filled = { "items[0].sent": false, "items[0].sku": "a", "items[0].qty": 0 };
    expect(await targetOf(filled)).toEqual({ entry: ["lines", "lines"], focus: ["lines", "lines"] });
    expect((await targetOf({})).entry).toEqual(["lines", "lines"]);
  });

  it("passes over a control that cannot take focus, and a row that has none", async () => {
    const values = {
      "items[0].sent": false,
      "items[0].sku": "",
      "items[0].qty": undefined,
      "items[1].sent": false,
      "items[1].sku": "",
      "items[1].qty": undefined
    };
    const state = (visible: boolean, enabled: boolean): EffectiveNodeState => ({
      visible,
      disabled: !enabled,
      readonly: false,
      runValidation: visible,
      requiredApplies: visible,
      submitValue: visible,
      clearValue: false
    });
    // In row 1 the box is hidden and the text disabled: the number is the first that takes focus.
    const partly = await targetOf(values, {
      rowStateOf: (entry, id) => {
        if (entry !== "items[0]" || id === "qty") {
          return undefined;
        }
        return id === "sent" ? state(false, true) : state(true, false);
      }
    });
    expect(partly.entry).toEqual(["lines", "items[0].qty"]);
    // Row 1 with nothing to focus: the next unfilled row.
    const none = await targetOf(values, {
      rowStateOf: (entry) => (entry === "items[0]" ? state(false, true) : undefined)
    });
    expect(none.entry).toEqual(["lines", "items[1].sent"]);
  });

  it("leaves a grid nested in the row out of the row's cells", async () => {
    const cells: ComponentNode[] = [
      {
        id: "inner",
        type: "dataGrid",
        configuration: { label: "Inner" },
        collection: { collectionPath: "inner" },
        children: { content: [{ id: "x", type: "text", configuration: { label: "X" } }] }
      },
      { id: "sku", type: "text", configuration: { label: "Sku" } }
    ];
    const values = { "items[0].sku": "", "inner[0].x": "held" };
    expect((await targetOf(values, { cells })).entry).toEqual(["lines", "items[0].sku"]);
  });

  it("keeps the grid for its other errors", async () => {
    const values = { "items[0].sent": false, "items[0].sku": "", "items[0].qty": undefined };
    expect(await targetOf(values, { code: "rows.max" })).toEqual({
      entry: ["lines", "lines"],
      focus: ["lines", "lines"]
    });
  });
});
