import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { agentSetup } from "../fixtures/agent-form.js";

/**
 * A table keeps its rows under its `collectionPath`, which the builder edits apart from its id: the
 * tools give out both names, so they take both.
 */

type Row = Record<string, unknown>;

const table = (id: string, collectionPath: string): ComponentNode =>
  ({
    id,
    type: "dataGrid",
    configuration: { label: id, minRows: 0, maxRows: 9, initialRows: 0, required: true },
    collection: { collectionPath },
    children: { content: [{ id: `${id}_sku`, type: "text", configuration: { label: "Item", dataKey: "sku" } }] }
  }) as ComponentNode;

const formOf = (...content: ComponentNode[]): FormDefinition =>
  ({
    id: "names",
    version: "1.0.0",
    schemaVersion: "1.0.0",
    root: { id: "form", type: "form", configuration: { label: "Names" }, children: { content } }
  }) as FormDefinition;

describe("a table whose collection path is not its id", () => {
  it.each([["grid"], ["items"]])("every tool takes the name %s", async (name) => {
    const setup = agentSetup(formOf(table("grid", "items")));
    const items = (): unknown[] => setup.runtime.rows("items").map((row) => row.sku);
    expect(((await setup.ok("set_answers", { answers: { [name]: [{ sku: "a" }] } })).written as Row[])[0]?.path).toBe(
      "items"
    );
    await setup.ok("edit_rows", { collection: name, action: "add", values: { sku: "b" } });
    expect(items()).toEqual(["a", "b"]);
    const read = await setup.ok("get_answers", { paths: [name] });
    expect(read.unknown ?? []).toEqual([]);
    expect((read.answers as Row[])[0]?.value).toEqual([{ sku: "a" }, { sku: "b" }]);
    expect((await setup.ok("navigate", { reveal: name })).revealed).toMatchObject({ id: "grid" });
    const undone = await setup.ok("undo_agent_changes", { paths: [name] });
    expect(undone.undoneCalls).toBe(2);
    expect(items()).toEqual([]);
  });

  it("describe_form counts its rows, and shows its cells' paths as they are written", async () => {
    const setup = agentSetup(formOf(table("grid", "items")));
    expect((await setup.ok("describe_form")).counts).toMatchObject({ required: 1, answered: 0, missingRequired: 1 });
    setup.runtime.setValues({ items: [{ sku: "a" }, { sku: "b" }] });
    const described = await setup.ok("describe_form");
    expect(described.counts).toMatchObject({ required: 1, answered: 1, missingRequired: 0 });
    const path = /column paths look like ([^)]+)\)/u.exec(JSON.stringify(described.guidance))?.[1] ?? "";
    expect(path).toBe("items[0].sku");
    await setup.ok("set_answers", { answers: { [path]: "c" } });
    expect(setup.runtime.rows("items")[0]?.sku).toBe("c");
  });

  it("a field named by its own path or id keeps its name where another table keeps its rows under it", async () => {
    // `grid` is one table's id and the path the other keeps its rows under.
    const setup = agentSetup(formOf(table("other", "grid"), table("grid", "items")));
    await setup.ok("set_answers", { answers: { grid: [{ sku: "mine" }] } });
    expect(setup.runtime.rows("items").map((row) => row.sku)).toEqual(["mine"]);
    expect(setup.runtime.rows("grid")).toEqual([]);
    expect((await setup.ok("undo_agent_changes", { paths: ["grid"] })).undoneCalls).toBe(1);
    expect(setup.runtime.rows("items")).toEqual([]);
  });
});
