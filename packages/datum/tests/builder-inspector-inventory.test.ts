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
  type InspectorIndexInput
} from "../../../engine/form-engine/builder/property-editor/inspector-index-model.js";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * Everything each inspector tab draws, block by block, for each kind of subject: a field, a
 * container, the form root, a journey and its step, and a PDF layout's component. Each block
 * carries its ruling for a search across the tabs:
 *
 * - `entry`: a setting, or a row that stands for one, which a search finds and draws again
 *   (`section › label`; the about card's rows are under `about`, the Logic tab's under `rule`);
 * - `top`: part of the block above the sections that stays drawn while a search is on (hints,
 *   notes, a mode's findings, choices and actions, the unknown-type note);
 * - `tab-only`: shown on its own tab alone, never found by a search (a section's or a tab's
 *   own line of explanation, an empty tab's message, a step's New rule).
 *
 * What is part of a row (its help, problem and notes, a mode row's note and open button) is
 * no block of its own and is not listed.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

const words = (element: Node | null | undefined): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

/** The parts of a row that are drawn beside it rather than inside it: no block of their own. */
const ROW_PARTS =
  "p.options-note, p.field-error, p.field-note, p.css-class-warning, p.rule-error, [data-root-setting-open]";

/** The blocks the body of the tab on screen draws, in order, each with its ruling. */
function blocks(body: Element): string[] {
  const out: string[] = [];
  const unknown = (where: string, part: Element): string => `unknown ${where}: ${part.tagName} ${part.className}`;
  for (const block of body.children) {
    if (block.matches("[data-mode-findings]")) {
      out.push("top: findings");
    } else if (block.matches(".mode-choice")) {
      out.push(`top: mode choice › ${words(block.querySelector("label"))}`);
    } else if (block.matches("[data-unknown-type]")) {
      out.push("top: unknown type");
    } else if (block.matches("[data-inspector-about]")) {
      for (const part of block.children) {
        if (part.matches(".property-row")) {
          out.push(`entry: about › ${words(part.querySelector("strong"))}`);
        } else if (part.matches("[data-inspector-mode-actions]")) {
          out.push(`top: mode actions › ${[...part.querySelectorAll("button")].map(words).join(", ")}`);
        } else {
          out.push(unknown("in about", part));
        }
      }
    } else if (block.matches("[data-inspector-hints]")) {
      out.push("top: hints");
    } else if (block.matches("[data-inspector-notes]")) {
      out.push("top: notes");
    } else if (block.matches("details.inspector-section")) {
      // The section's name: what a folded heading says after it is not part of it.
      const section = words(block.querySelector("summary")!.firstChild);
      // Two settings drawn side by side are two rows, each its own entry.
      const parts = [...block.querySelector(".inspector-section-body")!.children].flatMap((part) =>
        part.matches(".property-pair") ? [...part.children] : [part]
      );
      for (const part of parts) {
        if (part.matches(".property-row")) {
          out.push(`entry: ${section} › ${words(part.querySelector("strong"))}`);
        } else if (part.matches("[data-managed-setting]")) {
          out.push(`entry: ${section} › ${words(part.querySelector(".field-label"))}`);
        } else if (part.matches("[data-translation-pointer]")) {
          out.push(`entry: ${section} › translation pointer`);
        } else if (part.matches(".locale-hint")) {
          out.push(`tab-only: ${section} › its note`);
        } else if (!part.matches(ROW_PARTS)) {
          out.push(unknown(`in ${section}`, part));
        }
      }
    } else if (block.matches("fieldset[data-style-options]")) {
      const legend = words(block.querySelector(":scope > legend"));
      for (const part of block.children) {
        if (part.matches("label.style-option")) {
          out.push(`entry: ${legend} › ${words(part.querySelector(".style-option-text > span"))}`);
        } else if (part.matches("fieldset[data-style-group]")) {
          out.push(`entry: ${legend} › ${words(part.querySelector("legend"))}`);
        } else if (!part.matches("legend")) {
          out.push(unknown("in the style options", part));
        }
      }
    } else if (block.matches("p.empty")) {
      out.push("tab-only: the tab's empty message");
    } else if (block.matches("p.rules-note")) {
      out.push("tab-only: the tab's note");
    } else if (block.matches("details.rule")) {
      // The summary's own text, without the On/Off state beside it.
      out.push(`entry: rule › ${words(block.querySelector("summary")!.firstChild as Element)}`);
    } else if (block.matches("p.rule-links")) {
      out.push(`tab-only: ${words(block)}`);
    } else {
      out.push(unknown("in the body", block));
    }
  }
  return out;
}

/** Every tab of the panel in turn, as the author opens it: its name, then its blocks. */
async function inventory(root: ShadowRoot): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const ids = [...root.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => tab.dataset.inspectorTab!);
  for (const id of ids) {
    const tab = (): HTMLElement => root.querySelector<HTMLElement>(`[role="tab"][data-inspector-tab="${id}"]`)!;
    tab().click();
    await until(() => tab().getAttribute("aria-selected") === "true");
    out[words(tab())] = blocks(root.querySelector(".inspector-body")!);
  }
  return out;
}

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

/**
 * The sample form with an empty Panel and a Data grid after its fields, a journey of two steps
 * (the first with a way on), and two PDF layouts: every mode that adds a row to the form's
 * settings has one.
 */
function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push(
    {
      id: "box",
      type: "panel",
      configuration: { label: "Box" },
      children: { content: [] }
    } as ComponentNode,
    {
      id: "items",
      type: "dataGrid",
      configuration: { label: "Items" },
      children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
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
    pdf: { layouts: [layout("letter", "Letter"), layout("summary", "Summary")] } as PdfConfiguration
  };
}

async function mount(attributes: Record<string, string> = {}): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  element.pdfSupport = { provider: provider() };
  element.definition = definition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

async function select(element: DatumFormBuilderElement, id: string): Promise<ShadowRoot> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
  // The line naming what draws it comes once the canvas has drawn the component.
  await until(() => inspector(element).querySelector("[data-inspector-drawn]"));
  return inspector(element);
}

