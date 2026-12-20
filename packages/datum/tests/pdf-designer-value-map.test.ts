import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { createPdfTemplateResolver, type PdfRenderProvider, type PdfTemplateLayout } from "@argusvane/datum-engine";

import { sampleDefinition, until, pdfAlone } from "./helpers.js";

/**
 * The Values section of a template widget in the real inspector panel: a select per
 * answer, "Same value", and "Match by order" write the widget's draft, and Save lands it as one
 * undo step. The engine suite covers the model; this covers the panel's events.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const HOSTED = { storage: "url", name: "paper.pdf", type: "application/pdf", size: 3072, ref: "/templates/paper.pdf" };

const provider = {
  id: "fake",
  abiVersion: "1.0.0",
  render: async () => ({
    bytes: new TextEncoder().encode("%PDF-fake"),
    pageCount: 1,
    pages: [],
    warnings: [],
    providerId: "fake"
  }),
  inspect: async () => ({
    pageCount: 1,
    pages: [{ index: 1, width: 612, height: 792 }],
    fields: [
      {
        name: "Since",
        kind: "radio",
        page: 1,
        rect: { x: 250, y: 660, width: 14, height: 14 },
        options: ["1", "2", "3"],
        readOnly: false,
        required: false
      }
    ],
    hasXfa: false,
    encrypted: false
  })
} as unknown as PdfRenderProvider;

const CHANGES = [
  { value: "improved", label: "Improved" },
  { value: "unchanged", label: "Unchanged" },
  { value: "worsened", label: "Worsened" }
];

function mount(values?: Record<string, string>, options = CHANGES): DatumFormBuilderElement {
  const element = pdfAlone();
  const base = sampleDefinition();
  element.definition = {
    ...base,
    root: {
      ...base.root,
      children: {
        content: [
          ...(base.root.children?.content ?? []),
          {
            id: "change",
            type: "radio",
            configuration: {
              label: "Change",
              options
            }
          }
        ]
      }
    },
    pdf: {
      layouts: [
        {
          id: "paper",
          kind: "template",
          name: "Paper form",
          template: HOSTED,
          fields: [
            { pdfField: "Since", source: { kind: "component", componentId: "change" }, ...(values ? { values } : {}) }
          ]
        } satisfies PdfTemplateLayout
      ],
      defaultLayoutId: "paper"
    }
  };
  element.pdfSupport = { provider };
  element.pdfTemplates = createPdfTemplateResolver(
    { url: async () => new Uint8Array([1, 2, 3]) },
    { templates: [{ id: "paper-host", label: "Paper (host)", source: HOSTED }] }
  );
  document.body.append(element);
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const properties = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const paper = (element: DatumFormBuilderElement): PdfTemplateLayout =>
  element.pdfMode!.layouts.find((layout) => layout.id === "paper") as PdfTemplateLayout;
const rows = (element: DatumFormBuilderElement): HTMLSelectElement[] => [
  ...properties(element).querySelectorAll<HTMLSelectElement>("[data-value-map-row]")
];
const save = (element: DatumFormBuilderElement): void =>
  properties(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();

function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

async function open(values?: Record<string, string>, options = CHANGES): Promise<DatumFormBuilderElement> {
  const element = mount(values, options);
  await until(() => element.pdfMode!.ready && element.pdfMode!.pdfLayout?.id === "paper");
  await until(() => element.pdfMode?.controller.snapshot().children?.widgets?.length === 1);
  element.pdfMode!.controller.select("widget_since");
  await until(() => properties(element).querySelector("[data-value-map]"));
  return element;
}

describe("the Values section in the inspector", () => {
  it("lists a select per answer, set to Same value, with the PDF field's options", async () => {
    const element = await open();
    const section = properties(element).querySelector<HTMLElement>('[data-inspector-section="values"]')!;
    expect(section.querySelector("summary")!.textContent).toBe("Values");
    expect(rows(element).map((select) => select.dataset.valueMapRow)).toEqual(["improved", "unchanged", "worsened"]);
    expect(rows(element).map((select) => [...select.options].map((option) => option.textContent))).toEqual([
      ["Same value", "1", "2", "3"],
      ["Same value", "1", "2", "3"],
      ["Same value", "1", "2", "3"]
    ]);
    expect(rows(element).map((select) => select.value)).toEqual(["", "", ""]);
    // Each select is named by its answer; the notice under the section is described by it.
    expect(properties(element).querySelector(`label[for="${rows(element)[0]!.id}"]`)!.textContent).toContain(
      "Improved"
    );
    expect(properties(element).querySelector('[data-value-map] [data-note="values"]')!.textContent).toContain(
      "Not matched to an option"
    );
  });

  it("writes the map on Save as one undo step, Same value removes an entry, Match by order fills every row", async () => {
    const element = await open();
    const controller = element.pdfMode!.controller;

    // A row picked is a draft: the layout waits for Save, and the repaint leaves focus on the select.
    rows(element)[0]!.focus();
    choose(rows(element)[0]!, "1");
    expect((properties(element).activeElement as HTMLElement | null)?.dataset.valueMapRow).toBe("improved");
    expect(paper(element).fields[0]).not.toHaveProperty("values");
    choose(rows(element)[2]!, "3");
    expect(rows(element).map((select) => select.value)).toEqual(["1", "", "3"]);
    save(element);
    expect(paper(element).fields[0]!.values).toEqual({ improved: "1", worsened: "3" });

    // Same value takes the entry out; the last one out leaves no values key at all.
    await until(() => rows(element).length === 3);
    choose(rows(element)[0]!, "");
    save(element);
    expect(paper(element).fields[0]!.values).toEqual({ worsened: "3" });
    await until(() => rows(element).length === 3);
    choose(rows(element)[2]!, "");
    save(element);
    expect(paper(element).fields[0]).not.toHaveProperty("values");

    // Match by order pairs the answers with the options in the one edit; undo takes it back whole.
    await until(() => properties(element).querySelector("[data-value-map-order]"));
    properties(element).querySelector<HTMLButtonElement>("[data-value-map-order]")!.click();
    expect(rows(element).map((select) => select.value)).toEqual(["1", "2", "3"]);
    save(element);
    expect(paper(element).fields[0]!.values).toEqual({ improved: "1", unchanged: "2", worsened: "3" });
    await until(() => !properties(element).querySelector('[data-value-map] [data-note="values"]'));
    controller.undo();
    expect(paper(element).fields[0]).not.toHaveProperty("values");
  });
});

describe("stale entries in the inspector", () => {
  const stale = { improved: "1", unchanged: "2", worsened: "3", other: "1", retired: "9" };
  const removeButton = (element: DatumFormBuilderElement): HTMLButtonElement | null =>
    properties(element).querySelector<HTMLButtonElement>("[data-value-map-stale]");
  const notes = (element: DatumFormBuilderElement): string[] =>
    [...properties(element).querySelectorAll('[data-value-map] [data-note="values"]')].map((note) => note.textContent);

  it("draws no Remove stale entries button, and no stale note, for a map that matches", async () => {
    const element = await open({ improved: "1", unchanged: "2", worsened: "3" });
    expect(removeButton(element)).toBeNull();
    expect(properties(element).querySelector("[data-value-map-order]")).not.toBeNull();
    expect(notes(element)).toEqual([]);
  });

  it("names the stale entries and removes exactly them on one press, keeping focus in the section", async () => {
    const element = await open(stale);
    const controller = element.pdfMode!.controller;
    expect(notes(element)).toEqual([
      expect.stringContaining('Entries for options this form no longer has: "other" and "retired"'),
      expect.stringContaining('"9" is not an export value of this PDF field')
    ]);
    // Beside Match by order, with the same group's aria wiring.
    const button = removeButton(element)!;
    expect(button.textContent).toBe("Remove stale entries");
    expect(button.closest("[data-value-map]")!.getAttribute("aria-describedby")).toContain("note");
    button.focus();
    button.click();
    // A draft, like Match by order: the layout waits for Save, the panel already shows the result.
    expect(paper(element).fields[0]!.values).toEqual(stale);
    await until(() => removeButton(element) === null);
    expect(notes(element)).toEqual([]);
    expect(rows(element).map((select) => select.value)).toEqual(["1", "2", "3"]);
    // The pressed button is gone: focus is in the section still, not dropped.
    expect((properties(element).activeElement as HTMLElement | null)?.closest("[data-value-map]")).not.toBeNull();
    save(element);
    expect(paper(element).fields[0]!.values).toEqual({ improved: "1", unchanged: "2", worsened: "3" });
    // One undo step puts the whole map back.
    controller.undo();
    expect(paper(element).fields[0]!.values).toEqual(stale);
  });

  it("removes the values key when every entry was stale", async () => {
    const element = await open({ gone: "1", also: "9" });
    removeButton(element)!.click();
    await until(() => removeButton(element) === null);
    save(element);
    expect(paper(element).fields[0]).not.toHaveProperty("values");
  });
});

describe("a value map of many answers", () => {
  const answers = (count: number): typeof CHANGES =>
    Array.from({ length: count }, (_, index) => ({ value: `a${index + 1}`, label: `Answer ${index + 1}` }));
  const showAll = (element: DatumFormBuilderElement): HTMLButtonElement | null =>
    properties(element).querySelector<HTMLButtonElement>("[data-value-map-all]");
  const mapped = (element: DatumFormBuilderElement): string | undefined =>
    properties(element).querySelector("[data-value-map-mapped]")?.textContent;
  const listed = (element: DatumFormBuilderElement): Array<string | undefined> =>
    rows(element).map((select) => select.dataset.valueMapRow);

  it("shows six, how many of them all are mapped, and the rest in place on Show all", async () => {
    const element = await open({ a1: "1", a9: "2", a12: "3" }, answers(12));
    expect(listed(element)).toEqual(["a1", "a2", "a3", "a4", "a5", "a6"]);
    // Two of the three mapped answers are past the fold.
    expect(mapped(element)).toBe("3 of 12 mapped");
    expect(showAll(element)!.textContent).toBe("Show all 12");
    expect(showAll(element)!.getAttribute("aria-describedby")).toBe(
      properties(element).querySelector("[data-value-map-mapped]")!.id
    );

    showAll(element)!.focus();
    showAll(element)!.click();
    expect(rows(element)).toHaveLength(12);
    expect(showAll(element)).toBeNull();
    expect(mapped(element)).toBeUndefined();
    // The pressed button is gone: focus is on the first answer it opened.
    expect((properties(element).activeElement as HTMLElement | null)?.dataset.valueMapRow).toBe("a7");
  });

  it("stays open through a change, Apply and Escape's question, with focus on the row changed", async () => {
    const element = await open({ a9: "2" }, answers(12));
    showAll(element)!.click();
    rows(element)[9]!.focus();
    choose(rows(element)[9]!, "3");
    expect(rows(element)).toHaveLength(12);
    expect((properties(element).activeElement as HTMLElement | null)?.dataset.valueMapRow).toBe("a10");
    rows(element)[9]!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true })
    );
    properties(element).querySelector<HTMLButtonElement>("[data-discard-confirm]")!.click();
    expect(rows(element)[9]!.value).toBe("");
    expect((properties(element).activeElement as HTMLElement | null)?.dataset.valueMapRow).toBe("a10");
    choose(rows(element)[9]!, "3");
    save(element);
    expect(paper(element).fields[0]!.values).toEqual({ a9: "2", a10: "3" });
    expect(rows(element)).toHaveLength(12);
  });

  it("shows six again after another component was selected, the rows past them untouched", async () => {
    const element = await open({ a9: "2" }, answers(12));
    const controller = element.pdfMode!.controller;
    showAll(element)!.click();
    expect(rows(element)).toHaveLength(12);
    controller.select(undefined);
    await until(() => rows(element).length === 0);
    controller.select("widget_since");
    await until(() => rows(element).length > 0);
    expect(rows(element)).toHaveLength(6);
    choose(rows(element)[0]!, "1");
    expect(mapped(element)).toBe("2 of 12 mapped");
    save(element);
    expect(paper(element).fields[0]!.values).toEqual({ a9: "2", a1: "1" });
  });

  it("counts what Match by order fills past the fold", async () => {
    const element = await open(undefined, answers(8));
    expect(mapped(element)).toBe("0 of 8 mapped");
    properties(element).querySelector<HTMLButtonElement>("[data-value-map-order]")!.click();
    expect(mapped(element)).toBe("3 of 8 mapped");
    expect(rows(element)).toHaveLength(6);
  });

  it("shows six answers whole, with nothing to open", async () => {
    const element = await open(undefined, answers(6));
    expect(rows(element)).toHaveLength(6);
    expect(showAll(element)).toBeNull();
    expect(mapped(element)).toBeUndefined();
  });

  it("folds the same in Show set only and in the filter's results", async () => {
    const element = await open({ a9: "2" }, answers(12));
    const filter = properties(element).querySelector<HTMLInputElement>("[data-property-filter]");
    if (filter) {
      filter.value = "values";
      filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }
    expect(filter).not.toBeNull();
    expect(properties(element).querySelector(".inspector-found [data-value-map]")).not.toBeNull();
    expect(rows(element)).toHaveLength(6);
    showAll(element)!.click();
    expect(rows(element)).toHaveLength(12);
    expect(properties(element).querySelector(".inspector-found [data-value-map]")).not.toBeNull();
  });
});
