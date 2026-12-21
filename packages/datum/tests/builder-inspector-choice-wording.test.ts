import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { BuilderController, type ComponentNode, type InspectorField } from "@argusvane/datum-engine";
import type { DatumBuilderPrintElement } from "../../../engine/form-engine/builder/print/print-surface.js";
import { PDF_RENDITION_CATALOG } from "../../../engine/form-engine/core/schema/pdf-renditions.js";
import { COMMON_RENDITION_CHOICES } from "../../../engine/form-engine/render/pdf/pdf-components.js";
import { livePrintPlan, paperOnlyApplies } from "../../../engine/form-engine/render/core/print-options.js";
import { standardComponentDefinitions, standardComponentTypes } from "../src/standard-components.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * A choice's name is short, and what it does is the sentence under it: no choice of the standard
 * components carries its explanation in its label; a select whose choices say something says it
 * for each choice, bar one whose name says it all; the stored values are the ones forms already
 * hold; and the inspector and the Print workspace's card show the short name with its sentence.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

/** A form holding one of each standard type, as a new one is added. */
function everyType(): { root: ComponentNode; ids: Map<string, string> } {
  const ids = new Map<string, string>();
  const content: ComponentNode[] = [];
  for (const definition of standardComponentDefinitions()) {
    if (definition.type === "form") {
      continue;
    }
    const node = definition.createDefault!() as ComponentNode;
    const id = `the_${definition.type}`;
    ids.set(definition.type, id);
    content.push({ ...node, id });
  }
  return { root: { id: "root", type: "form", configuration: {}, children: { content } }, ids };
}

/** Every select the inspector shows for each standard type, keyed `type › propertyPath`. */
function everySelect(): Map<string, InspectorField> {
  const { root, ids } = everyType();
  const controller = new BuilderController({
    initialRoot: root,
    componentDefinitions: standardComponentDefinitions()
  });
  const selects = new Map<string, InspectorField>();
  for (const [type, id] of [["form", "root"] as const, ...ids]) {
    for (const field of controller.inspectorModel(id)?.sections.flatMap((section) => section.fields) ?? []) {
      if (field.control === "select") {
        selects.set(`${type} › ${field.propertyPath}`, field);
      }
    }
  }
  return selects;
}

const triples = (field: InspectorField | undefined): Array<[string, string, string | undefined]> =>
  (field?.choices ?? []).map((choice) => [choice.value, choice.label, choice.description]);

