import { describe, expect, it } from "vitest";
import type { FormDefinition } from "@argusvane/datum-engine";

import {
  InMemorySubmissionStore,
  aggregate,
  createKernelValidator,
  createSubmissionService,
  recordsToCsv,
  walkValueFields,
  type SubmissionRecord
} from "../src/index.js";

/** A grid with no binding of its own, a section inside a container, a section nested in it, and a top-level field that shares a row field's data key. */
const ORDER: FormDefinition = {
  id: "order",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "name", type: "text", configuration: {} },
        { id: "total_qty", type: "number", configuration: { dataKey: "qty" } },
        {
          id: "items",
          type: "dataGrid",
          configuration: {},
          children: {
            content: [
              { id: "item_qty", type: "number", configuration: { dataKey: "qty" } },
              { id: "desc", type: "text", configuration: {} },
              { id: "colour", type: "select", configuration: { options: ["red", "blue"] } },
              { id: "extras", type: "checkboxes", configuration: { options: ["gift", "rush"] } }
            ]
          }
        },
        {
          id: "household",
          type: "container",
          configuration: {},
          children: {
            content: [
              {
                id: "people",
                type: "repeatingSection",
                configuration: {},
                collection: { collectionPath: "people" },
                children: {
                  content: [
                    {
                      id: "address",
                      type: "container",
                      configuration: {},
                      children: { content: [{ id: "city", type: "text", configuration: {} }] }
                    },
                    {
                      id: "pets_section",
                      type: "repeatingSection",
                      configuration: {},
                      collection: { collectionPath: "pets" },
                      children: { content: [{ id: "pet", type: "text", configuration: {} }] }
                    }
                  ]
                }
              }
            ]
          }
        }
      ]
    }
  }
};

const envelope = (values: Record<string, unknown>) => ({
  versionContext: {
    form: { id: "order", version: "1" },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values }
});

function record(values: Record<string, unknown>): SubmissionRecord {
  return {
    id: "r1",
    formId: "order",
    formVersion: "1",
    receivedAt: "2026-09-13T09:00:00.000Z",
    status: "accepted",
    document: envelope(values),
    digest: "d",
    locale: "en",
    source: "renderer",
    errors: []
  };
}

/** One record's field columns by heading; the values under test hold no comma. */
function columns(values: Record<string, unknown>): Record<string, string> {
  const [header, row] = recordsToCsv([record(values)], walkValueFields(ORDER)).split("\r\n");
  const cells = row!.split(",");
  return Object.fromEntries(
    header!
      .split(",")
      .map((heading, at) => [heading, cells[at] ?? ""])
      .slice(7)
  );
}

