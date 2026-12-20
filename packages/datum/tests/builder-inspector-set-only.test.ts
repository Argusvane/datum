import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type { ComponentNode, FormDefinition } from "@argusvane/datum-engine";

import { modesReady, sampleDefinition, until } from "./helpers.js";

/**
 * "Show set only", the toggle beside the inspector's filter box: pressed, the tab list steps
 * aside and the body lists only what the selected component has set, on every tab, under the
 * same "Tab · Section" headings a search draws, each row editable where it is. Set is a stored
 * value, the draft's included: a field just added lists its Label; a rule is set while it is on; a
 * Look is listed and not the CSS classes that hold only its class; "Check the answer as" and not a
 * Pattern a preset wrote; never the about card's ID or Saves to. A row emptied while the list is
 * up stays in it until the author leaves the view. The status line counts what is listed and the
 * changes among them not yet applied. With text in the box, both apply. The toggle stays on from
 * one component to the next; the filter's text does not.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

/** The sample form with a Panel after its fields (a component the binding offers Looks for), and a field with nothing but a label. */
function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push(
    {
      id: "box",
      type: "panel",
      configuration: { label: "Box", cssClass: "panel-card" },
      children: { content: [] }
    } as ComponentNode,
    { id: "notes", type: "textarea", configuration: { label: "Notes" } } as ComponentNode
  );
  return base;
}

async function mount(form: FormDefinition = definition(), features?: string): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  if (features !== undefined) {
    element.setAttribute("features", features);
  }
  element.definition = form;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(
    () =>
      inspector(element).querySelector(`[data-inspector-title] strong`) !== null &&
      element.builder!.controller.selectedComponentId() === id
  );
  await until(() => inspector(element).querySelector("[data-inspector-set-only]"));
}

async function formPanel(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
  if (panel.hidden) {
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  }
  await until(() => panel.shadowRoot!.querySelector("[data-inspector-save]"));
  return panel.shadowRoot!;
}

const toggle = (root: ShadowRoot): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>("[data-inspector-set-only]")!;
const filterBox = (root: ShadowRoot): HTMLInputElement =>
  root.querySelector<HTMLInputElement>("[data-property-filter]")!;
const tabList = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>(".inspector-tabs")!;
const status = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>("[data-inspector-find-count]")!;
const clearButton = (root: ShadowRoot): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>("[data-inspector-find-clear]")!;

