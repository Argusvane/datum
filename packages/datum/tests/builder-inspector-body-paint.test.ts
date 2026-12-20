import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * The inspector's body painted on its own, with the filter box and the rest of the panel around
 * it left as they are: the box keeps focus and caret, and the body gets what a full paint gives
 * it (the filter applied, the scroll kept, the formula and JSON editors put back). Also a full
 * paint keeping the filter box's caret.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

type Inspector = HTMLElement & { paintBody(): void; paint(): void };

async function mount(): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = sampleDefinition();
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspectorEl = (element: DatumFormBuilderElement): Inspector =>
  shell(element).querySelector("datum-builder-properties")! as Inspector;
const inspector = (element: DatumFormBuilderElement): ShadowRoot => inspectorEl(element).shadowRoot!;
const filterBox = (root: ShadowRoot): HTMLInputElement =>
  root.querySelector<HTMLInputElement>("[data-property-filter]")!;
const body = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>(".inspector-body")!;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

/** Types `text` into the filter box as the browser reports a keystroke, leaving the caret at `caret`. */
function typeInFilter(root: ShadowRoot, text: string, caret: number): HTMLInputElement {
  const box = filterBox(root);
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  box.setSelectionRange(caret, caret);
  return box;
}

const shownLabels = (root: ShadowRoot): string[] =>
  [...body(root).querySelectorAll<HTMLElement>(".property-row")]
    .filter((row) => !row.closest("[hidden]"))
    .map((row) => row.querySelector("strong")?.textContent ?? "");

describe("the inspector's body painted alone", () => {
  it("draws the body afresh and leaves the filter box focused, with its caret where it was", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const title = root.querySelector("[data-inspector-title]");
    const footer = root.querySelector("[data-inspector-save]");
    const row = root.querySelector('input[data-prop="label"]');
    const box = typeInFilter(root, "label", 2);

    const drawn = body(root).innerHTML.trim();
    inspectorEl(element).paintBody();

    // The body holds what a full paint draws in it (less the whitespace around it).
    expect(body(root).innerHTML.trim()).toBe(drawn);

    // The body's rows are new; the box, the head and the footer are the ones that were there.
    expect(root.querySelector('input[data-prop="label"]')).not.toBe(row);
    expect(filterBox(root)).toBe(box);
    expect(root.querySelector("[data-inspector-title]")).toBe(title);
    expect(root.querySelector("[data-inspector-save]")).toBe(footer);
    expect(root.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([2, 2]);
    expect(box.value).toBe("label");
    // The body paint drew what the filter finds, in place of the tab's sections.
    expect(shownLabels(root)).toEqual(["Label", "Hide label"]);
    expect(root.querySelector<HTMLElement>(".inspector-tabs")!.hidden).toBe(true);
  });

  it("keeps the body where it was scrolled, and focus on a box in it, with its caret", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    body(root).scrollTop = 240;
    const label = root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    label.focus();
    label.setSelectionRange(3, 3);

    const drawn = body(root).innerHTML.trim();
    inspectorEl(element).paintBody();

    // The body holds what a full paint draws in it (less the whitespace around it).
    expect(body(root).innerHTML.trim()).toBe(drawn);

    const fresh = root.querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    expect(fresh).not.toBe(label);
    expect(root.activeElement).toBe(fresh);
    expect([fresh.selectionStart, fresh.selectionEnd]).toEqual([3, 3]);
    expect(body(root).scrollTop).toBe(240);
  });

  it("starts a tab the body was not showing at the top, as a full paint does", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const kept = body(root);
    kept.scrollTop = 240;

    (inspectorEl(element) as unknown as { tab: string }).tab = "style";
    inspectorEl(element).paintBody();

    expect(body(root)).toBe(kept);
    expect(body(root).querySelector('input[data-prop="label"]')).toBeNull();
    expect(body(root).scrollTop).toBe(0);
  });

  it("puts the Logic tab's formula editor back over the fresh formula box", async () => {
    const element = await mount();
    await select(element, "email");
    const root = inspector(element);
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="rules"]')!.click();
    await until(() => root.querySelector('[data-rule-formula-editor="visibleWhen"]'));
    const formula = root.querySelector('[data-rule="visibleWhen"][data-rule-formula]');
    const editor = root.querySelector('[data-rule-formula-editor="visibleWhen"]')!;

    const drawn = body(root).innerHTML.trim();
    inspectorEl(element).paintBody();

    // The body holds what a full paint draws in it (less the whitespace around it).
    expect(body(root).innerHTML.trim()).toBe(drawn);

    expect(root.querySelector('[data-rule="visibleWhen"][data-rule-formula]')).not.toBe(formula);
    expect(root.querySelector('[data-rule-formula-editor="visibleWhen"]')).toBe(editor);
    expect(editor.isConnected).toBe(true);
  });

  it("puts the JSON view's editor back", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    root.querySelector<HTMLButtonElement>("[data-inspector-more]")!.click();
    root.querySelector<HTMLButtonElement>('[data-inspector-tab="json"]')!.click();
    await until(() => root.querySelector(".json-editor .cm-editor"));
    const editor = root.querySelector(".json-editor .cm-editor")!;

    const drawn = body(root).innerHTML.trim();
    inspectorEl(element).paintBody();

    // The body holds what a full paint draws in it (less the whitespace around it).
    expect(body(root).innerHTML.trim()).toBe(drawn);

    expect(root.querySelector(".json-editor .cm-editor")).toBe(editor);
    expect(editor.isConnected).toBe(true);
  });

  it("leaves the next full paint to write the whole panel again", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const title = root.querySelector("[data-inspector-title]");

    inspectorEl(element).paintBody();
    inspectorEl(element).paint();

    // Nothing changed, but the panel no longer shows the markup it last wrote whole.
    expect(root.querySelector("[data-inspector-title]")).not.toBe(title);
  });
});

describe("a full paint of the inspector", () => {
  it("keeps the filter box's caret where it was", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    const box = typeInFilter(root, "label", 2);

    // A draft written from outside the box: the whole panel paints.
    element.builder!.controller.setDraftProperty("fullName", "description", "Your name");
    await until(() => filterBox(root) !== box);

    const fresh = filterBox(root);
    expect(root.activeElement).toBe(fresh);
    expect(fresh.value).toBe("label");
    expect([fresh.selectionStart, fresh.selectionEnd]).toEqual([2, 2]);
  });
});
