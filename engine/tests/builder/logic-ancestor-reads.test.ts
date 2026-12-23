import { describe, expect, it } from "vitest";

import { buildLogicModel } from "../../form-engine/builder/logic/logic-model.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { runtimeFor } from "../both-sides-harness.js";
import { field, grid, group } from "../fixtures/row-forms.js";

/**
 * `ancestor.<id>` in a form's rule reads the answer of a container the component sits in, by the
 * container's id. Datum's own containers store none, so the Logic list warns of such a read and says
 * how the field is read; a host's container that stores an answer of its own is read as it asks.
 */

/** A host's own type that holds components, and an answer when the page gives it one. */
const acme = (id: string, content: ComponentNode[]): ComponentNode => ({
  id,
  type: "acme-group",
  configuration: { label: id },
  children: { content }
});

/** The probe sits in a container inside a grid's row; `total`, `addr.city` and the grid's own fields are what it might mean. */
function definitionWith(formula: string, kinds?: Record<string, string>): FormDefinition {
  return {
    id: "f",
    version: "1",
    schemaVersion: "1",
    ...(kinds ? { kinds } : {}),
    root: {
      id: "form",
      type: "form",
      configuration: {},
      children: {
        content: [
          field("total"),
          group("container", "addr", [field("city")]),
          acme("wrap", [field("inside", { value: formula })]),
          grid("items", [
            field("qty", undefined, { dataKey: "n" }),
            group("container", "size", [field("width"), field("probe", { value: formula })]),
            acme("cell", [field("held", { value: formula })])
          ])
        ]
      }
    }
  } as FormDefinition;
}

