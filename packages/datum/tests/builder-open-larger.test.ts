import { afterEach, beforeAll, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { ComponentNode, FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import {
  LARGER_LINE_LENGTH,
  LARGER_WRAP_LENGTH
} from "../../../engine/form-engine/builder/property-editor/long-text-model.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * "Open larger": a text too long for its box in the panel opens in a dialog with one large box.
 * The button is always there on an HTML block's Content, and comes and goes in place as any other
 * text crosses its length. The large box holds the draft's text; Done writes it back to the draft
 * and applies nothing, Cancel and Escape ask first when something was changed, and the keys never
 * reach the panel behind it.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

// The dialog is in a lazy chunk the first Open larger loads (a press while it loads is held to
// account in the engine's inspector-dialogs-chunk-*.test.ts). It is loaded here once, by a press,
// so each test below opens the dialog at once, as every open after the first one does.
beforeAll(async () => {
  const element = await mount();
  await select(element, "notes");
  button(element, "description")!.click();
  await until(() => dialog(element));
  document.body.innerHTML = "";
});

const LONG = "Enter the name on your passport. ".repeat(6).trim();
const LONG_PATTERN = "^(?:[A-Z]{2}[0-9]{6}|[0-9]{3}-[0-9]{3}-[0-9]{3})$";
const HTML = "<h3>Before you send</h3>\n<p>You agree to our terms.</p>";

function definition(): FormDefinition {
  const base = sampleDefinition();
  const content = base.root.children!.content!;
  (content.find((node) => node.id === "fullName")!.configuration as Record<string, unknown>).description =
    "As on your passport.";
  content.splice(
    1,
    0,
    { id: "intro", type: "html", configuration: { tag: "div", content: HTML } },
    { id: "notes", type: "text", configuration: { label: "Notes", description: LONG, pattern: LONG_PATTERN } }
  );
  return base;
}

async function mount(
  form: FormDefinition = definition(),
  setup?: (element: DatumFormBuilderElement) => void
): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = form;
  setup?.(element);
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

type TextBox = HTMLInputElement | HTMLTextAreaElement;

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;
const box = (element: DatumFormBuilderElement, path: string): TextBox =>
  inspector(element).querySelector<TextBox>(`[data-prop="${path}"]`)!;
const button = (element: DatumFormBuilderElement, path: string): HTMLButtonElement | null =>
  inspector(element).querySelector<HTMLButtonElement>(`[data-open-larger="${path}"]`);
/** Whether "Open larger" is on screen for a setting. */
const offered = (element: DatumFormBuilderElement, path: string): boolean => button(element, path)?.hidden === false;
const dialog = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-text-editor]");
const large = (element: DatumFormBuilderElement): HTMLTextAreaElement =>
  dialog(element)!.querySelector<HTMLTextAreaElement>("textarea")!;
/** The question over the dialog. */
const question = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-options-discard-prompt]");
/** The panel's own question about its draft, which no key in the dialog may raise. */
const panelQuestion = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-discard-prompt]");
const controllerOf = (element: DatumFormBuilderElement) => element.builder!.controller;
const configOf = (element: DatumFormBuilderElement, id: string): Record<string, unknown> =>
  (controllerOf(element)
    .snapshot()
    .children!.content!.find((node: ComponentNode) => node.id === id)!.configuration ?? {}) as Record<string, unknown>;
const focused = (element: DatumFormBuilderElement): Element | null => inspector(element).activeElement;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  controllerOf(element).select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