describe("the standard components' selects", () => {
  const selects = everySelect();

  it("name each choice in a few words, with no explanation after a dash, a comma or in brackets", () => {
    // The binding's frames name themselves; a standard's name and the default's marker are not explanations.
    const named = new Set(["Not set (the host's frame)", "Seamless (no frame)", "Passkey / security key (WebAuthn)"]);
    const marked = new Set(["Leave the answer out (default)"]);
    const explained: string[] = [];
    for (const [key, field] of selects) {
      for (const choice of field.choices) {
        if (named.has(choice.label) || marked.has(choice.label)) {
          continue;
        }
        if (/ — |, |\(/.test(choice.label)) {
          explained.push(`${key}: ${choice.label}`);
        }
      }
    }
    expect(explained).toEqual([]);
  });

  it("say what every choice does once one does, bar a choice whose name says it all", () => {
    // "On screen and on paper" is what any component does with no choice made, and "Nothing" prints nothing.
    const selfEvident = new Set(["print.on=", "pdf.rendition=none"]);
    const silent: string[] = [];
    for (const [key, field] of selects) {
      if (!field.choices.some((choice) => choice.description)) {
        continue;
      }
      for (const choice of field.choices) {
        if (!choice.description && !selfEvident.has(`${field.propertyPath}=${choice.value}`)) {
          silent.push(`${key}: ${choice.label}`);
        }
      }
    }
    expect(silent).toEqual([]);
  });

  it("store the values forms already hold", () => {
    const values = (key: string): string[] | undefined => selects.get(key)?.choices.map((choice) => choice.value);
    // As the form has stored them before these choices were reworded.
    expect(values("text › print.on")).toEqual(["", "screen", "paper"]);
    expect(values("text › print.show")).toEqual(["", "always", "answered"]);
    expect(values("text › hiddenValueBehavior")).toEqual(["exclude-from-submission", "retain", "clear"]);
    expect(values("text › inputmode")).toEqual([
      "",
      "numeric",
      "decimal",
      "tel",
      "email",
      "url",
      "search",
      "text",
      "none"
    ]);
    expect(values("text › spellcheck")).toEqual(["", "false", "true"]);
    expect(values("dataGrid › layout")).toEqual(["auto", "table", "stacked"]);
    expect(values("text › pdf.rendition")).toEqual(["", "text", "field", "ruled"]);
    expect(values("number › pdf.rendition")).toEqual(["", "text", "field", "ruled"]);
    expect(values("textarea › pdf.rendition")).toEqual(["", "text", "field", "ruled"]);
    expect(values("date › pdf.rendition")).toEqual(["", "text", "field", "ruled"]);
    expect(values("checkbox › pdf.rendition")).toEqual(["", "checkmark", "field", "text"]);
    expect(values("select › pdf.rendition")).toEqual(["", "text", "field", "checklist", "ruled"]);
    expect(values("radio › pdf.rendition")).toEqual(["", "text", "field", "checklist", "ruled"]);
    expect(values("checkboxes › pdf.rendition")).toEqual(["", "checklist", "field", "text"]);
    expect(values("file › pdf.rendition")).toEqual(["", "text", "field", "image"]);
    expect(values("button › pdf.rendition")).toEqual(["", "none"]);
    // And every type's renditions, which a host's own component may be offered.
    expect(
      Object.fromEntries(
        Object.entries(PDF_RENDITION_CATALOG).map(([type, entry]) => [
          type,
          [entry.defaultRendition, ...entry.renditions.map((rendition) => rendition.id)].join(" ")
        ])
      )
    ).toEqual({
      text: "text text field ruled",
      email: "text text field ruled",
      tel: "text text field ruled",
      url: "text text field ruled",
      number: "text text field ruled",
      date: "text text field ruled",
      time: "text text field ruled",
      textarea: "text text field ruled",
      checkbox: "checkmark checkmark field text",
      boolean: "checkmark checkmark field text",
      checkboxes: "checklist checklist field text",
      select: "text text field checklist ruled",
      multiselect: "text text field checklist ruled",
      radio: "text text field checklist ruled",
      file: "text text field image",
      image: "image image",
      html: "text text",
      signature: "line line field image",
      button: "none none",
      "button-group": "group group",
      dataGrid: "table table sections",
      form: "group group section",
      container: "group group section panel",
      panel: "group group section panel",
      fieldset: "section group section panel",
      step: "section group section panel",
      tabs: "sections sections group",
      grid: "table table group"
    });
  });

  it("word When a rule hides it as a short name and a sentence", () => {
    expect(triples(selects.get("text › print.show"))).toEqual([
      ["", "As on screen", "Left off while a rule hides it, unless something around it or inside it is set to Always."],
      ["always", "Always", "Printed with its contents even while a rule hides it, and then with its Note on paper."],
      ["answered", "Only when it has an answer", "Printed while it holds an answer, even while a rule hides it."]
    ]);
  });

  it("leave As on screen off while a rule hides it, unless something around it or inside it is set to Always", () => {
    const text = (id: string, show?: string): ComponentNode => ({
      id,
      type: "text",
      configuration: show ? { print: { show } } : {}
    });
    const plan = livePrintPlan({
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          text("alone"),
          {
            id: "kept",
            type: "fieldset",
            configuration: { print: { show: "always" } },
            children: { content: [text("inKept")] }
          },
          { id: "holder", type: "fieldset", configuration: {}, children: { content: [text("always", "always")] } }
        ]
      }
    });
    // Left off while a rule hides it...
    expect(plan.decide("alone", false)).toBeUndefined();
    expect(plan.holdsKept("alone")).toBe(false);
    // ...unless a container around it is set to Always, or something inside it is.
    expect(plan.decide("inKept", false)).toBe("keep");
    expect(plan.decide("holder", false)).toBeUndefined();
    expect(plan.holdsKept("holder")).toBe(true);
  });

  it("word Shown with a sentence for each choice its name does not explain", () => {
    expect(triples(selects.get("panel › print.on"))).toEqual([
      ["", "On screen and on paper", undefined],
      ["screen", "On screen only", "Left off every printed copy, with everything inside it."],
      [
        "paper",
        "On paper only",
        "Printed but not shown on screen, for content with no answer: HTML, an image, or a group of only those."
      ]
    ]);
  });

  it("name, for On paper only, only the palette's types it works for", () => {
    const paper = selects.get("panel › print.on")?.choices.find((choice) => choice.value === "paper")?.description;
    const { root, ids } = everyType();
    const nodes = new Map(root.children!.content!.map((node) => [node.id, node]));
    // A type the sentence names by its palette word must be one paper-only takes effect for.
    const named = standardComponentTypes().filter((entry) => new RegExp(`\\b${entry.label}\\b`, "i").test(paper ?? ""));
    expect(named.map((entry) => entry.type).sort()).toEqual(["html", "image"]);
    for (const entry of named) {
      expect(paperOnlyApplies(nodes.get(ids.get(entry.type)!)!), entry.type).toBe(true);
    }
  });

  it("word a data grid's Layout with what each one draws", () => {
    expect(triples(selects.get("dataGrid › layout"))).toEqual([
      ["auto", "Automatic", "A table where the grid is wide enough for its columns, and stacked rows where it is not."],
      ["table", "Table", "A table, with a column for each field headed by its label."],
      ["stacked", "Stacked", "Each row as its own labelled group, its fields one under another."]
    ]);
  });

  it("word the Keyboard's choices with the keys each one brings up", () => {
    expect(triples(selects.get("text › inputmode"))).toEqual([
      ["", "Default", "No choice: the keyboard this kind of box brings up anyway."],
      ["numeric", "Digits", "Digits only, for a code, a PIN or a reference number."],
      ["decimal", "Decimal number", "Digits and a decimal point, for an amount or a measurement."],
      ["tel", "Telephone", "A telephone keypad, for a phone number."],
      ["email", "Email address", "Letters with @ and a full stop to hand, for an email address."],
      ["url", "Web address", "Letters with / and a full stop to hand, for a web address."],
      ["search", "Search", "Letters, for a search box; the Enter key may read Search."],
      ["text", "Text", "The phone's ordinary letter keyboard."],
      ["none", "None", "No on-screen keyboard, for a page that draws its own."]
    ]);
  });

  it("word each PDF rendition as a short name and what it draws", () => {
    const fallback = "Left to the PDF layout's or theme's choice for this type, else the type's own.";
    const text = ["text", "Text", "The label and the answer, printed as text."] as const;
    const field = [
      "field",
      "Field",
      "A form field holding the answer, which a person can fill in or change in a PDF viewer."
    ] as const;
    const ruled = [
      "ruled",
      "Ruled",
      "The label and a blank line to write on by hand, or several for a text area, with any answer from the first line."
    ] as const;
    const checklist = [
      "checklist",
      "Checklist",
      "Every option with a box or circle beside it, the chosen ones marked."
    ] as const;
    expect(triples(selects.get("text › pdf.rendition"))).toEqual([["", "Default", fallback], text, field, ruled]);
    expect(triples(selects.get("select › pdf.rendition"))).toEqual([
      ["", "Default", fallback],
      text,
      field,
      checklist,
      ruled
    ]);
    expect(triples(selects.get("checkbox › pdf.rendition"))).toEqual([
      ["", "Default", fallback],
      ["checkmark", "Check mark", "A drawn box and the label, ticked when the answer is yes."],
      field,
      text
    ]);
    expect(triples(selects.get("checkboxes › pdf.rendition"))).toEqual([
      ["", "Default", fallback],
      checklist,
      field,
      text
    ]);
    expect(triples(selects.get("file › pdf.rendition"))).toEqual([
      ["", "Default", fallback],
      text,
      ["field", "Field", "A read-only form field listing the files' names."],
      ["image", "Image", "Each uploaded PNG or JPEG picture itself; with none, the label and the files' names."]
    ]);
    expect(triples(selects.get("button › pdf.rendition"))).toEqual([
      ["", "Default", fallback],
      ["none", "Nothing", undefined]
    ]);
  });

  it("word the renditions a host's own component may be offered", () => {
    const words = (type: string): Array<[string, string | undefined, string | undefined]> =>
      PDF_RENDITION_CATALOG[type]!.renditions.map((rendition) => [rendition.id, rendition.name, rendition.description]);
    expect(words("panel")).toEqual([
      ["group", "Group", "Its heading, if it has one, then its children, which may run across pages."],
      ["section", "Section", "Its heading, if it has one, then its children, kept on one page where they fit."],
      ["panel", "Panel", "Its children in a bordered box, with its heading as the box's title."]
    ]);
    expect(words("dataGrid")).toEqual([
      ["table", "Table", "A table with a column for each field and a row for each entry."],
      ["sections", "Sections", "A section for each tab or entry, each under its own heading."]
    ]);
    expect(words("grid")[0]).toEqual(["table", "Table", "Its columns side by side, as on the form."]);
    expect(words("signature")).toEqual([
      ["line", "Line", "The label and one line to sign on."],
      ["field", "Field", "A signature field, for signing in a PDF viewer."],
      ["image", "Image", "The signature as a picture when the answer holds one, else a line to sign on."]
    ]);
    expect(words("image")).toEqual([["image", "Image", "The picture itself."]]);
    expect(words("html")).toEqual([["text", "Text", "Its content, as text."]]);
  });

  it("leave the PDF workspace's own rendition picker worded on one line, as it was", () => {
    expect(COMMON_RENDITION_CHOICES.map((choice) => [choice.value, choice.label, choice.description])).toEqual([
      ["", "Default — the component's own setting, the theme, then its type", undefined],
      ["text", "Text — the label and the answer", undefined],
      ["field", "Field — fillable in a PDF viewer", undefined],
      ["ruled", "Ruled — a blank line to write on", undefined],
      ["checkmark", "Check mark — a box, ticked when true", undefined],
      ["checklist", "Checklist — every option, the chosen ones ticked", undefined],
      ["image", "Image — the picture itself", undefined],
      ["line", "Line — a signature line", undefined],
      ["group", "Group — the children, no heading", undefined],
      ["table", "Table — one column per cell or field", undefined],
      ["sections", "Sections — one per tab or entry", undefined],
      ["section", "Section — a heading, then the children", undefined],
      ["panel", "Panel — a titled box around the children", undefined]
    ]);
  });
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const lineOf = (select: HTMLSelectElement): HTMLElement =>
  select.closest(".property-row")!.querySelector<HTMLElement>(":scope > [data-choice-line]")!;
const optionText = (select: HTMLSelectElement, value: string): string | undefined =>
  [...select.options].find((option) => option.value === value)?.textContent ?? undefined;

function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
}

