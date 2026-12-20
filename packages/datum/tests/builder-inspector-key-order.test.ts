import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { ComponentNode, FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * Which of the inspector's key and click rules wins when more than one could: the options
 * dialog and a prompt over the panel's own Enter and Escape, the ⋯ menu's Escape over a box of
 * several lines and the filter box, Enter that applies and Escape in the options dialog taken
 * from the browser, Enter in Label after a held Apply, and the ⋯ that closes its own menu.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const CONTACT_OPTIONS = [
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" }
];

function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.splice(1, 0, {
    id: "contact",
    type: "select",
    configuration: { label: "Contact", options: structuredClone(CONTACT_OPTIONS) }
  });
  return base;
}

async function mount(form: FormDefinition = definition()): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = form;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const box = (element: DatumFormBuilderElement, path: string): HTMLInputElement =>
  inspector(element).querySelector<HTMLInputElement>(`input[data-prop="${path}"]`)!;
const configOf = (element: DatumFormBuilderElement, id: string): Record<string, unknown> =>
  (element.builder!.controller.snapshot().children!.content!.find((node: ComponentNode) => node.id === id)!
    .configuration ?? {}) as Record<string, unknown>;
const optionsDialog = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-options-dialog]");
const optionsQuestion = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-options-discard-prompt]");
/** The panel's own "Discard changes?", which Escape raises over an unapplied change. */
const discardQuestion = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-discard-prompt]");
const more = (element: DatumFormBuilderElement): HTMLButtonElement =>
  inspector(element).querySelector<HTMLButtonElement>("[data-inspector-more]")!;
const menu = (element: DatumFormBuilderElement): HTMLElement =>
  inspector(element).querySelector<HTMLElement>("[data-inspector-menu]")!;
const filterBox = (element: DatumFormBuilderElement): HTMLInputElement =>
  inspector(element).querySelector<HTMLInputElement>("[data-property-filter]")!;
const cell = (dialog: ParentNode, row: number, part: string): HTMLInputElement =>
  dialog.querySelector<HTMLInputElement>(`[data-option-row="${row}"][data-option-part="${part}"]`)!;
/** The keys of the options dialog's rows, in order. */
const rowKeys = (element: DatumFormBuilderElement): string[] =>
  [...optionsDialog(element)!.querySelectorAll<HTMLInputElement>('[data-option-part="value"]')].map(
    (input) => input.value
  );
const addRow = (element: DatumFormBuilderElement, part: "value" | "label"): HTMLInputElement =>
  optionsDialog(element)!.querySelector<HTMLInputElement>(`[data-options-new='${part}']`)!;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

