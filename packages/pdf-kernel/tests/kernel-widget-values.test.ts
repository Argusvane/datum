import { describe, expect, it } from "vitest";

import { PDFDict, PDFName } from "@cantoo/pdf-lib";
import { PDF_ABI_VERSION, base64ToBytes } from "@argusvane/datum-engine/render";
import { renderDocument } from "../src/kernel/render.js";
import { handlePdfRequest } from "../src/program/entry.js";
import { ENV, document, extractText, fonts, reload } from "./helpers.js";

/** The names a checkbox widget's normal appearance offers, the off state included. */
function appearanceStates(widget: { dict: PDFDict }): string[] {
  const normal = widget.dict.lookup(PDFName.of("AP"), PDFDict).lookup(PDFName.of("N"), PDFDict);
  return normal.keys().map((key) => key.asString());
}

describe("a checkbox widget's export value", () => {
  it("names the on state, so each option exports its own value rather than /Yes", async () => {
    const doc = document([
      {
        id: "a",
        kind: "widget",
        label: "Cat",
        labelPosition: "after",
        field: {
          name: "pets.cat",
          kind: "checkbox",
          value: true,
          exportValue: "cat",
          options: [{ value: "cat", label: "Cat" }]
        }
      },
      {
        id: "b",
        kind: "widget",
        label: "U.S.",
        labelPosition: "after",
        field: {
          name: "pets.U%2ES%2E",
          kind: "checkbox",
          value: false,
          exportValue: "U.S. #1 é",
          options: [{ value: "U.S. #1 é", label: "U.S." }]
        }
      },
      {
        id: "c",
        kind: "widget",
        label: "Agree",
        labelPosition: "after",
        field: { name: "agree", kind: "checkbox", value: true }
      }
    ]);
    const rendered = await renderDocument(doc, await fonts(), ENV);
    expect(rendered.warnings).toEqual([]);
    const form = (await reload(rendered.bytes)).getForm();

    const cat = form.getCheckBox("pets.cat");
    expect(cat.isChecked()).toBe(true);
    expect(cat.acroField.getOnValue()?.asString()).toBe("/cat");
    expect(cat.acroField.dict.get(PDFName.of("V"))?.toString()).toBe("/cat");
    expect(cat.acroField.getWidgets()[0]!.getAppearanceState()?.asString()).toBe("/cat");
    expect(appearanceStates(cat.acroField.getWidgets()[0]!).sort()).toEqual(["/Off", "/cat"]);

    const us = form.getCheckBox("pets.U%2ES%2E");
    expect(us.isChecked()).toBe(false);
    // UTF-8 bytes, `#` and the space escaped as the name syntax wants.
    expect(us.acroField.getOnValue()?.asString()).toBe("/U.S.#20#231#20#C3#A9");

    // No export value: the default on state.
    const agree = form.getCheckBox("agree");
    expect(agree.isChecked()).toBe(true);
    expect(agree.acroField.getOnValue()?.asString()).toBe("/Yes");
  });
});

describe("a checkbox export value no option lists", () => {
  it("is dropped, whatever its length: the box exports the default on state, and field.unlisted says so", async () => {
    const huge = "q".repeat(150_000);
    const doc = document([
      {
        id: "a",
        kind: "widget",
        label: "Fish",
        labelPosition: "after",
        field: { name: "pets.fish", kind: "checkbox", value: true, exportValue: huge }
      },
      {
        id: "b",
        kind: "widget",
        label: "Dog",
        labelPosition: "after",
        field: {
          name: "pets.dog",
          kind: "checkbox",
          value: true,
          exportValue: huge,
          options: [{ value: "dog", label: "Dog" }]
        }
      }
    ]);
    const rendered = await renderDocument(doc, await fonts(), ENV);
    expect(rendered.warnings.map((warning) => warning.code)).toEqual(["field.unlisted", "field.unlisted"]);
    expect(rendered.warnings.every((warning) => warning.message.length < 200)).toBe(true);
    const form = (await reload(rendered.bytes)).getForm();
    for (const name of ["pets.fish", "pets.dog"]) {
      const box = form.getCheckBox(name);
      expect(box.isChecked()).toBe(true);
      expect(box.acroField.getOnValue()?.asString()).toBe("/Yes");
    }
  });
});

