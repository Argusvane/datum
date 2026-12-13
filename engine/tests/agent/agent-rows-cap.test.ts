import { describe, expect, it } from "vitest";

import { rowsOf } from "../../form-engine/agent/builder/try-fields.js";
import { DATA_GRID_ROWS_CAP } from "../../form-engine/core/schema/data-grid.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { okOf, refusalOf } from "../fixtures/agent-builder.js";
import { tableRoot, tryPage, type TryPage } from "../fixtures/agent-builder-try-fakes.js";
import { AGENT_SINGLE_FORM, agentSetup } from "../fixtures/agent-form.js";

/**
 * The form agent's row tools under the runtime's row cap (`FormRuntime.rowsCap`, the host's
 * `rowsCap`): edit_rows and a whole-table set_answers hold a collection to the cap the runtime
 * was given, never to a fixed 500, and an undo puts a row back only within it. The builder's
 * `try_it` does the same over the tried runtime, the cap being the builder's (`rowsCap`).
 */

type Row = Record<string, unknown>;

/** The single form with its grid's bounds taken off (the cap alone holds it) and a repeating section beside it. */
function unbounded(configuration: Record<string, unknown> = {}): FormDefinition {
  const content = (AGENT_SINGLE_FORM.root.children as { content: ComponentNode[] }).content.map((node) =>
    node.id === "grid" ? { ...node, configuration: { label: "Expenses", initialRows: 0, ...configuration } } : node
  );
  const people = {
    id: "people",
    type: "repeatingSection",
    configuration: { label: "People" },
    collection: { collectionPath: "people", itemFields: ["person"] },
    children: { content: [{ id: "person", type: "text", configuration: { label: "Person" } }] }
  } as unknown as ComponentNode;
  return {
    ...AGENT_SINGLE_FORM,
    root: { ...AGENT_SINGLE_FORM.root, children: { content: [...content, people] } }
  };
}

const setupWith = (rowsCap: number | undefined, configuration: Record<string, unknown> = {}) =>
  agentSetup(unbounded(configuration), rowsCap !== undefined ? { deps: { rowsCap } } : {});

/** Fills `collection` to `count` rows through the runtime, as a person adding them would. */
function fill(setup: ReturnType<typeof agentSetup>, collection: string, count: number): void {
  const have = setup.runtime.rows(collection).length;
  if (count > have) {
    setup.runtime.addRows(
      collection,
      Array.from({ length: count - have }, () => ({}))
    );
  }
}

describe("edit_rows under the runtime's row cap", () => {
  it("adds rows up to a lowered cap and refuses the next with the cap as the limit", async () => {
    for (const collection of ["grid", "people"]) {
      const setup = setupWith(3);
      await setup.ok("edit_rows", { collection, action: "add", count: 3 });
      expect(setup.runtime.rows(collection)).toHaveLength(3);
      const refusal = await setup.refused("edit_rows", { collection, action: "add" });
      expect(refusal).toMatchObject({
        code: "rows-limit",
        hint: "The table allows between 0 and 3 rows; it has 3.",
        details: { collection, min: 0, max: 3, rows: 3, asked: 4 }
      });
      expect(setup.runtime.rows(collection)).toHaveLength(3);
    }
  });

  it("refuses a count that would pass the cap before any row is added", async () => {
    const setup = setupWith(3);
    const refusal = await setup.refused("edit_rows", { collection: "grid", action: "add", count: 4 });
    expect(refusal).toMatchObject({ code: "rows-limit", details: { max: 3, rows: 0, asked: 4 } });
    expect(setup.runtime.rows("grid")).toHaveLength(0);
  });

  it("adds past 500 where the host raised the cap, and stops at the raised cap", async () => {
    const setup = setupWith(DATA_GRID_ROWS_CAP + 2);
    fill(setup, "grid", DATA_GRID_ROWS_CAP);
    const added = await setup.ok("edit_rows", { collection: "grid", action: "add", count: 2 });
    expect((added.rows as Row).count).toBe(DATA_GRID_ROWS_CAP + 2);
    const refusal = await setup.refused("edit_rows", { collection: "grid", action: "add" });
    expect(refusal).toMatchObject({
      code: "rows-limit",
      details: { max: DATA_GRID_ROWS_CAP + 2, rows: DATA_GRID_ROWS_CAP + 2, asked: DATA_GRID_ROWS_CAP + 3 }
    });
  });

  it("holds the default cap where the host set none", async () => {
    const setup = setupWith(undefined);
    fill(setup, "grid", DATA_GRID_ROWS_CAP);
    const refusal = await setup.refused("edit_rows", { collection: "grid", action: "add" });
    expect(refusal).toMatchObject({
      code: "rows-limit",
      details: { max: DATA_GRID_ROWS_CAP, rows: DATA_GRID_ROWS_CAP, asked: DATA_GRID_ROWS_CAP + 1 }
    });
  });

  it("leaves a grid's own maxRows in force below the cap, and the cap below its maxRows", async () => {
    const own = setupWith(10, { maxRows: 2 });
    await own.ok("edit_rows", { collection: "grid", action: "add", count: 2 });
    expect(await own.refused("edit_rows", { collection: "grid", action: "add" })).toMatchObject({
      code: "rows-limit",
      details: { max: 2 }
    });
    const capped = setupWith(2, { maxRows: 10 });
    await capped.ok("edit_rows", { collection: "grid", action: "add", count: 2 });
    expect(await capped.refused("edit_rows", { collection: "grid", action: "add" })).toMatchObject({
      code: "rows-limit",
      details: { max: 2 }
    });
  });
});

