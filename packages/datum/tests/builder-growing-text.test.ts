import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import { BuilderController, type ComponentNode, type FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";
import { standardComponentDefinitions, standardComponentTypes } from "../src/standard-components.js";
import { LONG_TEXT_KINDS } from "../../../engine/form-engine/builder/property-editor/long-text-model.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * The texts a person writes a sentence in (Description, Tooltip, Note on paper, Empty text,
 * Pattern message, Alternative text, and an HTML block's Content) are boxes that grow with their
 * text. Wrapping text keeps a one-line box's keys: Enter applies, Escape asks, no line break is
 * typed and a pasted one becomes a space, while one already stored is kept. Source text (the
 * HTML) is a box of several lines: Enter is a new line and Escape discards nothing. A discard,
 * from the footer or from Escape's question, puts the stored text back in the box.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

function definition(): FormDefinition {
  const base = sampleDefinition();
  const content = base.root.children!.content!;
  (content.find((node) => node.id === "fullName")!.configuration as Record<string, unknown>).description =
    "As on your passport.";
  content.splice(
    1,
    0,
    { id: "intro", type: "html", configuration: { tag: "div", content: "<p>Hello</p>" } },
    { id: "notes", type: "text", configuration: { label: "Notes", description: "First line\nSecond line" } }
  );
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
const textBox = (element: DatumFormBuilderElement, path: string): HTMLTextAreaElement =>
  inspector(element).querySelector<HTMLTextAreaElement>(`textarea[data-prop="${path}"]`)!;
const configOf = (element: DatumFormBuilderElement, id: string): Record<string, unknown> =>
  (element.builder!.controller.snapshot().children!.content!.find((node: ComponentNode) => node.id === id)!
    .configuration ?? {}) as Record<string, unknown>;
const discardQuestion = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
  inspector(element).querySelector<HTMLDialogElement>("dialog[data-discard-prompt]");
/** The text the box's hidden copy is drawn from, which sets how tall the box is. */
const mirrorOf = (box: HTMLElement): string | undefined =>
  box.closest<HTMLElement>("[data-grow-text]")?.dataset.growText;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

/** One keystroke's worth of text in a box, as the browser reports it. */
function keystroke(box: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** A keydown as a key press sends it; the event comes back to read whether it was taken. */
function pressed(target: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** The line break a phone's keyboard asks for, which often comes with no keydown to read. */
function lineBreakAsked(
  target: HTMLElement,
  { inputType = "insertLineBreak", isComposing = false }: { inputType?: string; isComposing?: boolean } = {}
): Event {
  const event = new InputEvent("beforeinput", {
    inputType,
    isComposing,
    bubbles: true,
    composed: true,
    cancelable: true
  });
  target.dispatchEvent(event);
  return event;
}

/** A paste as the browser reports it (jsdom has no ClipboardEvent with data). */
function pasted(target: HTMLElement, text: string): Event {
  const event = new Event("paste", { bubbles: true, composed: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (format: string) => (format === "text/plain" ? text : "") }
  });
  target.dispatchEvent(event);
  return event;
}

describe("the settings drawn as a box that grows", () => {
  it("are each a localized or plain text setting of some component type", () => {
    const controller = new BuilderController({
      initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
      componentTypes: standardComponentTypes(),
      componentDefinitions: standardComponentDefinitions()
    });
    for (const entry of standardComponentTypes()) {
      controller.add(entry.type);
    }
    const nodes = [controller.snapshot(), ...controller.snapshot().children!.content!];
    const controls = new Map<string, Set<string>>();
    for (const node of nodes) {
      for (const section of controller.inspectorModel(node.id)?.sections ?? []) {
        for (const field of section.fields) {
          controls.set(field.propertyPath, (controls.get(field.propertyPath) ?? new Set()).add(field.control));
        }
      }
    }
    expect(Object.keys(LONG_TEXT_KINDS).length).toBeGreaterThan(0);
    for (const path of Object.keys(LONG_TEXT_KINDS)) {
      const found = [...(controls.get(path) ?? [])];
      expect(found.length, `no type has "${path}"`).toBeGreaterThan(0);
      expect(
        found.every((control) => control === "localized-text" || control === "text"),
        `"${path}" is drawn as ${found.join(", ")}`
      ).toBe(true);
    }
  });

  it("names the seven texts written in sentences, and only the HTML block's Content as source", () => {
    expect(LONG_TEXT_KINDS).toEqual({
      description: "wrap",
      tooltip: "wrap",
      "print.note": "wrap",
      emptyText: "wrap",
      patternMessage: "wrap",
      alt: "wrap",
      content: "source"
    });
  });

  it("draws Description as a growing box of one row and leaves Label and Placeholder one-line boxes", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    expect(description).not.toBeNull();
    expect(description.dataset.textKind).toBe("wrap");
    expect(description.getAttribute("rows")).toBe("1");
    expect(description.getAttribute("enterkeyhint")).toBe("done");
    expect(description.value).toBe("As on your passport.");
    expect(mirrorOf(description)).toBe("As on your passport.");
    // The hidden copy is no control: it is drawn by the stylesheet, so a Tab walk and a screen reader meet the box alone.
    expect(description.closest("[data-grow-text]")!.querySelectorAll("input, textarea, [tabindex]").length).toBe(1);
    // Still labelled as the one-line box was; a box with help is still described by it.
    expect(description.labels[0]?.querySelector("strong")?.textContent).toBe("Description");
    const tooltip = textBox(element, "tooltip");
    expect(tooltip.dataset.textKind).toBe("wrap");
    expect(tooltip.labels[0]?.querySelector("strong")?.textContent).toBe("Tooltip");
    expect(tooltip.getAttribute("aria-describedby")).toContain("prop-tooltip-help");
    for (const path of ["label", "placeholder"]) {
      expect(inspector(element).querySelector(`input[data-prop="${path}"]`), path).not.toBeNull();
    }
    expect(inspector(element).querySelector('textarea[data-prop="label"]')).toBeNull();
  });

  it("brings the whole growing box into view when it takes focus, and leaves a one-line box to the browser", async () => {
    const element = await mount();
    await select(element, "fullName");
    const asked: string[] = [];
    const watch = (box: HTMLElement): void => {
      box.scrollIntoView = (options?: boolean | ScrollIntoViewOptions) => {
        asked.push(`${box.dataset.prop}:${typeof options === "object" ? options.block : options}`);
      };
    };
    const description = textBox(element, "description");
    const label = inspector(element).querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    watch(description);
    watch(label);
    label.focus();
    description.focus();
    expect(asked).toEqual(["description:nearest"]);
  });

  it("draws an HTML block's Content as source text", async () => {
    const element = await mount();
    await select(element, "intro");
    const content = textBox(element, "content");
    expect(content.dataset.textKind).toBe("source");
    expect(content.getAttribute("enterkeyhint")).toBe("enter");
    expect(content.value).toBe("<p>Hello</p>");
  });

  it("keeps and shows a line break already stored", async () => {
    const element = await mount();
    await select(element, "notes");
    const description = textBox(element, "description");
    expect(description.value).toBe("First line\nSecond line");
    expect(mirrorOf(description)).toBe("First line\nSecond line");
    // Another setting changed and applied: the stored break is not dropped on the way.
    const label = inspector(element).querySelector<HTMLInputElement>('input[data-prop="label"]')!;
    label.focus();
    keystroke(label, "Your notes");
    pressed(label, "Enter");
    expect(configOf(element, "notes").description).toBe("First line\nSecond line");
    expect(textBox(element, "description").value).toBe("First line\nSecond line");
  });

  it("keeps a line break stored at the very start of the text", async () => {
    const form = definition();
    (
      form.root.children!.content!.find((node) => node.id === "notes")!.configuration as Record<string, unknown>
    ).description = "\nSecond line";
    const element = await mount(form);
    await select(element, "notes");
    expect(textBox(element, "description").value).toBe("\nSecond line");
    expect(mirrorOf(textBox(element, "description"))).toBe("\nSecond line");
  });

  it("follows the text typed with its hidden copy, and writes it to the draft", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "As on your passport, in full.");
    expect(mirrorOf(description)).toBe("As on your passport, in full.");
    expect(element.builder!.controller.draftProperty("fullName", "description")).toBe("As on your passport, in full.");
    // No paint for a keystroke: the box typed in is the one on the page, focus and all.
    expect(textBox(element, "description")).toBe(description);
    expect(inspector(element).activeElement).toBe(description);
  });
});

