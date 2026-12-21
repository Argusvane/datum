import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import { sourceHash, type FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { builderText } from "../../../engine/form-engine/builder/logic/builder-texts.js";

import { until } from "./helpers.js";

/**
 * The line under Required while a "Required when" rule is on: the rule in the Logic workspace's own
 * sentence, with Edit, which opens the rule on the Logic tab. It is part of what the Required box is
 * described by. It follows the rule wherever the rule changes (the Logic tab, the Logic workspace,
 * Apply, Undo, Redo, Discard, the filter's results while typed in), and says "Has a rule" for a
 * formula the Logic code cannot word. With the tick on as well it says the field is always required.
 */

// jsdom lays nothing out, and CodeMirror takes it for Safari: the formula editor on the Logic tab
// reads a Range's rects and places the selection with execCommand. Both are stubbed, and put back.
const restore: Array<() => void> = [];
beforeEach(() => {
  const range = Range.prototype as unknown as Record<string, unknown>;
  for (const name of ["getClientRects", "getBoundingClientRect"]) {
    if (typeof range[name] !== "function") {
      range[name] =
        name === "getClientRects"
          ? () => []
          : () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
      restore.push(() => delete range[name]);
    }
  }
  const doc = document as unknown as Record<string, unknown>;
  if (typeof doc.execCommand !== "function") {
    doc.execCommand = () => false;
    restore.push(() => delete doc.execCommand);
  }
});

afterEach(() => {
  document.body.innerHTML = "";
  for (const undo of restore.splice(0)) {
    undo();
  }
});

const HAS_RULE = builderText("inspector.requiredRule.hasRule");
const TICKED = builderText("inspector.requiredRule.ticked");
const EMAIL_SENTENCE = "Require Email address when Contact me by is Email";

function definition(): FormDefinition {
  return {
    id: "required-rule",
    version: "1.0.0",
    schemaVersion: "1",
    root: {
      id: "root",
      type: "form",
      configuration: { title: "Contact" },
      children: {
        content: [
          {
            id: "contactMethod",
            type: "radio",
            configuration: {
              label: "Contact me by",
              options: [
                { value: "email", label: "Email" },
                { value: "phone", label: "Phone" }
              ]
            }
          },
          {
            id: "email",
            type: "text",
            configuration: { label: "Email address" },
            rules: { requiredWhen: 'contactMethod = "email"' }
          },
          { id: "phone", type: "text", configuration: { label: "Phone" } },
          { id: "age", type: "number", configuration: { label: "Age" } },
          {
            id: "broken",
            type: "text",
            configuration: { label: "Broken" },
            rules: { requiredWhen: 'contactMethod = "email" and' }
          }
        ]
      }
    }
  };
}

async function mount(before?: (element: DatumFormBuilderElement) => void): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = definition();
  before?.(element);
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const requiredBox = (element: DatumFormBuilderElement): HTMLInputElement | null =>
  inspector(element).querySelector<HTMLInputElement>('input[data-prop="required"]');

/** The line under Required while it is shown, else null. */
const line = (element: DatumFormBuilderElement): HTMLElement | null =>
  inspector(element).querySelector<HTMLElement>("[data-required-rule]:not([hidden])");
/** What the line says, whitespace as read, or undefined while it is not shown. */
const says = (element: DatumFormBuilderElement): string | undefined =>
  line(element)?.querySelector("[data-required-rule-says]")?.textContent.replace(/\s+/g, " ").trim();
const edit = (element: DatumFormBuilderElement): HTMLButtonElement =>
  line(element)!.querySelector<HTMLButtonElement>("[data-required-rule-edit]")!;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

const openTab = (element: DatumFormBuilderElement, tab: "properties" | "style" | "rules"): void =>
  inspector(element).querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();

function type(box: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

function tick(box: HTMLInputElement, on: boolean): void {
  box.checked = on;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

async function found<T extends Element>(find: () => T | null | undefined): Promise<T> {
  await until(() => find());
  return find()!;
}

describe("the line under Required while a Required when rule is on", () => {
  it("reads the rule in the Logic workspace's words, and the Required box is described by it", async () => {
    const element = await mount();
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    const said = line(element)!.querySelector<HTMLElement>("[data-required-rule-says]")!;
    const described = (requiredBox(element)!.getAttribute("aria-describedby") ?? "").split(" ");
    expect(described).toContain(said.id);
    // Read once: the box names the sentence, not the Edit button beside it.
    expect(described.filter((id) => id === said.id)).toHaveLength(1);
    expect(said.contains(edit(element))).toBe(false);
    // The fields it reads are set apart, as the Logic workspace sets them apart.
    expect([...said.querySelectorAll("strong")].map((piece) => piece.textContent)).toEqual([
      "Email address",
      "Contact me by"
    ]);
    expect(edit(element).textContent.trim()).toBe(builderText("inspector.requiredRule.edit"));
    expect(edit(element).getAttribute("aria-label")).toBe(
      builderText("inspector.requiredRule.editOf", { label: "Required" })
    );
    // Not with the tick off: the rule decides then.
    expect(said.textContent).not.toContain(TICKED);
  });

  it("is not drawn on a field with no rule, nor carried to another selection", async () => {
    const element = await mount();
    await select(element, "phone");
    await until(() => requiredBox(element));
    expect(line(element)).toBeNull();
    expect(requiredBox(element)!.getAttribute("aria-describedby") ?? "").not.toMatch(/required-rule/);
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    await select(element, "phone");
    await until(() => requiredBox(element) && line(element) === null);
  });

  it("opens the rule on the Logic tab with Edit, its box in focus", async () => {
    const element = await mount();
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    edit(element).click();
    await until(() => inspector(element).querySelector('[data-inspector-tab="rules"][aria-selected="true"]'));
    const rule = await found(() =>
      inspector(element).querySelector<HTMLDetailsElement>('details[data-rule-section="requiredWhen"]')
    );
    expect(rule.open).toBe(true);
    await until(() => rule.querySelector("[data-rule-formula-host]")?.contains(inspector(element).activeElement));
  });

  it("says it has a rule for a formula the Logic code cannot word, with Edit", async () => {
    const element = await mount();
    await select(element, "broken");
    await until(() => says(element) === HAS_RULE);
    expect(edit(element)).not.toBeNull();
  });

  it("comes as a rule is written on the Logic tab, and goes when the rule is turned off", async () => {
    const element = await mount();
    await select(element, "phone");
    openTab(element, "rules");
    const on = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="requiredWhen"][data-rule-mode="formula"]')
    );
    on.click();
    const formula = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="requiredWhen"][data-rule-formula]')
    );
    type(formula, 'contactMethod = "phone"');
    openTab(element, "properties");
    await until(() => says(element) === "Require Phone when Contact me by is Phone");
    openTab(element, "rules");
    const off = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="requiredWhen"][data-rule-mode="off"]')
    );
    off.click();
    await until(() => !inspector(element).querySelector('textarea[data-rule="requiredWhen"][data-rule-formula]'));
    openTab(element, "properties");
    await until(() => requiredBox(element));
    expect(line(element)).toBeNull();
  });

  it("says the field is always required while the tick is on as well", async () => {
    const element = await mount();
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    tick(requiredBox(element)!, true);
    await until(() => says(element) === `${EMAIL_SENTENCE} ${TICKED}`);
    // Said once: the box is described by the line first and once, and by nothing else that says it.
    const box = requiredBox(element)!;
    const said = line(element)!.querySelector<HTMLElement>("[data-required-rule-says]")!;
    const described = (box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id !== "");
    expect(described[0]).toBe(said.id);
    expect(described.filter((id) => id === said.id)).toHaveLength(1);
    const description = described
      .map((id) => inspector(element).getElementById(id)?.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ");
    expect(description.split(TICKED)).toHaveLength(2);
    expect(box.closest(".property-row")!.querySelector(".field-note, .property-note")).toBeNull();
    tick(requiredBox(element)!, false);
    await until(() => says(element) === EMAIL_SENTENCE);
  });

  it("follows the rule through Discard, Apply, Undo and Redo", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    controller.setDraftRules("email", { requiredWhen: "age > 17" });
    await until(() => says(element) === "Require Email address when Age is more than 17");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await until(() => says(element) === EMAIL_SENTENCE);
    controller.setDraftRules("email", { requiredWhen: "age > 17" });
    await until(() => says(element) === "Require Email address when Age is more than 17");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(() => !controller.hasPendingChanges("email"));
    expect(says(element)).toBe("Require Email address when Age is more than 17");
    // Apply paints the panel: the box it draws is described by the line first.
    expect(requiredBox(element)!.getAttribute("aria-describedby")?.split(" ")[0]).toBe(
      line(element)!.querySelector("[data-required-rule-says]")!.id
    );
    controller.undo();
    await until(() => says(element) === EMAIL_SENTENCE);
    controller.redo();
    await until(() => says(element) === "Require Email address when Age is more than 17");
    // A rule taken away, then Undo: the line goes, and comes back.
    controller.setDraftRules("email", undefined);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(() => !controller.hasPendingChanges("email") && line(element) === null);
    controller.undo();
    await until(() => says(element) === "Require Email address when Age is more than 17");
  });

  it("follows a rule the Logic workspace writes", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    // As the Logic workspace applies a rule it edited: one write to the form, not to the draft.
    controller.setProperties([
      { componentId: "email", propertyPath: "requiredWhen", value: 'contactMethod = "phone"', target: "rules" }
    ]);
    await until(() => says(element) === "Require Email address when Contact me by is Phone");
    controller.setProperties([
      { componentId: "email", propertyPath: "requiredWhen", value: undefined, target: "rules" }
    ]);
    await until(() => requiredBox(element) && line(element) === null);
  });

  it("follows the rule typed in the filter's results, and Discard puts it back", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "email");
    await until(() => says(element) === EMAIL_SENTENCE);
    const filter = inspector(element).querySelector<HTMLInputElement>("[data-property-filter]")!;
    type(filter, "required");
    const formula = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>(
        '.inspector-found textarea[data-rule="requiredWhen"][data-rule-formula]'
      )
    );
    expect(says(element)).toBe(EMAIL_SENTENCE);
    const box = requiredBox(element);
    // Typed in the rule found beside Required: the line follows in place, and the box typed in stays.
    type(formula, 'contactMethod = "phone"');
    await until(() => says(element) === "Require Email address when Contact me by is Phone");
    expect(requiredBox(element)).toBe(box);
    // Cleared as typed: no rule, so no line; typed again, it comes back in place.
    type(formula, "");
    await until(() => line(element) === null);
    expect(requiredBox(element)!.getAttribute("aria-describedby") ?? "").not.toMatch(/required-rule/);
    type(formula, "age > 17");
    await until(() => says(element) === "Require Email address when Age is more than 17");
    expect(controller.hasPendingChanges("email")).toBe(true);
    // Discard: the line says the rule as applied again.
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await until(() => !controller.hasPendingChanges("email"));
    await until(() => says(element) === EMAIL_SENTENCE);
  });

  it("is worded in the builder's own language, as the Logic workspace words the rule", async () => {
    const element = await mount((el) => {
      el.textLocale = "fr";
      el.textCatalog = {
        fr: {
          "rule.require.when": "Exiger {target} quand {condition}",
          "inspector.requiredRule.edit": "Modifier",
          "inspector.requiredRule.editOf": "Modifier la règle de {label}"
        }
      };
    });
    await select(element, "email");
    await until(() => says(element)?.startsWith("Exiger Email address quand Contact me by"));
    expect(edit(element).textContent.trim()).toBe("Modifier");
    expect(edit(element).getAttribute("aria-label")).toBe("Modifier la règle de Required");
  });

  it("names the fields from the form's translations in the builder's language, as the Logic workspace does", async () => {
    const element = await mount((el) => {
      const form = definition();
      form.localization = {
        defaultLocale: "en",
        supportedLocales: [
          { code: "en", label: "English" },
          { code: "fr", label: "Français" }
        ]
      };
      form.translations = {
        fr: {
          components: { contactMethod: { label: { text: "Me joindre par", source: sourceHash("Contact me by") } } }
        }
      };
      el.definition = form;
      el.textLocale = "fr";
    });
    await select(element, "email");
    await until(() => says(element)?.includes("Me joindre par"));
    expect(says(element)).toBe("Require Email address when Me joindre par is Email");
  });
});