/** The strip's Form panel, opened the way an author opens it. */
async function formPanel(element: DatumFormBuilderElement, ready = "[data-inspector-save]"): Promise<ShadowRoot> {
  const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
  if (panel.hidden) {
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  }
  await until(() => panel.shadowRoot!.querySelector(ready));
  return panel.shadowRoot!;
}

/** The journey's first step, selected on the Journeys side. */
async function onStep(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  element.mode = "journeys";
  await until(() => element.builder!.mode === "journeys" && element.journeyMode?.ready);
  const controller = element.journeyMode!.controller;
  controller.select(controller.snapshot().children!.pages![0]!.id);
  await until(() => inspector(element).querySelector('[data-prop="pageId"]'));
  return inspector(element);
}

/** The first layout's field, selected on the PDF side. */
async function onPdfField(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  await until(() => element.pdfMode !== undefined);
  element.mode = "pdf";
  await until(() => element.mode === "pdf" && element.pdfMode?.ready);
  element.pdfMode!.controller.select("letter-field");
  await until(() => inspector(element).querySelector("[data-inspector-drawn]"));
  return inspector(element);
}

describe("what each inspector tab draws, and how a search across the tabs treats it", () => {
  it("a field: Field, Style and Logic", async () => {
    const element = await mount();
    expect(await inventory(await select(element, "fullName"))).toEqual({
      Field: [
        "entry: about › ID",
        "entry: about › Saves to",
        "top: hints",
        "entry: Content › Label",
        "entry: Content › Description",
        "entry: Content › Placeholder",
        "entry: Content › Prefix",
        "entry: Content › Suffix",
        "entry: Content › Tooltip",
        "entry: Data › Data key",
        "entry: Data › When hidden",
        "entry: Validation › Required",
        "entry: Validation › Min length",
        "entry: Validation › Max length",
        "entry: Validation › Show character count",
        "entry: Validation › Check the answer as",
        "entry: Validation › Pattern",
        "entry: Validation › Pattern message",
        "entry: Validation › Validation messages",
        "entry: Behavior › Disabled",
        "entry: Behavior › Autocomplete",
        "entry: Behavior › Keyboard",
        "entry: Behavior › Spell check",
        "entry: On paper › Shown",
        "entry: On paper › Start on a new page",
        "entry: On paper › When a rule hides it",
        "entry: On paper › Note on paper",
        "entry: On paper › translation pointer"
      ],
      Style: [
        "entry: Presentation › Hide label",
        "entry: Presentation › CSS classes",
        "entry: PDF › PDF rendition",
        "entry: PDF › Leave out of PDFs"
      ],
      Logic: [
        "tab-only: the tab's note",
        "entry: rule › Visible when",
        "entry: rule › Required when",
        "entry: rule › Valid when",
        "entry: rule › Enabled when",
        "entry: rule › Read-only when",
        "entry: rule › Calculated value",
        "entry: rule › Default value",
        "entry: rule › Option filter",
        "entry: rule › Navigation gating"
      ]
    });
  });

  it("a container: its Look among the Style options", async () => {
    const element = await mount();
    expect(await inventory(await select(element, "box"))).toEqual({
      Field: [
        "entry: about › ID",
        "top: hints",
        "entry: Content › Label",
        "entry: Behavior › Disabled",
        "entry: On paper › Shown",
        "entry: On paper › Start on a new page",
        "entry: On paper › Keep together",
        "entry: On paper › When a rule hides it",
        "entry: On paper › Note on paper",
        "entry: On paper › translation pointer"
      ],
      Style: ["entry: Style options › Look", "entry: Presentation › Hide label", "entry: Presentation › CSS classes"],
      Logic: [
        "tab-only: the tab's note",
        "entry: rule › Visible when",
        "entry: rule › Enabled when",
        "entry: rule › Read-only when",
        "entry: rule › Option filter",
        "entry: rule › Navigation gating"
      ]
    });
  });

  it("the form root: its own sections, Identity, Formulas, Browser assistants and each mode's rows", async () => {
    const element = await mount();
    expect(await inventory(await formPanel(element, "[data-mode-settings]"))).toEqual({
      Settings: [
        "entry: about › ID",
        "entry: Form settings › Form title",
        "entry: Form settings › Description",
        "entry: Form settings › translation pointer",
        "entry: Validation › Validation messages",
        "entry: Header & footer › Frame",
        "entry: Header & footer › Header",
        "entry: Header & footer › Footer",
        "tab-only: Identity › its note",
        "entry: Identity › Form ID",
        "entry: Identity › Version",
        "entry: Identity › Schema version",
        "entry: Formulas › Formula errors",
        "entry: Browser assistants › Assistants in the browser",
        "entry: PDF › Which layout prints",
        "entry: Journeys › Opens as"
      ],
      Logic: [
        "tab-only: the tab's note",
        "entry: rule › Visible when",
        "entry: rule › Enabled when",
        "entry: rule › Read-only when"
      ]
    });
  });

  it("a journey and its step: the journey's findings and choice above, the step's ways on Logic", async () => {
    const element = await mount();
    expect(await inventory(await onStep(element))).toEqual({
      Step: [
        "entry: Step › Step id",
        "entry: Step › Title",
        "entry: Step › Description",
        "entry: Step › Kind",
        "entry: Validation › On Continue",
        "entry: Validation › Ask the host's server",
        "entry: Validation › When the server cannot be reached",
        "entry: Wording › Continue button",
        "entry: Wording › Submit button",
        "entry: Wording › Back button"
      ],
      "Logic 1": [
        "tab-only: the tab's note",
        "entry: rule › 1 · Go to Keeping in touch",
        "entry: rule › Otherwise · Go to Keeping in touch",
        "tab-only: New rule"
      ]
    });
    expect(await inventory(await formPanel(element))).toEqual({
      Settings: [
        "top: findings",
        "top: mode choice › The form opens as",
        "entry: about › ID",
        "entry: Journey › Journey name",
        "entry: Journey › Step heading",
        "entry: Journey › Progress",
        "entry: Journey › Answers off the path",
        "entry: Validation › On Continue",
        "entry: Validation › Ask the host's server",
        "entry: Validation › When the server cannot be reached",
        "entry: Validation › The check when the person submits",
        "entry: Wording › Back button",
        "entry: Wording › Continue button",
        "entry: Wording › Submit button (the last step)",
        "entry: Wording › Step count caption",
        "entry: Wording › While the server checks",
        "entry: Wording › When the server cannot be reached"
      ]
    });
  });

  it("a PDF layout's component, and the layout itself", async () => {
    const element = await mount();
    expect(await inventory(await onPdfField(element))).toEqual({
      Field: [
        "entry: about › ID",
        "top: hints",
        "entry: Content › Label override",
        "entry: Settings › Form component",
        "entry: Settings › Rendition",
        "entry: Settings › Attach uploaded files",
        "entry: Settings › PDF field name"
      ],
      Style: ["entry: Presentation › Hide label"]
    });
    const layoutPanel = await inventory(await formPanel(element));
    expect(Object.keys(layoutPanel)).toEqual(["Settings", "Logic"]);
    expect(layoutPanel.Settings!.slice(0, 2)).toEqual(["entry: about › ID", "entry: Page › Layout name"]);
    expect(layoutPanel.Settings!.every((block) => block.startsWith("entry: "))).toBe(true);
    // The ID and the layout's 35 settings, in six sections.
    expect(layoutPanel.Settings).toHaveLength(36);
    const sectionOf = (block: string): string => block.slice("entry: ".length).split(" › ")[0]!;
    expect([...new Set(layoutPanel.Settings!.slice(1).map(sectionOf))]).toEqual([
      "Page",
      "Accessibility",
      "Archival (PDF/A)",
      "Attachments",
      "Signature",
      "Appearance"
    ]);
    expect(layoutPanel.Logic).toEqual(["tab-only: the tab's note", "entry: rule › Print this layout when"]);
  });
});