describe("a field of a data grid's or repeating section's rows", () => {
  it("is listed under its collection path, whatever the containers and sections around it", () => {
    expect(walkValueFields(ORDER).map((field) => [field.componentId, field.valuePath, field.row])).toEqual([
      ["name", "name", undefined],
      ["total_qty", "qty", undefined],
      ["item_qty", "items.qty", { collectionPath: "items", key: "qty" }],
      ["desc", "items.desc", { collectionPath: "items", key: "desc" }],
      ["colour", "items.colour", { collectionPath: "items", key: "colour" }],
      ["extras", "items.extras", { collectionPath: "items", key: "extras" }],
      ["city", "people.address.city", { collectionPath: "people", key: "address.city" }],
      ["pet", "pets.pet", { collectionPath: "pets", key: "pet" }]
    ]);
  });

  it("is exported and counted from the records the service keeps", async () => {
    const service = createSubmissionService({
      store: new InMemorySubmissionStore(),
      validator: createKernelValidator()
    });
    await service.register(ORDER);
    const deliver = async (values: Record<string, unknown>) => {
      const { record: kept } = await service.receive({ document: envelope(values) });
      expect(kept.status).toBe("accepted");
    };
    // Rows as the runtime keeps them, then rows posted as one list, then a record with no row at all.
    await deliver({
      name: "A",
      "items[0].qty": 2,
      "items[0].desc": "nut",
      "items[0].colour": "red",
      "items[1].qty": 5,
      "items[1].colour": "blue",
      "people[0].address.city": "York",
      "pets[0].pet": "Rex",
      "pets[1].pet": "Tom"
    });
    await deliver({ name: "B", qty: 99, items: [{ qty: 11, colour: "red" }] });
    await deliver({ name: "C", qty: 1 });

    const csv = (await service.exportRecords("order@1", "csv")).text.split("\r\n");
    expect(csv[0]!.split(",").slice(7)).toEqual([
      "name",
      "qty",
      "items.qty",
      "items.desc",
      "items.colour",
      "items.extras",
      "people.address.city",
      "pets.pet"
    ]);
    expect(csv.slice(1, 4).map((line) => line.split(",").slice(7))).toEqual([
      ["A", "", "2|5", "nut|", "red|blue", "", "York", "Rex|Tom"],
      ["B", "99", "11", "", "red", "", "", ""],
      ["C", "1", "", "", "", "", "", ""]
    ]);

    const result = await service.aggregate("order@1");
    expect(result.numbers.map((entry) => [entry.field.componentId, entry.count, entry.sum])).toEqual([
      ["total_qty", 2, 100],
      ["item_qty", 3, 18]
    ]);
    expect(result.choices[0]).toMatchObject({
      field: { componentId: "colour" },
      answered: 2,
      counts: [
        { value: "red", count: 2 },
        { value: "blue", count: 1 }
      ]
    });
    // Answered in a record: in at least one of its rows.
    expect(Object.fromEntries(result.completion.map((entry) => [entry.field.componentId, entry.answered]))).toEqual({
      name: 3,
      total_qty: 2,
      item_qty: 2,
      desc: 1,
      colour: 2,
      extras: 0,
      city: 1,
      pet: 1
    });
    expect(result.skipped.map((field) => field.componentId)).toEqual(["name", "desc", "city", "pet"]);
  });

  it("never takes the answer of a top-level field that shares its data key, nor gives it its own", () => {
    expect(columns({ qty: 99 })).toMatchObject({ qty: "99", "items.qty": "" });
    expect(columns({ "items[0].qty": 2 })).toMatchObject({ qty: "", "items.qty": "2" });
    const statistics = aggregate([record({ qty: 99 })], ORDER);
    expect(statistics.numbers.map((entry) => entry.field.componentId)).toEqual(["total_qty"]);
    expect(statistics.completion.find((entry) => entry.field.componentId === "item_qty")?.answered).toBe(0);
  });

  it("keeps each row's place in the cell, in row order, and writes a row's own list as JSON", () => {
    expect(
      columns({ "items[10].qty": 7, "items[2].desc": "b", "items[0].qty": 1, "items[0].desc": "a" })
    ).toMatchObject({ "items.qty": "1||7", "items.desc": "a|b|" });
    const text = recordsToCsv(
      [record({ "items[0].extras": ["gift", "rush"], "items[1].extras": ["rush"] })],
      walkValueFields(ORDER)
    );
    expect(text).toContain('"[""gift"",""rush""]|[""rush""]"');
    expect(
      aggregate(
        [record({ "items[0].extras": ["gift", "rush"], "items[1].extras": ["rush"], "items[2].extras": [] })],
        ORDER
      ).choices[1]
    ).toMatchObject({
      answered: 1,
      counts: [
        { value: "rush", count: 2 },
        { value: "gift", count: 1 }
      ]
    });
  });

  it("leaves the cell empty when every row's answer was cleared, as the statistics count none", () => {
    for (const [key, cleared] of [
      ["desc", ""],
      ["qty", null],
      ["extras", []]
    ] as const) {
      const values = { [`items[0].${key}`]: cleared, [`items[1].${key}`]: cleared };
      expect(columns(values)[`items.${key}`]).toBe("");
      expect(
        aggregate([record(values)], ORDER).completion.find((entry) => entry.field.valuePath === `items.${key}`)
      ).toMatchObject({ answered: 0 });
    }
  });

  it("writes a cleared answer beside a given one as nothing, in its place", () => {
    expect(columns({ "items[0].extras": [], "items[1].extras": ["rush"], "items[2].extras": [] })).toMatchObject({
      "items.extras": '"|[""rush""]|"'
    });
    expect(columns({ "items[0].qty": null, "items[1].qty": 0, "items[2].qty": 5 })["items.qty"]).toBe("|0|5");
  });

  it("reads rows a document holds as one list, when no verdict laid them out", () => {
    expect(
      columns({ items: [{ qty: 2 }, { qty: 5, desc: "b" }], people: [{ address: { city: "York" } }] })
    ).toMatchObject({ "items.qty": "2|5", "items.desc": "|b", "people.address.city": "York" });
    // Flat keys beside the list win, as in a run; a list that is not rows holds none.
    expect(columns({ items: [{ qty: 2 }], "items[0].qty": 3 })["items.qty"]).toBe("3");
    expect(columns({ items: [{ qty: 2 }, "x"] })["items.qty"]).toBe("");
  });

  it("guards the joined cell against running as a formula", () => {
    expect(columns({ "items[0].desc": "=1+1", "items[1].desc": "@x" })["items.desc"]).toBe("'=1+1|'@x");
    // Led by a number, the cell is text all the same: guarded as a whole, as a list answer is.
    expect(columns({ "items[0].qty": -2, "items[1].qty": 5 })["items.qty"]).toBe("'-2|5");
  });

  it("reads a field named after an object's own method as unanswered when it is", () => {
    const form: FormDefinition = {
      ...ORDER,
      root: { ...ORDER.root, children: { content: [{ id: "toString", type: "text", configuration: {} }] } }
    };
    expect(aggregate([record({ name: "A" })], form).completion[0]?.answered).toBe(0);
  });
});
