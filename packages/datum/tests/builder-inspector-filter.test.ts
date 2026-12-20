import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type { ComponentNode, FormDefinition } from "@argusvane/datum-engine";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * The inspector's filter box as it works today: it hides, in place, the rows of the tab on
 * screen whose label does not hold the text, and the sections it leaves with nothing to show.
 * It reads the label alone, from one character, in any case; it leaves the Style options, the
 * Logic tab's rules and everything above the sections alone; a section whose heading holds the
 * text stays; and the text stays across a change of selection. On a component, the Form panel
 * and a journey's step.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

/** The sample form with an empty Panel after its fields: a component the binding offers Looks for. */
function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push({
    id: "box",
    type: "panel",
    configuration: { label: "Box" },
    children: { content: [] }
  } as ComponentNode);
  return base;
}

async function mount(form: FormDefinition = definition()): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = form;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

async function openTab(root: ShadowRoot, tab: string, ready: string): Promise<void> {
  root.querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();
  await until(() => root.querySelector(ready));
}

/** Types into the filter box as the browser reports a keystroke. */
function filterBy(root: ShadowRoot, text: string): void {
  const filter = root.querySelector<HTMLInputElement>("[data-property-filter]")!;
  filter.value = text;
  filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

const labelOf = (row: HTMLElement): string => row.querySelector("strong")?.textContent ?? row.textContent;
const rows = (root: ShadowRoot): HTMLElement[] => [
  ...root.querySelectorAll<HTMLElement>(".inspector-body .property-row")
];
/** The labels of the rows the filter left, in panel order. */
const kept = (root: ShadowRoot): string[] =>
  rows(root)
    .filter((row) => !row.hidden)
    .map(labelOf);
/** The labels of the rows the filter hid. */
const hidden = (root: ShadowRoot): string[] =>
  rows(root)
    .filter((row) => row.hidden)
    .map(labelOf);
/** Each section by id, `:hidden` when the filter hid it. */
const sections = (root: ShadowRoot): string[] =>
  [...root.querySelectorAll<HTMLElement>(".inspector-body details.inspector-section")].map(
    (section) => `${section.dataset.inspectorSection}${section.hidden ? ":hidden" : ""}`
  );
/** Whether anything holding `element` is hidden. */
const inHidden = (element: Element): boolean => element.closest("[hidden]") !== null;

describe("the inspector's filter box on a component", () => {
  it("hides the Field tab's rows whose label lacks the text, the ID and Saves to among them, and the sections left empty", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "req");
    expect(kept(root)).toEqual(["Required"]);
    expect(hidden(root)).toEqual([
      "ID",
      "Saves to",
      "Label",
      "Description",
      "Placeholder",
      "Prefix",
      "Suffix",
      "Tooltip",
      "Data key",
      "When hidden",
      "Min length",
      "Max length",
      "Show character count",
      "Check the answer as",
      "Pattern",
      "Pattern message",
      "Validation messages",
      "Disabled",
      "Autocomplete",
      "Keyboard",
      "Spell check",
      "Shown",
      "Start on a new page",
      "When a rule hides it",
      "Note on paper"
    ]);
    expect(sections(root)).toEqual(["content:hidden", "data:hidden", "validation", "behavior:hidden", "print:hidden"]);
    // The about card stays, its rows hidden in it; the line pointing to Languages is no row, and
    // goes only with the section it is drawn in: the last that holds a text, On paper's Note on paper.
    expect(root.querySelector<HTMLElement>("[data-inspector-about]")!.hidden).toBe(false);
    const pointer = root.querySelector<HTMLElement>("[data-translation-pointer]")!;
    expect(pointer.hidden).toBe(false);
    expect(pointer.closest<HTMLElement>("details.inspector-section")!.dataset.inspectorSection).toBe("print");

    filterBy(root, "");
    expect(hidden(root)).toEqual([]);
    expect(sections(root)).toEqual(["content", "data", "validation", "behavior", "print"]);
  });

  it("matches a label in any case from one character, and never the help or the value", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "C");
    expect(kept(root)).toEqual([
      "Description",
      "Placeholder",
      "Show character count",
      "Check the answer as",
      "Autocomplete",
      "Spell check"
    ]);
    // Tooltip's help says "accessible description"; the Label box holds "Full name".
    filterBy(root, "accessible");
    expect(kept(root)).toEqual([]);
    filterBy(root, "full name");
    expect(kept(root)).toEqual([]);
  });

  it("keeps a section whose heading holds the text, though every row in it is hidden", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "content");
    expect(kept(root)).toEqual([]);
    expect(sections(root)).toEqual(["content", "data:hidden", "validation:hidden", "behavior:hidden", "print:hidden"]);
  });

  it("hides the Style tab's rows but leaves its options alone", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    await openTab(root, "style", 'details[data-inspector-section="presentation"]');
    filterBy(root, "css");
    expect(kept(root)).toEqual(["CSS classes"]);
    expect(hidden(root)).toEqual(["Hide label", "PDF rendition", "Leave out of PDFs"]);
    expect(sections(root)).toEqual(["presentation", "pdf:hidden"]);

    filterBy(root, "");
    await select(element, "box");
    await openTab(root, "style", "[data-style-options]");
    filterBy(root, "zzz");
    expect(kept(root)).toEqual([]);
    expect(sections(root)).toEqual(["presentation:hidden"]);
    const options = [...root.querySelectorAll<HTMLElement>("[data-style-options] .style-option")];
    expect(options.length).toBeGreaterThan(0);
    expect(options.filter(inHidden)).toEqual([]);
  });

  it("leaves the Logic tab's rules alone", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    await openTab(root, "rules", "details.rule");
    const count = root.querySelectorAll("details.rule").length;
    filterBy(root, "zzz");
    expect(root.querySelectorAll("details.rule")).toHaveLength(count);
    expect([...root.querySelectorAll("details.rule")].filter(inHidden)).toEqual([]);
  });

  it("keeps its text across a change of selection, is not drawn in the JSON view, and is back with its text after it", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "label");
    expect(kept(root)).toEqual(["Label"]);
    await select(element, "email");
    expect(root.querySelector<HTMLInputElement>("[data-property-filter]")!.value).toBe("label");
    expect(kept(root)).toEqual(["Label"]);
    root.querySelector<HTMLButtonElement>("[data-inspector-more]")!.click();
    await openTab(root, "json", "[data-json-view]");
    expect(root.querySelector("[data-property-filter]")).toBeNull();
    await openTab(root, "properties", "[data-property-filter]");
    expect(root.querySelector<HTMLInputElement>("[data-property-filter]")!.value).toBe("label");
    expect(kept(root)).toEqual(["Label"]);
  });
});