async function mounted(): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = sampleDefinition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

describe("the inspector", () => {
  it("shows a short name in the box and what it does on the line under it", async () => {
    const element = await mounted();
    element.builder!.controller.select("email");
    const inspector = (): ShadowRoot => shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
    await until(() => inspector().querySelector('select[data-prop="inputmode"]'));
    const keyboard = inspector().querySelector<HTMLSelectElement>('select[data-prop="inputmode"]')!;
    expect(lineOf(keyboard).textContent).toBe("No choice: the keyboard this kind of box brings up anyway.");
    expect(optionText(keyboard, "none")).toBe("None");
    choose(keyboard, "none");
    expect(lineOf(keyboard).textContent).toBe("No on-screen keyboard, for a page that draws its own.");
    const show = inspector().querySelector<HTMLSelectElement>('select[data-prop="print.show"]')!;
    expect(optionText(show, "always")).toBe("Always");
    choose(show, "always");
    expect(lineOf(show).textContent).toBe(
      "Printed with its contents even while a rule hides it, and then with its Note on paper."
    );
  });
});

describe("the Print workspace's card", () => {
  const surfaceOf = (element: DatumFormBuilderElement): DatumBuilderPrintElement | null =>
    shell(element).querySelector("datum-builder-print") as DatumBuilderPrintElement | null;

  it("words Shown and When a rule hides it as the inspector does", async () => {
    const element = document.createElement("datum-form-builder");
    element.setAttribute("features", "-pdf");
    element.definition = sampleDefinition();
    document.body.append(element);
    await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
    element.builder!.setWorkspace("print");
    await until(() => surfaceOf(element)?.shadowRoot?.querySelector("[data-print-settings] h2"));
    const root = surfaceOf(element)!.shadowRoot!;
    const pick = root.querySelector<HTMLSelectElement>("select[data-print-pick]")!;
    pick.value = "email";
    pick.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await until(() => root.querySelector('select[data-prop="print.show"]'));
    const show = root.querySelector<HTMLSelectElement>('select[data-prop="print.show"]')!;
    expect([...show.options].map((option) => option.textContent)).toEqual([
      "As on screen",
      "Always",
      "Only when it has an answer"
    ]);
    expect(lineOf(show).textContent).toBe(
      "Left off while a rule hides it, unless something around it or inside it is set to Always."
    );
    const shown = root.querySelector<HTMLSelectElement>('select[data-prop="print.on"]')!;
    choose(shown, "screen");
    await until(() => lineOf(root.querySelector<HTMLSelectElement>('select[data-prop="print.on"]')!).hidden === false);
    expect(lineOf(root.querySelector<HTMLSelectElement>('select[data-prop="print.on"]')!).textContent).toBe(
      "Left off every printed copy, with everything inside it."
    );
  });
});
