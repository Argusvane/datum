import { describe, expect, it, vi } from "vitest";

import { FormEventType } from "../../form-engine/core/events/event-types.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { defineDataSources } from "../../form-engine/data/host/data-source-set.js";
import { tryPage, type TryPage } from "../fixtures/agent-builder-try-fakes.js";
import { okOf } from "../fixtures/agent-builder.js";
import { agentSetup, countEvents, personTypes, type AgentSetup } from "../fixtures/agent-form.js";
import { presentationForm } from "../fixtures/presentation-form.js";
import { reportSeedOnFailure, runsOf, seeded, seedFor } from "../fuzz-seed.js";

/**
 * The cells of a table an assistant may neither read nor write, on the form and in the builder's
 * Try it: no result holds a hidden cell's value, a file's bytes or a hidden presentation answer,
 * and a table or a row written whole changes no cell a write of that cell alone is refused. Each
 * cell is judged in its own row: `other` is shown by `row.cat = "other"`, so the row template reads
 * as hidden while a row's cell is not.
 */

type Row = Record<string, unknown>;

const BYTES = "U0VDUkVUX0JZVEVT";
const RECEIPT = { storage: "base64", name: "taxi.pdf", type: "application/pdf", size: 12, data: BYTES };
const RECEIPT_SHOWN = [{ name: "taxi.pdf", type: "application/pdf", size: 12 }];

const text = (id: string, rules?: Row, configuration: Row = {}): ComponentNode =>
  ({
    id,
    type: "text",
    configuration: { label: id, ...configuration },
    ...(rules !== undefined ? { rules } : {})
  }) as ComponentNode;

/** A table with a column of every kind an assistant is held back from, beside ones it may write. */
function itemsTable(extra: ComponentNode[] = [], maxRows = 9): ComponentNode {
  return {
    id: "items",
    type: "dataGrid",
    configuration: { label: "Items", minRows: 0, maxRows },
    collection: {},
    children: {
      content: [
        text("cat"),
        text("other", { visibleWhen: 'row.cat = "other"' }),
        text("sec", { visibleWhen: "false" }),
        text("ro", undefined, { readOnly: true }),
        text("dis", undefined, { disabled: true }),
        { id: "file", type: "file", configuration: { label: "file" } },
        { id: "qty", type: "number", configuration: { label: "qty" } },
        { id: "twice", type: "number", configuration: { label: "twice" }, rules: { value: "row.qty * 2" } },
        ...extra
      ]
    }
  } as ComponentNode;
}

function formOf(content: ComponentNode[]): FormDefinition {
  return {
    id: "cells",
    version: "1.0.0",
    schemaVersion: "1.0.0",
    root: { id: "form", type: "form", configuration: { label: "Cells" }, children: { content } }
  } as FormDefinition;
}

/** A table that opens with one row, whose locked `status` the form fills in itself. */
const DRAFTS: ComponentNode = {
  id: "drafts",
  type: "dataGrid",
  configuration: { label: "Drafts" },
  collection: {},
  children: { content: [text("task"), text("status", { defaultValue: '"draft"' }, { readOnly: true })] }
} as ComponentNode;

/** Orders, each with its own table of lines: an assistant fills the orders, never the lines. */
const ORDERS: ComponentNode = {
  id: "orders",
  type: "repeatingSection",
  configuration: { label: "Orders" },
  collection: {},
  children: {
    content: [
      text("ref"),
      {
        id: "lines",
        type: "repeatingSection",
        configuration: { label: "Lines" },
        collection: {},
        children: { content: [text("sku"), text("cost")] }
      }
    ]
  }
} as ComponentNode;

const HELD: Row = { cat: "a", other: "OTHER-0", sec: "CASE-0", ro: "Manager", dis: "D-0", file: RECEIPT, qty: 2 };

function heldForm(rows: Row[] = [HELD], extra: ComponentNode[] = [], maxRows = 9): AgentSetup {
  const setup = agentSetup(formOf([itemsTable(extra, maxRows), text("note")]));
  setup.runtime.setValues({ items: rows });
  setup.events.length = 0;
  return setup;
}

const rowsNow = (setup: AgentSetup): Row[] => setup.runtime.rows("items");

function refusals(list: unknown): Record<string, unknown> {
  return Object.fromEntries(
    ((list ?? []) as Row[]).map((entry) => [entry.path, (entry.details as Row | undefined)?.reason ?? entry.code])
  );
}