describe("the filter box on the Form panel", () => {
  async function formPanel(element: DatumFormBuilderElement): Promise<ShadowRoot> {
    const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
    if (panel.hidden) {
      shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
    }
    await until(() => panel.shadowRoot!.querySelector("[data-inspector-save]"));
    return panel.shadowRoot!;
  }

  it("hides the form's rows by label, the Identity, Formulas and Browser assistants rows among them, and leaves its rules alone", async () => {
    const element = await mount(sampleDefinition());
    const root = await formPanel(element);
    filterBy(root, "version");
    expect(kept(root)).toEqual(["Version", "Schema version"]);
    expect(hidden(root)).toEqual([
      "ID",
      "Form title",
      "Description",
      "Validation messages",
      "Frame",
      "Header",
      "Footer",
      "Form ID",
      "Formula errors",
      "Assistants in the browser"
    ]);
    expect(sections(root)).toEqual([
      "content:hidden",
      "validation:hidden",
      "chrome:hidden",
      "identity",
      "formulas:hidden",
      "assistants:hidden"
    ]);

    filterBy(root, "");
    await openTab(root, "rules", "details.rule");
    filterBy(root, "zzz");
    expect([...root.querySelectorAll<HTMLElement>("details.rule")].map((rule) => rule.dataset.ruleSection)).toEqual([
      "visibleWhen",
      "enabledWhen",
      "readonlyWhen"
    ]);
    expect([...root.querySelectorAll("details.rule")].filter(inHidden)).toEqual([]);
  });
});

describe("the filter box on a journey's step", () => {
  async function onStep(): Promise<{ element: DatumFormBuilderElement; root: ShadowRoot }> {
    const element = document.createElement("datum-form-builder");
    element.setAttribute("features", "-pdf");
    element.definition = {
      ...sampleDefinition(),
      journey: {
        journeys: [
          {
            id: "intake",
            name: "Intake",
            pages: [
              {
                id: "about",
                title: "About you",
                components: ["fullName"],
                routes: [{ when: "subscribe", to: "contact" }]
              },
              { id: "contact", title: "Keeping in touch", components: ["subscribe"] }
            ]
          }
        ]
      }
    } as FormDefinition;
    document.body.append(element);
    await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
    await modesReady(element);
    element.mode = "journeys";
    await until(() => element.builder!.mode === "journeys" && element.journeyMode?.ready);
    const controller = element.journeyMode!.controller;
    controller.select(controller.snapshot().children!.pages![0]!.id);
    await until(() => inspector(element).querySelector('[data-prop="pageId"]'));
    return { element, root: inspector(element) };
  }

  it("hides the step's rows by label, and leaves its ways and New rule alone", async () => {
    const { root } = await onStep();
    filterBy(root, "title");
    expect(kept(root)).toEqual(["Title"]);
    expect(sections(root)).toEqual(["page", "validation:hidden", "wording:hidden"]);
    filterBy(root, "server");
    expect(kept(root)).toEqual(["Ask the host's server", "When the server cannot be reached"]);
    expect(sections(root)).toEqual(["page:hidden", "validation", "wording:hidden"]);

    filterBy(root, "");
    await openTab(root, "rules", "details.rule");
    filterBy(root, "zzz");
    expect([...root.querySelectorAll<HTMLElement>("details.rule")].map((rule) => rule.dataset.ruleSection)).toEqual([
      "way:0",
      "way:1"
    ]);
    expect([...root.querySelectorAll("details.rule")].filter(inHidden)).toEqual([]);
    expect(root.querySelector<HTMLElement>('[data-rule-way="new"]')!.hidden).toBe(false);
  });
});