describe("undo_agent_changes under the runtime's row cap", () => {
  it("puts a removed row back past 500 where the host raised the cap", async () => {
    const setup = setupWith(DATA_GRID_ROWS_CAP + 1);
    fill(setup, "grid", DATA_GRID_ROWS_CAP + 1);
    await setup.ok("edit_rows", { collection: "grid", action: "remove", index: DATA_GRID_ROWS_CAP });
    expect(setup.runtime.rows("grid")).toHaveLength(DATA_GRID_ROWS_CAP);
    const undone = await setup.ok("undo_agent_changes", {});
    expect(undone).toMatchObject({ kept: [], rowsRestored: [{ collection: "grid", index: DATA_GRID_ROWS_CAP }] });
    expect(setup.runtime.rows("grid")).toHaveLength(DATA_GRID_ROWS_CAP + 1);
  });
});

describe("set_answers on a whole table under the runtime's row cap", () => {
  const rowsOf = (count: number): Row[] => Array.from({ length: count }, (_unused, index) => ({ amount: index + 1 }));

  it("refuses a table longer than a lowered cap and writes one that fits", async () => {
    const setup = setupWith(3);
    const over = await setup.refused("set_answers", { answers: { grid: rowsOf(4) } });
    expect((over.details?.refused as Row[])[0]).toMatchObject({
      code: "rows-limit",
      details: { max: 3, asked: 4 }
    });
    expect(setup.runtime.rows("grid")).toHaveLength(0);
    const fits = await setup.ok("set_answers", { answers: { grid: rowsOf(3) } });
    expect((fits.written as Row[])[0]).toMatchObject({ rows: { replaced: 3 } });
    expect(setup.runtime.rows("grid")).toHaveLength(3);
  });
});

describe("the builder's try_it under the builder's row cap", () => {
  /** A Try it page over a table with no bounds of its own, under `rowsCap` as the canvas hands it on. */
  function capped(rowsCap: number | undefined): TryPage {
    const page = tryPage({ root: tableRoot({ initialRows: 0 }), tryIt: { trying: true } });
    page.controller.setOptions({ rowsCap });
    page.tryIt.runtime.setRowsCap(rowsCap);
    return page;
  }
  const tableOf = (count: number): Row[] => Array.from({ length: count }, () => ({}));

  it("adds rows up to a lowered cap and refuses the next with the cap as the limit", async () => {
    const page = capped(2);
    okOf(await page.builder.execute("try_it", { action: "edit_rows", collection: "items", rowAction: "add" }));
    okOf(await page.builder.execute("try_it", { action: "edit_rows", collection: "items", rowAction: "add" }));
    expect(
      refusalOf(await page.builder.execute("try_it", { action: "edit_rows", collection: "items", rowAction: "add" }))
    ).toMatchObject({ code: "rows-limit", details: { max: 2, rows: 2, asked: 3 } });
    expect(rowsOf(page.tryIt.runtime.state().values, "items")).toHaveLength(2);
  });

  it("refuses a whole table longer than a lowered cap", async () => {
    const page = capped(2);
    const result = refusalOf(await page.builder.execute("try_it", { action: "fill", answers: { items: tableOf(3) } }));
    expect(result).toMatchObject({ code: "nothing-written" });
    expect(result.details?.refused).toEqual([
      expect.objectContaining({ path: "items", code: "rows-limit", details: expect.objectContaining({ max: 2 }) })
    ]);
  });

  it("adds row 501 under a raised cap and stops at it, where the default stops at 500", async () => {
    const add = { action: "edit_rows", collection: "items", rowAction: "add" };
    const plain = capped(undefined);
    // 500 rows at once: a value in the last one draws every row before it.
    plain.tryIt.runtime.setValue(`items[${DATA_GRID_ROWS_CAP - 1}].note`, "last");
    expect(refusalOf(await plain.builder.execute("try_it", add))).toMatchObject({
      code: "rows-limit",
      details: { max: DATA_GRID_ROWS_CAP, rows: DATA_GRID_ROWS_CAP, asked: DATA_GRID_ROWS_CAP + 1 }
    });
    const raised = capped(DATA_GRID_ROWS_CAP + 1);
    raised.tryIt.runtime.setValue(`items[${DATA_GRID_ROWS_CAP - 1}].note`, "last");
    const added = okOf<Row>(await raised.builder.execute("try_it", add));
    expect(added.rows).toMatchObject({ count: DATA_GRID_ROWS_CAP + 1, added: 1 });
    expect(refusalOf(await raised.builder.execute("try_it", add))).toMatchObject({
      code: "rows-limit",
      details: { max: DATA_GRID_ROWS_CAP + 1, rows: DATA_GRID_ROWS_CAP + 1, asked: DATA_GRID_ROWS_CAP + 2 }
    });
  });

  it("takes a whole table as long as a raised cap in one fill, and no longer", async () => {
    const fill = (count: number) => ({ action: "fill", answers: { items: tableOf(count) } });
    expect(refusalOf(await capped(undefined).builder.execute("try_it", fill(501)))).toMatchObject({
      code: "too-large",
      details: { limit: DATA_GRID_ROWS_CAP, got: 501 }
    });
    expect(refusalOf(await capped(600).builder.execute("try_it", fill(601)))).toMatchObject({
      code: "too-large",
      details: { limit: 600, got: 601 }
    });
  });
});