describe("a text widget's length limit", () => {
  it("is widened to a value longer in UTF-16 units than the limit, so the widget and its value are kept", async () => {
    const doc = document([
      {
        id: "a",
        kind: "widget",
        label: "Emoji",
        field: { name: "emo", kind: "text", maxLength: 3, value: "\u{1F600}\u{1F600}\u{1F600}" }
      },
      { id: "b", kind: "widget", label: "Code", field: { name: "code", kind: "text", maxLength: 5, value: "ABC" } }
    ]);
    const rendered = await renderDocument(doc, await fonts(), ENV);
    expect(rendered.warnings.filter((warning) => warning.code === "widget.failed")).toEqual([]);
    const form = (await reload(rendered.bytes)).getForm();
    expect(form.getTextField("emo").getText()).toBeDefined();
    expect(form.getTextField("emo").getMaxLength()).toBeGreaterThanOrEqual(form.getTextField("emo").getText()!.length);
    expect(form.getTextField("code").getMaxLength()).toBe(5);
  });
});

describe("a choice widget's value no option lists", () => {
  it("is never made an option nor chosen, and is reported", async () => {
    const doc = document([
      {
        id: "a",
        kind: "widget",
        label: "Size",
        field: { name: "size", kind: "dropdown", value: "x".repeat(150_000), options: [{ value: "s", label: "Small" }] }
      },
      {
        id: "b",
        kind: "widget",
        label: "Toppings",
        field: { name: "toppings", kind: "listbox", value: ["a", "z"], options: [{ value: "a", label: "Olives" }] }
      }
    ]);
    const rendered = await renderDocument(doc, await fonts(), ENV);
    expect(rendered.warnings.map((warning) => warning.code)).toEqual(["field.unlisted", "field.unlisted"]);
    expect(rendered.warnings.every((warning) => warning.message.length < 200)).toBe(true);
    const form = (await reload(rendered.bytes)).getForm();
    expect(form.getDropdown("size").getOptions()).toEqual(["Small"]);
    expect(form.getDropdown("size").getSelected()).toEqual([]);
    expect(form.getOptionList("toppings").getOptions()).toEqual(["Olives"]);
    expect(form.getOptionList("toppings").getSelected()).toEqual(["Olives"]);
  });
});

describe("a stored choice answer no option lists, through the program", () => {
  it("is no field, option or on state of the fillable PDF, whatever its length, and prints as cut text", async () => {
    const huge = "q".repeat(150_000);
    const options = [
      { value: "cat", label: "Cat" },
      { value: "dog", label: "Dog" }
    ];
    const content = [
      { id: "pets", type: "checkboxes", configuration: { label: "Pets", options } },
      { id: "colour", type: "radio", configuration: { label: "Colour", options } },
      { id: "size", type: "select", configuration: { label: "Size", options } },
      { id: "many", type: "multiselect", configuration: { label: "Many", options } }
    ];
    const response = await handlePdfRequest({
      abi: PDF_ABI_VERSION,
      op: "document",
      form: { id: "root", type: "form", configuration: { title: "Choices" }, children: { content } },
      layout: {
        id: "l",
        kind: "generated",
        root: {
          id: "d",
          type: "pdf-document",
          configuration: {},
          children: {
            body: content.map((node) => ({
              id: `f-${node.id}`,
              type: "pdf-field",
              configuration: { componentId: node.id, rendition: "field" }
            }))
          }
        }
      },
      values: { pets: [huge, "dog"], colour: huge, size: huge, many: [huge, "cat"] },
      locale: "en",
      fonts: await fonts(),
      env: ENV
    } as never);
    if (response.ok !== true || response.op !== "document") {
      throw new Error(JSON.stringify(response).slice(0, 500));
    }
    const bytes = base64ToBytes(response.bytes);
    const form = (await reload(bytes)).getForm();
    const names: string[] = [];
    for (const field of form.getFields()) {
      names.push(field.getName());
      const any = field as unknown as { getOptions?: () => string[]; getSelected?: () => string[] };
      names.push(...(any.getOptions?.() ?? []), ...(any.getSelected?.() ?? []));
      for (const widget of field.acroField.getWidgets()) {
        const normal = widget.dict.lookupMaybe(PDFName.of("AP"), PDFDict)?.lookup(PDFName.of("N"));
        names.push(...(normal instanceof PDFDict ? normal.keys().map((key) => key.asString()) : []));
      }
    }
    expect(names.some((name) => name.includes("qq"))).toBe(false);
    // The listed answers still export as their options.
    expect(form.getCheckBox("pets.dog").acroField.getOnValue()?.asString()).toBe("/dog");
    expect(form.getCheckBox("pets.dog").isChecked()).toBe(true);
    expect(form.getOptionList("many").getSelected()).toEqual(["Cat"]);
    expect(form.getDropdown("size").getSelected()).toEqual([]);
    expect(form.getRadioGroup("colour").getSelected()).toBeUndefined();
    const text = (await extractText(bytes)).join(" ");
    expect(text).toContain("[…]");
    expect(text).not.toContain("q".repeat(20_001));
    expect(response.warnings.filter((warning) => warning.code === "field.unlisted")).toHaveLength(4);
  }, 60_000);
});
