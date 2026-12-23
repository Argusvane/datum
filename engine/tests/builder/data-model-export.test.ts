import { describe, expect, it } from "vitest";

import {
  JSON_SCHEMA_DIALECT,
  compareDataModels,
  dataModelExample,
  dataModelFromForm,
  dataModelToJsonSchema,
  planAddMissing,
  readDataModelInput
} from "../../form-engine/builder/data-model/index.js";
import type { Journey } from "../../form-engine/core/schema/journey.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/** Every standard value type, a keyed container, a section under a dotted path, and a required-when rule. */
function form(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: {
      content: [
        {
          id: "fullName",
          type: "text",
          configuration: { label: "Full name", required: true, pattern: "[A-Za-z ]+", minLength: 2 }
        },
        { id: "notes", type: "textarea", configuration: { label: "Notes" } },
        { id: "age", type: "number", configuration: { label: "Age", min: 0 } },
        { id: "agree", type: "checkbox", configuration: { label: "Agree" }, rules: { requiredWhen: "true" } },
        {
          id: "country",
          type: "select",
          configuration: {
            label: "Country",
            options: [
              { value: "CA", label: "Canada" },
              { value: "FR", label: "France" }
            ]
          }
        },
        { id: "size", type: "radio", configuration: { label: "Size", options: [{ value: "s" }, { value: "m" }] } },
        { id: "source", type: "radio", configuration: { label: "Source", data: { sourceId: "sources" } } },
        {
          id: "contact",
          type: "checkboxes",
          configuration: {
            label: "Contact",
            options: [
              { value: "email", label: "Email" },
              { value: "phone", label: "Phone" }
            ]
          }
        },
        { id: "topics", type: "checkboxes", configuration: { label: "Topics", data: { sourceId: "topics" } } },
        { id: "born", type: "date", configuration: { label: "Born" } },
        { id: "scan", type: "file", configuration: { label: "Scan" } },
        { id: "photos", type: "file", configuration: { label: "Photos", multiple: true } },
        {
          id: "billing_address",
          type: "container",
          configuration: { label: "Billing", dataKey: "billing" },
          children: {
            content: [
              {
                id: "billing_street",
                type: "text",
                configuration: { label: "Street", dataKey: "street", required: true }
              }
            ]
          }
        },
        {
          id: "order",
          type: "container",
          configuration: { label: "Order" },
          children: {
            content: [
              {
                id: "order_items",
                type: "panel",
                configuration: { label: "Items" },
                collection: { collectionPath: "order.items" },
                children: {
                  content: [
                    { id: "item_name", type: "text", configuration: { label: "Item", dataKey: "name" } },
                    { id: "qty", type: "number", configuration: {} }
                  ]
                }
              }
            ]
          }
        },
        { id: "send", type: "button", configuration: { label: "Send" } }
      ]
    }
  };
}

