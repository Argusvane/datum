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

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * The inspector's filter box searches every tab of what is selected. From two characters on, the
 * tab list steps aside and the body shows what it finds in place of the tab's sections: the
 * settings found by name under their "Tab · Section" heading, drawn as their tabs draw them and
 * edited through the same draft; then, behind one folded line, those found only by their choices
 * or help. The block above the sections stays, trimmed. A status line under the box says how many
 * match, with Clear at its end. The text clears when the selection changes; a subject with fewer
 * than eight entries has no filter at all.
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

async function formPanel(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
  if (panel.hidden) {
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  }
  await until(() => panel.shadowRoot!.querySelector("[data-inspector-save]"));
  return panel.shadowRoot!;
}

const filterBox = (root: ShadowRoot): HTMLInputElement =>
  root.querySelector<HTMLInputElement>("[data-property-filter]")!;

/** Types into the filter box as the browser reports a keystroke. */
function filterBy(root: ShadowRoot, text: string): void {
  const filter = filterBox(root);
  filter.value = text;
  filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

const words = (element: Element | null | undefined): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const tabList = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>(".inspector-tabs")!;
const status = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>("[data-inspector-find-count]")!;
const clearButton = (root: ShadowRoot): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>("[data-inspector-find-clear]")!;
const moreLine = (root: ShadowRoot): HTMLButtonElement | null =>
  root.querySelector<HTMLButtonElement>("[data-inspector-found-more]");

/** What the results show by name: each group's heading and the labels of its rows and rules. */
function foundByName(root: ShadowRoot): Array<[string, string[]]> {
  return [...root.querySelectorAll<HTMLElement>(".inspector-body > .inspector-found")].map((group) => [
    words(group.querySelector(".inspector-found-heading")),
    [
      ...group.querySelectorAll<HTMLElement>(
        ".property-row, details.rule, [data-style-group], [data-translation-pointer]"
      )
    ]
      .filter((part) => part.parentElement!.closest(".property-row, details.rule") === null)
      .map((part) => {
        if (part.matches("details.rule")) {
          return `rule: ${words(part.querySelector("summary")!.firstChild as Element)}`;
        }
        if (part.matches("[data-translation-pointer]")) {
          return "pointer";
        }
        if (part.matches("[data-style-group]")) {
          return `look: ${words(part.querySelector("legend, strong, .style-group-label"))}`;
        }
        return words(part.querySelector("strong"));
      })
  ]);
}

/** What the folded line holds, as {@link foundByName} reads the groups. */
function foundByHelp(root: ShadowRoot): Array<[string, string[]]> {
  return [...root.querySelectorAll<HTMLElement>(".inspector-found-more-body > .inspector-found")].map((group) => [
    words(group.querySelector(".inspector-found-heading")),
    [...group.querySelectorAll<HTMLElement>(".property-row")].map((row) => words(row.querySelector("strong")))
  ]);
}

/** Every id in the panel that more than one element holds. */
function duplicateIds(root: ShadowRoot): string[] {
  const ids = [...root.querySelectorAll("[id]")].map((element) => element.id);
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}

describe("the inspector's filter on a component", () => {
  it("searches every tab from two characters: the tab list steps aside and what it finds is drawn under its tab and section", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    expect(status(root).textContent).toBe("");
    expect(clearButton(root).hidden).toBe(true);

    filterBy(root, "req");
    expect(tabList(root).hidden).toBe(true);
    expect(foundByName(root)).toEqual([
      ["Field · Validation", ["Required"]],
      ["Logic", ["rule: Required when"]]
    ]);
    expect(moreLine(root)).toBeNull();
    // The tab's own sections are not drawn beside the results.
    expect(root.querySelector("details.inspector-section")).toBeNull();
    expect(status(root).textContent).toBe("2 settings match");
    // One status, the line itself: the count is read once.
    expect(root.querySelectorAll('.inspector-filter [role="status"]')).toHaveLength(1);
    expect(status(root).getAttribute("role")).toBe("status");
    expect(
      filterBox(root).hasAttribute("aria-label") && /match/.test(filterBox(root).getAttribute("aria-label")!)
    ).toBe(false);
    expect(clearButton(root).hidden).toBe(false);
    expect(clearButton(root).textContent).toBe("Clear");
    // Each group is named by its heading.
    for (const group of root.querySelectorAll<HTMLElement>(".inspector-found")) {
      expect(root.getElementById(group.getAttribute("aria-labelledby")!)!.textContent).toBe(
        words(group.querySelector(".inspector-found-heading"))
      );
    }
    expect(duplicateIds(root)).toEqual([]);

    // Across the tabs: a Field row and a Style row, and those found only by their help, folded.
    filterBy(root, "label");
    expect(foundByName(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Style · Presentation", ["Hide label"]]
    ]);
    expect(foundByHelp(root)).toEqual([
      ["Field · Content", ["Placeholder", "Prefix", "Suffix"]],
      ["Style · PDF", ["PDF rendition"]]
    ]);
    // The line counts the rows drawn under it; the folded line counts its own.
    expect(status(root).textContent).toBe("2 settings match");
    expect(moreLine(root)!.textContent).toBe("Also in choices or help (4)");
    expect(duplicateIds(root)).toEqual([]);

    filterBy(root, "");
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector(".inspector-found")).toBeNull();
    expect(root.querySelectorAll("details.inspector-section").length).toBeGreaterThan(0);
    expect(status(root).textContent).toBe("");
    expect(clearButton(root).hidden).toBe(true);
  });

  it("draws what it finds in place of whichever tab is open, Style and Logic as well as Field", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    for (const tab of ["style", "rules"]) {
      filterBy(root, "");
      root.querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();
      await until(() => root.querySelector(`[data-inspector-tab="${tab}"][aria-selected="true"]`));
      filterBy(root, "req");
      expect(tabList(root).hidden, tab).toBe(true);
      expect(foundByName(root), tab).toEqual([
        ["Field · Validation", ["Required"]],
        ["Logic", ["rule: Required when"]]
      ]);
      // Nothing of the open tab's own is drawn beside the results.
      expect(root.querySelector(".inspector-body > details.rule, .inspector-body > .rules-note"), tab).toBeNull();
      expect(root.querySelector(".inspector-body details.inspector-section"), tab).toBeNull();
      expect(duplicateIds(root), tab).toEqual([]);
      filterBy(root, "zzqq");
      expect(words(root.querySelector("[data-inspector-found-none]")), tab).toBe("Looked in Field, Style, and Logic.");
      expect(root.querySelector(".inspector-body details.rule"), tab).toBeNull();
      // Cleared, the tab it was typed over is back.
      clearButton(root).click();
      expect(root.querySelector(`[data-inspector-tab="${tab}"]`)!.getAttribute("aria-selected"), tab).toBe("true");
      expect(root.querySelector(".inspector-found"), tab).toBeNull();
    }
  });

  it("switches a rule on from the results, and keeps showing them", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "req");
    const formula = '.inspector-found [data-rule="requiredWhen"][data-rule-mode="formula"]';
    expect(root.querySelector(formula)!.getAttribute("aria-pressed")).toBe("false");
    root.querySelector<HTMLButtonElement>(formula)!.click();
    await until(() => root.querySelector(`${formula}[aria-pressed="true"]`));
    // On, it is drawn with its formula box, as on the Logic tab.
    expect(root.querySelector('.inspector-found textarea[data-rule="requiredWhen"][data-rule-formula]')).not.toBeNull();
    expect(tabList(root).hidden).toBe(true);
    expect(filterBox(root).value).toBe("req");
    expect(foundByName(root)).toEqual([
      ["Field · Validation", ["Required"]],
      ["Logic", ["rule: Required when"]]
    ]);
  });

  it("keeps the suggested format's button above the results, working, and drops the other hints", async () => {
    const form = definition();
    const email = form.root.children!.content!.find((node) => node.id === "email")!;
    email.configuration = { ...(email.configuration as Record<string, unknown>), inputmode: "email" };
    email.rules = { ...email.rules, value: "'a@b.c'" };
    const element = await mount(form);
    await select(element, "email");
    const root = inspector(element);
    expect(root.querySelectorAll("[data-inspector-hint]")).toHaveLength(2);
    filterBy(root, "title");
    const hints = [...root.querySelectorAll<HTMLElement>("[data-inspector-hint]")];
    expect(hints.map(words)).toEqual(["Suggest: validate as email"]);
    hints[0]!.querySelector<HTMLButtonElement>("button[data-preset-apply]")!.click();
    expect(element.builder!.controller.draftProperty("email", "pattern")).toBeDefined();
    expect(filterBox(root).value).toBe("title");
    expect(tabList(root).hidden).toBe(true);
  });

  it("does not filter on one character", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const sections = root.querySelectorAll("details.inspector-section").length;
    filterBy(root, "r");
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelectorAll("details.inspector-section")).toHaveLength(sections);
    expect(root.querySelector(".inspector-found")).toBeNull();
    expect(status(root).textContent).toBe("");
    // A space and a letter are one character too.
    filterBy(root, " r ");
    expect(root.querySelector(".inspector-found")).toBeNull();
  });

  it("folds what only choices or help hold behind a line that says how many, open from the start when nothing else is found", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    // Tooltip's help says "accessible description".
    filterBy(root, "accessible");
    expect(foundByName(root)).toEqual([]);
    expect(moreLine(root)!.textContent).toBe("Also in choices or help (1)");
    expect(moreLine(root)!.getAttribute("aria-expanded")).toBe("true");
    expect(foundByHelp(root)).toEqual([["Field · Content", ["Tooltip"]]]);
    // Drawn with its help open, to show why it is there.
    const help = root.querySelector<HTMLElement>("#prop-tooltip-help")!;
    expect(help.hidden).toBe(false);
    expect(help.closest("[hidden]")).toBeNull();
    expect(status(root).textContent).toBe("1 setting matches");

    // Found by name too: the line starts closed, and opens and closes in place.
    filterBy(root, "label");
    const more = moreLine(root)!;
    const body = root.querySelector<HTMLElement>(`#${more.getAttribute("aria-controls")!}`)!;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(body.hidden).toBe(true);
    more.click();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(body.hidden).toBe(false);
    // Opened, it stays open while the words searched for are the same.
    filterBy(root, "label ");
    expect(moreLine(root)!.getAttribute("aria-expanded")).toBe("true");
    moreLine(root)!.click();
    expect(moreLine(root)!.getAttribute("aria-expanded")).toBe("false");

    // Another search starts the line as its own results would: closed, it does not stay closed
    // over a search that finds nothing by name.
    filterBy(root, "accessible");
    expect(moreLine(root)!.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector<HTMLElement>("#inspector-found-more")!.hidden).toBe(false);
    // Nor does one opened stay open over another search that finds rows by name.
    filterBy(root, "label");
    moreLine(root)!.click();
    filterBy(root, "labe");
    expect(moreLine(root)!.getAttribute("aria-expanded")).toBe("false");
  });

  it("says where it looked when nothing matches", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "zzqq");
    expect(tabList(root).hidden).toBe(true);
    expect(status(root).textContent).toBe('No setting matches "zzqq".');
    expect(words(root.querySelector("[data-inspector-found-none]"))).toBe("Looked in Field, Style, and Logic.");
    expect(root.querySelector(".inspector-found")).toBeNull();
  });

  it("keeps the block above the sections, trimmed: the about card with only its rows that match, and no line naming what draws it", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    await until(() => root.querySelector("[data-inspector-drawn]"));
    filterBy(root, "id");
    const about = root.querySelector<HTMLElement>(".inspector-body > [data-inspector-about]")!;
    expect([...about.querySelectorAll(".property-row strong")].map(words)).toEqual(["ID"]);
    expect(root.querySelector("[data-inspector-drawn]")).toBeNull();
    expect(foundByName(root)).toEqual([["Field · Data", ["Data key"]]]);
    // Saves to's help names the ID: it is under the folded line, in no section.
    expect(foundByHelp(root)).toEqual([["Field", ["Saves to"]]]);

    filterBy(root, "required");
    expect(root.querySelector(".inspector-body > [data-inspector-about]")).toBeNull();
  });

  it("finds the Logic tab's rules as the rule's own row, a Look among the Style options, and the line to Languages", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    filterBy(root, "visible");
    expect(foundByName(root)).toEqual([
      ["Field · Data", ["When hidden"]],
      ["Logic", ["rule: Visible when"]]
    ]);
    // The rule's switch works in place.
    const rule = root.querySelector<HTMLDetailsElement>('details.rule[data-rule-section="visibleWhen"]')!;
    expect(rule).not.toBeNull();

    filterBy(root, "translate");
    expect(foundByName(root)).toEqual([["Field · On paper", ["pointer"]]]);
    expect(
      root.querySelector("[data-translation-pointer] [data-open-languages], [data-translation-pointer] button")
    ).not.toBeNull();

    await select(element, "box");
    filterBy(root, "card");
    await until(() => root.querySelector('.inspector-found [data-style-group="panel-look"]'));
    expect(foundByName(root)).toEqual([["Style · Style options", ["look: Look"]]]);
    // Picked from the results, it is a draft of the CSS classes, as on the Style tab.
    root.querySelector<HTMLInputElement>('[data-style-option="panel-card"]')!.click();
    expect(element.builder!.controller.draftProperty("box", "cssClass")).toBe("panel-card");
  });

  it("edits a row it finds through the same draft, and Apply applies it with the text still in the box", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    filterBy(root, "title");
    const label = root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    label.focus();
    label.value = "Your email";
    label.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(element.builder!.controller.draftProperty("email", "label")).toBe("Your email");
    root.querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(
      () =>
        (
          element.builder!.controller.snapshot().children!.content!.find((node) => node.id === "email")!
            .configuration as { label?: string }
        ).label === "Your email"
    );
    expect(filterBox(root).value).toBe("title");
    expect(foundByName(root)).toEqual([["Field · Content", ["Label"]]]);
    // Apply paints the whole panel: the tab list stays out of the way while the results are shown.
    expect(tabList(root).hidden).toBe(true);
    expect(status(root).textContent).toBe("1 setting matches");
  });

  it("keeps its text when Apply renames the component, and clears it when nothing is selected in between", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    filterBy(root, "id");
    const id = root.querySelector<HTMLInputElement>('input[data-prop="id"]')!;
    id.value = "contactEmail";
    id.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    root.querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(() => root.querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === "contactEmail");
    expect(filterBox(root).value).toBe("id");
    expect(tabList(root).hidden).toBe(true);

    // Nothing selected, then the same component again: a new selection, and the text is gone.
    element.builder!.controller.select(undefined);
    await until(() => root.querySelector("[data-property-filter]") === null);
    await select(element, "contactEmail");
    expect(filterBox(root).value).toBe("");
    expect(root.querySelector(".inspector-found")).toBeNull();
  });

  it("keeps the filter when a problem's box is among what it finds", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    const id = root.querySelector<HTMLInputElement>('input[data-prop="id"]')!;
    id.value = "country";
    id.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() => root.querySelector("#problem-id"));
    filterBy(root, "id");
    root.querySelector<HTMLButtonElement>("[data-inspector-problems]")!.click();
    expect(filterBox(root).value).toBe("id");
    expect(tabList(root).hidden).toBe(true);
    expect(root.activeElement).toBe(
      root.querySelector('.inspector-body > [data-inspector-about] input[data-prop="id"]')
    );
  });

  it("paints only the body while typing: the box stays the same box, focused, its caret where it was", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const box = filterBox(root);
    const title = root.querySelector("[data-inspector-title]");
    box.focus();
    for (const text of ["p", "pa", "pat", "patt"]) {
      box.value = text;
      box.setSelectionRange(text.length, text.length);
      box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      expect(filterBox(root), text).toBe(box);
      expect(root.activeElement, text).toBe(box);
      expect([box.selectionStart, box.selectionEnd], text).toEqual([text.length, text.length]);
    }
    expect(root.querySelector("[data-inspector-title]")).toBe(title);
    expect(foundByName(root)).toEqual([["Field · Validation", ["Check the answer as", "Pattern", "Pattern message"]]]);
  });

  it("Clear empties the box, brings the tabs back and leaves focus in the box", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "label");
    clearButton(root).click();
    expect(filterBox(root).value).toBe("");
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector(".inspector-found")).toBeNull();
    expect(root.activeElement).toBe(filterBox(root));
  });

  it("clears its text when the selection changes, and when the JSON view opens", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    filterBy(root, "label");
    root.querySelector<HTMLButtonElement>("[data-inspector-more]")!.click();
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="json"]')!.click();
    await until(() => root.querySelector("[data-json-view]"));
    expect(root.querySelector("[data-property-filter]")).toBeNull();
    // A tab picked from the JSON view opens on its own rows, not on a search typed before.
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="style"]')!.click();
    await until(() => root.querySelector("[data-property-filter]"));
    expect(filterBox(root).value).toBe("");
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector('[data-inspector-tab="style"]')!.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector(".inspector-found")).toBeNull();

    filterBy(root, "label");
    await select(element, "email");
    expect(filterBox(root).value).toBe("");
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector(".inspector-found")).toBeNull();
  });
});

