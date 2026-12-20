import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type {
  ComponentNode,
  FormDefinition,
  PdfConfiguration,
  PdfGeneratedLayout,
  PdfRenderProvider
} from "@argusvane/datum-engine";

import {
  buildInspectorIndex,
  searchInspector,
  type InspectorEntry,
  type InspectorIndexInput
} from "../../../engine/form-engine/builder/property-editor/inspector-index-model.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * What typing in the inspector's filter finds, over the index each real subject's panel gathers:
 * the everyday words a person types for a setting reach it by name, and no word reaches so much
 * of a subject that the search stops narrowing.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

function layout(id: string, name: string): PdfGeneratedLayout {
  return {
    id,
    kind: "generated",
    name,
    root: {
      id: "document",
      type: "pdf-document",
      configuration: {},
      children: {
        body: [{ id: `${id}-field`, type: "pdf-field", configuration: { componentId: "fullName" } }],
        header: [],
        footer: []
      }
    }
  };
}

function provider(): PdfRenderProvider {
  return {
    id: "fake",
    abiVersion: "1.0.0",
    render: async () => ({ bytes: new Uint8Array(), pageCount: 1, pages: [], warnings: [], providerId: "fake" }),
    inspect: async () => ({
      pageCount: 1,
      pages: [{ index: 1, width: 612, height: 792 }],
      fields: [],
      hasXfa: false,
      encrypted: false
    })
  } as unknown as PdfRenderProvider;
}

/** The sample form with one of each kind of component the table names, a journey and a PDF layout. */
function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push(
    { id: "box", type: "panel", configuration: { label: "Box" }, children: { content: [] } } as ComponentNode,
    {
      id: "items",
      type: "dataGrid",
      configuration: { label: "Items" },
      children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
    } as ComponentNode,
    { id: "cols", type: "grid", configuration: {}, children: { content: [] } } as ComponentNode,
    { id: "pic", type: "image", configuration: { src: "x.png", alt: "x" } } as ComponentNode,
    {
      id: "rad",
      type: "radio",
      configuration: { label: "Rad", options: [{ value: "a", label: "A" }] }
    } as ComponentNode,
    {
      id: "chk",
      type: "checkboxes",
      configuration: { label: "Chk", options: [{ value: "a", label: "A" }] }
    } as ComponentNode
  );
  return {
    ...base,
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
    },
    pdf: { layouts: [layout("letter", "Letter")] } as PdfConfiguration
  } as FormDefinition;
}

async function mount(): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.pdfSupport = { provider: provider() };
  element.definition = definition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

/** The index the panel gathers for what it shows. */
function indexed(root: ShadowRoot): InspectorEntry[] {
  const input = (
    root.host as unknown as { inspectorIndexInput(): InspectorIndexInput | undefined }
  ).inspectorIndexInput();
  expect(input).toBeDefined();
  return buildInspectorIndex(input!);
}

async function component(element: DatumFormBuilderElement, id: string): Promise<InspectorEntry[]> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
  return indexed(inspector(element));
}

async function formPanel(element: DatumFormBuilderElement, ready: string): Promise<InspectorEntry[]> {
  const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
  if (panel.hidden) {
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  }
  await until(() => panel.shadowRoot!.querySelector(ready));
  return indexed(panel.shadowRoot!);
}

/** How an entry reads in a row of the table: a rule as `rule: Label`, a setting by its label. */
const named = (entry: InspectorEntry): string =>
  entry.kind === "rule" || entry.kind === "way" ? `rule: ${entry.label}` : entry.label;

/** What a subject's panel finds by name for each query: a table, read against the one given. */
function expectFinds(entries: readonly InspectorEntry[], table: Record<string, readonly string[]>): void {
  const out = Object.fromEntries(
    Object.keys(table).map((query) => [query, searchInspector(entries, query).byName.map(named)])
  );
  expect(out).toEqual(table);
  // No query reaches so much of the subject that the search stops narrowing it.
  for (const query of Object.keys(table)) {
    expect(searchInspector(entries, query).byName.length, query).toBeLessThanOrEqual(entries.length / 3);
  }
}