describe("keys in wrapping text", () => {
  it("Enter applies the draft, and types no line break", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "As printed on your passport.");
    const enter = pressed(description, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(configOf(element, "fullName").description).toBe("As printed on your passport.");
    expect(element.builder!.controller.hasPendingChanges("fullName")).toBe(false);
  });

  it("Enter with nothing to apply types no line break either", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    expect(pressed(description, "Enter").defaultPrevented).toBe(true);
    expect(element.builder!.controller.hasPendingChanges("fullName")).toBe(false);
  });

  it("a line break asked for without a keydown applies the draft and is refused", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "From a phone.");
    const asked = lineBreakAsked(description);
    expect(asked.defaultPrevented).toBe(true);
    expect(configOf(element, "fullName").description).toBe("From a phone.");
    // With nothing to apply, still refused.
    expect(lineBreakAsked(textBox(element, "description")).defaultPrevented).toBe(true);
  });

  it("a line break asked for while Discard changes? is up applies nothing", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Asked about.");
    pressed(description, "Escape");
    expect(discardQuestion(element)).not.toBeNull();
    expect(lineBreakAsked(textBox(element, "description")).defaultPrevented).toBe(true);
    expect(configOf(element, "fullName").description).toBe("As on your passport.");
    expect(element.builder!.controller.draftProperty("fullName", "description")).toBe("Asked about.");
  });

  it("a new paragraph asked for is refused and applies the draft, as a line break is", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "From another keyboard.");
    expect(lineBreakAsked(description, { inputType: "insertParagraph" }).defaultPrevented).toBe(true);
    expect(configOf(element, "fullName").description).toBe("From another keyboard.");
  });

  it("a line break asked for while a word is being composed applies nothing", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Mid-word");
    expect(lineBreakAsked(description, { isComposing: true }).defaultPrevented).toBe(true);
    expect(configOf(element, "fullName").description).toBe("As on your passport.");
    expect(element.builder!.controller.draftProperty("fullName", "description")).toBe("Mid-word");
  });

  it("Escape asks before discarding the draft", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Something else.");
    const escape = pressed(description, "Escape");
    expect(escape.defaultPrevented).toBe(true);
    expect(discardQuestion(element)).not.toBeNull();
    expect(element.builder!.controller.draftProperty("fullName", "description")).toBe("Something else.");
  });

  it("a pasted line break becomes a space, and the draft takes the pasted text", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    description.value = "";
    description.setSelectionRange(0, 0);
    const paste = pasted(description, "One line\r\nand the next\nand a third");
    expect(paste.defaultPrevented).toBe(true);
    expect(description.value).toBe("One line and the next and a third");
    expect(mirrorOf(description)).toBe("One line and the next and a third");
    expect(element.builder!.controller.draftProperty("fullName", "description")).toBe(
      "One line and the next and a third"
    );
  });

  it("a blank line pasted between paragraphs becomes one space, not two", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    description.value = "";
    description.setSelectionRange(0, 0);
    pasted(description, "First paragraph.\n\nSecond.\r\n\r\nThird.");
    expect(description.value).toBe("First paragraph. Second. Third.");
  });

  it("a pasted line break goes in as the browser's own typing, which the box's undo steps back over", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    description.setSelectionRange(description.value.length, description.value.length);
    // jsdom has no editing commands: stood in by one that types as a browser's does.
    const typed: unknown[][] = [];
    const doc = document as Document & { execCommand?: Document["execCommand"] };
    const had = Object.prototype.hasOwnProperty.call(doc, "execCommand");
    doc.execCommand = (...args: unknown[]): boolean => {
      typed.push(args);
      const box = inspector(element).activeElement as HTMLTextAreaElement;
      box.setRangeText(String(args[2]), box.selectionStart, box.selectionEnd, "end");
      box.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true, composed: true }));
      return true;
    };
    try {
      pasted(description, " Two\nlines");
    } finally {
      if (!had) {
        delete (doc as { execCommand?: unknown }).execCommand;
      }
    }
    expect(typed).toEqual([["insertText", false, " Two lines"]]);
    expect(description.value).toBe("As on your passport. Two lines");
    expect(mirrorOf(description)).toBe("As on your passport. Two lines");
    expect(element.builder!.controller.draftProperty("fullName", "description")).toBe("As on your passport. Two lines");
  });

  it("a paste of one line is left to the browser", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    expect(pasted(description, "one line").defaultPrevented).toBe(false);
  });
});