describe("the filter on the Form panel", () => {
  it("searches the form's tabs, rules among them, and keeps its text apart from the component inspector's", async () => {
    const element = await mount(sampleDefinition());
    await select(element, "fullName");
    filterBy(inspector(element), "label");
    const root = await formPanel(element);
    expect(filterBox(root).value).toBe("");
    filterBy(root, "version");
    expect(foundByName(root)).toEqual([["Settings · Identity", ["Version", "Schema version"]]]);
    filterBy(root, "visible");
    expect(foundByName(root)).toEqual([["Logic", ["rule: Visible when"]]]);
    filterBy(root, "zzqq");
    expect(words(root.querySelector("[data-inspector-found-none]"))).toBe("Looked in Settings and Logic.");
    expect(filterBox(inspector(element)).value).toBe("label");
  });

  it("draws what it finds in place of the Logic tab when that tab is open", async () => {
    const element = await mount(sampleDefinition());
    const root = await formPanel(element);
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="rules"]')!.click();
    await until(() => root.querySelector('[data-inspector-tab="rules"][aria-selected="true"]'));
    filterBy(root, "version");
    expect(tabList(root).hidden).toBe(true);
    expect(foundByName(root)).toEqual([["Settings · Identity", ["Version", "Schema version"]]]);
    expect(root.querySelector(".inspector-body > details.rule, .inspector-body > .rules-note")).toBeNull();
    filterBy(root, "zzqq");
    expect(words(root.querySelector("[data-inspector-found-none]"))).toBe("Looked in Settings and Logic.");
  });
});