/** One keystroke's worth of text in a box, as the browser reports it. */
function keystroke(target: TextBox, text: string): void {
  target.value = text;
  target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** A keydown as a key press sends it; the event comes back to read whether it was taken. */
function pressed(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** The line break a phone's keyboard asks for, which often comes with no keydown to read. */
function lineBreakAsked(target: Element): Event {
  const event = new InputEvent("beforeinput", {
    inputType: "insertLineBreak",
    bubbles: true,
    composed: true,
    cancelable: true
  });
  target.dispatchEvent(event);
  return event;
}

/** A paste as the browser reports it (jsdom has no ClipboardEvent with data). */
function pasted(target: Element, text: string): Event {
  const event = new Event("paste", { bubbles: true, composed: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (format: string) => (format === "text/plain" ? text : "") }
  });
  target.dispatchEvent(event);
  return event;
}

const pressDone = (element: DatumFormBuilderElement): void =>
  dialog(element)!.querySelector<HTMLButtonElement>("[data-text-editor-done]")!.click();
const pressCancel = (element: DatumFormBuilderElement): void =>
  dialog(element)!.querySelector<HTMLButtonElement>("[data-options-cancel]")!.click();

/** The builder on `id` with the large box open on `path`. */
async function opened(id: string, path: string, form?: FormDefinition): Promise<DatumFormBuilderElement> {
  const element = await mount(form);
  await select(element, id);
  button(element, path)!.focus();
  button(element, path)!.click();
  expect(dialog(element)).not.toBeNull();
  return element;
}

describe("the Open larger button", () => {
  it("is always there on an HTML block's Content, however short", async () => {
    const form = definition();
    form.root.children!.content!.find((node) => node.id === "intro")!.configuration = { tag: "div", content: "" };
    const element = await mount(form);
    await select(element, "intro");
    expect(offered(element, "content")).toBe(true);
    expect(button(element, "content")!.textContent).toBe("Open larger");
  });

  it("comes and goes in place as a Description crosses its length, the box never replaced", async () => {
    const element = await mount();
    await select(element, "fullName");
    expect(offered(element, "description")).toBe(false);
    const description = box(element, "description");
    description.focus();
    keystroke(description, "x".repeat(LARGER_WRAP_LENGTH));
    expect(offered(element, "description")).toBe(false);
    keystroke(description, "x".repeat(LARGER_WRAP_LENGTH + 1));
    expect(offered(element, "description")).toBe(true);
    keystroke(description, "x".repeat(LARGER_WRAP_LENGTH));
    expect(offered(element, "description")).toBe(false);
    expect(box(element, "description")).toBe(description);
    expect(focused(element)).toBe(description);
  });

  it("comes and goes on a one-line setting at that setting's own length", async () => {
    const element = await mount();
    await select(element, "fullName");
    const pattern = box(element, "pattern");
    expect(pattern.tagName).toBe("INPUT");
    keystroke(pattern, "a".repeat(LARGER_LINE_LENGTH));
    expect(offered(element, "pattern")).toBe(false);
    keystroke(pattern, "a".repeat(LARGER_LINE_LENGTH + 1));
    expect(offered(element, "pattern")).toBe(true);
  });

  it("is drawn from the start for a stored text past its length", async () => {
    const element = await mount();
    await select(element, "notes");
    expect(offered(element, "description")).toBe(true);
    expect(offered(element, "pattern")).toBe(true);
    expect(offered(element, "tooltip")).toBe(false);
  });

  it("is not offered on a label or a placeholder, at any length", async () => {
    const element = await mount();
    await select(element, "fullName");
    for (const path of ["label", "placeholder"]) {
      keystroke(box(element, path), LONG);
      expect(button(element, path), path).toBeNull();
    }
  });

  it("names its setting, and stays out of the box's own name", async () => {
    const element = await mount();
    await select(element, "notes");
    expect(button(element, "description")!.getAttribute("aria-label")).toBe("Open larger: Description");
    const description = box(element, "description");
    expect([...description.labels!].map((label) => label.textContent!.trim())).toEqual(["Description"]);
    // A setting with no help is described by nothing, not by an empty id.
    expect(description.getAttribute("aria-describedby")).not.toBe("");
  });

  it("goes with the text the footer's Discard takes away, and comes back with the text it puts back", async () => {
    const element = await mount();
    await select(element, "fullName");
    keystroke(box(element, "description"), LONG);
    expect(offered(element, "description")).toBe(true);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(box(element, "description").value).toBe("As on your passport.");
    expect(offered(element, "description")).toBe(false);

    await select(element, "notes");
    expect(offered(element, "description")).toBe(true);
    keystroke(box(element, "description"), "Short.");
    expect(offered(element, "description")).toBe(false);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(box(element, "description").value).toBe(LONG);
    expect(offered(element, "description")).toBe(true);
  });

  it("goes with the text Escape's question discards", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = box(element, "description");
    description.focus();
    keystroke(description, LONG);
    pressed(description, "Escape");
    panelQuestion(element)!.querySelector<HTMLButtonElement>("[data-discard-confirm]")!.click();
    expect(box(element, "description").value).toBe("As on your passport.");
    expect(offered(element, "description")).toBe(false);
  });

  it("is right for the component selected next, and for the first one again", async () => {
    const element = await mount();
    await select(element, "fullName");
    keystroke(box(element, "description"), LONG);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    await select(element, "notes");
    expect(offered(element, "description")).toBe(true);
    await select(element, "fullName");
    expect(offered(element, "description")).toBe(false);
  });

  it("follows the classes a Style option writes into the CSS classes box", async () => {
    const form = definition();
    form.root.children!.content!.push({
      id: "box",
      type: "panel",
      configuration: { title: "Box", cssClass: "c".repeat(LARGER_LINE_LENGTH) },
      children: { content: [] }
    });
    const element = await mount(form);
    await select(element, "box");
    inspector(element).querySelector<HTMLButtonElement>('[data-inspector-tab="style"]')!.click();
    await until(() => inspector(element).querySelector("[data-style-option]"));
    expect(offered(element, "cssClass")).toBe(false);
    const look = inspector(element).querySelector<HTMLInputElement>("[data-style-option]")!;
    look.checked = true;
    look.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    expect(box(element, "cssClass").value.length).toBeGreaterThan(LARGER_LINE_LENGTH);
    expect(offered(element, "cssClass")).toBe(true);
  });

  it("is not drawn for a setting the host manages, which has no box to enlarge", async () => {
    const element = await mount();
    await select(element, "notes");
    const panel = shell(element).querySelector("datum-builder-properties") as HTMLElement & {
      managedSettings: readonly string[];
    };
    panel.managedSettings = ["description"];
    await until(() => inspector(element).querySelector('[data-managed-setting="description"]'));
    expect(button(element, "description")).toBeNull();
    expect(offered(element, "pattern")).toBe(true);
  });
});