describe("keys in source text", () => {
  it("Enter is a new line and applies nothing; Escape neither asks nor discards", async () => {
    const element = await mount();
    await select(element, "intro");
    const content = textBox(element, "content");
    content.focus();
    keystroke(content, "<p>Hello</p>\n<p>World</p>");
    expect(pressed(content, "Enter").defaultPrevented).toBe(false);
    expect(lineBreakAsked(content).defaultPrevented).toBe(false);
    expect(configOf(element, "intro").content).toBe("<p>Hello</p>");
    expect(pressed(content, "Escape").defaultPrevented).toBe(false);
    expect(discardQuestion(element)).toBeNull();
    expect(element.builder!.controller.draftProperty("intro", "content")).toBe("<p>Hello</p>\n<p>World</p>");
  });

  it("a pasted line break is kept", async () => {
    const element = await mount();
    await select(element, "intro");
    const content = textBox(element, "content");
    content.focus();
    expect(pasted(content, "<p>a</p>\n<p>b</p>").defaultPrevented).toBe(false);
  });
});

describe("a discard puts the stored text back in a growing box", () => {
  it("from the footer's Discard", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Typed and thrown away, over several words that would make the box grow.");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(element.builder!.controller.hasPendingChanges("fullName")).toBe(false);
    expect(textBox(element, "description").value).toBe("As on your passport.");
    expect(mirrorOf(textBox(element, "description"))).toBe("As on your passport.");
  });

  it("from Escape, then Discard", async () => {
    const element = await mount();
    await select(element, "fullName");
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Typed and thrown away.");
    pressed(description, "Escape");
    discardQuestion(element)!.querySelector<HTMLButtonElement>("[data-discard-confirm]")!.click();
    expect(element.builder!.controller.hasPendingChanges("fullName")).toBe(false);
    expect(textBox(element, "description").value).toBe("As on your passport.");
    expect(mirrorOf(textBox(element, "description"))).toBe("As on your passport.");
  });

  it("a source box too, from the footer's Discard", async () => {
    const element = await mount();
    await select(element, "intro");
    const content = textBox(element, "content");
    content.focus();
    keystroke(content, "<p>Gone</p>\n<p>soon</p>");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(textBox(element, "content").value).toBe("<p>Hello</p>");
    expect(mirrorOf(textBox(element, "content"))).toBe("<p>Hello</p>");
  });
});