describe("the filter on a journey's step", () => {
  async function onStep(): Promise<ShadowRoot> {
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
    return inspector(element);
  }

  it("finds the step's settings and its ways under their headings", async () => {
    const root = await onStep();
    filterBy(root, "title");
    expect(foundByName(root)).toEqual([["Step · Step", ["Title"]]]);
    filterBy(root, "server");
    expect(foundByName(root)).toEqual([
      ["Step · Validation", ["Ask the host's server", "When the server cannot be reached"]]
    ]);
    expect(duplicateIds(root)).toEqual([]);
  });

  it("finds them from the Logic tab too, in place of its ways", async () => {
    const root = await onStep();
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="rules"]')!.click();
    await until(() => root.querySelector('[data-inspector-tab="rules"][aria-selected="true"]'));
    filterBy(root, "title");
    expect(tabList(root).hidden).toBe(true);
    expect(foundByName(root)).toEqual([["Step · Step", ["Title"]]]);
    expect(root.querySelector(".inspector-body > [data-rule-way], .inspector-body > .rules-note")).toBeNull();
  });
});

describe("the filter on a PDF layout", () => {
  /** The PDF workspace's Form panel on a generated layout: the layout's own settings. */
  async function onLayout(): Promise<ShadowRoot> {
    const layout: PdfGeneratedLayout = {
      id: "letter",
      kind: "generated",
      name: "Letter",
      root: {
        id: "document",
        type: "pdf-document",
        configuration: {},
        children: {
          body: [{ id: "letter-field", type: "pdf-field", configuration: { componentId: "fullName" } }],
          header: [],
          footer: []
        }
      }
    };
    const provider = {
      id: "fake",
      abiVersion: "1.0.0",
      render: async () => ({ bytes: new Uint8Array(), pageCount: 1, pages: [], warnings: [], providerId: "fake" })
    } as unknown as PdfRenderProvider;
    const element = document.createElement("datum-form-builder");
    element.pdfSupport = { provider };
    element.definition = { ...sampleDefinition(), pdf: { layouts: [layout] } as PdfConfiguration } as FormDefinition;
    document.body.append(element);
    await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
    await modesReady(element);
    element.mode = "pdf";
    await until(() => element.mode === "pdf" && element.pdfMode?.ready);
    const root = await formPanel(element);
    await until(() => root.querySelector('[data-prop="page.size"]'));
    return root;
  }

  it("names the section over each match: Page, Archival (PDF/A), Attachments, Signature", async () => {
    const root = await onLayout();
    filterBy(root, "margin");
    expect(foundByName(root)).toEqual([
      ["Settings · Page", ["Top margin (pt)", "Right margin (pt)", "Bottom margin (pt)", "Left margin (pt)"]]
    ]);
    filterBy(root, "attach");
    expect(foundByName(root)).toEqual([
      [
        "Settings · Archival (PDF/A)",
        ["Attach the submission data (PDF/A-3)", "Attachment file name", "Attachment description"]
      ],
      ["Settings · Attachments", ["Attachment budget (MB)", "Past the attachment budget"]]
    ]);
    filterBy(root, "signature");
    expect(foundByName(root)).toEqual([
      [
        "Settings · Signature",
        [
          "Require the server's signature",
          "Signature field",
          "Signature reason",
          "Signature location",
          "Signature profile"
        ]
      ]
    ]);
    expect(duplicateIds(root)).toEqual([]);
  });
});