describe("the larger box", () => {
  it("opens on the draft's text, under the setting's label and help, with focus in it", async () => {
    const element = await mount();
    await select(element, "intro");
    keystroke(box(element, "content"), `${HTML}\n<p>Not applied yet.</p>`);
    button(element, "content")!.click();
    const open = dialog(element)!;
    expect(open.open).toBe(true);
    const title = inspector(element).getElementById(open.getAttribute("aria-labelledby")!)!;
    expect(title.textContent).toBe("Content");
    const boxed = large(element);
    expect(boxed.value).toBe(`${HTML}\n<p>Not applied yet.</p>`);
    const help = inspector(element).getElementById(boxed.getAttribute("aria-describedby")!)!;
    expect(help.textContent).toBe(inspector(element).querySelector(".inspector-body #prop-content-help")!.textContent);
    expect(boxed.labels!.length > 0 || boxed.getAttribute("aria-labelledby") === title.id).toBe(true);
    expect(focused(element)).toBe(boxed);
    expect(configOf(element, "intro").content).toBe(HTML);
  });

  it("is in a fixed-width font for Content and Pattern, and not for a Description", async () => {
    const element = await mount();
    await select(element, "notes");
    button(element, "pattern")!.click();
    expect(large(element).classList.contains("is-code")).toBe(true);
    pressCancel(element);
    button(element, "description")!.click();
    expect(large(element).classList.contains("is-code")).toBe(false);
    pressCancel(element);
    await select(element, "intro");
    button(element, "content")!.click();
    expect(large(element).classList.contains("is-code")).toBe(true);
  });

  it("Done writes the draft and applies nothing; the footer's Apply then does", async () => {
    const element = await opened("notes", "description");
    const next = `${LONG} And your middle name.`;
    keystroke(large(element), next);
    // Nothing has left the dialog yet.
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
    pressDone(element);
    expect(dialog(element)).toBeNull();
    expect(controllerOf(element).draftProperty("notes", "description")).toBe(next);
    expect(configOf(element, "notes").description).toBe(LONG);
    expect(box(element, "description").value).toBe(next);
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(true);
    expect(focused(element)).toBe(button(element, "description"));
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    expect(configOf(element, "notes").description).toBe(next);
  });

  it("the footer's Discard takes away what Done wrote", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Short now.");
    pressDone(element);
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(true);
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
    expect(box(element, "description").value).toBe(LONG);
    expect(offered(element, "description")).toBe(true);
  });

  it("Done with no change leaves no draft behind", async () => {
    const element = await opened("notes", "description");
    pressDone(element);
    expect(dialog(element)).toBeNull();
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
    expect(focused(element)).toBe(button(element, "description"));
    // Typed and put back is no change either.
    button(element, "description")!.click();
    keystroke(large(element), `${LONG}!`);
    keystroke(large(element), LONG);
    pressDone(element);
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
  });

  it("Done gives focus to the setting's box when its text no longer needs the button", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Short now.");
    pressDone(element);
    expect(offered(element, "description")).toBe(false);
    expect(focused(element)).toBe(box(element, "description"));
  });

  it("Cancel and Escape with no change just close, focus back on the button", async () => {
    const element = await opened("notes", "description");
    pressCancel(element);
    expect(dialog(element)).toBeNull();
    expect(question(element)).toBeNull();
    expect(focused(element)).toBe(button(element, "description"));
    button(element, "description")!.click();
    const escape = pressed(large(element), "Escape");
    expect(escape.defaultPrevented).toBe(true);
    expect(dialog(element)).toBeNull();
    expect(question(element)).toBeNull();
    expect(focused(element)).toBe(button(element, "description"));
  });

  for (const [name, leave] of [
    ["Cancel", pressCancel],
    ["Escape", (element: DatumFormBuilderElement) => void pressed(large(element), "Escape")],
    [
      "the title bar's Close",
      (element: DatumFormBuilderElement) =>
        dialog(element)!.querySelector<HTMLButtonElement>("[data-options-close]")!.click()
    ]
  ] as const) {
    it(`${name} with a change asks: Keep editing goes back to the text, Discard drops it`, async () => {
      const element = await opened("intro", "content");
      keystroke(large(element), "<p>Other</p>");
      leave(element);
      expect(question(element)).not.toBeNull();
      expect(question(element)!.querySelector("h4")!.textContent).toBe("Discard changes?");
      expect(question(element)!.textContent).toContain("keeps the text as it was");
      expect(panelQuestion(element)).toBeNull();
      expect(focused(element)).toBe(question(element)!.querySelector("[data-options-discard-keep]"));
      question(element)!.querySelector<HTMLButtonElement>("[data-options-discard-keep]")!.click();
      expect(question(element)).toBeNull();
      expect(large(element).value).toBe("<p>Other</p>");

      leave(element);
      question(element)!.querySelector<HTMLButtonElement>("[data-options-discard-confirm]")!.click();
      expect(question(element)).toBeNull();
      expect(dialog(element)).toBeNull();
      expect(controllerOf(element).hasPendingChanges("intro")).toBe(false);
      expect(box(element, "content").value).toBe(HTML);
      expect(focused(element)).toBe(button(element, "content"));
    });
  }

  it("Escape on the question is Keep editing, with focus back in the large box", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Something else.");
    pressed(large(element), "Escape");
    const keeping = pressed(question(element)!.querySelector("[data-options-discard-keep]")!, "Escape");
    expect(keeping.defaultPrevented).toBe(true);
    expect(question(element)).toBeNull();
    expect(dialog(element)).not.toBeNull();
    expect(focused(element)).toBe(large(element));
    expect(large(element).value).toBe("Something else.");
  });

  it("the browser's own close request asks as Escape does", async () => {
    const element = await opened("intro", "content");
    keystroke(large(element), "<p>Other</p>");
    const cancel = new Event("cancel", { cancelable: true });
    dialog(element)!.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(question(element)).not.toBeNull();
  });

  it("keeps the text typed through a repaint of the panel", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Half typed");
    dialog(element)!.querySelector<HTMLButtonElement>("[data-options-maximize]")!.click();
    expect(dialog(element)!.classList.contains("maximized")).toBe(true);
    expect(large(element).value).toBe("Half typed");
  });
});

