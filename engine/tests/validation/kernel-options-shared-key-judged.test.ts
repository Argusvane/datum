// A choice that shares its data key with a text box ("Other, please specify") is held to its
// options again as soon as the text box is not judged (hidden and withheld); and among choices
// sharing a key, one the fold hid and withholds no longer admits an answer for the rest.
import { describe, expect, it } from "vitest";

import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

const root = (children: unknown[]): ComponentNode =>
  ({ id: "root", type: "form", configuration: {}, children: { content: children } }) as ComponentNode;

function server(form: ComponentNode, values: Record<string, unknown>) {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form, today: "2026-12-04" } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return {
    codes: outcome.errors.map((error) => `${error.componentId}:${error.code}`),
    stored: outcome.values as Record<string, unknown>
  };
}

const colour = root([
  { id: "allowOther", type: "checkbox", configuration: { label: "Something else?" } },
  {
    id: "pick",
    type: "radio",
    configuration: {
      label: "Colour",
      required: true,
      options: [
        { value: "red", label: "Red" },
        { value: "blue", label: "Blue" }
      ]
    }
  },
  {
    id: "other",
    type: "text",
    configuration: { label: "Other colour", dataKey: "pick", maxLength: 20, pattern: "[A-Za-z ]+" },
    rules: { visibleWhen: "allowOther = true" }
  }
]);

describe("a choice sharing its key with an 'other' text box", () => {
  it("takes free text while the text box is shown, held to the text box's checks", () => {
    expect(server(colour, { allowOther: true, pick: "Teal" }).codes).toEqual([]);
    expect(server(colour, { allowOther: true, pick: { x: 1 } }).codes).toEqual(["other:text"]);
    expect(server(colour, { allowOther: true, pick: "<b>42</b>" }).codes).toEqual(["other:pattern"]);
  });

  it("is held to its options while the text box is hidden", () => {
    expect(server(colour, { pick: "red" }).codes).toEqual([]);
    for (const forged of [{ x: 1 }, 5, true, ["red", "blue"], "Teal", "x".repeat(500)]) {
      expect(server(colour, { pick: forged }).codes).toEqual(["pick:option.notAllowed"]);
    }
  });

  it("is held to its options in a grid row where the text box is hidden", () => {
    const form = root([
      {
        id: "items",
        type: "dataGrid",
        configuration: { label: "Items" },
        collection: { collectionPath: "items" },
        children: {
          content: [
            { id: "allowOther", type: "checkbox", configuration: { label: "Other?" } },
            {
              id: "pick",
              type: "radio",
              configuration: { label: "Colour", options: [{ value: "red", label: "Red" }] }
            },
            {
              id: "other",
              type: "text",
              configuration: { label: "Other", dataKey: "pick", maxLength: 5 },
              rules: { visibleWhen: "row.allowOther = true" }
            }
          ]
        }
      }
    ]);
    expect(server(form, { items: [{ allowOther: true, pick: "Teal" }, { pick: "red" }] }).codes).toEqual([]);
    expect(server(form, { items: [{ allowOther: true, pick: "Teal" }, { pick: "Teal" }] }).codes).toEqual([
      "pick:option.notAllowed"
    ]);
  });
});

describe("choices sharing a key", () => {
  const form = (legacy: Record<string, unknown>) =>
    root([
      { id: "region", type: "select", configuration: { label: "R", options: [{ value: "north", label: "N" }] } },
      {
        id: "legacy",
        type: "select",
        configuration: {
          label: "Old",
          dataKey: "region",
          options: [{ value: "retired-code", label: "Old" }],
          ...legacy
        }
      }
    ]);

  it("ask only the ones judged: a hidden one does not admit its options", () => {
    expect(server(form({ hidden: true }), { region: "retired-code" }).codes).toEqual(["region:option.notAllowed"]);
    expect(server(form({ hidden: true }), { region: "north" }).codes).toEqual([]);
  });

  it("still ask every shown one", () => {
    expect(server(form({}), { region: "retired-code" }).codes).toEqual([]);
    expect(server(form({}), { region: "nowhere" }).codes).toEqual([
      "region:option.notAllowed",
      "legacy:option.notAllowed"
    ]);
  });
});