describe("no result holds what a row hides", () => {
  const shown = { cat: "a", ro: "Manager", dis: "D-0", file: RECEIPT_SHOWN, qty: 2, twice: 4 };

  it("describe_form and get_answers leave hidden cells out and name a file without its bytes", async () => {
    const setup = heldForm();
    const field = ((await setup.ok("describe_form")).fields as Row[])[0] as Row;
    expect(field.value).toEqual([shown]);
    const entry = ((field.rows as Row).entries as Row[])[0] as Row;
    expect(entry.values).toEqual(shown);
    expect(Object.keys(entry.display as Row)).toEqual(Object.keys(shown));
    for (const input of [{}, { scope: "page" }, { scope: "all" }, { paths: ["items"] }, { prefix: "items" }]) {
      const answers = (await setup.ok("get_answers", input)).answers as Row[];
      expect(answers.find((answer) => answer.path === "items")?.value).toEqual([shown]);
      expect(JSON.stringify(answers)).not.toMatch(/CASE-0|OTHER-0|U0VDUkVU/u);
    }
  });

  it("get_answers lists a hidden cell with hidden: true in scope all, or when the call names it", async () => {
    const setup = heldForm();
    const named = (await setup.ok("get_answers", { paths: ["items[0].sec"] })).answers as Row[];
    expect(named).toEqual([
      { path: "items[0].sec", id: "sec", label: "sec", kind: "text", group: "Items", hidden: true }
    ]);
    const all = (await setup.ok("get_answers", { scope: "all" })).answers as Row[];
    expect(all.filter((answer) => answer.hidden === true).map((answer) => answer.path)).toEqual([
      "items[0].other",
      "items[0].sec"
    ]);
    const visible = (await setup.ok("get_answers")).answers as Row[];
    expect(visible.some((answer) => answer.hidden === true)).toBe(false);
  });

  it("judges each cell by its own row: a column one row shows is given there and nowhere else", async () => {
    const setup = heldForm([
      { cat: "other", other: "SHOWN" },
      { cat: "a", other: "HIDDEN" }
    ]);
    const answers = (await setup.ok("get_answers")).answers as Row[];
    expect((answers[0]?.value as Row[]).map((row) => row.other)).toEqual(["SHOWN", undefined]);
    expect(answers.find((answer) => answer.path === "items[0].other")?.value).toBe("SHOWN");
    // Read before the write: the row that showed it is in `previous`, though the new row hides the column.
    const result = await setup.ok("set_answers", { answers: { items: [{ cat: "a" }] } });
    const written = (result.written as Row[])[0] as Row;
    expect((written.previous as Row[]).map((row) => row.other)).toEqual(["SHOWN", undefined]);
    expect((written.value as Row[])[0]).not.toHaveProperty("other");
    const undone = await setup.ok("undo_agent_changes");
    expect((((undone.restored as Row[])[0] as Row).value as Row[]).map((row) => row.other)).toEqual([
      "SHOWN",
      undefined
    ]);
    // The rows themselves come back whole.
    expect(rowsNow(setup).map((row) => row.other)).toEqual(["SHOWN", "HIDDEN"]);
  });

  it("set_answers, edit_rows remove and undo_agent_changes hold neither, and the undo gives both back", async () => {
    const setup = heldForm([HELD, { ...HELD, cat: "other", sec: "CASE-1" }]);
    const before = structuredClone(rowsNow(setup));
    const results = [
      await setup.ok("set_answers", { answers: { items: [{ cat: "b" }] } }),
      await setup.ok("undo_agent_changes"),
      await setup.ok("edit_rows", { collection: "items", action: "remove", index: 1, force: true }),
      await setup.ok("undo_agent_changes")
    ];
    expect(JSON.stringify(results)).not.toMatch(/CASE-|U0VDUkVU/u);
    expect(results[2]?.removed).toEqual({ ...shown, cat: "other", other: "OTHER-0" });
    expect(rowsNow(setup)).toEqual(before);
  });

  it("leaves out, and says it withheld, an answer no component of the table answers for", async () => {
    const setup = agentSetup(formOf([itemsTable(), ORDERS]));
    setup.runtime.setValues({ items: [{ cat: "a", ghost: "GHOST" }], orders: [{ ref: "r1" }] });
    setup.runtime.setValue("orders[0].lines[0].cost", "NESTED");
    const described = (await setup.ok("describe_form")).fields as Row[];
    expect(described.slice(0, 2).map((field) => field.withheld)).toEqual([["ghost"], ["lines"]]);
    const named = await setup.ok("get_answers", { paths: ["items[0].ghost", "orders[0].lines[0].cost"] });
    expect((named.answers as Row[]).map((answer) => [answer.path, answer.withheld, answer.value])).toEqual([
      ["items[0].ghost", true, undefined],
      ["orders[0].lines[0].cost", true, undefined]
    ]);
    const removed = await setup.ok("edit_rows", { collection: "orders", action: "remove", index: 0, force: true });
    expect([removed.removed, removed.withheld]).toEqual([{ ref: "r1" }, ["lines"]]);
    const all = [
      described,
      named,
      removed,
      await setup.ok("get_answers", { scope: "all" }),
      await setup.ok("undo_agent_changes")
    ];
    expect(JSON.stringify(all)).not.toMatch(/GHOST|NESTED/u);
  });

  it("undo_agent_changes names a field hidden by now without the value it put back", async () => {
    const setup = agentSetup(formOf([text("kind"), text("detail", { visibleWhen: 'kind != "none"' })]));
    personTypes(setup.runtime, { kind: "some", detail: "PRIVATE" });
    await setup.ok("set_answers", { answers: { detail: "mine" } });
    personTypes(setup.runtime, { kind: "none" });
    const undone = await setup.ok("undo_agent_changes");
    expect(undone.restored).toEqual([{ path: "detail", hidden: true }]);
    expect(setup.runtime.state().values.detail).toBe("PRIVATE");
  });

  it("get_options does not say what is picked in a hidden choice", async () => {
    const options = [
      { value: "p1", label: "One" },
      { value: "p2", label: "Two" }
    ];
    const pick = (id: string, visibleWhen: string): ComponentNode =>
      ({ id, type: "select", configuration: { label: id, options }, rules: { visibleWhen } }) as ComponentNode;
    const setup = heldForm([{ cat: "a", pick: "p2" }], [pick("pick", 'row.cat = "other"')]);
    const hidden = await setup.ok("get_options", { field: "items[0].pick" });
    expect(hidden.current).toEqual([]);
    expect((hidden.options as Row[]).some((option) => option.selected === true)).toBe(false);
    setup.runtime.setValue("items[0].cat", "other");
    expect((await setup.ok("get_options", { field: "items[0].pick" })).current).toEqual(["p2"]);
  });

  it("get_answers.presentation lists a hidden own answer without its value", async () => {
    const definition = presentationForm();
    const page = definition.journey?.journeys?.[0]?.pages.find((candidate) => candidate.id === "income");
    const m2 = (page?.components as Array<Row | string>).find((node) => typeof node === "object" && node.id === "m2");
    (m2 as Row).rules = { visibleWhen: "m1 > 100" };
    const setup = agentSetup(definition, { dataSources: false });
    personTypes(setup.runtime, { email: "ana@example.ca" });
    await setup.ok("navigate", { to: "next" });
    personTypes(setup.runtime, { "@apply.m1": 200, "@apply.m2": 777 });
    const entry = async (): Promise<Row | undefined> =>
      ((await setup.ok("get_answers", { scope: "all" })).presentation as Row[]).find((own) => own.id === "m2");
    expect(await entry()).toMatchObject({ value: 777, display: "777" });
    personTypes(setup.runtime, { "@apply.m1": 1 });
    expect(await entry()).toEqual({
      id: "m2",
      label: "Month 2",
      hidden: true,
      page: "income",
      path: "@apply.m2",
      writable: false,
      lastWriter: "other"
    });
  });
});

