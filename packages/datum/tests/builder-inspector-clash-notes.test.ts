import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { builderText } from "../../../engine/form-engine/builder/logic/builder-texts.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * The note under a box when two settings clash, drawn in the properties panel: it appears as the
 * clash is made (a tick, a rule turned on, a placeholder typed) and goes as it is undone, Discard
 * and another selection included; the box is described by it; and it is advice, so it is not a
 * problem the footer counts and Apply stays free.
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

const DISABLED_NOTE = builderText("inspector.clash.disabledByRule");
const PLACEHOLDER_NOTE = builderText("inspector.clash.placeholderOnly");
const FREE_NOTE = builderText("inspector.clash.freeWithoutSource");

function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.unshift(
    { id: "agree", type: "checkbox", configuration: { label: "Agree" } },
    { id: "name", type: "text", configuration: { label: "Name" } },
    { id: "locked", type: "text", configuration: { label: "Locked", disabled: true }, rules: { enabledWhen: "agree" } },
    { id: "pick", type: "select", configuration: { label: "Pick", options: [{ value: "a", label: "A" }] } }
  );
  return base;
}

async function mount(): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = definition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const control = (element: DatumFormBuilderElement, path: string): HTMLInputElement =>
  inspector(element).querySelector<HTMLInputElement>(`[data-prop="${path}"]`)!;
/** The box at `path` while it is drawn: null when its tab is not the one open. */
const drawn = (element: DatumFormBuilderElement, path: string): HTMLInputElement | null =>
  inspector(element).querySelector<HTMLInputElement>(`[data-prop="${path}"]`);

/** The notes drawn under the box at `path` (a property path or `rules:<key>`), by their words. */
const notesUnder = (element: DatumFormBuilderElement, path: string): string[] =>
  [...inspector(element).querySelectorAll<HTMLElement>(`.field-note[data-note="${path}"]`)].map(
    (note) => note.textContent
  );
/** Every note in the panel's body, wherever it is drawn. */
const allNotes = (element: DatumFormBuilderElement): string[] =>
  [...inspector(element).querySelectorAll<HTMLElement>(".inspector-body .field-note")].map((note) => note.textContent);

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

