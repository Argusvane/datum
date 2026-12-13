import { describe, expect, it } from "vitest";

import { assignKeys } from "../../form-engine/builder/data-model/data-model.js";
import { dataModelFromJsonSchema } from "../../form-engine/builder/data-model/from-json-schema.js";
import { readDataModelInput } from "../../form-engine/builder/data-model/read-input.js";
import { escapeHtml } from "../../form-engine/render/core/escape-html.js";
import {
  journeyAddPopoverHtml,
  journeyEmptyStateHtml
} from "../../form-engine/builder/journey-designer/journey-designer-panels.js";
import type { BuilderTextCatalog } from "../../form-engine/builder/logic/builder-texts.js";

/** The names a property gets in the model's top-level object, in order. */
function topLevelNames(schema: unknown): string[] {
  const model = dataModelFromJsonSchema(schema);
  const root = model.root as { children?: Array<{ key: string }> };
  return (root.children ?? []).map((child) => child.key);
}

describe("a __proto__ property in an imported JSON Schema", () => {
  it("is kept and renamed at the top level", () => {
    const names = topLevelNames(
      JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"},"a":{"type":"string"}}}')
    );
    expect(names).toEqual(["__proto___key", "a"]);
  });

  it("is kept and renamed the same way under allOf", () => {
    const names = topLevelNames(
      JSON.parse('{"allOf":[{"type":"object","properties":{"__proto__":{"type":"string"},"a":{"type":"string"}}}]}')
    );
    expect(names).toEqual(["__proto___key", "a"]);
  });

  it("is kept when the allOf sits beside sibling properties, and touches no prototype", () => {
    const names = topLevelNames(
      JSON.parse(
        '{"type":"object","properties":{"b":{"type":"string"},"__proto__":{"type":"number"}},"allOf":[{"properties":{"a":{"type":"string"}}}]}'
      )
    );
    expect(names).toEqual(["a", "b", "__proto___key"]);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).type).toBeUndefined();
  });
});

/**
 * `$defs.d0 … d(levels-1)`, each an `allOf` of two `$ref`s to the next: a diamond that doubles
 * per level. With `width`, each definition also carries that many properties of its own.
 */
function diamondSchema(levels: number, width = 0): string {
  const properties = Object.fromEntries(Array.from({ length: width }, (_, index) => [`p${index}`, {}]));
  const own = width > 0 ? { properties } : {};
  const defs: Record<string, unknown> = {};
  for (let level = 0; level < levels; level += 1) {
    const next = { $ref: `#/$defs/d${level + 1}` };
    defs[`d${level}`] = level === levels - 1 ? { type: "string", ...own } : { ...own, allOf: [next, next] };
  }
  return JSON.stringify({ type: "object", properties: { a: { $ref: "#/$defs/d0" } }, $defs: defs });
}

describe("an imported JSON Schema's allOf expansion is bounded", () => {
  it("ends a 30-level diamond of shared definitions promptly, with the too-many-places error", () => {
    const started = performance.now();
    const read = readDataModelInput(diamondSchema(30), "auto");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(read.ok).toBe(false);
    expect(read.ok === false && read.error).toMatch(/10,000 places/);
  });

  it("ends as promptly when each definition of the diamond carries hundreds of properties to copy", () => {
    const text = diamondSchema(30, 500);
    const started = performance.now();
    const read = readDataModelInput(text, "auto");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(read.ok).toBe(false);
    expect(read.ok === false && read.error).toMatch(/10,000 places/);
  });

  it("stops a deeply nested allOf with the too-deep note, not a stack overflow", () => {
    const text =
      '{"type":"object","properties":{"a":' + '{"allOf":['.repeat(20_000) + "{}" + "]}".repeat(20_000) + "}}";
    const read = readDataModelInput(text, "schema");
    expect(read.ok).toBe(true);
    const child = read.ok ? read.model.root.children?.[0] : undefined;
    expect(child?.notes?.map((note) => note.code)).toContain("too-deep");
  });

  it("still reads a schema that uses one $ref from several places, each in full", () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      $defs: {
        address: {
          type: "object",
          required: ["street"],
          properties: { street: { type: "string", title: "Street" }, city: { type: "string" } }
        },
        named: { allOf: [{ $ref: "#/$defs/address" }, { properties: { name: { type: "string" } } }] }
      },
      properties: {
        home: { $ref: "#/$defs/address" },
        work: { $ref: "#/$defs/address", title: "Work" },
        billing: { allOf: [{ $ref: "#/$defs/address" }, { $ref: "#/$defs/named" }] }
      }
    };
    const read = readDataModelInput(JSON.stringify(schema), "auto");
    expect(read.ok).toBe(true);
    const children = read.ok ? (read.model.root.children ?? []) : [];
    const shape = children.map((child) => ({
      key: child.key,
      kind: child.kind,
      label: child.label,
      fields: (child.children ?? []).map((field) => `${field.key}:${field.kind}${field.required ? "!" : ""}`)
    }));
    expect(shape).toEqual([
      { key: "home", kind: "object", label: undefined, fields: ["street:string!", "city:string"] },
      { key: "work", kind: "object", label: "Work", fields: ["street:string!", "city:string"] },
      { key: "billing", kind: "object", label: undefined, fields: ["street:string!", "city:string", "name:string"] }
    ]);
    expect(children.every((child) => !child.notes?.length)).toBe(true);
  });
});

