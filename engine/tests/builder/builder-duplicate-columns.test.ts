import { describe, expect, it } from "vitest";

import type { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { fill, runtimeFor, server } from "../both-sides-harness.js";
import { definitionOf, field, grid, group, rowBuilder, rulesOf } from "../fixtures/row-forms.js";

/**
 * A copied section stores its rows under the copies' keys, so a copied rule that reads one of its
 * columns (`pluck(<section>, "<key>")`) names the copy's key. A section that was not copied is read
 * as it was, whoever reads it.
 */

const budget = (): BuilderController =>
  rowBuilder(
    group("fieldset", "block", [
      grid("items", [field("qty"), field("price"), field("line", { value: "row.qty * row.price" })]),
      field("total", { value: 'sum(pluck(items, "line"))' })
    ])
  );

describe("a duplicate of a group that holds a grid and its total", () => {
  it("adds up its own rows, in the browser and on the server, and leaves the original's", () => {
    const controller = budget();
    const before = JSON.stringify(controller.snapshot());
    expect(controller.duplicate("block")).toBe("block_2");
    expect(rulesOf(controller)).toEqual({
      line: { value: "row.qty * row.price" },
      total: { value: 'sum(pluck(items, "line"))' },
      line_2: { value: "row.qty_2 * row.price_2" },
      total_2: { value: 'sum(pluck(items_2, "line_2"))' }
    });
    const definition = definitionOf(controller);
    const runtime = runtimeFor(definition);
    fill(runtime, [
      { do: "addRow", at: "items" },
      { do: "set", path: "items[0].qty", value: 3 },
      { do: "set", path: "items[0].price", value: 5 },
      { do: "addRow", at: "items_2" },
      { do: "set", path: "items_2[0].qty_2", value: 2 },
      { do: "set", path: "items_2[0].price_2", value: 7 }
    ]);
    expect(runtime.state().values).toMatchObject({ total: 15, total_2: 14 });
    const judged = server(definition, {
      items: [{ qty: 3, price: 5, line: 15 }],
      total: 15,
      items_2: [{ qty_2: 2, price_2: 7, line_2: 14 }],
      total_2: 14
    });
    expect(judged.errors).toEqual([]);
    controller.undo();
    expect(JSON.stringify(controller.snapshot())).toBe(before);
  });

  it("reads the column by the data key its field keeps, which the copy does not change", () => {
    const controller = rowBuilder(
      group("fieldset", "block", [
        grid("items", [field("line", undefined, { dataKey: "amount" })]),
        field("total", { value: { formula: "sum(pluck(items, 'amount'))", run: "both" } })
      ])
    );
    controller.duplicate("block");
    expect(rulesOf(controller).total_2).toEqual({ value: { formula: "sum(pluck(items_2, 'amount'))", run: "both" } });
  });
});

describe("a duplicate of a group whose total reads one entry by its place", () => {
  it("reads the copy's key in the copied grid's entry, and gives a value", () => {
    const controller = rowBuilder(
      group("fieldset", "block", [
        grid("items", [field("line")]),
        field("total", { value: 'items.0.line + sum(pluck(items, "line"))' })
      ])
    );
    controller.duplicate("block");
    expect(rulesOf(controller)).toEqual({
      total: { value: 'items.0.line + sum(pluck(items, "line"))' },
      total_2: { value: 'items_2.0.line_2 + sum(pluck(items_2, "line_2"))' }
    });
    const runtime = runtimeFor(definitionOf(controller));
    fill(runtime, [
      { do: "addRow", at: "items_2" },
      { do: "set", path: "items_2[0].line_2", value: 4 }
    ]);
    expect(runtime.state().values.total_2).toBe(8);
    // A copied total alone still reads the entry of the grid beside it.
    controller.duplicate("total");
    expect(rulesOf(controller).total_3).toEqual({ value: 'items.0.line + sum(pluck(items, "line"))' });
  });
});

describe("a duplicate that copies no section, or reads one it did not copy", () => {
  it("follows a cell that plucks a column of its own grid when the grid is copied", () => {
    const controller = rowBuilder(
      grid("items", [field("part"), field("share", { visibleWhen: 'sum(pluck(items, "part")) > 0' })])
    );
    controller.duplicate("items");
    expect(rulesOf(controller).share_2).toEqual({ visibleWhen: 'sum(pluck(items_2, "part_2")) > 0' });
  });

  it("keeps a copied cell reading the original grid's column", () => {
    const controller = rowBuilder(
      grid("items", [field("part", { validWhen: 'sum(pluck(items, "part")) < 100 and row.part > 0' })])
    );
    controller.duplicate("part");
    // The grid is the same one, and its column is still the original's; the row's own key follows.
    expect(rulesOf(controller).part_2).toEqual({ validWhen: 'sum(pluck(items, "part")) < 100 and row.part_2 > 0' });
  });

  it("keeps a copied total reading the grid beside it", () => {
    const controller = budget();
    controller.duplicate("total");
    expect(rulesOf(controller).total_2).toEqual({ value: 'sum(pluck(items, "line"))' });
  });
});
