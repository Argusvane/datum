// A grid's `rows.min` counts the rows of the grid's own list, on both sides. The browser's grid
// holds a row for every index up to the highest it is given (filling the ones between) and none
// past the row cap: writing one throws. So the kernel counts a filled row only at an index below
// the cap, and an answer posted at a stray index past it fills no row: a submission the browser
// could never hold does not meet the minimum on the server either.
import { describe, expect, it } from "vitest";

import type { FormDefinition } from "../../form-engine/core/schema/types.js";
import { browser, flattened, server } from "../both-sides-harness.js";

const definition = {
  id: "stray",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "lines",
          type: "dataGrid",
          configuration: { label: "Lines", minRows: 1 },
          collection: { collectionPath: "lines" },
          children: { content: [{ id: "qty", type: "text", configuration: { label: "Qty" } }] }
        }
      ]
    }
  }
} as unknown as FormDefinition;

describe("a stray row index and the least rows a grid must hold", () => {
  it("past the row cap: the browser cannot hold the row and the kernel counts no filled row there", async () => {
    const side = await browser(definition, [{ do: "set", path: "lines[600].qty", value: "5" }]);
    expect(side.refused).toEqual([0]);
    expect(side.errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, side.envelope).errors).toEqual(["lines:rows.min:lines"]);
    // The same answer forged into a submission: alone, beside a blank row, and beside rows posted
    // whole (which a flat key of the same grid supersedes).
    expect(server(definition, { "lines[600].qty": "5" }).errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, { "lines[0].qty": "", "lines[600].qty": "5" }).errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, { lines: [{ qty: "" }], "lines[500].qty": "5" }).errors).toEqual([
      "lines:rows.min:lines"
    ]);
  });

  it("the row cap is the host's: under a higher one the same index is a row, and fills the minimum", () => {
    expect(server(definition, { "lines[600].qty": "5" }, { rowsCap: 1000 }).errors).toEqual([]);
    expect(server(definition, { "lines[600].qty": "5" }, { rowsCap: 600 }).errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, { "lines[499].qty": "5" }).errors).toEqual([]);
  });

  it("below the cap: the browser fills the rows between and counts the row, and so does the kernel", async () => {
    const side = await browser(definition, [
      { do: "set", path: "lines[0].qty", value: "" },
      { do: "set", path: "lines[57].qty", value: "5" }
    ]);
    expect(side.refused).toEqual([]);
    expect(side.errors).toEqual([]);
    expect((side.envelope.lines as unknown[]).length).toBe(58);
    const judged = server(definition, side.envelope);
    expect(judged.errors).toEqual([]);
    expect(judged.values).toEqual(flattened(side.envelope));
    // What the server stores leaves the empty rows out: judged again, the stray-looking index is
    // still a row of the list, and the verdict stands.
    expect(server(definition, judged.values as Record<string, unknown>).errors).toEqual([]);
    expect(server(definition, { "lines[57].qty": "5" }).errors).toEqual([]);
  });
});
