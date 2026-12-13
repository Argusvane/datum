// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { createDataGridFeature } from "../../form-engine/render/live/data-grid.js";
import { definitionOf, mounted, quiet, runtimeOf, settled, unmountAll } from "../live-chrome-harness.js";

/*
 * A grid row's Remove, Move up and Move down act on the row they were drawn for, found by its
 * entry key when pressed: a second press before the next draw acts on that same row where it is
 * now, never on whichever row has moved into its old place.
 */

afterEach(unmountAll);

const form = definitionOf([
  {
    id: "items",
    type: "dataGrid",
    configuration: { label: "Items", initialRows: 0, canReorder: true, layout: "table" },
    collection: { collectionPath: "items" },
    children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
  }
]);

async function gridOf(skus: string[]) {
  quiet();
  const runtime = runtimeOf(form);
  runtime.addRows(
    "items",
    skus.map((sku) => ({ sku }))
  );
  const m = await mounted(form, { runtime, features: [createDataGridFeature()] });
  const button = (row: number, action: string): HTMLButtonElement => {
    const rows = m.root.querySelectorAll<HTMLElement>("[data-row-index]");
    return rows[row]!.querySelector<HTMLButtonElement>(`[data-row-action="${action}"]`)!;
  };
  const skusNow = () => runtime.rows("items").map((row) => row.sku);
  return { m, button, skusNow };
}

describe("a double press on one row's button", () => {
  it("Remove removes that row only", async () => {
    const { m, button, skusNow } = await gridOf(["A", "B", "C"]);
    const remove = button(0, "remove");
    remove.click();
    remove.click();
    await settled(m.form);
    expect(skusNow()).toEqual(["B", "C"]);
  });

  it("Move up moves that row up twice", async () => {
    const { m, button, skusNow } = await gridOf(["A", "B", "C"]);
    const up = button(2, "up");
    up.click();
    up.click();
    await settled(m.form);
    expect(skusNow()).toEqual(["C", "A", "B"]);
  });

  it("Move down moves that row down twice, and no further than the end", async () => {
    const { m, button, skusNow } = await gridOf(["A", "B", "C"]);
    const down = button(0, "down");
    down.click();
    down.click();
    down.click();
    await settled(m.form);
    expect(skusNow()).toEqual(["B", "C", "A"]);
  });
});