describe("keys in the larger box", () => {
  it("keeps the caret where it was through Maximize, so typing goes on from there", async () => {
    const element = await opened("intro", "content");
    const text = "<p>one</p><p>two</p>";
    keystroke(large(element), text);
    large(element).setSelectionRange(3, 6);
    // A click on the button takes focus from the box, as the browser's does.
    const maximize = dialog(element)!.querySelector<HTMLButtonElement>("[data-options-maximize]")!;
    maximize.focus();
    maximize.click();

    expect(dialog(element)!.classList.contains("maximized")).toBe(true);
    expect(large(element).value).toBe(text);
    expect(focused(element)).toBe(large(element));
    expect([large(element).selectionStart, large(element).selectionEnd]).toEqual([3, 6]);
  });

  it("Enter in wrapping text and in a one-line setting does nothing: no line break, nothing applied behind it", async () => {
    const element = await mount();
    await select(element, "notes");
    keystroke(box(element, "label"), "Not applied");
    for (const path of ["description", "pattern"]) {
      button(element, path)!.click();
      keystroke(large(element), "typed");
      expect(pressed(large(element), "Enter").defaultPrevented, path).toBe(true);
      expect(lineBreakAsked(large(element)).defaultPrevented, path).toBe(true);
      expect(dialog(element), path).not.toBeNull();
      expect(configOf(element, "notes").label, path).toBe("Notes");
      expect(controllerOf(element).draftProperty("notes", "label"), path).toBe("Not applied");
      pressDone(element);
      controllerOf(element).setDraftProperty("notes", "description", LONG);
    }
  });

  it("Enter in source text is a new line, and applies nothing behind it", async () => {
    const element = await mount();
    await select(element, "intro");
    keystroke(box(element, "content"), "<p>Draft</p>");
    button(element, "content")!.click();
    expect(pressed(large(element), "Enter").defaultPrevented).toBe(false);
    expect(lineBreakAsked(large(element)).defaultPrevented).toBe(false);
    expect(pasted(large(element), "a\nb").defaultPrevented).toBe(false);
    expect(configOf(element, "intro").content).toBe(HTML);
    expect(dialog(element)).not.toBeNull();
  });

  it("a pasted line break becomes a space; one at the end of a pasted pattern is dropped, as its one-line box drops it", async () => {
    const element = await opened("notes", "pattern");
    large(element).value = "";
    large(element).setSelectionRange(0, 0);
    expect(pasted(large(element), "^a\r\nb$\n").defaultPrevented).toBe(true);
    expect(large(element).value).toBe("^a b$");
    pressDone(element);
    expect(controllerOf(element).draftProperty("notes", "pattern")).toBe("^a b$");
  });

  it("a paste that only ends in a line break is taken too", async () => {
    const element = await opened("notes", "pattern");
    large(element).value = "";
    large(element).setSelectionRange(0, 0);
    expect(pasted(large(element), "^abc$\n").defaultPrevented).toBe(true);
    expect(large(element).value).toBe("^abc$");
  });

  it("a line break already stored is kept, in a Description and in a one-line setting", async () => {
    const form = definition();
    const notes = form.root.children!.content!.find((node) => node.id === "notes")!;
    (notes.configuration as Record<string, unknown>).description = `First line\n${LONG}`;
    (notes.configuration as Record<string, unknown>).pattern = `^first\n${LONG_PATTERN}`;
    const element = await opened("notes", "description", form);
    expect(large(element).value).toBe(`First line\n${LONG}`);
    keystroke(large(element), `First line\n${LONG}!`);
    pressDone(element);
    expect(controllerOf(element).draftProperty("notes", "description")).toBe(`First line\n${LONG}!`);
    button(element, "pattern")!.click();
    expect(large(element).value).toBe(`^first\n${LONG_PATTERN}`);
  });

  it("Escape never reaches the draft behind it", async () => {
    const element = await mount();
    await select(element, "intro");
    keystroke(box(element, "content"), "<p>Draft</p>");
    button(element, "content")!.click();
    pressed(large(element), "Escape");
    expect(dialog(element)).toBeNull();
    expect(panelQuestion(element)).toBeNull();
    expect(controllerOf(element).draftProperty("intro", "content")).toBe("<p>Draft</p>");
  });
});