/** One keystroke's worth of text in a box, as the browser reports it. */
function keystroke(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** A keydown as a key press sends it; the event comes back to read whether the panel took it. */
function pressed(target: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** The builder on "contact" with its Label changed and not applied. */
async function withUnappliedLabel(): Promise<DatumFormBuilderElement> {
  const element = await mount();
  await select(element, "contact");
  const label = box(element, "label");
  label.focus();
  keystroke(label, "Contact by");
  expect(element.builder!.controller.hasPendingChanges("contact")).toBe(true);
  return element;
}

/** What the author sees of the unapplied Label: still in the draft, not yet in the form. */
function expectLabelUnapplied(element: DatumFormBuilderElement): void {
  expect(element.builder!.controller.hasPendingChanges("contact")).toBe(true);
  expect(element.builder!.controller.draftProperty("contact", "label")).toBe("Contact by");
  expect(configOf(element, "contact").label).toBe("Contact");
}

async function openOptions(element: DatumFormBuilderElement): Promise<HTMLDialogElement> {
  inspector(element).querySelector<HTMLButtonElement>('[data-options-edit="options"]')!.click();
  await until(() => optionsDialog(element));
  return optionsDialog(element)!;
}

describe("keys in the open options dialog", () => {
  it("apply and discard nothing behind it: Enter in a row or the add row, and Escape", async () => {
    const element = await withUnappliedLabel();
    const dialog = await openOptions(element);
    // Enter in an option's label box: nothing to add, and the panel's Enter behind the dialog stays out of it.
    const label = cell(dialog, 1, "label");
    label.focus();
    pressed(label, "Enter");
    expectLabelUnapplied(element);
    expect(optionsDialog(element)).not.toBeNull();

    // Enter in the add row adds the option, and applies nothing either.
    keystroke(addRow(element, "value"), "fax");
    keystroke(addRow(element, "label"), "Fax");
    const enter = pressed(addRow(element, "label"), "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(rowKeys(element)).toEqual(["email", "phone", "fax"]);
    expectLabelUnapplied(element);

    // Escape asks about the dialog's own rows, never about the panel's draft.
    pressed(addRow(element, "value"), "Escape");
    expect(optionsQuestion(element)).not.toBeNull();
    expect(discardQuestion(element)).toBeNull();
    expectLabelUnapplied(element);
  });

  it("Escape there is taken, so the browser's own close request cannot follow it", async () => {
    const element = await mount();
    await select(element, "contact");
    let dialog = await openOptions(element);
    // With a change: Escape asks.
    const label = cell(dialog, 1, "label");
    label.focus();
    keystroke(label, "Telephone");
    const asking = pressed(label, "Escape");
    expect(optionsQuestion(element)).not.toBeNull();
    expect(asking.defaultPrevented).toBe(true);
    // Over the question: Escape is Keep editing, taken too.
    const keeping = pressed(
      optionsQuestion(element)!.querySelector<HTMLElement>("[data-options-discard-keep]")!,
      "Escape"
    );
    expect(optionsQuestion(element)).toBeNull();
    expect(keeping.defaultPrevented).toBe(true);
    // Nothing changed: Escape closes it, taken as well.
    optionsDialog(element)!.querySelector<HTMLButtonElement>("[data-options-cancel]")!.click();
    dialog = await openOptions(element);
    const closing = pressed(dialog.querySelector<HTMLElement>("[data-options-new='value']")!, "Escape");
    expect(optionsDialog(element)).toBeNull();
    expect(closing.defaultPrevented).toBe(true);
  });

  it("belong to the dialog while a prompt the host raised waits under it", async () => {
    const element = await withUnappliedLabel();
    const controller = element.builder!.controller;
    await openOptions(element);
    // The host moves the selection while the dialog is up: the unapplied Label holds it behind
    // the prompt, and the dialog, shown last, stays over that prompt with focus in it.
    controller.requestSelect("fullName");
    expect(controller.unsavedChangesPrompt()).toBeDefined();
    expect(inspector(element).querySelector("dialog[data-unsaved-prompt]")).not.toBeNull();
    expect(optionsDialog(element)).not.toBeNull();

    // Enter in the add row adds the option.
    keystroke(addRow(element, "value"), "fax");
    keystroke(addRow(element, "label"), "Fax");
    pressed(addRow(element, "label"), "Enter");
    expect(rowKeys(element)).toEqual(["email", "phone", "fax"]);
    expect(controller.unsavedChangesPrompt()).toBeDefined();

    // Escape asks about the dialog's rows; Discard there closes the dialog, and the prompt is still up.
    pressed(addRow(element, "value"), "Escape");
    expect(optionsQuestion(element)).not.toBeNull();
    optionsQuestion(element)!.querySelector<HTMLButtonElement>("[data-options-discard-confirm]")!.click();
    expect(optionsDialog(element)).toBeNull();
    expect(controller.unsavedChangesPrompt()).toBeDefined();
    expect(inspector(element).querySelector("dialog[data-unsaved-prompt]")).not.toBeNull();
    expectLabelUnapplied(element);
  });
});

describe("keys while the delete confirmation is up", () => {
  it("apply and discard nothing: Enter on its Also remove references tick, then Escape", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    // "subscribe" is read by Email's rule, so its confirmation offers to remove that reference.
    await select(element, "subscribe");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Subscribe me");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-delete]")!.click();
    const also = inspector(element).querySelector<HTMLInputElement>(
      "[data-delete-prompt] input[data-confirm-also-remove]"
    )!;
    expect(also).not.toBeNull();
    also.focus();
    pressed(also, "Enter");
    expect(controller.hasPendingChanges("subscribe")).toBe(true);
    expect(configOf(element, "subscribe").label).toBe("Subscribe");
    expect(inspector(element).querySelector("[data-delete-prompt]")).not.toBeNull();

    // Escape is Cancel: the confirmation goes, the draft stays, and nothing asks about it.
    pressed(also, "Escape");
    expect(inspector(element).querySelector("[data-delete-prompt]")).toBeNull();
    expect(discardQuestion(element)).toBeNull();
    expect(controller.draftProperty("subscribe", "label")).toBe("Subscribe me");
    expect(configOf(element, "subscribe").label).toBe("Subscribe");
  });
});

describe("the ⋯ menu's Escape", () => {
  it("is taken and goes no further than the panel: the shell and the page never hear it", async () => {
    const element = await mount();
    await select(element, "contact");
    more(element).click();
    expect(menu(element).hidden).toBe(false);
    const heard: string[] = [];
    const listen = (where: string) => (event: Event) => heard.push(`${where} ${(event as KeyboardEvent).key}`);
    shell(element).addEventListener("keydown", listen("shell"));
    document.addEventListener("keydown", listen("page"));
    const item = menu(element).querySelector<HTMLElement>("[role=menuitem]")!;
    expect(inspector(element).activeElement).toBe(item);
    const escape = pressed(item, "Escape");
    expect(menu(element).hidden).toBe(true);
    expect(inspector(element).activeElement).toBe(more(element));
    expect(escape.defaultPrevented).toBe(true);
    expect(heard).toEqual([]);
  });

  it("closes the menu from inside a box of several lines, and raises no question", async () => {
    const element = await withUnappliedLabel();
    // The JSON view, from the menu; its editor's box is one of several lines.
    more(element).click();
    menu(element).querySelector<HTMLButtonElement>('[data-inspector-tab="json"]')!.click();
    await until(() => inspector(element).querySelector("textarea[data-json-edit]"));
    more(element).click();
    expect(menu(element).hidden).toBe(false);
    // The box given focus by something other than a key or a press, the menu still open.
    const lines = inspector(element).querySelector<HTMLTextAreaElement>("textarea[data-json-edit]")!;
    lines.focus();
    const escape = pressed(lines, "Escape");
    expect(menu(element).hidden).toBe(true);
    expect(more(element).getAttribute("aria-expanded")).toBe("false");
    expect(inspector(element).activeElement).toBe(more(element));
    expect(escape.defaultPrevented).toBe(true);
    expect(discardQuestion(element)).toBeNull();
    expectLabelUnapplied(element);
  });

  it("closes the menu from the filter box and leaves the text typed there", async () => {
    const element = await mount();
    await select(element, "contact");
    const filter = filterBox(element);
    filter.focus();
    keystroke(filter, "place");
    more(element).click();
    expect(menu(element).hidden).toBe(false);
    // The filter box given focus by something other than a key or a press, the menu still open.
    filterBox(element).focus();
    pressed(filterBox(element), "Escape");
    expect(menu(element).hidden).toBe(true);
    expect(inspector(element).activeElement).toBe(more(element));
    expect(filterBox(element).value).toBe("place");
  });
});

describe("Enter that applies", () => {
  it("is taken from the browser, in Label and in any other box", async () => {
    const element = await withUnappliedLabel();
    const inLabel = pressed(box(element, "label"), "Enter");
    expect(configOf(element, "contact").label).toBe("Contact by");
    expect(inLabel.defaultPrevented).toBe(true);
    await select(element, "fullName");
    const placeholder = box(element, "placeholder");
    placeholder.focus();
    keystroke(placeholder, "Your name");
    const inPlaceholder = pressed(box(element, "placeholder"), "Enter");
    expect(configOf(element, "fullName").placeholder).toBe("Your name");
    expect(inPlaceholder.defaultPrevented).toBe(true);
  });
});

describe("Enter in Label when a problem holds Apply back", () => {
  it("stays with the problem the Apply went to, and does not move on past Label", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "email");
    // A pattern that is no regular expression: a problem that holds Apply back.
    const pattern = box(element, "pattern");
    pattern.focus();
    keystroke(pattern, "(ab");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Email address");
    pressed(box(element, "label"), "Enter");
    expect(controller.hasPendingChanges("email")).toBe(true);
    expect(configOf(element, "email").label).toBe("Email");
    expect(inspector(element).activeElement).toBe(box(element, "pattern"));
  });
});

describe("the ⋯ button", () => {
  it("opens its menu, and a second click closes it", async () => {
    const element = await mount();
    await select(element, "contact");
    more(element).click();
    expect(menu(element).hidden).toBe(false);
    expect(more(element).getAttribute("aria-expanded")).toBe("true");
    more(element).click();
    expect(menu(element).hidden).toBe(true);
    expect(more(element).getAttribute("aria-expanded")).toBe("false");
  });
});