function tick(box: HTMLInputElement, on: boolean): void {
  box.checked = on;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

function type(box: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

const openTab = (element: DatumFormBuilderElement, tab: "properties" | "style" | "rules"): void =>
  inspector(element).querySelector<HTMLButtonElement>(`[data-inspector-tab="${tab}"]`)!.click();

describe("the note under Disabled while an Enabled when rule is on", () => {
  it("is drawn under the box, which it describes, and under the rule", async () => {
    const element = await mount();
    await select(element, "locked");
    expect(notesUnder(element, "disabled")).toEqual([DISABLED_NOTE]);
    const note = inspector(element).querySelector<HTMLElement>('.field-note[data-note="disabled"]')!;
    expect(control(element, "disabled").getAttribute("aria-describedby")?.split(" ")).toContain(note.id);
    expect(note.dataset.severity).toBe("info");
    openTab(element, "rules");
    await until(() => notesUnder(element, "rules:enabledWhen").length > 0);
    expect(notesUnder(element, "rules:enabledWhen")).toEqual([DISABLED_NOTE]);
    // Not under a box of the other tab, and never above the sections.
    expect(inspector(element).querySelector("[data-inspector-notes]")).toBeNull();
  });

  it("goes as the tick is taken off, comes back as it is put on, and never holds Apply back", async () => {
    const element = await mount();
    await select(element, "locked");
    tick(control(element, "disabled"), false);
    await until(() => notesUnder(element, "disabled").length === 0);
    tick(control(element, "disabled"), true);
    await until(() => notesUnder(element, "disabled").length === 1);
    // A change waits to be applied (the label), with the note on: Apply is free.
    type(control(element, "label"), "Locked field");
    await until(() => element.builder!.controller.hasPendingChanges("locked"));
    const save = inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!;
    expect(save.disabled).toBe(false);
    expect(notesUnder(element, "disabled")).toEqual([DISABLED_NOTE]);
    // Advice is not a problem: the footer names none.
    expect(inspector(element).querySelector("[data-inspector-problems], [data-problem-summary]")).toBeNull();
    expect(inspector(element).querySelector(".field-error")).toBeNull();
  });

  it("appears as the rule is turned on with a formula, and goes as it is turned off", async () => {
    const element = await mount();
    await select(element, "name");
    tick(control(element, "disabled"), true);
    await until(() => drawn(element, "disabled")?.checked === true);
    expect(notesUnder(element, "disabled")).toEqual([]);
    // Apply is free with the tick alone, and stays free with the note.
    const save = (): HTMLButtonElement => inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!;
    expect(save().disabled).toBe(false);
    openTab(element, "rules");
    const on = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="enabledWhen"][data-rule-mode="formula"]')
    );
    on.click();
    const formula = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="enabledWhen"][data-rule-formula]')
    );
    // The rule decides once it says something: typed into, the note comes under it at once.
    type(formula, "agree");
    await until(() => notesUnder(element, "rules:enabledWhen").length === 1);
    expect(notesUnder(element, "rules:enabledWhen")).toEqual([DISABLED_NOTE]);
    const ruleNote = inspector(element).querySelector<HTMLElement>('.field-note[data-note="rules:enabledWhen"]')!;
    expect(formula.getAttribute("aria-describedby")?.split(" ")).toContain(ruleNote.id);
    expect(save().disabled).toBe(false);
    openTab(element, "properties");
    await until(() => notesUnder(element, "disabled").length === 1);
    expect(notesUnder(element, "disabled")).toEqual([DISABLED_NOTE]);
    // The rule off: no clash left.
    openTab(element, "rules");
    const off = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="enabledWhen"][data-rule-mode="off"]')
    );
    off.click();
    await until(() => notesUnder(element, "rules:enabledWhen").length === 0);
    openTab(element, "properties");
    await until(() => drawn(element, "disabled") !== null);
    expect(notesUnder(element, "disabled")).toEqual([]);
  });

  it("goes with Discard, and is not carried to another selection", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "name");
    controller.setDraftProperty("name", "disabled", true);
    controller.setDraftRules("name", { enabledWhen: "agree" });
    expect(controller.hasPendingChanges("name")).toBe(true);
    await until(() => notesUnder(element, "disabled").length === 1);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await until(() => notesUnder(element, "disabled").length === 0);
    expect(allNotes(element)).toEqual([]);
    // Another component's panel draws its own notes, not this one's.
    await select(element, "locked");
    expect(notesUnder(element, "disabled")).toEqual([DISABLED_NOTE]);
    await select(element, "agree");
    expect(allNotes(element)).toEqual([]);
  });
});

describe("the note under a rule written live", () => {
  it("goes with Discard though the panel's markup is the one it last wrote", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "name");
    // A tick and a rule turned on, applied: the rule says nothing yet, so nothing clashes.
    controller.setDraftProperty("name", "disabled", true);
    openTab(element, "rules");
    const on = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="enabledWhen"][data-rule-mode="formula"]')
    );
    on.click();
    await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="enabledWhen"][data-rule-formula]')
    );
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    await until(() => !controller.hasPendingChanges("name"));
    const formula = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="enabledWhen"][data-rule-formula]')
    );
    expect(notesUnder(element, "rules:enabledWhen")).toEqual([]);
    // Typed: the note comes under the rule in place, with no paint.
    type(formula, "agree");
    await until(() => notesUnder(element, "rules:enabledWhen").length === 1);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await until(() => !controller.hasPendingChanges("name"));
    expect(notesUnder(element, "rules:enabledWhen")).toEqual([]);
    expect(allNotes(element)).toEqual([]);
  });

  it("comes back under the rule with Discard after the rule was cleared live, with the rule's text", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "locked");
    openTab(element, "rules");
    await until(() => notesUnder(element, "rules:enabledWhen").length === 1);
    const formula = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="enabledWhen"][data-rule-formula]')
    );
    // Cleared as typed: the rule decides nothing, so the note goes, in place.
    type(formula, "");
    await until(() => notesUnder(element, "rules:enabledWhen").length === 0);
    expect(controller.hasPendingChanges("locked")).toBe(true);
    // Discard puts the rule back, and the paint of the same markup writes nothing: the box, the
    // editor over it and the note are put back all the same.
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await until(() => !controller.hasPendingChanges("locked"));
    expect(notesUnder(element, "rules:enabledWhen")).toEqual([DISABLED_NOTE]);
    const box = inspector(element).querySelector<HTMLTextAreaElement>(
      'textarea[data-rule="enabledWhen"][data-rule-formula]'
    )!;
    expect(box.value).toBe("agree");
    const editor = inspector(element).querySelector<HTMLElement>(
      '[data-rule-formula-editor="enabledWhen"] .cm-content'
    );
    if (editor) {
      expect(editor.textContent).toBe("agree");
    }
    const ruleNote = inspector(element).querySelector<HTMLElement>('.field-note[data-note="rules:enabledWhen"]')!;
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(ruleNote.id);
  });
});