describe("the rows around a growing box", () => {
  it("keep the Languages pointer after the texts, and a draft typed there survives a change of tab", async () => {
    const element = await mount();
    await select(element, "fullName");
    expect(inspector(element).querySelector("[data-translation-pointer]")).not.toBeNull();
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Kept in the draft.");
    inspector(element).querySelector<HTMLButtonElement>('[data-inspector-tab="style"]')!.click();
    await until(() => !inspector(element).querySelector('textarea[data-prop="description"]'));
    inspector(element).querySelector<HTMLButtonElement>('[data-inspector-tab="properties"]')!.click();
    await until(() => inspector(element).querySelector('textarea[data-prop="description"]'));
    expect(textBox(element, "description").value).toBe("Kept in the draft.");
    expect(mirrorOf(textBox(element, "description"))).toBe("Kept in the draft.");
  });

  it("are found by the filter, with the growing box in the results", async () => {
    const element = await mount();
    await select(element, "fullName");
    const filter = inspector(element).querySelector<HTMLInputElement>("[data-property-filter]")!;
    filter.focus();
    keystroke(filter, "description");
    await until(() => inspector(element).querySelector(".inspector-found textarea[data-prop='description']"));
    const description = textBox(element, "description");
    description.focus();
    keystroke(description, "Found and changed.");
    pressed(description, "Enter");
    expect(configOf(element, "fullName").description).toBe("Found and changed.");
  });
});