describe("hostile JSON Schema input is read in words", () => {
  it("reads a type named after a built-in object property as unknown", () => {
    for (const type of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      const schema = JSON.parse(`{"type":"object","properties":{"a":{"type":${JSON.stringify(type)}}}}`);
      const child = dataModelFromJsonSchema(schema).root.children?.[0];
      expect(child?.kind).toBe("unknown");
    }
  });

  it("notes a $ref whose pointer cannot be decoded as a bad reference, not the engine's URI error", () => {
    const text = JSON.stringify({
      type: "object",
      $defs: { a: { type: "string" } },
      properties: { p: { $ref: "#/$defs/a%" }, q: { $ref: "#/$defs/a" } }
    });
    const read = readDataModelInput(text, "schema");
    expect(read.ok).toBe(true);
    const [p, q] = read.ok ? (read.model.root.children ?? []) : [];
    expect(p?.notes).toEqual([
      expect.objectContaining({
        code: "ref-malformed",
        level: "warning",
        message: expect.stringContaining("#/$defs/a%")
      })
    ]);
    expect(p?.notes?.[0]?.message).not.toMatch(/URI malformed/);
    expect(q?.kind).toBe("string");
  });

  it("does not follow a $ref into the prototype of a schema object", () => {
    const text = JSON.stringify({ type: "object", properties: { p: { $ref: "#/__proto__" } } });
    const read = readDataModelInput(text, "schema");
    const p = read.ok ? read.model.root.children?.[0] : undefined;
    expect(p?.notes?.map((note) => note.code)).toEqual(["ref-missing"]);
  });
});

/**
 * `$defs.e` is `leaf`, and `$defs.d0 … d(levels-1)` each an `allOf` of two `$ref`s to the next, the
 * last a `$ref` to `e`: every expansion of the diamond folds `leaf` in once more.
 */
function diamondOver(leaf: unknown, levels = 11): string {
  const defs: Record<string, unknown> = { e: leaf };
  for (let level = 0; level < levels; level += 1) {
    const next = { $ref: `#/$defs/d${level + 1}` };
    defs[`d${level}`] = { allOf: [next, next] };
  }
  defs[`d${levels}`] = { $ref: "#/$defs/e" };
  return JSON.stringify({ type: "object", properties: { p: { $ref: "#/$defs/d0" } }, $defs: defs });
}