/** What the Logic list warns of `rule` about `ancestor.`, in words. */
function warned(definition: FormDefinition, componentId: string): string[] {
  return buildLogicModel(definition.root, { definition })
    .diagnostics.filter(
      (diagnostic) =>
        diagnostic.code === "reads-empty-ancestor" && diagnostic.ruleIds.includes(`form:${componentId}:value`)
    )
    .map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`);
}

/** The probes' values in the browser once every field that can hold an answer has one. */
function workedOut(formula: string): Record<string, unknown> {
  const runtime = runtimeFor(definitionWith(formula));
  runtime.addRow("items");
  runtime.setValue("total", 7);
  runtime.setValue("addr.city", "Ottawa");
  runtime.setValue("wrap", "yes");
  runtime.setValue("items[0].n", 3);
  runtime.setValue("items[0].size.width", 4);
  runtime.setValue("items[0].cell", "no");
  const values = runtime.state().values;
  return { inside: values.inside, probe: values["items[0].size.probe"], held: values["items[0].held"] };
}

describe("a rule that reads `ancestor.` where it never has an answer", () => {
  const INSTEAD: ReadonlyArray<readonly [path: string, read: string | undefined]> = [
    ["ancestor.total", "total"],
    ["ancestor.form.total", "total"],
    ["ancestor.addr.city", "city"],
    ["ancestor.items.qty", "row.n"],
    ["ancestor.size.width", "row.size.width"],
    ["ancestor.size", undefined],
    ["ancestor.ghost", undefined]
  ];

  for (const [path, read] of INSTEAD) {
    it(`is warned of for ${path}${read === undefined ? "" : `, with ${read} to write instead`}`, () => {
      expect(workedOut(path).probe).toBeUndefined();
      expect(warned(definitionWith(path), "probe")).toEqual([
        `warning: PROBE's calculation reads ${path}, which never has an answer. ${
          read === undefined ? "Read a field by its id, without ancestor." : `Write ${read} instead.`
        }`
      ]);
      if (read !== undefined) {
        expect(workedOut(read).probe).toBeDefined();
        expect(warned(definitionWith(read), "probe")).toEqual([]);
      }
    });
  }

  it("names a section by its id for its rows as a list", () => {
    const root = definitionWith("1").root;
    (root.children!.content![0] as ComponentNode).rules = { visibleWhen: "count(ancestor.items) > 1" };
    expect(buildLogicModel(root).diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      "TOTAL's visibility rule reads ancestor.items, which never has an answer. Write items instead."
    ]);
  });

  it("is warned of once per path, in any rule of the form", () => {
    const root = definitionWith("1").root;
    (root.children!.content![0] as ComponentNode).rules = {
      visibleWhen: "ancestor.city = 1 or ancestor.city = 2 or ancestor.qty = 3"
    };
    expect(
      buildLogicModel(root).diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.message, diagnostic.ruleIds])
    ).toEqual([
      [
        "reads-empty-ancestor",
        "TOTAL's visibility rule reads ancestor.city, which never has an answer. Write city instead.",
        ["form:total:visibleWhen"]
      ],
      [
        "reads-empty-ancestor",
        // A field of rows the rule is not in: there is no one answer to name.
        'TOTAL\'s visibility rule reads ancestor.qty, which never has an answer. Every row of ITEMS has its own QTY, and this rule cannot read just one of them; pluck(items, "n") reads them all.',
        ["form:total:visibleWhen"]
      ]
    ]);
  });
});

describe("a rule that reads `ancestor.` for a field in the rows of another section", () => {
  /** `items` holds `rate`, a fieldset and an inner grid; `out` is in no grid. Each named component has its rules. */
  const nested = (rules: Record<string, Record<string, unknown>>): FormDefinition => ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: {
      id: "form",
      type: "form",
      configuration: {},
      children: {
        content: [
          field("out", rules.out),
          grid("items", [
            field("rate", undefined, { dataKey: "r" }),
            { ...group("fieldset", "block", [field("inside")]), ...(rules.block ? { rules: rules.block } : {}) },
            grid("parts", [field("cost", rules.cost), field("made")], rules.parts)
          ])
        ]
      }
    }
  });
  const messages = (definition: FormDefinition): string[] =>
    buildLogicModel(definition.root, { definition }).diagnostics.map((diagnostic) => diagnostic.message);
  const open = (definition: FormDefinition): ReturnType<typeof runtimeFor> => {
    const runtime = runtimeFor(definition);
    runtime.addRow("items");
    runtime.addRow("parts");
    runtime.setValue("items[0].r", 5);
    runtime.setValue("parts[0].made", 1);
    return runtime;
  };
  const column = (label: string, rule: string, path: string): string =>
    `${label}'s ${rule} reads ${path}, which never has an answer. Every row of ITEMS has its own RATE, and this rule cannot read just one of them; pluck(items, "r") reads them all.`;

  it("is given the field's column, which a calculation may read where its id stops the form from opening", () => {
    for (const [id, at] of [
      ["cost", "parts[0].cost"],
      ["out", "out"]
    ] as const) {
      for (const path of ["ancestor.items.rate", "ancestor.rate"]) {
        expect(messages(nested({ [id]: { value: path } })), `${id} ${path}`).toEqual([
          column(id.toUpperCase(), "calculation", path)
        ]);
      }
      expect(() => open(nested({ [id]: { value: "rate" } })), id).toThrow("a value no component");
      const mended = nested({ [id]: { value: 'pluck(items, "r")' } });
      expect(open(mended).state().values[at], id).toEqual([5]);
      expect(messages(mended), id).toEqual([]);
    }
  });

  it("is given the row the path counts to", () => {
    expect(messages(nested({ cost: { value: "ancestor.items.0.rate" } }))).toEqual([
      "COST's calculation reads ancestor.items.0.rate, which never has an answer. Write items.0.r instead."
    ]);
    const mended = nested({ cost: { value: "items.0.r" } });
    expect(open(mended).state().values["parts[0].cost"]).toBe(5);
    expect(messages(mended)).toEqual([]);
  });

  it("is given the row's key where a group or a grid of that row has the rule, and the column for the grid's row bounds", () => {
    const read = { visibleWhen: "ancestor.items.rate > 1" };
    expect(messages(nested({ block: read, parts: { ...read, minRows: "ancestor.items.rate" } }))).toEqual([
      "BLOCK's visibility rule reads ancestor.items.rate, which never has an answer. Write row.r instead.",
      "PARTS's visibility rule reads ancestor.items.rate, which never has an answer. Write row.r instead.",
      column("PARTS", "minimum rows formula", "ancestor.items.rate")
    ]);
    const runtime = open(nested({ block: { visibleWhen: "row.r > 1" } }));
    expect(runtime.rowState("items[0]", "inside")?.visible).toBe(true);
    runtime.setValue("items[0].r", 0);
    expect(runtime.rowState("items[0]", "inside")?.visible).toBe(false);
  });
});

describe("a host's own container that stores an answer", () => {
  it("is read by a field inside it, with no warning", () => {
    expect(workedOut("ancestor.wrap").inside).toBe("yes");
    expect(warned(definitionWith("ancestor.wrap"), "inside")).toEqual([]);
    // The same read from outside it is not of a container of the field.
    expect(warned(definitionWith("ancestor.wrap"), "probe")).toHaveLength(1);
  });

  it("is warned of in a row, where the scope does not reach, and where its type is drawn as one of Datum's containers", () => {
    expect(workedOut("ancestor.cell").held).toBeUndefined();
    expect(warned(definitionWith("ancestor.cell"), "held")).toHaveLength(1);
    expect(warned(definitionWith("ancestor.wrap", { "acme-group": "panel" }), "inside")).toHaveLength(1);
    expect(warned(definitionWith("ancestor.wrap", { "acme-group": "text" }), "inside")).toEqual([]);
  });
});