const RULE_REQUIRED = ["Required", "rule: Required when"];
const VISIBILITY = ["When hidden", "rule: Visible when"];
const READ_ONLY = ["Disabled", "rule: Enabled when", "rule: Read-only when"];
const PRINTING = [
  "Shown",
  "Start on a new page",
  "When a rule hides it",
  "Note on paper",
  "PDF rendition",
  "Leave out of PDFs"
];

describe("what the filter finds by name on a component", () => {
  it("a Text field: the everyday words for its settings and rules, and the line to Languages", async () => {
    const element = await mount();
    expectFinds(await component(element, "fullName"), {
      req: RULE_REQUIRED,
      required: RULE_REQUIRED,
      mandatory: RULE_REQUIRED,
      optional: RULE_REQUIRED,
      // "hide" also starts the labels that are about hiding on paper and the label itself.
      hide: ["When hidden", "When a rule hides it", "Hide label", "rule: Visible when"],
      hidden: VISIBILITY,
      show: ["When hidden", "Show character count", "Shown", "rule: Visible when"],
      visible: VISIBILITY,
      conditional: VISIBILITY,
      error: ["Pattern message", "Validation messages"],
      message: ["Pattern message", "Validation messages"],
      regex: ["Check the answer as", "Pattern"],
      format: ["Check the answer as", "Pattern"],
      pattern: ["Check the answer as", "Pattern", "Pattern message"],
      email: ["Check the answer as", "Keyboard"],
      phone: ["Check the answer as", "Keyboard"],
      length: ["Min length", "Max length"],
      limit: ["Min length", "Max length"],
      max: ["Max length"],
      min: ["Min length"],
      size: ["Min length", "Max length"],
      readonly: READ_ONLY,
      "read only": READ_ONLY,
      "read-only": READ_ONLY,
      lock: READ_ONLY,
      disable: READ_ONLY,
      rename: ["ID", "Data key"],
      id: ["ID", "Data key"],
      key: ["ID", "Data key", "Keyboard"],
      name: ["ID", "Data key"],
      translate: ["Translated in Français (Canada)"],
      language: ["Translated in Français (Canada)"],
      title: ["Label"],
      heading: ["Label"],
      question: ["Label"],
      help: ["Description", "Placeholder", "Tooltip"],
      hint: ["Description", "Placeholder", "Tooltip"],
      example: ["Description", "Placeholder", "Tooltip"],
      default: ["rule: Calculated value", "rule: Default value"],
      prefill: ["rule: Calculated value", "rule: Default value"],
      initial: ["rule: Calculated value", "rule: Default value"],
      print: PRINTING,
      paper: PRINTING,
      pdf: PRINTING,
      class: ["CSS classes"],
      css: ["CSS classes"],
      autofill: ["Autocomplete"],
      autocomplete: ["Autocomplete"],
      unit: ["Prefix", "Suffix"]
    });
  });

  it("a Select, Radio buttons and Checkboxes: their Options", async () => {
    const element = await mount();
    for (const id of ["country", "rad", "chk"]) {
      expectFinds(await component(element, id), {
        // "options" is also the start of Required's "optional", and names the Option filter rule.
        options: ["Options", ...RULE_REQUIRED, "rule: Option filter"],
        choices: ["Options"],
        dropdown: ["Options"],
        list: ["Options"],
        default: ["rule: Calculated value", "rule: Default value"]
      });
    }
  });

  it("a Panel: its Look among the Style options", async () => {
    const element = await mount();
    expectFinds(await component(element, "box"), { look: ["Look"], card: ["Look"], border: ["Look"] });
  });

  it("a Data grid: its row settings and no more", async () => {
    const element = await mount();
    const rows = [
      "Show row numbers",
      "Row heading",
      "Add rows",
      "Remove rows",
      "Reorder rows",
      "Minimum rows",
      "Maximum rows",
      "Rows to start with",
      "rule: Minimum rows formula",
      "rule: Maximum rows formula"
    ];
    expectFinds(await component(element, "items"), {
      row: rows,
      rows,
      add: ["Add rows", "Add button label"],
      remove: ["Remove rows", "Remove button label"]
    });
  });

  it("a Grid and an Image: their widths; an Image has no columns", async () => {
    const element = await mount();
    expectFinds(await component(element, "cols"), { width: ["Columns"], columns: ["Columns"] });
    expectFinds(await component(element, "pic"), { width: ["Width (px)"], columns: [] });
  });

  it("a Button: its Action by submit", async () => {
    const element = await mount();
    expectFinds(await component(element, "submit"), { submit: ["Action"] });
  });
});