describe("a data model as a JSON Schema", () => {
  it("writes the nested document the form's answers describe", () => {
    const schema = dataModelToJsonSchema(dataModelFromForm(form()));
    expect(schema.$schema).toBe(JSON_SCHEMA_DIALECT);
    expect(schema.title).toBe("Intake");
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(["fullName"]);
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    expect(Object.keys(properties)).toEqual([
      "fullName",
      "notes",
      "age",
      "agree",
      "country",
      "size",
      "source",
      "contact",
      "topics",
      "born",
      "scan",
      "photos",
      "billing",
      "order"
    ]);
    expect(properties.fullName).toEqual({
      title: "Full name",
      type: "string",
      pattern: "^(?:[A-Za-z ]+)$",
      minLength: 2
    });
    // An answer that is not always required may be sent blank, which the answer's own keywords would refuse.
    const blank = { const: "" };
    expect(properties.notes).toEqual({ title: "Notes", type: "string" });
    expect(properties.age).toEqual({ title: "Age", anyOf: [{ type: "number", minimum: 0 }, blank] });
    expect(properties.agree).toEqual({
      title: "Agree",
      description: "Required when a rule of the form says so.",
      anyOf: [{ type: "boolean" }, blank]
    });
    expect(properties.country).toEqual({
      title: "Country",
      anyOf: [
        {
          type: "string",
          oneOf: [
            { const: "CA", title: "Canada" },
            { const: "FR", title: "France" }
          ]
        },
        blank
      ]
    });
    expect(properties.size).toEqual({ title: "Size", anyOf: [{ type: "string", enum: ["s", "m"] }, blank] });
    expect(properties.source).toEqual({ title: "Source", type: "string" });
    expect(properties.contact).toEqual({
      title: "Contact",
      anyOf: [
        {
          type: "object",
          properties: { email: { title: "Email", type: "boolean" }, phone: { title: "Phone", type: "boolean" } },
          required: ["email", "phone"],
          additionalProperties: false
        },
        blank
      ]
    });
    expect(properties.topics).toEqual({
      title: "Topics",
      anyOf: [{ type: "object", additionalProperties: { type: "boolean" } }, blank]
    });
    expect(properties.born).toEqual({ title: "Born", anyOf: [{ type: "string", format: "date" }, blank] });
    expect(properties.scan).toEqual({ title: "Scan", anyOf: [{ $ref: "#/$defs/attachment" }, blank] });
    expect(properties.photos).toEqual({
      title: "Photos",
      anyOf: [{ type: "array", items: { $ref: "#/$defs/attachment" } }, blank]
    });
    expect(properties.billing).toMatchObject({
      type: "object",
      required: ["street"],
      properties: { street: { type: "string" } }
    });
    expect(properties.order).toMatchObject({
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { name: { type: "string" }, qty: { anyOf: [{ type: "number" }, blank] } }
          }
        }
      }
    });
    expect(schema.$defs).toMatchObject({ attachment: { required: ["storage", "name", "type", "size"] } });
  });

  it("shows one document the model allows", () => {
    const example = dataModelExample(dataModelFromForm(form()));
    expect(example).toEqual({
      fullName: "text",
      notes: "text",
      age: 0,
      agree: false,
      country: "CA",
      size: "s",
      source: "text",
      contact: { email: false, phone: false },
      topics: {},
      born: "2026-01-31",
      scan: { storage: "base64", name: "document.pdf", type: "application/pdf", size: 0 },
      photos: [{ storage: "base64", name: "document.pdf", type: "application/pdf", size: 0 }],
      billing: { street: "text" },
      order: { items: [{ name: "text", qty: 0 }] }
    });
  });

  it("reads back as the same model: every place present, none new, none differing", () => {
    const formModel = dataModelFromForm(form());
    const read = readDataModelInput(JSON.stringify(dataModelToJsonSchema(formModel)));
    expect(read.ok).toBe(true);
    if (!read.ok) {
      return;
    }
    expect(read.readAs).toBe("schema");
    const comparison = compareDataModels(formModel, read.model);
    expect(comparison.counts).toMatchObject({ new: 0, "kind-differs": 0, "form-only": 0 });
    expect(comparison.entries.every((entry) => entry.status === "present")).toBe(true);
    // Required and choices survive the trip.
    expect(comparison.byPath.get("billing.street")?.incoming?.required).toBe(true);
    expect(comparison.byPath.get("country")?.incoming?.options).toEqual([
      { value: "CA", label: "Canada" },
      { value: "FR", label: "France" }
    ]);
    expect(comparison.byPath.get("fullName")?.incoming?.pattern).toBe("[A-Za-z ]+");
  });

  // An option's value is a key of the group's answer, and need not be a data key.
  it.each([
    ["a space, a symbol or a plain word", ["under 18", "65+", "other"]],
    ["digits only", ["1", "2"]],
    ["the key another one's value is read as", ["a b", "a_b", "a.b", "constructor"]]
  ])("reads back a checkboxes group whose option values hold %s", (_name, values) => {
    const group: ComponentNode = {
      id: "ages",
      type: "checkboxes",
      configuration: { label: "Ages", options: values.map((value) => ({ value, label: `Option ${value}` })) }
    };
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          group,
          {
            id: "people",
            type: "dataGrid",
            configuration: { label: "People" },
            collection: { collectionPath: "people" },
            children: { content: [{ ...group, id: "band" }] }
          }
        ]
      }
    };
    const formModel = dataModelFromForm(root);
    for (const document of [dataModelToJsonSchema(formModel), dataModelExample(formModel)]) {
      const read = readDataModelInput(JSON.stringify(document));
      expect(read.ok).toBe(true);
      if (!read.ok) {
        return;
      }
      const comparison = compareDataModels(formModel, read.model);
      expect(comparison.entries.filter((entry) => entry.status !== "present")).toEqual([]);
      expect(comparison.entries).toHaveLength(3 + 2 * values.length);
      const options = { hasType: () => true };
      expect(planAddMissing(root, formModel, comparison, options)).toMatchObject({ entries: [], skipped: [] });
    }
    // An option the group does not hold is still new, whatever key it is read under.
    const more = readDataModelInput(JSON.stringify({ ages: { [values[0]!]: false, "not one": false } }));
    const statuses = more.ok
      ? compareDataModels(formModel, more.model).entries.map((entry) => [entry.path, entry.status])
      : [];
    expect(statuses).toContainEqual(["ages.not_one", "new"]);
  });
});