describe("a table or a row written whole changes no cell the assistant may not write", () => {
  const LOCKED = { sec: "H", ro: "H", dis: "H", file: "H", twice: 99 };
  const reasons = (index: number): Row => ({
    [`items[${index}].sec`]: "hidden",
    [`items[${index}].ro`]: "readonly",
    [`items[${index}].dis`]: "disabled",
    [`items[${index}].file`]: "unfillable",
    [`items[${index}].twice`]: "calculated"
  });

  it("set_answers keeps each locked cell of the row and refuses the value given, in a single cell's words", async () => {
    const setup = heldForm();
    const single = await setup.refused("set_answers", {
      answers: Object.fromEntries(Object.entries(LOCKED).map(([key, value]) => [`items[0].${key}`, value]))
    });
    const result = await setup.ok("set_answers", { answers: { items: [{ cat: "b", qty: 5, ...LOCKED }] } });
    expect(result.refused).toEqual((single.details as Row).refused);
    expect(refusals(result.refused)).toEqual(reasons(0));
    expect(rowsNow(setup)).toEqual([{ ...HELD, cat: "b", qty: 5, twice: 10 }]);
    expect(JSON.stringify(setup.runtime.submittableValues())).not.toContain('"H"');
  });

  it("a row that leaves locked columns out keeps them, silently, and clears the ones it may write", async () => {
    const setup = heldForm();
    const result = await setup.ok("set_answers", { answers: { items: [{ cat: "b" }] } });
    expect(result.refused).toEqual([]);
    expect(rowsNow(setup)).toEqual([{ ...HELD, cat: "b", qty: undefined }]);
  });

  it("the rows as a result words them can be sent back: nothing is refused and nothing is lost", async () => {
    const setup = heldForm();
    const read = ((await setup.ok("describe_form")).fields as Row[])[0]?.value as Row[];
    const result = await setup.ok("set_answers", { answers: { items: read.map((row) => ({ ...row, cat: "b" })) } });
    expect(result.refused).toEqual([]);
    expect(rowsNow(setup)).toEqual([{ ...HELD, cat: "b", twice: 4 }]);
  });

  it("edit_rows add leaves locked cells empty and refuses the values given for them", async () => {
    const setup = heldForm();
    const result = await setup.ok("edit_rows", {
      collection: "items",
      action: "add",
      values: { cat: "b", qty: 1, ...LOCKED },
      count: 2
    });
    expect(refusals(result.refusedValues)).toEqual(reasons(1));
    expect(rowsNow(setup).slice(1).map(answered)).toEqual([{ cat: "b", qty: 1, twice: 2 }, {}]);
    expect(rowsNow(setup)[0]).toEqual({ ...HELD, twice: 4 });
  });

  it("writes a column the same row shows, though its row template reads as hidden", async () => {
    const setup = heldForm();
    const written = await setup.ok("set_answers", { answers: { items: [{ cat: "other", other: "x" }] } });
    expect(written.refused).toEqual([]);
    const added = await setup.ok("edit_rows", {
      collection: "items",
      action: "add",
      values: { cat: "other", other: "y" }
    });
    expect(added.refusedValues).toBeUndefined();
    expect(rowsNow(setup).map((row) => row.other)).toEqual(["x", "y"]);
    // And that cell alone, once shown.
    expect((await setup.ok("set_answers", { answers: { "items[1].other": "z" } })).refused).toEqual([]);
    expect(rowsNow(setup)[1]?.other).toBe("z");
  });

  it("judges the row as it will stand: a column the write hides, or locks through another cell, keeps its value", async () => {
    const setup = heldForm(
      [{ cat: "other", other: "KEEP", state: "open", amount: "10" }],
      [
        text("state", { readonlyWhen: 'row.state = "closed"' }),
        text("amount", { readonlyWhen: 'row.state = "closed"' })
      ]
    );
    const result = await setup.ok("set_answers", {
      answers: { items: [{ cat: "a", other: "H", state: "closed", amount: "99" }] }
    });
    expect(refusals(result.refused)).toEqual({ "items[0].other": "hidden", "items[0].amount": "readonly" });
    // `state` is locked by its own new value alone, which is the assistant's to write.
    expect(answered(rowsNow(setup)[0])).toEqual({ cat: "a", other: "KEEP", state: "closed", amount: "10" });
  });

  it("a cell only a refused value would lock is written", async () => {
    const setup = heldForm(
      [{ lock: "no", amount: "10" }],
      [text("lock", undefined, { readOnly: true }), text("amount", { readonlyWhen: 'row.lock = "yes"' })]
    );
    const result = await setup.ok("set_answers", { answers: { items: [{ lock: "yes", amount: "11" }] } });
    expect(refusals(result.refused)).toEqual({ "items[0].lock": "readonly" });
    expect(answered(rowsNow(setup)[0])).toEqual({ lock: "no", amount: "11" });
  });

  it("counts the call's other answers: a field that unlocks the column in the same call", async () => {
    const setup = agentSetup(formOf([text("mode"), itemsTable([text("rate", { readonlyWhen: 'mode != "edit"' })])]));
    setup.runtime.setValues({ items: [{ cat: "a", rate: "1" }] });
    const locked = await setup.ok("set_answers", { answers: { items: [{ cat: "b", rate: "2" }] } });
    expect(refusals(locked.refused)).toEqual({ "items[0].rate": "readonly" });
    const open = await setup.ok("set_answers", { answers: { mode: "edit", items: [{ cat: "b", rate: "3" }] } });
    expect(open.refused).toEqual([]);
    expect(setup.runtime.rows("items")[0]?.rate).toBe("3");
  });

  it("refuses a value for a hidden cell even when it is the one held, so a guess tells nothing", async () => {
    const setup = heldForm();
    for (const guess of ["CASE-0", "CASE-1", null]) {
      const result = await setup.ok("set_answers", { answers: { items: [{ cat: String(guess), sec: guess }] } });
      expect(refusals(result.refused)).toEqual({ "items[0].sec": "hidden" });
      const alone = await setup.refused("set_answers", { answers: { items: [{ cat: String(guess), sec: guess }] } });
      expect(refusals((alone.details as Row).refused)).toEqual({ "items[0].sec": "hidden" });
    }
    expect(rowsNow(setup)[0]?.sec).toBe("CASE-0");
  });

  it("keeps a table inside the row, and a stored key no column has", async () => {
    const setup = agentSetup(formOf([itemsTable(), ORDERS]));
    setup.runtime.setValues({ items: [{ cat: "a", ghost: "GHOST" }], orders: [{ ref: "r1" }, { ref: "r2" }] });
    setup.runtime.setValue("orders[0].lines[0].cost", "7");
    await setup.ok("set_answers", {
      answers: { items: [{ cat: "b" }], orders: [{ ref: "R1", cost: "H", lines: [{ cost: "H" }] }, { ref: "R2" }] }
    });
    const values = setup.runtime.state().values;
    expect([values["items[0].cat"], values["items[0].ghost"]]).toEqual(["b", "GHOST"]);
    expect([values["orders[0].ref"], values["orders[0].lines[0].cost"], values["orders[1].ref"]]).toEqual([
      "R1",
      "7",
      "R2"
    ]);
    expect(JSON.stringify(values)).not.toContain('"H"');
  });

  it("keeps a locked cell whose stored value is not of its column's kind", async () => {
    const amount = {
      id: "amount",
      type: "number",
      configuration: { label: "amount", readOnly: true }
    } as ComponentNode;
    const setup = heldForm([{ cat: "a" }], [amount]);
    setup.runtime.setValue("items[0].amount", "12.50");
    const result = await setup.ok("set_answers", { answers: { items: [{ cat: "b" }] } });
    expect(result.refused).toEqual([]);
    expect(rowsNow(setup)[0]?.amount).toBe("12.50");
    await setup.ok("undo_agent_changes");
    expect(rowsNow(setup)[0]?.amount).toBe("12.50");
  });

  it("refuses a column whose choices come from a data source the page lets no assistant read", async () => {
    const zone = {
      id: "zone",
      type: "select",
      configuration: { label: "zone", data: { sourceId: "zones" } }
    } as ComponentNode;
    const setup = agentSetup(formOf([itemsTable([zone])]), {
      dataSources: defineDataSources({ zones: [{ value: "z1", label: "Zone 1" }] }),
      host: { features: ["agent"] }
    } as never);
    setup.runtime.setValues({ items: [{ cat: "a", zone: "z1" }] });
    if (setup.host.allows("data-sources")) {
      Object.assign(setup.host, { allows: (feature: string) => feature !== "data-sources" });
    }
    const result = await setup.ok("set_answers", { answers: { items: [{ cat: "b", zone: "z9" }] } });
    expect((result.refused as Row[]).map((entry) => [entry.path, entry.code])).toEqual([
      ["items[0].zone", "feature-off"]
    ]);
    expect(setup.runtime.rows("items")[0]?.zone).toBe("z1");
  });

  it("writes once: one change, one announcement, one undo step, and no moment holds a refused value", async () => {
    const setup = heldForm();
    const { file: _file, ...given } = LOCKED;
    const seen: unknown[] = [];
    setup.runtime.events().subscribe("*", (event) => {
      seen.push(structuredClone([setup.runtime.state().values, event.data ?? null]));
    });
    await setup.ok("set_answers", {
      answers: {
        items: [
          { cat: "b", ...given },
          { cat: "c", ...given }
        ]
      }
    });
    expect(countEvents(setup.events, FormEventType.COLLECTION_CHANGED)).toBe(1);
    expect(countEvents(setup.events, FormEventType.COMPONENT_CHANGED)).toBe(1);
    expect(setup.host.calls.filter((call) => call.method === "announce")).toHaveLength(1);
    await setup.ok("edit_rows", { collection: "items", action: "add", values: { cat: "d", ...given } });
    expect(countEvents(setup.events, FormEventType.COLLECTION_CHANGED)).toBe(2);
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.stringify(seen)).not.toMatch(/"H"|99/u);
    for (const values of seen.map((entry) => (entry as unknown[])[0] as Row)) {
      expect(values["items[0].ro"]).toBe("Manager");
    }
    const undone = await setup.ok("undo_agent_changes");
    expect([undone.undoneCalls, undone.kept]).toEqual([2, []]);
    expect(rowsNow(setup)).toEqual([{ ...HELD, twice: 4 }]);
  });

  it("a cell carried over stays its writer's: not the assistant's in the provenance, and no bar to the undo", async () => {
    const setup = heldForm();
    await setup.ok("set_answers", { answers: { items: [{ cat: "b", qty: 3 }] } });
    expect(setup.registration.provenance("agent")?.paths).toEqual(["items[0].cat", "items[0].qty", "items[0].twice"]);
    // A hidden cell the write shows and leaves out keeps its value, which is not the assistant's either.
    await setup.ok("set_answers", { answers: { items: [{ cat: "other", qty: 3 }] } });
    expect(rowsNow(setup)[0]?.other).toBe("OTHER-0");
    expect(setup.registration.provenance("agent")?.paths).not.toContain("items[0].other");
    // The host changes the locked cell after the write: the undo would take that back, so it is kept.
    setup.runtime.setValue("items[0].ro", "Director");
    const kept = await setup.ok("undo_agent_changes");
    expect(kept.kept).toEqual([
      { collection: "items", reason: "person-edited" },
      { collection: "items", reason: "person-edited" }
    ]);
    expect(rowsNow(setup)[0]).toMatchObject({ cat: "other", ro: "Director" });
  });

  it("a default the form filled in is no one's entry: the assistant removes a row of its own without asking", async () => {
    const setup = agentSetup(formOf([DRAFTS]));
    expect(setup.runtime.rows("drafts")).toEqual([{ status: "draft" }]);
    await setup.ok("set_answers", { answers: { drafts: [{ task: "a" }, { task: "b" }] } });
    await setup.ok("set_answers", { answers: { drafts: [{ task: "c" }, { task: "d" }] } });
    await setup.ok("edit_rows", { collection: "drafts", action: "remove", index: 0 });
    expect(setup.runtime.rows("drafts").map(answered)).toEqual([{ task: "d", status: "draft" }]);
    await setup.ok("undo_agent_changes", { scope: "all" });
    expect(setup.runtime.rows("drafts").map(answered)).toEqual([{ status: "draft" }]);
  });

  it("a value the page gave in place of the default is another writer's, and removing its row asks", async () => {
    const setup = heldForm(
      [{ cat: "a", owner: "Ana" }],
      [text("owner", { defaultValue: "row.cat" }, { readOnly: true })]
    );
    await setup.ok("set_answers", { answers: { items: [{ cat: "c" }] } });
    const refusal = await setup.refused("edit_rows", { collection: "items", action: "remove", index: 0 });
    expect([refusal.code, (refusal.details as Row).paths]).toEqual(["person-data", ["items[0].owner"]]);
    // So is the very default, where the person typed it.
    const typed = heldForm(
      [{ cat: "a", owner: "Ana" }],
      [text("owner", { defaultValue: "row.cat" }, { readOnly: true })]
    );
    personTypes(typed.runtime, { "items[0].owner": "a" });
    await typed.ok("set_answers", { answers: { items: [{ cat: "a", qty: 5 }] } });
    expect((await typed.refused("edit_rows", { collection: "items", action: "remove", index: 0 })).code).toBe(
      "person-data"
    );
  });

  it("a table every given value of which is refused is not written: no change, no undo step, no announcement", async () => {
    const setup = heldForm();
    const before = structuredClone(rowsNow(setup));
    const refused = await setup.refused("set_answers", {
      answers: { items: [{ cat: "a", qty: 2, ro: "H", sec: "H" }] }
    });
    expect(refused.code).toBe("nothing-written");
    expect(refusals((refused.details as Row).refused)).toEqual({ "items[0].ro": "readonly", "items[0].sec": "hidden" });
    // Beside an answer that is written, the table is left out of what was.
    const partly = await setup.ok("set_answers", {
      answers: { note: "n", items: [{ cat: "a", qty: 2, ro: "H" }] }
    });
    expect((partly.written as Row[]).map((entry) => entry.path)).toEqual(["note"]);
    expect(refusals(partly.refused)).toEqual({ "items[0].ro": "readonly" });
    expect(countEvents(setup.events, FormEventType.COLLECTION_CHANGED)).toBe(0);
    expect(setup.host.calls.filter((call) => call.method === "announce")).toHaveLength(1);
    expect(setup.registration.provenance("agent")?.paths).toEqual(["note"]);
    expect((await setup.ok("undo_agent_changes", { scope: "all" })).undoneCalls).toBe(1);
    expect(rowsNow(setup)).toEqual(before);
  });

  it("counts the refused cells past fifty when nothing was written too", async () => {
    const setup = heldForm(
      Array.from({ length: 60 }, () => ({ cat: "a" })),
      [],
      200
    );
    const refused = await setup.refused("set_answers", {
      answers: { items: Array.from({ length: 60 }, () => ({ cat: "a", ro: "H" })) }
    });
    const details = refused.details as Row;
    expect([refused.code, (details.refused as Row[]).length, details.moreRefused]).toEqual(["nothing-written", 50, 10]);
  });

  describe("a row that locks itself", () => {
    const approvals = (columns: number): AgentSetup =>
      heldForm(
        [{ cat: "a" }],
        [
          text("state", { readonlyWhen: 'row.state = "approved"' }),
          ...Array.from({ length: columns }, (_, at) => text(`c${at}`, { readonlyWhen: 'row.state = "approved"' }))
        ]
      );
    const trialsOf = async (columns: number, tool: string): Promise<number> => {
      const setup = approvals(columns);
      const trials = vi.spyOn(setup.runtime, "trialStates");
      const row = {
        state: "approved",
        ...Object.fromEntries(Array.from({ length: columns }, (_, at) => [`c${at}`, "x"]))
      };
      const result =
        tool === "add"
          ? await setup.ok("edit_rows", { collection: "items", action: "add", values: row })
          : await setup.ok("set_answers", { answers: { items: [{ cat: "a" }, row] } });
      expect(((tool === "add" ? result.refusedValues : result.refused) as Row[]).length).toBe(columns);
      expect(answered(rowsNow(setup)[1])).toEqual({ state: "approved" });
      return trials.mock.calls.length;
    };

    it("tries the rules as often for twenty columns as for two, whatever the row's status locks", async () => {
      for (const tool of ["add", "set"]) {
        const few = await trialsOf(2, tool);
        expect(await trialsOf(20, tool)).toBe(few);
        expect(few).toBeLessThanOrEqual(4);
      }
    });

    it("puts back two columns that lock each other", async () => {
      const setup = heldForm(
        [{ cat: "a" }],
        [text("p", { readonlyWhen: 'row.q = "x"' }), text("q", { readonlyWhen: 'row.p = "x"' })]
      );
      const result = await setup.ok("set_answers", { answers: { items: [{ cat: "b", p: "x", q: "x" }] } });
      expect(refusals(result.refused)).toEqual({ "items[0].p": "readonly", "items[0].q": "readonly" });
      expect(answered(rowsNow(setup)[0])).toEqual({ cat: "b" });
    });

    it("knows which columns' states rest on their own answers", () => {
      const columns: Array<[string, string, boolean]> = [
        ["plain", 'row.cat = "x"', false],
        ["place", "rowIndex() > 3", false],
        ["other column's total", 'sum(pluck(items, "qty")) > 5', false],
        ["its own total", 'sum(pluck(items, "it")) > 5', true],
        ["itself", 'row.it = "x"', true],
        ["component", 'component = "x"', true],
        ["a calculation over it", "row.length > 3", true],
        ["a cell it hides", 'row.near = "x"', true],
        ["an ancestor", 'ancestor.items = "x"', true]
      ];
      for (const [name, rule, rests] of columns) {
        const setup = heldForm(
          [{ cat: "a" }],
          [
            text("it", { readonlyWhen: rule }),
            text("near", { visibleWhen: 'row.it = "x"' }),
            {
              id: "length",
              type: "number",
              configuration: { label: "length" },
              rules: { value: "len(row.it)" }
            } as ComponentNode
          ]
        );
        const { values } = setup.runtime.state();
        expect(setup.runtime.trialStates(values as Row).stateReadsItself("it"), name).toBe(rests);
      }
      // The table around the column hidden by what the column answers.
      const table = itemsTable([text("it")]);
      const around = agentSetup(
        formOf([{ ...table, rules: { visibleWhen: 'sum(pluck(items, "it")) < 5' } } as ComponentNode])
      );
      expect(around.runtime.trialStates({}).stateReadsItself("it")).toBe(true);
      expect(around.runtime.trialStates({}).stateReadsItself("ro")).toBe(false);
    });

    it("writes a cell its own value locks through a calculation, a total, a hidden cell or the table around it", async () => {
      const number = (id: string, rules: Row): ComponentNode =>
        ({ id, type: "number", configuration: { label: id }, rules }) as ComponentNode;
      const cases: Array<[Row, ComponentNode[]]> = [
        [
          { amount: 9 },
          [number("double", { value: "row.amount * 2" }), number("amount", { readonlyWhen: "row.double > 10" })]
        ],
        [{ amount: 9 }, [number("amount", { readonlyWhen: 'sum(pluck(items, "amount")) > 5' })]],
        [{ amount: 9 }, [number("amount", { readonlyWhen: "component > 5" })]],
        [
          { amount: 9, seen: "y" },
          [text("seen", { visibleWhen: "row.amount < 5" }), number("amount", { readonlyWhen: 'row.seen != "y"' })]
        ]
      ];
      for (const [given, columns] of cases) {
        const setup = heldForm([{ cat: "a", ...given, amount: 1 }], columns);
        await setup.ok("set_answers", { answers: { items: [{ cat: "a", ...given }] } });
        expect(rowsNow(setup)[0]?.amount, JSON.stringify(columns)).toBe(9);
      }
    });
  });

  it("a formula warning is said once, however often the rules are tried", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const setup = heldForm([{ cat: "a" }], [text("padded", { value: 'padStart(row.cat, 20000, "x")' })]);
      for (const cat of ["b", "c", "d"]) {
        await setup.ok("set_answers", { answers: { items: [{ cat, ro: "H" }] } });
      }
      expect(warn.mock.calls.filter(([line]) => String(line).includes("padStart"))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("lists the first 50 refused cells of a long table and counts the rest, so the result fits", async () => {
    const setup = heldForm([{ cat: "a" }], [], 200);
    const result = await setup.ok("set_answers", {
      answers: { items: Array.from({ length: 200 }, () => ({ cat: "b", ro: "H", dis: "H" })) }
    });
    expect([(result.refused as Row[]).length, result.moreRefused]).toEqual([50, 350]);
    expect(rowsNow(setup).some((row) => row.ro !== undefined || row.dis !== undefined)).toBe(false);
  });

  it("warns when a shorter table drops a row that holds an uploaded file", async () => {
    const setup = heldForm([{ cat: "a" }, { cat: "b", file: RECEIPT }]);
    const note =
      "A row that held an uploaded file is gone from the table. Tell the person; undo_agent_changes brings the file back.";
    expect((await setup.ok("set_answers", { answers: { items: [{ cat: "a" }] } })).note).toEqual([note]);
    await setup.ok("undo_agent_changes");
    expect(rowsNow(setup)[1]?.file).toEqual(RECEIPT);
    expect((await setup.ok("set_answers", { answers: { items: [{ cat: "a" }, { cat: "b" }] } })).note).toBeUndefined();
    expect(rowsNow(setup)[1]?.file).toEqual(RECEIPT);
  });
});

describe("try_it holds a tried table to the same rules", () => {
  /** Try it over the items table, its first row given by the page (not typed by the person). */
  function page(rows: Row[] = [HELD]): TryPage {
    const tried = tryPage({
      root: { id: "form", type: "form", configuration: {}, children: { content: [itemsTable()] } } as ComponentNode,
      tryIt: { trying: true }
    });
    const runtime = tried.tryIt.runtime as unknown as { replaceValues(values: Row): void };
    const values: Row = {};
    rows.forEach((row, index) => {
      for (const [key, value] of Object.entries(row)) {
        values[`items[${index}].${key}`] = value;
      }
    });
    runtime.replaceValues(values);
    return tried;
  }
  const act = async (tried: TryPage, input: Row): Promise<Row> =>
    okOf<Row>((await tried.builder.execute("try_it", input)) as never);
  const cell = (tried: TryPage, path: string): unknown => tried.tryIt.runtime.state().values[path];
  const LOCKED = { sec: "H", ro: "H", dis: "H", file: "H", twice: 99 };

  it("fill keeps the locked cells of a whole table, refuses the values given, and writes a column the row shows", async () => {
    const tried = page();
    const result = await act(tried, { action: "fill", answers: { items: [{ cat: "other", other: "x", ...LOCKED }] } });
    expect(refusals(result.refused)).toEqual({
      "items[0].sec": "hidden",
      "items[0].ro": "readonly",
      "items[0].dis": "disabled",
      "items[0].file": "unfillable",
      "items[0].twice": "calculated"
    });
    expect(["cat", "other", "sec", "ro", "dis", "file"].map((key) => cell(tried, `items[0].${key}`))).toEqual([
      "other",
      "x",
      "CASE-0",
      "Manager",
      "D-0",
      RECEIPT
    ]);
    expect((result.written as Row[])[0]?.value).toEqual([
      { cat: "other", other: "x", ro: "Manager", dis: "D-0", file: RECEIPT_SHOWN, qty: null, twice: null }
    ]);
    // Only what the assistant wrote is counted as its own.
    expect(result.answered).toEqual({ byPerson: 0, byAssistant: 2 });
    expect((await act(tried, { action: "fill", answers: { "items[0].other": "y" } })).refused).toBeUndefined();
  });

  it("edit_rows add leaves the locked cells empty and writes a column the row shows", async () => {
    const tried = page();
    const result = await act(tried, {
      action: "edit_rows",
      collection: "items",
      rowAction: "add",
      values: { cat: "other", other: "x", ...LOCKED }
    });
    expect(Object.keys(refusals(result.refused)).sort()).toEqual(
      ["dis", "file", "ro", "sec", "twice"].map((key) => `items[1].${key}`)
    );
    expect((result.written as Row[]).map((entry) => entry.path)).toEqual(["items[1].cat", "items[1].other"]);
    expect(Object.values(tried.tryIt.runtime.state().values)).not.toContain("H");
  });

  it("read holds no hidden cell and no file's bytes, and a shorter table warns of the file it drops", async () => {
    const tried = page([HELD, HELD]);
    const read = await act(tried, { action: "read", include: "all" });
    const result = await act(tried, { action: "fill", answers: { items: [{ cat: "b" }] } });
    expect(result.note).toEqual(["A row that held an uploaded file is gone; Try it has no undo. Tell the person."]);
    expect(JSON.stringify([read, result])).not.toMatch(/CASE-0|OTHER-0|U0VDUkVU/u);
  });
});

describe("try_it: whose a tried cell is once a table was filled", () => {
  const act = async (tried: TryPage, input: Row): Promise<Row> =>
    okOf<Row>((await tried.builder.execute("try_it", input)) as never);
  const pageOf = (table: ComponentNode): TryPage => tryPage({ root: formOf([table]).root, tryIt: { trying: true } });
  const cell = (tried: TryPage, path: string): unknown => tried.tryIt.runtime.state().values[path];

  it("a table filled again and again is never the person's while nobody types", async () => {
    const tried = pageOf(DRAFTS);
    for (const drafts of [[{ task: "a" }], [{ task: "b" }, { task: "b2" }], [{ task: "c" }, { task: "c2" }]]) {
      const result = await act(tried, { action: "fill", answers: { drafts } });
      expect((result.answered as Row).byPerson).toBe(0);
    }
    await act(tried, { action: "edit_rows", collection: "drafts", rowAction: "remove", index: 0 });
  });

  it("cells the page gave stay nobody's when a fill adds or removes rows, until the person types there", async () => {
    const tried = pageOf(itemsTable());
    const runtime = tried.tryIt.runtime as unknown as { replaceValues(values: Row): void };
    runtime.replaceValues(
      Object.fromEntries(
        [0, 1].flatMap((row) => Object.entries(HELD).map(([key, value]) => [`items[${row}].${key}`, value]))
      )
    );
    const added = await act(tried, { action: "fill", answers: { items: [{ cat: "b" }, { cat: "b" }, { cat: "b" }] } });
    expect(added.answered).toEqual({ byPerson: 0, byAssistant: 3 });
    // The marks follow the rows an edit moves up.
    const removed = await act(tried, { action: "edit_rows", collection: "items", rowAction: "remove", index: 0 });
    expect(removed.answered).toEqual({ byPerson: 0, byAssistant: 2 });
    tried.tryIt.runtime.setValue("items[0].ro", "Typed");
    const refused = (await tried.builder.execute("try_it", {
      action: "fill",
      answers: { items: [{ cat: "c" }] }
    })) as unknown as Row;
    expect((((refused.details as Row).refused as Row[])[0]?.details as Row).paths).toEqual(["items[0].ro"]);
  });

  it("what the form fills in beside the assistant's row or cell is no one's, so the table can be filled again", async () => {
    const table = itemsTable([text("status", { defaultValue: '"draft"' })]);
    const add = { action: "edit_rows", collection: "items", rowAction: "add", values: { cat: "a", qty: 2 } };
    const fill = { action: "fill", answers: { items: [{ cat: "b", qty: 3 }] } };
    const tried = pageOf(table);
    expect((await act(tried, add)).answered).toEqual({ byPerson: 0, byAssistant: 2 });
    expect([cell(tried, "items[1].status"), cell(tried, "items[1].twice")]).toEqual(["draft", 4]);
    await act(tried, fill);
    // A calculation worked out again after a write of one cell of its row.
    expect(((await act(tried, { action: "fill", answers: { "items[0].qty": 7 } })).answered as Row).byPerson).toBe(0);
    await act(tried, fill);
    await act(tried, add);
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "remove", index: 1 });
    // The cells the page gave stay nobody's when the assistant adds or removes a row beside them.
    const given = pageOf(table);
    const runtime = given.tryIt.runtime as unknown as { replaceValues(values: Row): void };
    runtime.replaceValues({ "items[0].cat": "p", "items[1].cat": "q", "items[1].ro": "Manager" });
    expect((await act(given, add)).answered).toEqual({ byPerson: 0, byAssistant: 2 });
    const removed = await act(given, { action: "edit_rows", collection: "items", rowAction: "remove", index: 0 });
    expect(removed.answered).toEqual({ byPerson: 0, byAssistant: 2 });
  });

  it("what the person typed stays theirs through the assistant's adds, fills and removals", async () => {
    const tried = pageOf(itemsTable([text("status", { defaultValue: '"draft"' })]));
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "add", values: { cat: "a" } });
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "add", values: { cat: "b" } });
    tried.tryIt.runtime.setValue("items[1].qty", 4);
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "add", values: { cat: "c" } });
    await act(tried, { action: "fill", answers: { "items[1].cat": "b2" } });
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "remove", index: 0 });
    const refused = (await tried.builder.execute("try_it", {
      action: "edit_rows",
      collection: "items",
      rowAction: "remove",
      index: 0
    })) as unknown as Row;
    expect(refused.code).toBe("person-data");
    expect((refused.details as Row).paths).toContain("items[0].qty");
    // The row the assistant added after it has nothing of theirs.
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "remove", index: 1 });
  });

  it("a table is named by the path it keeps its rows under as well as by its id", async () => {
    const tried = pageOf({ ...itemsTable(), id: "grid", collection: { collectionPath: "items" } } as ComponentNode);
    const written = (await act(tried, { action: "fill", answers: { grid: [{ cat: "a" }] } })).written as Row[];
    expect(written[0]?.path).toBe("items");
    await act(tried, { action: "fill", answers: { items: [{ cat: "b" }] } });
    await act(tried, { action: "edit_rows", collection: "items", rowAction: "add", values: { cat: "c" } });
    expect([cell(tried, "items[0].cat"), cell(tried, "items[1].cat")]).toEqual(["b", "c"]);
  });

  it("a fill every value of which is refused writes nothing and says so", async () => {
    const tried = pageOf(DRAFTS);
    const refused = (await tried.builder.execute("try_it", {
      action: "fill",
      answers: { drafts: [{ status: "H" }] }
    })) as unknown as Row;
    expect(refused.code).toBe("nothing-written");
    expect(refusals((refused.details as Row).refused)).toEqual({ "drafts[0].status": "readonly" });
    expect((await act(tried, { action: "read" })).answered).toEqual({ byPerson: 0, byAssistant: 0 });
  });
});