describe("the larger box on a phone", () => {
  it("Escape asks, and then closes the dialog, with the properties sheet up throughout", async () => {
    const element = await mount();
    const wrap = shell(element).querySelector<HTMLElement>("[data-shell=wrap]")!;
    wrap.getBoundingClientRect = () =>
      ({
        width: 390,
        height: 844,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 390,
        bottom: 844,
        toJSON: () => ({})
      }) as DOMRect;
    window.dispatchEvent(new Event("resize"));
    expect(wrap.hasAttribute("data-phone")).toBe(true);
    controllerOf(element).select("intro");
    await until(() =>
      shell(element).querySelector("datum-builder-canvas")!.shadowRoot!.querySelector("[data-selection-edit]")
    );
    shell(element)
      .querySelector("datum-builder-canvas")!
      .shadowRoot!.querySelector<HTMLButtonElement>("[data-selection-edit]")!
      .click();
    expect(wrap.dataset.sheet).toBe("props");
    await until(() => button(element, "content"));
    button(element, "content")!.click();
    keystroke(large(element), "<p>Other</p>");
    pressed(large(element), "Escape");
    expect(question(element)).not.toBeNull();
    expect(wrap.dataset.sheet).toBe("props");
    pressed(question(element)!.querySelector("[data-options-discard-keep]")!, "Escape");
    expect(dialog(element)).not.toBeNull();
    expect(wrap.dataset.sheet).toBe("props");
    keystroke(large(element), HTML);
    pressed(large(element), "Escape");
    expect(dialog(element)).toBeNull();
    expect(wrap.dataset.sheet).toBe("props");
  });
});