/**
 * Enough of JSON Schema 2020-12 to hold a submission to the export: the keywords the export
 * writes (`format` is an annotation, as the draft's default reads it).
 */
function schemaAccepts(
  schema: unknown,
  value: unknown,
  root: Record<string, unknown> = schema as Record<string, unknown>
): boolean {
  if (schema === true || schema === undefined) {
    return true;
  }
  const s = schema as Record<string, unknown>;
  if (typeof s.$ref === "string") {
    const target = s.$ref.replace("#/$defs/", "");
    return schemaAccepts((root.$defs as Record<string, unknown>)[target], value, root);
  }
  const kindOf = (v: unknown): string[] => {
    if (v === null) {
      return ["null"];
    }
    if (Array.isArray(v)) {
      return ["array"];
    }
    if (typeof v === "number") {
      return Number.isInteger(v) ? ["number", "integer"] : ["number"];
    }
    return [typeof v];
  };
  if (
    s.type !== undefined &&
    !(Array.isArray(s.type) ? s.type : [s.type]).some((type) => kindOf(value).includes(type as string))
  ) {
    return false;
  }
  if ("const" in s && s.const !== value) {
    return false;
  }
  if (Array.isArray(s.enum) && !s.enum.includes(value)) {
    return false;
  }
  if (Array.isArray(s.anyOf) && !s.anyOf.some((branch) => schemaAccepts(branch, value, root))) {
    return false;
  }
  if (Array.isArray(s.oneOf) && s.oneOf.filter((branch) => schemaAccepts(branch, value, root)).length !== 1) {
    return false;
  }
  if (typeof value === "string") {
    if (typeof s.pattern === "string" && !new RegExp(s.pattern, "u").test(value)) return false;
    if (typeof s.minLength === "number" && [...value].length < s.minLength) return false;
    if (typeof s.maxLength === "number" && [...value].length > s.maxLength) return false;
  }
  if (typeof value === "number") {
    if (typeof s.minimum === "number" && value < s.minimum) return false;
    if (typeof s.maximum === "number" && value > s.maximum) return false;
  }
  if (Array.isArray(value) && s.items !== undefined && !value.every((entry) => schemaAccepts(s.items, entry, root))) {
    return false;
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const properties = (s.properties ?? {}) as Record<string, unknown>;
    if (Array.isArray(s.required) && !s.required.every((key) => key in record)) {
      return false;
    }
    for (const [key, entry] of Object.entries(record)) {
      const rule = key in properties ? properties[key] : s.additionalProperties;
      if (rule === false || !schemaAccepts(rule, entry, root)) {
        return false;
      }
    }
  }
  return true;
}

/** Whether the server's own check (`runKernel`) takes `values` as a submission of `root`, through `journey` when given. */
function kernelAccepts(root: ComponentNode, values: Record<string, unknown>, journey?: Journey): boolean {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: root, ...(journey ? { journey } : {}) } as never,
    []
  );
  return outcome.errors.length === 0;
}