/**
 * The inspector index of the panel whose shadow root is `root`, from the input the panel gathers,
 * written as {@link blocks} writes an entry, under the name of the tab it is on.
 */
function indexOf(root: ShadowRoot): Record<string, string[]> {
  const panel = root.host as unknown as { inspectorIndexInput(): InspectorIndexInput | undefined };
  const input = panel.inspectorIndexInput();
  expect(input).toBeDefined();
  const out: Record<string, string[]> = {};
  for (const tab of root.querySelectorAll<HTMLElement>('[role="tab"]')) {
    out[words(tab)] = buildInspectorIndex(input!)
      .filter((entry) => entry.tab === tab.dataset.inspectorTab)
      .map((entry) => {
        if (entry.kind === "about") {
          return `entry: about › ${entry.label}`;
        }
        if (entry.kind === "rule" || entry.kind === "way") {
          return `entry: rule › ${entry.label}`;
        }
        return `entry: ${entry.sectionLabel} › ${entry.kind === "pointer" ? "translation pointer" : entry.label}`;
      });
  }
  return out;
}

/** The entries of an inventory, tab by tab; every block it met has a ruling. */
function entriesOf(tabs: Record<string, string[]>): Record<string, string[]> {
  expect(
    Object.values(tabs)
      .flat()
      .filter((block) => block.startsWith("unknown"))
  ).toEqual([]);
  return Object.fromEntries(
    Object.entries(tabs).map(([tab, drawn]) => [tab, drawn.filter((block) => block.startsWith("entry: "))])
  );
}

