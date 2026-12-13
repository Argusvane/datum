// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";

import { createDataGridFeature } from "../../form-engine/render/live/data-grid.js";
import { definitionOf, mounted, quiet, runtimeOf, settled, type, unmountAll } from "../live-chrome-harness.js";

/*
 * While a submission is in flight the renderer refuses every change to the answers, not only
 * through `inert` (a browser without it, a programmatic click): a typed answer, and the data
 * grid's Add, Remove and Move buttons, which change nothing until the form is no longer busy.
 */

afterEach(unmountAll);

const form = definitionOf([
  {
    id: "items",
    type: "dataGrid",
    configuration: { label: "Items", initialRows: 0, canReorder: true, layout: "table" },
    collection: { collectionPath: "items" },
    children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
  },
  { id: "name", type: "text", configuration: { label: "Name" } }
]);

const rowButton = (root: ShadowRoot, row: number, action: string): HTMLButtonElement => {
  const rows = root.querySelectorAll<HTMLElement>("[data-row-index]");
  return rows[row]!.querySelector<HTMLButtonElement>(`[data-row-action="${action}"]`)!;
};

it("refuses the grid's row buttons while the form is submitting, as it refuses a typed answer", async () => {
  quiet();
  const runtime = runtimeOf(form);
  runtime.addRows("items", [{ sku: "A" }, { sku: "B" }]);
  const m = await mounted(form, { runtime, features: [createDataGridFeature()] });
  const skus = () => runtime.rows("items").map((row) => row.sku);

  const add = m.root.querySelector<HTMLButtonElement>('[data-row-action="add"]')!;
  const remove = rowButton(m.root, 0, "remove");
  const moveDown = rowButton(m.root, 0, "down");
  const moveUp = rowButton(m.root, 1, "up");
  m.form.setBusy("submitting", true);
  await settled(m.form);

  type(m.root.querySelector<HTMLInputElement>('.datum-live-field[data-component-id="name"] input')!, "typed");
  add.click();
  remove.click();
  moveDown.click();
  moveUp.click();
  await settled(m.form);
  expect(runtime.state().values["name"] ?? "").toBe("");
  expect(skus()).toEqual(["A", "B"]);

  m.form.setBusy("submitting", false);
  await settled(m.form);
  rowButton(m.root, 0, "down").click();
  await settled(m.form);
  expect(skus()).toEqual(["B", "A"]);
});
