import { describe, expect, it } from "vitest";

import { readDataModelInput } from "../../form-engine/builder/data-model/read-input.js";
import type { DataModelNode } from "../../form-engine/builder/data-model/data-model.js";

/**
 * A `$ref` with siblings, and an `allOf`, describe one value that must meet every part: the
 * reader folds them together rather than letting the last part's keywords replace the earlier
 * ones'.
 */

function readSchema(schema: unknown): DataModelNode[] {
  const read = readDataModelInput(JSON.stringify(schema), "schema");
  if (!read.ok) {
    throw new Error(read.error);
  }
  return read.model.root.children ?? [];
}

function field(schema: Record<string, unknown>): DataModelNode {
  return readSchema({ type: "object", properties: { a: schema }, $defs: schema.$defs })[0]!;
}

describe("a $ref whose referring schema adds properties of its own", () => {
  it("keeps the target's properties and requirements beside the siblings'", () => {
    const children = readSchema({
      type: "object",
      $defs: {
        person: {
          type: "object",
          required: ["name"],
          properties: { name: { type: "string" }, born: { type: "string", format: "date" } }
        }
      },
      properties: {
        employee: { $ref: "#/$defs/person", properties: { employeeId: { type: "string" } }, required: ["employeeId"] }
      }
    });
    const employee = children[0]!;
    expect((employee.children ?? []).map((child) => `${child.key}${child.required ? "!" : ""}`)).toEqual([
      "name!",
      "born",
      "employeeId!"
    ]);
    expect(employee.notes ?? []).toEqual([]);
  });
});

describe("bounds and choices folded from several parts", () => {
  const defs = { percent: { type: "number", minimum: 0, maximum: 100 } };

  it("keeps the tighter maximum of a $ref and a later allOf part", () => {
    const node = field({ $defs: defs, allOf: [{ $ref: "#/$defs/percent" }, { maximum: 200 }] });
    expect(node.minimum).toBe(0);
    expect(node.maximum).toBe(100);
  });

  it("keeps the tighter bound whichever part comes last", () => {
    expect(field({ type: "number", allOf: [{ maximum: 10 }, { maximum: 20 }] }).maximum).toBe(10);
    expect(field({ type: "number", allOf: [{ minimum: 10 }, { minimum: 5 }] }).minimum).toBe(10);
  });

  it("keeps the tighter bound when a $ref's sibling loosens it", () => {
    const node = field({ $defs: defs, $ref: "#/$defs/percent", maximum: 500, minimum: -5 });
    expect(node.minimum).toBe(0);
    expect(node.maximum).toBe(100);
  });

  it("keeps the tighter string lengths", () => {
    const node = field({
      type: "string",
      allOf: [
        { minLength: 2, maxLength: 10 },
        { minLength: 1, maxLength: 20 }
      ]
    });
    expect(node.minLength).toBe(2);
    expect(node.maxLength).toBe(10);
  });

  it("keeps the larger fewest-entries of a list", () => {
    const node = field({
      type: "array",
      items: { type: "string", enum: ["x", "y"] },
      allOf: [{ minItems: 2 }, { minItems: 1 }]
    });
    expect(node.minItems).toBe(2);
  });

  it("offers only the choices every part allows", () => {
    const node = field({ allOf: [{ enum: ["S", "M", "L", "XL"] }, { enum: ["M", "L", "XXL"] }] });
    expect(node.options?.map((option) => option.value)).toEqual(["M", "L"]);
  });

  it("reads a const inside an enum as that one value", () => {
    const node = field({ allOf: [{ enum: ["S", "M", "L"] }, { const: "M" }] });
    expect(node.options?.map((option) => option.value)).toEqual(["M"]);
  });

  it("keeps the first part's choices, with a note, when the parts share none", () => {
    const node = field({ allOf: [{ enum: ["S", "M"] }, { enum: ["XL"] }] });
    expect(node.options?.map((option) => option.value)).toEqual(["S", "M"]);
    expect(node.notes?.map((note) => note.code)).toContain("no-common-choice");
  });

  it("keeps the first pattern, with a note, when two parts ask for different ones", () => {
    const node = field({ type: "string", allOf: [{ pattern: "^[a-z]+$" }, { pattern: "^.{3}$" }] });
    expect(node.pattern).toBe("[a-z]+");
    const note = node.notes?.find((entry) => entry.code === "parts-disagree");
    expect(note?.message).toContain("pattern");
  });

  it("keeps the target's format, with a note, when a $ref's sibling asks for another", () => {
    const node = field({ $defs: { day: { type: "string", format: "date" } }, $ref: "#/$defs/day", format: "email" });
    expect(node.format).toBe("date");
    expect(node.notes?.map((note) => note.code)).toContain("parts-disagree");
  });

  it("adds no note when the parts agree", () => {
    const node = field({
      type: "string",
      allOf: [
        { format: "email", pattern: "^a" },
        { format: "email", pattern: "^a" }
      ]
    });
    expect(node.format).toBe("email");
    expect(node.notes ?? []).toEqual([]);
  });

  it("still lets a $ref's sibling title and description stand over the target's", () => {
    const node = field({
      $defs: { day: { type: "string", title: "Day", description: "Any day" } },
      $ref: "#/$defs/day",
      title: "Birthday"
    });
    expect(node.label).toBe("Birthday");
    expect(node.description).toBe("Any day");
  });
});