describe("the inspector index the panel gathers", () => {
  it("lists every row a field's, a select's, a container's, a data grid's and the form root's tabs draw, once each, in panel order, on its tab", async () => {
    const element = await mount();
    for (const id of ["fullName", "country", "box", "items"]) {
      const root = await select(element, id);
      const drawn = await inventory(root);
      expect(indexOf(root)).toEqual(entriesOf(drawn));
    }
    const root = await formPanel(element, "[data-mode-settings]");
    expect(indexOf(root)).toEqual(entriesOf(await inventory(root)));
  });

  it("lists a step's ways on Logic, and the journey's rows without its findings or choice", async () => {
    const element = await mount();
    const step = await onStep(element);
    expect(indexOf(step)).toEqual(entriesOf(await inventory(step)));
    const journey = await formPanel(element);
    expect(indexOf(journey)).toEqual(entriesOf(await inventory(journey)));
  });

  it("lists a PDF layout's component and the layout's settings", async () => {
    const element = await mount();
    const field = await onPdfField(element);
    expect(indexOf(field)).toEqual(entriesOf(await inventory(field)));
    const layoutPanel = await formPanel(element);
    expect(indexOf(layoutPanel)).toEqual(entriesOf(await inventory(layoutPanel)));
  });

  it("leaves out On paper when the builder has no Print workspace", async () => {
    const element = await mount({ features: "-print" });
    const root = await select(element, "fullName");
    const drawn = entriesOf(await inventory(root));
    expect(drawn.Field!.some((block) => block.startsWith("entry: On paper"))).toBe(false);
    expect(indexOf(root)).toEqual(drawn);
  });

  it("leaves out the Form panel's Formulas when the builder has no Logic", async () => {
    const element = await mount({ features: "-logic" });
    const root = await formPanel(element, "[data-mode-settings]");
    const drawn = entriesOf(await inventory(root));
    expect(
      Object.values(drawn)
        .flat()
        .some((block) => block.startsWith("entry: Formulas"))
    ).toBe(false);
    expect(indexOf(root)).toEqual(drawn);
  });

  it("lists a setting the site manages by its label alone, with no help and no choices", async () => {
    const element = await mount({ "managed-settings": "hiddenValueBehavior agentTools" });
    const indexed = (root: ShadowRoot) =>
      buildInspectorIndex(
        (root.host as unknown as { inspectorIndexInput(): InspectorIndexInput }).inspectorIndexInput()
      );

    const field = await select(element, "fullName");
    expect(field.querySelector('[data-managed-setting="hiddenValueBehavior"]')).not.toBeNull();
    expect(indexOf(field)).toEqual(entriesOf(await inventory(field)));
    const managed = indexed(field).find((entry) => entry.key === "hiddenValueBehavior")!;
    expect(managed).toMatchObject({ kind: "field", label: "When hidden", choices: [] });
    expect("help" in managed).toBe(false);

    const root = await formPanel(element, "[data-mode-settings]");
    expect(root.querySelector('[data-managed-setting="agentTools"]')).not.toBeNull();
    expect(indexOf(root)).toEqual(entriesOf(await inventory(root)));
    const assistants = indexed(root).find((entry) => entry.key === "agentTools")!;
    expect(assistants).toMatchObject({ kind: "formSetting", choices: [] });
    expect("help" in assistants).toBe(false);
  });

  it("leaves out a button's Download as PDF choice when the builder has no PDF workspace", async () => {
    const element = await mount({ features: "-pdf" });
    const root = await select(element, "submit");
    // Read on the Field tab, before the inventory moves through the tabs.
    const options = [...root.querySelectorAll<HTMLOptionElement>('select[data-prop="action"] option')];
    expect(options.map((option) => option.value)).not.toContain("pdf");
    const action = buildInspectorIndex(
      (root.host as unknown as { inspectorIndexInput(): InspectorIndexInput }).inspectorIndexInput()
    ).find((entry) => entry.key === "action")!;
    expect(action.choices).toEqual(options.map((option) => words(option)));
    expect(indexOf(root)).toEqual(entriesOf(await inventory(root)));
  });

  it("words each entry as the panel draws it: its help, the choices of a select and of a Look, the pointer's line", async () => {
    const element = await mount();
    const indexed = (root: ShadowRoot) =>
      buildInspectorIndex(
        (root.host as unknown as { inspectorIndexInput(): InspectorIndexInput }).inspectorIndexInput()
      );
    const optionsOf = (root: ShadowRoot, selector: string): string[] =>
      [...root.querySelectorAll<HTMLOptionElement>(`${selector} option`)].map((option) => words(option));

    const field = await select(element, "fullName");
    const entries = indexed(field);
    const find = (key: string) => entries.find((entry) => entry.key === key)!;
    expect(find("id")).toMatchObject({ kind: "about", tab: "properties", sectionId: "about", sectionLabel: "" });
    expect(find("id").help).toBe(words(field.querySelector("#prop-id-help")));
    expect(find("savedAs").help).toBe(words(field.querySelector("#prop-savedAs-help")));
    expect(find("tooltip")).toMatchObject({ kind: "field", sectionId: "content", sectionLabel: "Content" });
    expect(find("tooltip").help).toBe(words(field.querySelector("#prop-tooltip-help")));
    // A setting with no description has no help.
    expect("help" in find("label")).toBe(false);
    expect(find("hiddenValueBehavior").choices).toEqual(optionsOf(field, 'select[data-prop="hiddenValueBehavior"]'));
    expect(find("label").choices).toEqual([]);
    expect(find("pointer")).toMatchObject({ kind: "pointer", sectionId: "print" });
    expect(find("pointer").label).toBe(words(field.querySelector("[data-translation-coverage]")));
    expect(find("visibleWhen")).toMatchObject({
      kind: "rule",
      tab: "rules",
      sectionId: "rules",
      label: "Visible when"
    });
    // Everyday words where a setting has them, in the builder's own words; none where it has none;
    // and whether it is set: the Label stored, CSS classes not, a rule that is off not.
    expect(find("hiddenValueBehavior").keywords).toEqual(["hide", "show", "visible", "conditional"]);
    expect(find("visibleWhen").keywords).toEqual(["hide", "hidden", "show", "conditional"]);
    expect(find("cssClass").keywords).toEqual([]);
    expect(find("label").isSet).toBe(true);
    expect(find("cssClass").isSet).toBe(false);
    expect(find("visibleWhen").isSet).toBe(false);

    const box = await select(element, "box");
    await (async () => {
      box.querySelector<HTMLButtonElement>('[data-inspector-tab="style"]')!.click();
      await until(() => box.querySelector("[data-style-options]"));
    })();
    const look = indexed(box).find((entry) => entry.kind === "styleOption")!;
    const group = box.querySelector<HTMLElement>("[data-style-group]")!;
    expect(look).toMatchObject({
      key: `group:${group.dataset.styleGroup}`,
      tab: "style",
      sectionLabel: "Style options"
    });
    expect(look.label).toBe(words(group.querySelector("legend")));
    // Its choices are the looks, without the Default that clears them.
    expect(look.choices).toEqual(
      [...group.querySelectorAll<HTMLElement>("input[data-style-option]")].map((input) =>
        words(input.closest("label")!.querySelector(".style-option-text > span"))
      )
    );

    const root = await formPanel(element);
    const settings = indexed(root);
    const setting = (key: string) => settings.find((entry) => entry.key === key)!;
    expect(setting("formulaErrors")).toMatchObject({ kind: "formSetting", sectionId: "formulas" });
    expect(setting("formulaErrors").choices).toEqual(optionsOf(root, "select[data-formula-errors]"));
    expect(setting("formulaErrors").help).toBe(words(root.querySelector("[data-formula-errors-hint]")));
    expect(setting("agentTools").choices).toEqual(optionsOf(root, "select[data-agent-tools]"));
    expect(setting("identity.version")).toMatchObject({ kind: "formSetting", sectionId: "identity", label: "Version" });
  });
});