describe("the larger box's buttons on a phone", () => {
  it("measure 44px there, as the buttons of the panel's questions do", async () => {
    const { PROPERTIES_STYLES } = await import("../../../engine/form-engine/builder/web-component/builder-shared.js");
    const element = await opened("notes", "description");
    keystroke(large(element), "Changed.");
    pressed(large(element), "Escape");
    const rule = PROPERTIES_STYLES.match(
      /:host\(\[data-phone\]\) (\.db-confirm\S* \.db-confirm-actions \.btn) \{ min-block-size: 44px; \}/
    );
    expect(rule).not.toBeNull();
    for (const up of [dialog(element)!, question(element)!]) {
      const buttons = [...up.querySelectorAll(".db-confirm-actions .btn")];
      expect(buttons).toHaveLength(2);
      expect(buttons.every((one) => one.matches(rule![1]!))).toBe(true);
    }
  });
});

describe("the larger box when something moves under it", () => {
  it("goes with a change of selection, and writes nothing to the component selected next", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "For the notes only.");
    const done = dialog(element)!.querySelector<HTMLButtonElement>("[data-text-editor-done]")!;
    controllerOf(element).select("fullName");
    await until(() => !dialog(element));
    done.click();
    expect(controllerOf(element).hasPendingChanges("fullName")).toBe(false);
    expect(configOf(element, "fullName").description).toBe("As on your passport.");
    expect(configOf(element, "notes").description).toBe(LONG);
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
  });

  it("goes when the host loads another form, whose component of the same id is left as loaded", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "For the first form.");
    const next = definition();
    (
      next.root.children!.content!.find((node) => node.id === "notes")!.configuration as Record<string, unknown>
    ).description = `${LONG} Loaded.`;
    element.definition = next;
    await until(() => !dialog(element));
    expect(configOf(element, "notes").description).toBe(`${LONG} Loaded.`);
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
  });

  it("goes when an undo takes its component away", async () => {
    const element = await mount();
    controllerOf(element).add("html");
    const id = controllerOf(element).selectedComponentId()!;
    await until(() => button(element, "content"));
    button(element, "content")!.click();
    keystroke(large(element), "<p>Never</p>");
    controllerOf(element).undo();
    await until(() => !dialog(element));
    expect(JSON.stringify(controllerOf(element).snapshot())).not.toContain("Never");
    expect(controllerOf(element).editedNode(id)).toBeUndefined();
  });

  it("stays gone when its component is selected again after the selection was cleared", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Stale.");
    pressed(large(element), "Escape");
    expect(question(element)).not.toBeNull();
    controllerOf(element).select(undefined);
    await until(() => !dialog(element));
    await select(element, "notes");
    expect(dialog(element)).toBeNull();
    expect(question(element)).toBeNull();
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
  });

  it("stays gone when its component was removed, brought back by an undo and selected again", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Stale.");
    controllerOf(element).remove("notes");
    await until(() => !dialog(element));
    controllerOf(element).undo();
    await select(element, "notes");
    expect(dialog(element)).toBeNull();
    expect(configOf(element, "notes").description).toBe(LONG);
  });

  it("stays gone when the selection moved away and back while the panel was folded", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Stale.");
    const panel = shell(element).querySelector("datum-builder-properties") as HTMLElement & { collapsed: boolean };
    panel.collapsed = true;
    await until(() => !dialog(element));
    controllerOf(element).select("fullName");
    controllerOf(element).select("notes");
    panel.collapsed = false;
    await until(() => box(element, "description"));
    expect(dialog(element)).toBeNull();
  });

  it("goes when the host takes the setting over", async () => {
    const element = await opened("notes", "description");
    keystroke(large(element), "Too late.");
    const panel = shell(element).querySelector("datum-builder-properties") as HTMLElement & {
      managedSettings: readonly string[];
    };
    panel.managedSettings = ["description"];
    await until(() => !dialog(element));
    expect(controllerOf(element).hasPendingChanges("notes")).toBe(false);
  });
});