describe("schemas nested inside parts that are folded together", () => {
  it("folds a property two allOf parts both name", () => {
    const [object] = readSchema({
      type: "object",
      properties: {
        person: {
          allOf: [
            { type: "object", properties: { age: { type: "integer", minimum: 0, maximum: 200, title: "Age" } } },
            { properties: { age: { maximum: 120 } } }
          ]
        }
      }
    });
    const age = object!.children?.[0];
    expect(age).toMatchObject({ key: "age", kind: "integer", minimum: 0, maximum: 120, label: "Age" });
  });

  it("folds a property a $ref's target and its sibling both name", () => {
    const node = field({
      $defs: { P: { type: "object", properties: { code: { type: "string", pattern: "^[A-Z]+$", maxLength: 10 } } } },
      $ref: "#/$defs/P",
      properties: { code: { maxLength: 3 } }
    });
    expect(node.children?.[0]).toMatchObject({ key: "code", kind: "string", pattern: "[A-Z]+", maxLength: 3 });
  });

  it("folds a list's items when two parts both describe them", () => {
    const node = field({
      allOf: [{ type: "array", items: { type: "string", maxLength: 10 } }, { items: { minLength: 2 } }]
    });
    expect(node.items).toMatchObject({ kind: "string", minLength: 2, maxLength: 10 });
  });

  it("keeps both allOf lists when a $ref's target and its sibling each have one", () => {
    const node = field({
      $defs: { base: { allOf: [{ type: "object", properties: { a: { type: "string" } }, required: ["a"] }] } },
      $ref: "#/$defs/base",
      allOf: [{ properties: { b: { type: "string" } } }]
    });
    expect((node.children ?? []).map((child) => `${child.key}${child.required ? "!" : ""}`)).toEqual(["a!", "b"]);
  });

  it("folds the bounds beside a nullable $ref into the target's", () => {
    const node = field({
      $defs: { code: { type: "string", maxLength: 3, title: "Code" } },
      maxLength: 10,
      title: "Country code",
      anyOf: [{ $ref: "#/$defs/code" }, { type: "null" }]
    });
    expect(node).toMatchObject({ kind: "string", maxLength: 3, nullable: true, label: "Country code" });
  });

  it("reads a property shared by both sides of a diamond once", () => {
    const shared = { type: "object", properties: { name: { type: "string", title: "Name" } } };
    const node = field({ $defs: { s: shared }, allOf: [{ $ref: "#/$defs/s" }, { $ref: "#/$defs/s" }] });
    expect(node.children?.[0]).toMatchObject({ key: "name", kind: "string", label: "Name" });
    expect(node.children?.[0]?.notes ?? []).toEqual([]);
  });
});