describe("an imported JSON Schema's fold stays prompt when its values are large", () => {
  const long = "x".repeat(400_000);

  it("folds an enum whose one choice is a large list", () => {
    const text = diamondOver({ enum: [Array.from({ length: 120_000 }, (_, index) => index)] });
    const started = performance.now();
    const read = readDataModelInput(text, "schema");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(read.ok).toBe(true);
  });

  it("folds an enum whose one choice is a long string", () => {
    const text = diamondOver({ enum: ["x".repeat(1_500_000)] });
    const started = performance.now();
    const read = readDataModelInput(text, "schema");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(read.ok && read.model.root.children?.[0]?.options?.length).toBe(1);
  });

  it("notes two long patterns that disagree without copying them at every fold", () => {
    const text = diamondOver({ allOf: [{ type: "string", pattern: `a${long}` }, { pattern: `b${long}` }] });
    const started = performance.now();
    const read = readDataModelInput(text, "schema");
    expect(performance.now() - started).toBeLessThan(1000);
    const notes = read.ok ? (read.model.root.children?.[0]?.notes ?? []) : [];
    // The kept pattern is longer than the kernel reads, so it is left out too, its note as short.
    expect(notes.map((note) => note.code)).toEqual(["parts-disagree", "pattern-refused"]);
    expect(notes.every((note) => note.message.length < 400)).toBe(true);
  });
});

describe("keys for many names that convert to the same one", () => {
  /** `count` distinct names of CJK characters, none of which a key may hold. */
  const cjkNames = (count: number) =>
    Array.from(
      { length: count },
      (_, index) =>
        String.fromCodePoint(0x4e00 + (index % 20_000)) + String.fromCodePoint(0x4e00 + Math.floor(index / 20_000))
    );

  it("are numbered in one pass, as before", () => {
    const names = cjkNames(10_000);
    const started = performance.now();
    const keys = assignKeys(names).map((entry) => entry.key);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(keys.slice(0, 3)).toEqual(["field", "field_2", "field_3"]);
    expect(new Set(keys).size).toBe(names.length);
  });

  it("still skip a usable name, and a made key, that a later number would take", () => {
    const keys = assignKeys(["名", "field_2", "姓", "a b", "a_b", "名前", "a-b c", "a_b_2", "!"]).map(
      (entry) => entry.key
    );
    expect(keys).toEqual(["field", "field_2", "field_3", "a_b_3", "a_b", "field_4", "a-b_c", "a_b_2", "field_5"]);
  });

  it("are not made for an object with more members than a read may hold", () => {
    const sample = JSON.stringify(Object.fromEntries(cjkNames(12_000).map((name) => [name, 1])));
    const started = performance.now();
    const read = readDataModelInput(sample, "sample");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(read.ok === false && read.error).toMatch(/10,000/);
    const schema = JSON.stringify({
      type: "object",
      properties: Object.fromEntries(cjkNames(12_000).map((name) => [name, {}]))
    });
    const schemaStarted = performance.now();
    const schemaRead = readDataModelInput(schema, "schema");
    expect(performance.now() - schemaStarted).toBeLessThan(1000);
    expect(schemaRead.ok === false && schemaRead.error).toMatch(/10,000/);
  });
});

describe("escapeHtml", () => {
  it("escapes the single quote, so a single-quoted attribute cannot be closed", () => {
    expect(escapeHtml("it's")).toBe("it&#39;s");
    expect(escapeHtml(`<a href='x' title="y">&`)).toBe("&lt;a href=&#39;x&#39; title=&quot;y&quot;&gt;&amp;");
  });
});

describe("text from the host's catalog reaches markup escaped", () => {
  const EVIL = `<img src=x onerror=alert(1)> "q" 'a'`;
  const catalog = (keys: string[]): BuilderTextCatalog => ({
    xx: Object.fromEntries(keys.map((key) => [key, EVIL]))
  });
  const text = (keys: string[]) => ({ locale: "xx", catalog: catalog(keys) });

  it("on the journey designer's empty state", () => {
    const keys = [
      "journey.designer.empty.title",
      "journey.designer.empty.lead",
      "journey.designer.empty.form",
      "journey.designer.new.button"
    ];
    const html = journeyEmptyStateHtml({ questionCount: 1, text: text(keys) });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;q&quot; &#39;a&#39;");
  });

  it("on the journey add popover", () => {
    const keys = [
      "journey.designer.add.name",
      "journey.designer.add.start",
      "journey.designer.add.empty",
      "journey.designer.add.onPageNow",
      "journey.designer.add.copy"
    ];
    const html = journeyAddPopoverHtml({ name: "n", canCopy: true, questionCount: 1, text: text(keys) });
    expect(html).not.toContain("<img");
    expect(html.split("&lt;img src=x onerror=alert(1)&gt;").length - 1).toBe(5);
  });
});