function filterBy(root: ShadowRoot, text: string): void {
  const filter = filterBox(root);
  filter.value = text;
  filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

const words = (element: Element | null | undefined): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

/** What the body lists: each group's heading and the labels of its rows, rules and Looks. */
function listed(root: ShadowRoot): Array<[string, string[]]> {
  return [...root.querySelectorAll<HTMLElement>(".inspector-body > .inspector-found")].map((group) => [
    words(group.querySelector(".inspector-found-heading")),
    [
      ...group.querySelectorAll<HTMLElement>(
        ".property-row, details.rule, [data-style-group], [data-translation-pointer], [data-rule-way]"
      )
    ]
      .filter((part) => part.parentElement!.closest(".property-row, details.rule") === null)
      .map((part) => {
        if (part.matches("details.rule")) {
          return `rule: ${words(part.querySelector("summary")!.firstChild as Element)}`;
        }
        if (part.matches("[data-rule-way]")) {
          return `way: ${words(part)}`;
        }
        if (part.matches("[data-style-group]")) {
          return `look: ${words(part.querySelector("legend"))}`;
        }
        return words(part.querySelector("strong"));
      })
  ]);
}

/** Every id in the panel that more than one element holds. */
function duplicateIds(root: ShadowRoot): string[] {
  const ids = [...root.querySelectorAll("[id]")].map((element) => element.id);
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}

describe("Show set only on a component", () => {
  it("lists what the field has set, on every tab, in place of the tab, and gives the tab back when pressed again", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const button = toggle(root);
    expect(words(button)).toBe("Show set only");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    // It sits beside the box, after it in the Tab order.
    expect(button.closest(".inspector-filter")).toBe(filterBox(root).closest(".inspector-filter"));
    expect(filterBox(root).compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    button.focus();
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    // The same button, kept focused: only the body was drawn again.
    expect(toggle(root)).toBe(button);
    expect(root.activeElement).toBe(button);
    expect(tabList(root).hidden).toBe(true);
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Field · Validation", ["Required"]]
    ]);
    expect(status(root).textContent).toBe("2 set");
    // Clear clears a search; there is none.
    expect(clearButton(root).hidden).toBe(true);
    // The about card's ID and Saves to are never listed, and the tab's own sections are not drawn.
    expect(root.querySelector('.inspector-body input[data-prop="id"]')).toBeNull();
    expect(root.querySelector(".inspector-body [data-saved-as]")).toBeNull();
    expect(root.querySelector(".inspector-body details.inspector-section")).toBeNull();
    expect(root.querySelector("[data-inspector-drawn]")).toBeNull();
    expect(duplicateIds(root)).toEqual([]);

    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(root.activeElement).toBe(button);
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector(".inspector-found")).toBeNull();
    expect(root.querySelectorAll("details.inspector-section").length).toBeGreaterThan(0);
    expect(status(root).textContent).toBe("");
  });

  it("lists a field that has only its Label by its Label", async () => {
    const element = await mount();
    await select(element, "notes");
    const root = inspector(element);
    toggle(root).click();
    expect(listed(root)).toEqual([["Field · Content", ["Label"]]]);
    expect(status(root).textContent).toBe("1 set");
  });

  it("says Nothing set yet. for a component with nothing set, lists nothing, and says where it looked when text finds nothing", async () => {
    const form = definition();
    form.root.children!.content!.push({
      id: "bare",
      type: "panel",
      configuration: {},
      children: { content: [] }
    } as ComponentNode);
    const element = await mount(form);
    await select(element, "bare");
    const root = inspector(element);
    toggle(root).click();
    expect(tabList(root).hidden).toBe(true);
    expect(status(root).textContent).toBe("Nothing set yet.");
    expect(listed(root)).toEqual([]);
    // The status line says it; the body draws no line of its own under it.
    expect(root.querySelector("[data-inspector-found-none]")).toBeNull();
    expect(root.querySelector(".inspector-body details.inspector-section")).toBeNull();
    expect(clearButton(root).hidden).toBe(true);

    filterBy(root, "label");
    expect(listed(root)).toEqual([]);
    expect(status(root).textContent).toBe('No setting matches "label".');
    expect(words(root.querySelector("[data-inspector-found-none]"))).toBe(
      "Looked at what is set on Field, Style, and Logic."
    );
  });

  it("counts a rule switched off, a rule's formula typed in the list and a Look picked in it as not applied", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    const controller = element.builder!.controller;
    toggle(root).click();
    expect(status(root).textContent).toBe("2 set");

    // A keystroke in the rule's formula box draws nothing; the line follows it.
    const formula = root.querySelector<HTMLTextAreaElement>(
      '.inspector-found textarea[data-rule="visibleWhen"][data-rule-formula]'
    )!;
    formula.value = "subscribe = true";
    formula.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(root.querySelector('.inspector-found textarea[data-rule="visibleWhen"][data-rule-formula]')).toBe(formula);
    expect(status(root).textContent).toBe("2 set, includes 1 not applied");
    controller.discardDraft("email");
    await until(() => status(root).textContent === "2 set");

    // Switched off, the rule is a change not applied, and stays listed.
    root.querySelector<HTMLButtonElement>('.inspector-body [data-rule="visibleWhen"][data-rule-mode="off"]')!.click();
    await until(() => controller.editedNode("email")?.rules?.visibleWhen === undefined);
    expect(status(root).textContent).toBe("2 set, includes 1 not applied");
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Logic", ["rule: Visible when"]]
    ]);

    // A Look picked in the list: the box and the radio keep their place, the line follows.
    await select(element, "box");
    expect(status(root).textContent).toBe("2 set");
    const other = [
      ...root.querySelectorAll<HTMLInputElement>(
        '.inspector-found [data-style-group="panel-look"] input[data-style-option]'
      )
    ].find((input) => !input.checked && input.dataset.styleOption !== "")!;
    other.click();
    expect(controller.draftProperty("box", "cssClass")).not.toBe("panel-card");
    expect(status(root).textContent).toBe("2 set, includes 1 not applied");
  });

  it("draws the list in place of whichever tab is open, Style and Logic as well as Field", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    for (const tab of ["properties", "style", "rules"]) {
      if (toggle(root).getAttribute("aria-pressed") === "true") {
        toggle(root).click();
      }
      root.querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();
      await until(() => root.querySelector(`[data-inspector-tab="${tab}"][aria-selected="true"]`));
      toggle(root).click();
      expect(tabList(root).hidden, tab).toBe(true);
      // The rule that is on, once, as the Logic tab draws it; nothing of the open tab's own beside it.
      expect(listed(root), tab).toEqual([
        ["Field · Content", ["Label"]],
        ["Logic", ["rule: Visible when"]]
      ]);
      expect(root.querySelectorAll('.inspector-body details.rule[data-rule-section="visibleWhen"]'), tab).toHaveLength(
        1
      );
      expect(root.querySelector(".inspector-body > details.rule, .inspector-body > .rules-note"), tab).toBeNull();
      expect(root.querySelector(".inspector-body details.inspector-section"), tab).toBeNull();
      expect(duplicateIds(root), tab).toEqual([]);
    }
  });

  it("lists a Panel's Look once, and not the CSS classes that hold only its class", async () => {
    const element = await mount();
    await select(element, "box");
    const root = inspector(element);
    toggle(root).click();
    await until(() => root.querySelector('.inspector-found [data-style-group="panel-look"]'));
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Style · Style options", ["look: Look"]]
    ]);
    expect(root.querySelector('.inspector-body input[data-prop="cssClass"]')).toBeNull();
    // A class of the author's own beside it: the box is listed too, showing what is stored.
    element.builder!.controller.setDraftProperty("box", "cssClass", "panel-card my-own");
    await until(() => root.querySelector('.inspector-body input[data-prop="cssClass"]'));
    expect(root.querySelector<HTMLInputElement>('.inspector-body input[data-prop="cssClass"]')!.value).toBe(
      "panel-card my-own"
    );
  });

  it("lists Check the answer as, not the Pattern a preset wrote; a pattern of the author's own as Pattern", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    const controller = element.builder!.controller;
    // The preset, chosen in the Format box on the Field tab.
    const preset = root.querySelector<HTMLSelectElement>('select[data-prop="patternPreset"]')!;
    preset.value = "email";
    preset.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await until(() => typeof controller.draftProperty("email", "pattern") === "string");
    toggle(root).click();
    await until(() => root.querySelector('.inspector-body select[data-prop="patternPreset"]'));
    const rows = listed(root).flatMap(([, labels]) => labels);
    expect(rows).toContain("Check the answer as");
    expect(rows).not.toContain("Pattern");
    // Its message is a stored value of its own, and is listed.
    expect(rows).toContain("Pattern message");

    // A pattern of the author's own: the Pattern is set; the Format box, emptied of a preset, stays
    // in the list, since it was set while the list was up.
    controller.setDraftProperty("email", "pattern", "[a-z]+@example\\.org");
    await until(() => root.querySelector('.inspector-body input[data-prop="pattern"]'));
    expect(listed(root).flatMap(([, labels]) => labels)).toEqual(
      expect.arrayContaining(["Check the answer as", "Pattern"])
    );
    toggle(root).click();
    toggle(root).click();
    const after = listed(root).flatMap(([, labels]) => labels);
    expect(after).toContain("Pattern");
    expect(after).not.toContain("Check the answer as");
  });

  it("keeps a row whose value goes while the list is up until the author leaves the view", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    const controller = element.builder!.controller;
    controller.setDraftProperty("email", "placeholder", "name@example.com");
    toggle(root).click();
    await until(() => root.querySelector('.inspector-body input[data-prop="placeholder"]'));
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label", "Placeholder"]],
      ["Logic", ["rule: Visible when"]]
    ]);
    expect(status(root).textContent).toBe("3 set, includes 1 not applied");

    // Emptied, the draft holds no placeholder; the rule switched off holds no rule.
    controller.setDraftProperty("email", "placeholder", "");
    root.querySelector<HTMLButtonElement>('.inspector-body [data-rule="visibleWhen"][data-rule-mode="off"]')!.click();
    await until(() => controller.editedNode("email")?.rules?.visibleWhen === undefined);
    expect(controller.draftProperty("email", "placeholder")).toBeUndefined();
    await until(() => status(root).textContent === "3 set, includes 1 not applied");
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label", "Placeholder"]],
      ["Logic", ["rule: Visible when"]]
    ]);
    // Applied, they are still there.
    root.querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(() => !controller.hasPendingChanges("email"));
    await until(() => status(root).textContent === "3 set");
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label", "Placeholder"]],
      ["Logic", ["rule: Visible when"]]
    ]);

    // Off and on again: the list is what is set now.
    toggle(root).click();
    toggle(root).click();
    expect(listed(root)).toEqual([["Field · Content", ["Label"]]]);
    expect(status(root).textContent).toBe("1 set");
  });

  it("drops a value the component had once it is emptied and the author leaves the view: the form stores it empty, and empty is not set", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    const controller = element.builder!.controller;
    controller.setDraftProperty("email", "placeholder", "name@example.com");
    controller.commitDraft("email");
    toggle(root).click();
    await until(() => status(root).textContent === "3 set");

    // Emptied over the applied value, the draft stores empty text: the row stays under the cursor.
    controller.setDraftProperty("email", "placeholder", "");
    expect(controller.draftProperty("email", "placeholder")).toBe("");
    await until(() => status(root).textContent === "3 set, includes 1 not applied");
    root.querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(() => !controller.hasPendingChanges("email"));
    expect(controller.getProperty("email", "placeholder")).toBe("");
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label", "Placeholder"]],
      ["Logic", ["rule: Visible when"]]
    ]);

    // Off and on again: an empty box is not among what is set.
    toggle(root).click();
    toggle(root).click();
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Logic", ["rule: Visible when"]]
    ]);
    expect(status(root).textContent).toBe("2 set");
  });

  it("lists a tick turned off over one applied: the draft stores it, and Apply writes it", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const controller = element.builder!.controller;
    toggle(root).click();
    root.querySelector<HTMLInputElement>('.inspector-body input[data-prop="required"]')!.click();
    await until(() => controller.hasPendingChanges("fullName"));
    expect(controller.draftProperty("fullName", "required")).toBe(false);
    await until(() => status(root).textContent === "2 set, includes 1 not applied");
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Field · Validation", ["Required"]]
    ]);
  });

  it("counts the changes not applied among what it lists as the author types", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    toggle(root).click();
    expect(status(root).textContent).toBe("2 set");
    const label = root.querySelector<HTMLInputElement>('.inspector-body input[data-prop="label"]')!;
    label.focus();
    label.value = "Your name";
    label.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    // A keystroke draws nothing, and the box is the same box; the line follows it.
    expect(root.querySelector('.inspector-body input[data-prop="label"]')).toBe(label);
    expect(status(root).textContent).toBe("2 set, includes 1 not applied");
    label.value = "Full name";
    label.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(status(root).textContent).toBe("2 set");
  });

  it("applies the filter's text as well: what it finds among what is set", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    toggle(root).click();
    filterBy(root, "label");
    expect(listed(root)).toEqual([["Field · Content", ["Label"]]]);
    expect(status(root).textContent).toBe("1 setting matches");
    expect(clearButton(root).hidden).toBe(false);
    filterBy(root, "placeholder");
    expect(listed(root)).toEqual([]);
    expect(words(root.querySelector("[data-inspector-found-none]"))).toBe(
      "Looked at what is set on Field, Style, and Logic."
    );
    // Cleared, the list of what is set is back, not the tab.
    clearButton(root).click();
    expect(toggle(root).getAttribute("aria-pressed")).toBe("true");
    expect(tabList(root).hidden).toBe(true);
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Field · Validation", ["Required"]]
    ]);
    expect(status(root).textContent).toBe("2 set");
    // One character does not search: the list stays as it is.
    filterBy(root, "l");
    expect(status(root).textContent).toBe("2 set");
  });

  it("stays on from one component to the next while the filter's text clears, with Delete and Edit JSON in reach", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    toggle(root).click();
    filterBy(root, "label");
    await select(element, "email");
    expect(filterBox(root).value).toBe("");
    expect(toggle(root).getAttribute("aria-pressed")).toBe("true");
    expect(tabList(root).hidden).toBe(true);
    // Drawn afresh with no text: no search to clear.
    expect(clearButton(root).hidden).toBe(true);
    expect(status(root).textContent).toBe("2 set");
    expect(listed(root)).toEqual([
      ["Field · Content", ["Label"]],
      ["Logic", ["rule: Visible when"]]
    ]);
    // Delete in the footer and the ⋯ menu's Edit JSON.
    expect(root.querySelector<HTMLButtonElement>("[data-inspector-delete]")!.closest("[hidden]")).toBeNull();
    root.querySelector<HTMLButtonElement>("[data-inspector-more]")!.click();
    const json = root.querySelector<HTMLButtonElement>('[data-inspector-menu] [data-inspector-tab="json"]')!;
    expect(json.closest("[hidden]")).toBeNull();
    json.click();
    await until(() => root.querySelector("[data-json-view]"));
    // The JSON view turns it off, as it clears the filter: a tab picked from it opens on its own rows.
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="style"]')!.click();
    await until(() => root.querySelector("[data-inspector-set-only]"));
    expect(toggle(root).getAttribute("aria-pressed")).toBe("false");
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector(".inspector-found")).toBeNull();

    // On again, Delete still asks.
    toggle(root).click();
    root.querySelector<HTMLButtonElement>("[data-inspector-delete]")!.click();
    await until(() => root.querySelector("dialog [data-confirm-delete]"));
  });

  it("goes off when a problem's box is not among what it lists, and takes the author to it", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    const id = root.querySelector<HTMLInputElement>('input[data-prop="id"]')!;
    id.value = "country";
    id.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() => root.querySelector("#problem-id"));
    toggle(root).click();
    expect(root.querySelector('.inspector-body input[data-prop="id"]')).toBeNull();
    root.querySelector<HTMLButtonElement>("[data-inspector-problems]")!.click();
    expect(toggle(root).getAttribute("aria-pressed")).toBe("false");
    expect(tabList(root).hidden).toBe(false);
    expect(root.activeElement).toBe(root.querySelector('input[data-prop="id"]'));
  });
});