/** A row's answered cells alone. */
function answered(row: Row | undefined): Row {
  return Object.fromEntries(Object.entries(row ?? {}).filter(([, value]) => value !== undefined));
}

describe("random table sessions", () => {
  reportSeedOnFailure(import.meta.url);

  /** Whether the person sees a cell of `row`, worked out here from the form as it is written, never asked of the engine. */
  const SHOWN: Record<string, (row: Row) => boolean> = {
    cat: () => true,
    other: (row) => row.cat === "other",
    late: (row) => Number(row.qty ?? 0) > 5,
    qty: () => true,
    ro: () => true,
    dis: () => true,
    status: () => true,
    rate: () => true
  };
  /** Whether an assistant may write it, in a row that ends as `row`. */
  const open = (key: string, row: Row): boolean =>
    !["ro", "dis", "file", "ghost", "status"].includes(key) &&
    SHOWN[key]?.(row) === true &&
    (key !== "rate" || row.cat !== "fixed");
  const GIVEN = ["cat", "other", "late", "qty", "rate", "sec", "ro", "dis", "file", "status"];

  const COLUMNS = [
    text("late", { visibleWhen: "row.qty > 5" }),
    text("rate", { readonlyWhen: 'row.cat = "fixed"' }),
    text("status", { defaultValue: '"draft"' }, { readOnly: true })
  ];
  const form = formOf([itemsTable(COLUMNS), ORDERS]);

  it(
    seeded("no result holds a value the person's form hides, and no locked cell changes"),
    async () => {
      let secrets = 0;
      for (let session = 0; session < runsOf(25); session += 1) {
        let seed = seedFor(7919 * (session + 1));
        const random = (below: number): number => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return Math.floor((seed / 4294967296) * below);
        };
        const pick = <T>(list: readonly T[]): T => list[random(list.length)] as T;
        let tokens = 0;
        const token = (by: string): string => `${by}#${(tokens += 1)}.`;
        const setup = agentSetup(form);
        const { runtime } = setup;
        /** A row the page and the person filled, every cell of its own value. */
        const heldRow = (): Row => ({
          cat: pick(["a", "other", "fixed"]),
          qty: random(12),
          ...Object.fromEntries(["other", "late", "rate", "sec", "ro", "dis", "ghost"].map((key) => [key, token("P")])),
          file: { ...RECEIPT, data: token("BYTES") }
        });
        runtime.setValues({
          items: Array.from({ length: 1 + random(3) }, heldRow),
          orders: [{ ref: token("P") }]
        });
        runtime.setValue("orders[0].lines[0].cost", token("NESTED"));
        const opening = structuredClone(runtime.state().values);
        // What the person changed since is theirs, so the undo leaves it.
        let edited = false;

        const hidden = (rows: Row[]): string[] =>
          rows.flatMap((row) =>
            Object.entries(row)
              .filter(([key, value]) => typeof value === "string" && SHOWN[key]?.(row) !== true)
              .map(([, value]) => value as string)
          );
        const givenRow = (): Row => {
          const row: Row = {};
          for (const key of GIVEN) {
            if (random(3) > 0) {
              row[key] = token("A");
            }
          }
          if ("cat" in row) {
            row.cat = pick(["a", "other", "fixed"]);
          }
          if ("qty" in row) {
            row.qty = random(12);
          }
          return row;
        };

        for (let step = 0; step < 12; step += 1) {
          let before = structuredClone(runtime.rows("items"));
          const row = random(Math.max(1, before.length));
          let input: Row = {};
          const tool = pick([
            "describe_form",
            "get_answers",
            "table",
            "table",
            "cell",
            "add",
            "add",
            "check",
            "person",
            "remove",
            "undo_agent_changes"
          ]);
          let rows: Row[] | undefined;
          let from = 0;
          let name = tool;
          if (tool === "get_answers") {
            input = pick<Row>([
              {},
              { scope: "all" },
              { scope: "all", includeEmpty: true },
              { prefix: "items[0]." },
              { paths: [...GIVEN, "ghost"].map((key) => `items[${row}].${key}`) },
              { paths: ["orders[0].lines[0].cost", "orders[0].lines", "items"] }
            ]);
          } else if (tool === "table") {
            name = "set_answers";
            rows = Array.from({ length: 1 + random(4) }, givenRow);
            input = { answers: { items: rows } };
          } else if (tool === "cell") {
            name = "set_answers";
            input = { answers: { [`items[${row}].${pick(GIVEN)}`]: token("A") } };
          } else if (tool === "add") {
            name = "edit_rows";
            from = before.length;
            rows = [givenRow()];
            input = { collection: "items", action: "add", values: rows[0] };
          } else if (tool === "person") {
            name = "describe_form";
            edited = true;
            runtime.setValue(`items[${row}].cat`, pick(["a", "other", "fixed"]));
            before = structuredClone(runtime.rows("items"));
          } else if (tool === "remove") {
            name = "edit_rows";
            input = { collection: "items", action: "remove", index: row, force: true };
          }
          const result = await setup.execute(name, input);
          const after = structuredClone(runtime.rows("items"));
          const label = `session ${session}, step ${step}: ${name} ${JSON.stringify(input)}`;

          const said = JSON.stringify(result);
          const secret = new Set(hidden(after));
          for (const value of hidden(before)) {
            secret.add(value);
          }
          for (const entry of [...before, ...after]) {
            for (const [key, value] of Object.entries(entry)) {
              if (SHOWN[key]?.(entry) === true) {
                secret.delete(value as string);
              }
            }
          }
          // What the assistant sent it may be told again.
          const sent = JSON.stringify(input);
          secrets += secret.size;
          for (const value of secret) {
            expect(said.includes(value) && !sent.includes(value), `${label} told ${value}`).toBe(false);
          }
          expect(said, label).not.toMatch(/BYTES#|NESTED#/u);

          if (rows !== undefined && result.ok) {
            expect(after, label).toHaveLength(from + rows.length);
            rows.forEach((wanted, offset) => {
              const at = from + offset;
              const now = after[at] as Row;
              const was = before[at];
              for (const key of [...GIVEN, "ghost"]) {
                let expected: unknown = was?.[key];
                if (open(key, now) && (key in wanted || (was !== undefined && open(key, was)))) {
                  expected = wanted[key];
                }
                if (key === "status" && Object.keys(answered(now)).length > 0) {
                  expected = "draft";
                }
                expect(now[key], `${label}: items[${at}].${key}`).toEqual(expected);
              }
            });
          }
          expect(runtime.state().values["orders[0].lines[0].cost"], label).toBe(opening["orders[0].lines[0].cost"]);
        }
        const submitted = JSON.stringify(runtime.submittableValues());
        expect(submitted).not.toContain("GHOST");
        await setup.execute("undo_agent_changes", { scope: "all" });
        if (!edited) {
          expect(answered(runtime.state().values as Row), `session ${session}: undo`).toEqual(answered(opening));
        }
      }
      // The sessions did hold values to leak.
      expect(secrets).toBeGreaterThan(1_000);
    },
    120_000
  );

  it(
    seeded("try_it: no fill is refused for entries no one typed, tells a hidden value, or changes a locked cell"),
    async () => {
      for (let session = 0; session < runsOf(25); session += 1) {
        let seed = seedFor(104729 * (session + 1));
        const random = (below: number): number => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return Math.floor((seed / 4294967296) * below);
        };
        let tokens = 0;
        const token = (by: string): string => `${by}#${(tokens += 1)}.`;
        const cat = (): string => ["a", "other", "fixed"][random(3)] as string;
        const tried = tryPage({ root: formOf([itemsTable(COLUMNS)]).root, tryIt: { trying: true } });
        const runtime = tried.tryIt.runtime as unknown as {
          replaceValues(values: Row): void;
          state(): { values: Row };
        };
        // Given by the page, typed by no one.
        const given: Row = {};
        for (let row = 0; row < 1 + random(3); row += 1) {
          given[`items[${row}].cat`] = cat();
          for (const key of ["other", "late", "rate", "sec", "ro", "dis"]) {
            given[`items[${row}].${key}`] = token("P");
          }
        }
        runtime.replaceValues(given);
        for (let step = 0; step < 8; step += 1) {
          const before = { ...runtime.state().values };
          const items = Array.from({ length: 1 + random(4) }, () => {
            const row: Row = { cat: cat() };
            for (const key of ["other", "late", "rate", "sec", "ro", "dis", "status"]) {
              if (random(3) === 0) {
                row[key] = token("A");
              }
            }
            return row;
          });
          const input = { action: "fill", answers: { items } };
          const result = (await tried.builder.execute("try_it", input)) as unknown as Row;
          const after = runtime.state().values;
          const label = `session ${session}, step ${step}: ${JSON.stringify(input)}`;
          if (result.ok === true) {
            expect((result.answered as Row).byPerson, label).toBe(0);
          } else {
            // Every value given was refused, each for its own cell: the table stands as it was.
            const codes = ((result.details as Row).refused as Row[]).map((entry) => entry.code);
            expect(new Set(codes), label).toEqual(new Set(["not-writable"]));
            expect(after, label).toEqual(before);
          }
          items.forEach((_, row) => {
            for (const key of ["sec", "ro", "dis"]) {
              const path = `items[${row}].${key}`;
              expect(after[path], `${label}: ${path}`).toBe(before[path]);
            }
            const hidden = after[`items[${row}].sec`];
            expect(hidden !== undefined && JSON.stringify(result).includes(hidden as string), label).toBe(false);
          });
        }
      }
    },
    120_000
  );
});