describe("Open larger in the panel's lists", () => {
  it("opens from the filter's results and gives focus back there", async () => {
    const element = await mount();
    await select(element, "notes");
    const filter = inspector(element).querySelector<HTMLInputElement>("[data-property-filter]")!;
    filter.value = "description";
    filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await until(() => inspector(element).querySelector('.inspector-found [data-open-larger="description"]'));
    button(element, "description")!.click();
    keystroke(large(element), `${LONG} Found.`);
    pressDone(element);
    expect(controllerOf(element).draftProperty("notes", "description")).toBe(`${LONG} Found.`);
    expect(inspector(element).querySelector(".inspector-found")).not.toBeNull();
    expect(focused(element)).toBe(button(element, "description"));
  });

  it("opens from Show set only, and the row stays when the text is emptied", async () => {
    const element = await mount();
    await select(element, "notes");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-set-only]")!.click();
    await until(() => inspector(element).querySelector('.inspector-found [data-open-larger="description"]'));
    button(element, "description")!.click();
    keystroke(large(element), "");
    pressDone(element);
    expect(inspector(element).querySelector(".inspector-found")).not.toBeNull();
    expect(focused(element)).toBe(box(element, "description"));
    expect(offered(element, "description")).toBe(false);
  });
});

describe("Open larger in the Form panel", () => {
  it("opens the form's own Description, and Done writes the form's draft without applying it", async () => {
    const element = await mount();
    element.builder!.panel = "form";
    const find = <T extends Element>(selector: string): T | null =>
      shell(element).querySelector("datum-builder-form-panel")?.shadowRoot?.querySelector<T>(selector) ?? null;
    await until(() => find('textarea[data-prop="description"]'));
    const own = find<HTMLTextAreaElement>('textarea[data-prop="description"]')!;
    const open = (): HTMLButtonElement => find<HTMLButtonElement>('[data-open-larger="description"]')!;
    expect(open().hidden).toBe(true);

    keystroke(own, LONG);
    expect(open().hidden).toBe(false);
    open().click();
    const big = find<HTMLTextAreaElement>("dialog[data-text-editor] textarea")!;
    expect(big.value).toBe(LONG);
    keystroke(big, `${LONG} Thank you.`);
    find<HTMLButtonElement>("[data-text-editor-done]")!.click();

    const root = controllerOf(element).snapshot();
    expect(controllerOf(element).draftProperty(root.id, "description")).toBe(`${LONG} Thank you.`);
    expect((root.configuration as Record<string, unknown> | undefined)?.description).toBeUndefined();
    expect(shell(element).querySelector("datum-builder-form-panel")!.shadowRoot!.activeElement).toBe(open());
  });
});