describe("Show set only on the Form panel", () => {
  it("lists the form's own settings that are set, from the Settings and the Logic tab, apart from the component inspector's", async () => {
    // A form with no version: its Version row, its Description, Formulas and Browser assistants hold nothing.
    const element = await mount({ ...sampleDefinition(), version: "" });
    await select(element, "fullName");
    const root = await formPanel(element);
    expect(toggle(root).getAttribute("aria-pressed")).toBe("false");
    for (const tab of ["properties", "rules"]) {
      if (toggle(root).getAttribute("aria-pressed") === "true") {
        toggle(root).click();
      }
      root.querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();
      await until(() => root.querySelector(`[data-inspector-tab="${tab}"][aria-selected="true"]`));
      toggle(root).click();
      expect(tabList(root).hidden, tab).toBe(true);
      expect(listed(root), tab).toEqual([
        ["Settings · Form settings", ["Form title"]],
        ["Settings · Identity", ["Form ID", "Schema version"]]
      ]);
      expect(status(root).textContent, tab).toBe("3 set");
      expect(root.querySelector(".inspector-body > details.rule, .inspector-body > .rules-note"), tab).toBeNull();
      expect(duplicateIds(root), tab).toEqual([]);
    }
    // The component inspector keeps its own.
    expect(toggle(inspector(element)).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Show set only on a journey's step", () => {
  async function onStep(): Promise<{
    element: DatumFormBuilderElement;
    root: ShadowRoot;
    controller: NonNullable<DatumFormBuilderElement["journeyMode"]>["controller"];
  }> {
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
    return { element, root: inspector(element), controller };
  }

  it("lists the step's settings that are set and its ways, from the Step and the Logic tab", async () => {
    const { root } = await onStep();
    for (const tab of ["properties", "rules"]) {
      if (toggle(root).getAttribute("aria-pressed") === "true") {
        toggle(root).click();
      }
      root.querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();
      await until(() => root.querySelector(`[data-inspector-tab="${tab}"][aria-selected="true"]`));
      toggle(root).click();
      expect(tabList(root).hidden, tab).toBe(true);
      // The way that is a rule of the step's is listed; the fall-through is none.
      expect(listed(root), tab).toEqual([
        ["Step · Step", ["Step id", "Title"]],
        ["Logic", ["rule: 1 · Go to Keeping in touch"]]
      ]);
      expect(root.querySelector(".inspector-body > [data-rule-way], .inspector-body > .rules-note"), tab).toBeNull();
      expect(root.querySelector(".inspector-body details.inspector-section"), tab).toBeNull();
      expect(duplicateIds(root), tab).toEqual([]);
    }
    expect(root.querySelector<HTMLButtonElement>("[data-inspector-delete]")!.closest("[hidden]")).toBeNull();
  });

  it("is not drawn over a route, too small to have a filter, and is on again over the next step", async () => {
    const { element, root, controller } = await onStep();
    toggle(root).click();
    const route = controller.snapshot().children!.pages!.flatMap((page) => page.children?.routes ?? [])[0]!;
    controller.select(route.id);
    await until(
      () =>
        inspector(element).querySelector("[data-inspector-save]") &&
        !inspector(element).querySelector('[data-prop="pageId"]')
    );
    expect(root.querySelector("[data-property-filter]")).toBeNull();
    expect(root.querySelector("[data-inspector-set-only]")).toBeNull();
    expect(tabList(root).hidden).toBe(false);
    expect(root.querySelector(".inspector-found")).toBeNull();
    controller.select(controller.snapshot().children!.pages![0]!.id);
    await until(() => root.querySelector('[data-prop="pageId"]'));
    expect(toggle(root).getAttribute("aria-pressed")).toBe("true");
    expect(tabList(root).hidden).toBe(true);
    expect(root.querySelector(".inspector-found")).not.toBeNull();
  });
});