describe("which subjects have a filter", () => {
  it("a subject of eight entries or more has one; a PDF layout's field, with seven, has none", async () => {
    const element = await mount();
    // A Grid has ten: the fewest of the form's components.
    expect(await component(element, "cols")).toHaveLength(10);
    expect(inspector(element).querySelector("[data-property-filter]")).not.toBeNull();

    element.mode = "pdf";
    await until(() => element.mode === "pdf" && element.pdfMode?.ready);
    element.pdfMode!.controller.select("letter-field");
    await until(
      () => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === "letter-field"
    );
    expect(indexed(inspector(element))).toHaveLength(7);
    expect(inspector(element).querySelector(".inspector-filter")).toBeNull();
  });
});

describe("what the filter finds by name on the Form panel", () => {
  it("the form: Version, Header, Footer and its title", async () => {
    const element = await mount();
    expectFinds(await formPanel(element, "[data-mode-settings]"), {
      version: ["Version", "Schema version"],
      logo: ["Header", "Footer"],
      header: ["Header"],
      footer: ["Footer"],
      title: ["Form title"],
      heading: ["Form title", "Header"],
      question: ["Form title"]
    });
  });

  it("a journey and its step: Wording and Validation, the step's Title, Kind and Continue button", async () => {
    const element = await mount();
    element.mode = "journeys";
    await until(() => element.builder!.mode === "journeys" && element.journeyMode?.ready);
    const controller = element.journeyMode!.controller;
    controller.select(controller.snapshot().children!.pages![0]!.id);
    await until(() => inspector(element).querySelector('[data-prop="pageId"]'));
    expectFinds(indexed(inspector(element)), {
      title: ["Title"],
      kind: ["Kind"],
      continue: ["On Continue", "Continue button"]
    });
    expectFinds(await formPanel(element, "[data-inspector-save]"), {
      back: ["Back button"],
      continue: ["On Continue", "Continue button"],
      submit: ["The check when the person submits", "Submit button (the last step)"],
      progress: ["Progress"],
      // Two settings of one name, in Validation and in Wording.
      server: [
        "Ask the host's server",
        "When the server cannot be reached",
        "While the server checks",
        "When the server cannot be reached"
      ]
    });
  });

  it("a PDF layout: its page, archival, accessibility and attachment settings", async () => {
    const element = await mount();
    element.mode = "pdf";
    await until(() => element.mode === "pdf" && element.pdfMode?.ready);
    const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
    await until(() => indexed(panel.shadowRoot!).some((entry) => entry.label === "Page size"));
    const margins = ["Top margin (pt)", "Right margin (pt)", "Bottom margin (pt)", "Left margin (pt)"];
    expectFinds(indexed(panel.shadowRoot!), {
      margin: margins,
      size: ["Page size"],
      orientation: ["Orientation"],
      landscape: ["Orientation"],
      archival: ["Archival (PDF/A)"],
      // The one-letter word "a" starts "accessible" too.
      "pdf/a": ["Tagged PDF (accessible)", "Archival (PDF/A)", "Attach the submission data (PDF/A-3)"],
      accessible: ["Tagged PDF (accessible)", "Show the title in the viewer", "Document language", "Document title"],
      tagged: ["Tagged PDF (accessible)"],
      attach: [
        "Attach the submission data (PDF/A-3)",
        "Attachment file name",
        "Attachment description",
        "Attachment budget (MB)",
        "Past the attachment budget"
      ],
      language: ["Document language"]
    });
  });
});