describe("the note under Placeholder and Hide label while a placeholder is the only prompt on screen", () => {
  it("follows the placeholder and the description as they are typed, and the tick", async () => {
    const element = await mount();
    await select(element, "name");
    openTab(element, "style");
    await until(() => drawn(element, "hideLabel"));
    tick(control(element, "hideLabel"), true);
    await until(() => drawn(element, "hideLabel")?.checked === true);
    expect(notesUnder(element, "hideLabel")).toEqual([]);
    openTab(element, "properties");
    await until(() => control(element, "placeholder"));
    type(control(element, "placeholder"), "Y");
    await until(() => notesUnder(element, "placeholder").length === 1);
    expect(notesUnder(element, "placeholder")).toEqual([PLACEHOLDER_NOTE]);
    // The box typed in keeps its text and focus through the paint that drew the note.
    expect(control(element, "placeholder").value).toBe("Y");
    expect(inspector(element).activeElement).toBe(control(element, "placeholder"));
    type(control(element, "placeholder"), "Your name");
    expect(notesUnder(element, "placeholder")).toEqual([PLACEHOLDER_NOTE]);
    // A description stays on screen with the label hidden: the placeholder is no longer alone.
    type(control(element, "description"), "As on your passport");
    await until(() => notesUnder(element, "placeholder").length === 0);
    type(control(element, "description"), "");
    await until(() => notesUnder(element, "placeholder").length === 1);
    openTab(element, "style");
    await until(() => notesUnder(element, "hideLabel").length === 1);
    expect(notesUnder(element, "hideLabel")).toEqual([PLACEHOLDER_NOTE]);
    tick(control(element, "hideLabel"), false);
    await until(() => notesUnder(element, "hideLabel").length === 0);
    openTab(element, "properties");
    await until(() => control(element, "placeholder"));
    expect(allNotes(element)).toEqual([]);
  });

  it("goes with Discard", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "name");
    controller.setDraftProperty("name", "hideLabel", true);
    await until(() => control(element, "placeholder"));
    type(control(element, "placeholder"), "Your name");
    await until(() => notesUnder(element, "placeholder").length === 1);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await until(() => notesUnder(element, "placeholder").length === 0);
    expect(control(element, "placeholder").value).toBe("");
    expect(allNotes(element)).toEqual([]);
  });
});

describe("the note under Answers may be free text while no data source is set", () => {
  it("follows the switch and the data source", async () => {
    const element = await mount();
    await select(element, "pick");
    tick(control(element, "data.answersFree"), true);
    await until(() => notesUnder(element, "data.answersFree").length === 1);
    expect(notesUnder(element, "data.answersFree")).toEqual([FREE_NOTE]);
    element.builder!.controller.setDraftProperty("pick", "data.sourceId", "countries");
    await until(() => notesUnder(element, "data.answersFree").length === 0);
    element.builder!.controller.setDraftProperty("pick", "data.sourceId", undefined);
    await until(() => notesUnder(element, "data.answersFree").length === 1);
    tick(control(element, "data.answersFree"), false);
    await until(() => notesUnder(element, "data.answersFree").length === 0);
  });
});

async function found<T extends Element>(find: () => T | null | undefined): Promise<T> {
  await until(() => find());
  return find()!;
}