describe("the export against what the form accepts", () => {
  function shownByRule(): ComponentNode {
    return {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "more", type: "checkbox", configuration: { label: "More" } },
          {
            id: "detail",
            type: "text",
            configuration: { label: "Detail", required: true },
            rules: { visibleWhen: "more = true" }
          },
          {
            id: "extra",
            type: "panel",
            configuration: { label: "Extra" },
            rules: { visibleWhen: "more = true" },
            children: { content: [{ id: "reason", type: "text", configuration: { label: "Reason", required: true } }] }
          },
          { id: "secret", type: "text", configuration: { label: "Secret", required: true, hidden: true } },
          { id: "name", type: "text", configuration: { label: "Name", required: true } }
        ]
      }
    };
  }

  it("does not require an answer a rule may hide (its own visibleWhen, a container's, or hidden outright), and says when it is required", () => {
    const root = shownByRule();
    const schema = dataModelToJsonSchema(dataModelFromForm(root));
    expect(schema.required).toEqual(["name"]);
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    expect(properties.detail?.description).toBe("Required when shown.");
    expect(properties.reason?.description).toBe("Required when shown.");
    expect(properties.secret?.description).toBe("Required when shown.");
    const hiddenLeftOut = { name: "Ada" };
    expect(kernelAccepts(root, hiddenLeftOut)).toBe(true);
    expect(schemaAccepts(schema, hiddenLeftOut)).toBe(true);
    // Still refused where it can be said: the always-required answer missing.
    expect(kernelAccepts(root, {})).toBe(false);
    expect(schemaAccepts(schema, {})).toBe(false);
  });

  it("does not require an answer a journey's path may pass over, and keeps one every path asks", () => {
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "route", type: "text", configuration: { label: "Route", required: true } },
          { id: "branch", type: "text", configuration: { label: "Branch", required: true } },
          { id: "last", type: "text", configuration: { label: "Last", required: true } },
          { id: "loose", type: "text", configuration: { label: "Loose", required: true } }
        ]
      }
    };
    const journey = {
      id: "j",
      pages: [
        { id: "start", components: ["route"], routes: [{ to: "end", when: "route = 'short'" }] },
        { id: "middle", components: ["branch"] },
        { id: "end", components: ["last"] }
      ]
    } as unknown as Journey;
    const schema = dataModelToJsonSchema(dataModelFromForm(root, { journeys: [journey] }));
    // `loose` is on no page: the journey asks it whatever the path, as the form does.
    expect(schema.required).toEqual(["route", "last", "loose"]);
    expect((schema.properties as Record<string, Record<string, unknown>>).branch?.description).toBe(
      "Required when a step that asks it is on the person's path through a journey."
    );
    const short = { route: "short", last: "x", loose: "y" };
    expect(kernelAccepts(root, short, journey)).toBe(true);
    expect(schemaAccepts(schema, short)).toBe(true);
    expect(kernelAccepts(root, { route: "short", loose: "y" }, journey)).toBe(false);
    expect(schemaAccepts(schema, { route: "short", loose: "y" })).toBe(false);
    // Without the journeys, the plain form asks every one.
    expect(dataModelToJsonSchema(dataModelFromForm(root)).required).toEqual(["route", "branch", "last", "loose"]);
  });

  it("takes an optional answer sent blank, of every kind, and still refuses a value the form refuses", () => {
    const root: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "code", type: "text", configuration: { label: "Code", pattern: "[A-Z]{3}", minLength: 3 } },
          { id: "mail", type: "email", configuration: { label: "Mail" } },
          {
            id: "pick",
            type: "select",
            configuration: {
              label: "Pick",
              options: [
                { value: "a", label: "A" },
                { value: "b", label: "B" }
              ]
            }
          },
          { id: "size", type: "radio", configuration: { label: "Size", options: [{ value: "s" }, { value: "m" }] } },
          { id: "count", type: "number", configuration: { label: "Count", min: 1, max: 9 } },
          { id: "day", type: "date", configuration: { label: "Day" } },
          { id: "tick", type: "checkbox", configuration: { label: "Tick" } },
          {
            id: "ways",
            type: "checkboxes",
            configuration: { label: "Ways", options: [{ value: "x" }, { value: "y" }] }
          },
          {
            id: "many",
            type: "multiselect",
            configuration: { label: "Many", options: [{ value: "x" }, { value: "y" }] }
          },
          { id: "scan", type: "file", configuration: { label: "Scan" } },
          { id: "name", type: "text", configuration: { label: "Name", required: true } }
        ]
      }
    };
    const schema = dataModelToJsonSchema(dataModelFromForm(root));
    const blanks = {
      code: "",
      mail: "",
      pick: "",
      size: "",
      count: "",
      day: "",
      tick: "",
      ways: "",
      many: "",
      scan: "",
      name: "Ada"
    };
    expect(kernelAccepts(root, blanks)).toBe(true);
    expect(schemaAccepts(schema, blanks)).toBe(true);
    for (const wrong of [{ code: "ab" }, { pick: "z" }, { size: "z" }, { count: 50 }]) {
      expect(kernelAccepts(root, { name: "Ada", ...wrong })).toBe(false);
      expect(schemaAccepts(schema, { name: "Ada", ...wrong })).toBe(false);
    }
    const given = {
      code: "ABC",
      mail: "a@b.c",
      pick: "a",
      size: "m",
      count: 3,
      day: "2026-01-31",
      tick: true,
      ways: { x: true, y: false },
      many: ["x"],
      name: "Ada"
    };
    expect(kernelAccepts(root, given)).toBe(true);
    expect(schemaAccepts(schema, given)).toBe(true);
  });

  it("reads an export with blank answers and conditional ones back as the same model", () => {
    const root = shownByRule();
    const formModel = dataModelFromForm(root);
    const read = readDataModelInput(JSON.stringify(dataModelToJsonSchema(formModel)));
    expect(read.ok).toBe(true);
    if (!read.ok) {
      return;
    }
    const comparison = compareDataModels(formModel, read.model);
    expect(comparison.entries.every((entry) => entry.status === "present")).toBe(true);
    expect(read.model.notes).toEqual([]);
  });
});
