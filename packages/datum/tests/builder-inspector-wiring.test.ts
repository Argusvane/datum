import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { ComponentNode, FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * The inspector wired to its model: Number's
 * Minimum and Maximum through the kept-live number box, what holds Apply back under its box,
 * the advice under Label and the calculated hint, the tab a new selection
 * opens on, Escape putting the footer back, Enter and Escape in the filter box and on
 * buttons, the delete confirmation's references and Enter in Label.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.splice(
    4,
    0,
    { id: "age", type: "number", configuration: { label: "Age" } },
    { id: "total", type: "number", configuration: { label: "Total" }, rules: { value: "1 + 1" } }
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
const inspectorEl = (element: DatumFormBuilderElement) =>
  shell(element).querySelector("datum-builder-properties")! as HTMLElement & { inspectorTab: string };
const inspector = (element: DatumFormBuilderElement): ShadowRoot => inspectorEl(element).shadowRoot!;
const canvas = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-canvas")!.shadowRoot!;
const box = (element: DatumFormBuilderElement, path: string): HTMLInputElement =>
  inspector(element).querySelector<HTMLInputElement>(`input[data-prop="${path}"]`)!;
const apply = (element: DatumFormBuilderElement): HTMLButtonElement =>
  inspector(element).querySelector<HTMLButtonElement>("[data-inspector-save]")!;
const configOf = (element: DatumFormBuilderElement, id: string): Record<string, unknown> =>
  (element.builder!.controller.snapshot().children!.content!.find((node: ComponentNode) => node.id === id)!
    .configuration ?? {}) as Record<string, unknown>;

async function select(element: DatumFormBuilderElement, id: string): Promise<void> {
  element.builder!.controller.select(id);
  await until(() => inspector(element).querySelector<HTMLInputElement>('input[data-prop="id"]')?.value === id);
}

/** One keystroke's worth of text in a box, as the browser reports it. */
function keystroke(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

function press(target: HTMLElement, key: string): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
}

/** Counts the paints of every builder panel but the inspector, by their prototypes' `render`. */
function countOtherPaints(element: DatumFormBuilderElement): { count: () => number; restore: () => void } {
  const panels = [...shell(element).querySelectorAll("*")].filter(
    (node) =>
      node.tagName.toLowerCase().startsWith("datum-builder-") &&
      node.tagName.toLowerCase() !== "datum-builder-properties"
  );
  const protos = [...new Set(panels.map((panel) => Object.getPrototypeOf(panel) as { render?: () => void }))].filter(
    (proto) => typeof proto.render === "function"
  );
  let count = 0;
  const originals = protos.map((proto) => {
    const own = Object.prototype.hasOwnProperty.call(proto, "render");
    const original = proto.render!;
    proto.render = function (this: unknown) {
      count += 1;
      return original.call(this);
    };
    return { proto, own, original };
  });
  return {
    count: () => count,
    restore: () => {
      for (const entry of originals) {
        if (entry.own) {
          entry.proto.render = entry.original;
        } else {
          delete entry.proto.render;
        }
      }
    }
  };
}

describe("Number's Minimum and Maximum", () => {
  it("draws both boxes, keeps the live box through the paints a bound makes, and a discard from Escape shows the fresh copy", async () => {
    const element = await mount();
    await select(element, "age");
    const min = box(element, "min");
    expect(min.type).toBe("number");
    expect(box(element, "max").type).toBe("number");
    min.focus();
    keystroke(min, "5");
    keystroke(min, "50");
    const max = box(element, "max");
    max.focus();
    // "1" is below 50: the message comes, the panel paints, and the box typed in is the one kept.
    for (const text of ["1", "12", "123"]) {
      keystroke(max, text);
      expect(box(element, "max")).toBe(max);
      expect(inspector(element).activeElement).toBe(max);
    }
    expect(max.value).toBe("123");
    expect(element.builder!.controller.draftProperty("age", "max")).toBe(123);
    expect(element.builder!.controller.draftProperty("age", "min")).toBe(50);
    expect(apply(element).disabled).toBe(false);
    press(max, "Escape");
    inspector(element).querySelector<HTMLButtonElement>("dialog[data-discard-prompt] [data-discard-confirm]")!.click();
    // The draft is gone; the box now shows what the form holds (nothing), in the fresh copy.
    expect(element.builder!.controller.hasPendingChanges("age")).toBe(false);
    expect(box(element, "max").value).toBe("");
    expect(box(element, "min").value).toBe("");
    expect(inspector(element).querySelector("[data-not-applied]")).toBeNull();
  });

  it("stores a bound at min / max, and an emptied box drops the key at Apply", async () => {
    const form = definition();
    (form.root.children!.content!.find((node) => node.id === "age")!.configuration as Record<string, unknown>).min = 5;
    const element = await mount(form);
    await select(element, "age");
    expect(box(element, "min").value).toBe("5");
    keystroke(box(element, "max"), "9");
    apply(element).click();
    expect(configOf(element, "age")).toMatchObject({ min: 5, max: 9 });
    keystroke(box(element, "min"), "");
    apply(element).click();
    const stored = JSON.parse(JSON.stringify(configOf(element, "age"))) as Record<string, unknown>;
    expect("min" in stored).toBe(false);
    expect(stored.max).toBe(9);
  });
});

describe("what holds Apply back", () => {
  it("disables Apply for a Pattern that is no regular expression, says why under the box, and frees it once mended", async () => {
    const element = await mount();
    await select(element, "email");
    const others = countOtherPaints(element);
    try {
      const pattern = box(element, "pattern");
      pattern.focus();
      keystroke(pattern, "(");
      const message = inspector(element).querySelector<HTMLElement>("#problem-pattern")!;
      expect(message.textContent).toContain("not a valid regular expression");
      expect(message.closest(".property-row")).toBe(box(element, "pattern").closest(".property-row"));
      expect(box(element, "pattern").getAttribute("aria-invalid")).toBe("true");
      expect(box(element, "pattern").getAttribute("aria-describedby")).toContain("problem-pattern");
      expect(apply(element).disabled).toBe(true);
      // Discard stays, and the line above the buttons leads to the box.
      expect(inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.disabled).toBe(false);
      expect(inspector(element).querySelector("[data-inspector-problems]")!.textContent).toContain("Pattern");
      // Enter does not apply it either: it goes to the box.
      press(box(element, "pattern"), "Enter");
      expect(element.builder!.controller.hasPendingChanges("email")).toBe(true);
      expect(configOf(element, "email").pattern).toBeUndefined();
      keystroke(box(element, "pattern"), "(a)");
      expect(inspector(element).querySelector("#problem-pattern")).toBeNull();
      expect(box(element, "pattern").hasAttribute("aria-invalid")).toBe(false);
      expect(apply(element).disabled).toBe(false);
      expect(inspector(element).activeElement).toBe(box(element, "pattern"));
      // Every keystroke was a live write: no other panel painted.
      expect(others.count()).toBe(0);
    } finally {
      others.restore();
    }
  });

  it("disables Apply for a Number's minimum above its maximum, under the Maximum box, until it is fixed", async () => {
    const element = await mount();
    await select(element, "age");
    keystroke(box(element, "min"), "10");
    keystroke(box(element, "max"), "5");
    const message = inspector(element).querySelector<HTMLElement>("#problem-max")!;
    expect(message.textContent).toContain("minimum is above the maximum");
    expect(message.closest(".property-row")).toBe(box(element, "max").closest(".property-row"));
    expect(box(element, "max").getAttribute("aria-invalid")).toBe("true");
    expect(apply(element).disabled).toBe(true);
    keystroke(box(element, "max"), "10");
    expect(inspector(element).querySelector("#problem-max")).toBeNull();
    expect(apply(element).disabled).toBe(false);
    apply(element).click();
    expect(configOf(element, "age")).toMatchObject({ min: 10, max: 10 });
  });
});

describe("advice under Label and the calculated hint", () => {
  it("warns under Label for an empty or untitled label without holding Apply or counting a problem", async () => {
    const element = await mount();
    await select(element, "email");
    const label = (): HTMLInputElement => box(element, "label");
    label().focus();
    keystroke(label(), "");
    const note = inspector(element).querySelector<HTMLElement>('[data-note="label"]')!;
    expect(note.textContent).toContain("has no label");
    expect(label().getAttribute("aria-describedby")).toContain(note.id);
    expect(label().hasAttribute("aria-invalid")).toBe(false);
    expect(inspector(element).querySelector("[data-inspector-problems]")).toBeNull();
    expect(apply(element).disabled).toBe(false);
    keystroke(label(), "Untitled field");
    expect(inspector(element).querySelector('[data-note="label"]')!.textContent).toBe("Give this field a label");
    keystroke(label(), "Email address");
    expect(inspector(element).querySelector('[data-note="label"]')).toBeNull();
    expect(inspector(element).activeElement).toBe(label());
  });

  it("says once, above the sections, that a rule calculates the answer", async () => {
    const element = await mount();
    await select(element, "total");
    const hints = [...inspector(element).querySelectorAll<HTMLElement>("[data-inspector-hint]")];
    expect(hints.map((hint) => hint.textContent)).toEqual(["Calculated by a rule - read-only to the filler"]);
    await select(element, "age");
    expect(inspector(element).querySelector("[data-inspector-hint]")).toBeNull();
  });
});

describe("the tab another component opens on", () => {
  it("opens another component on the Field tab, and keeps the tab for the same one", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "email");
    inspector(element).querySelector<HTMLElement>('[data-inspector-tab="json"]')!.click();
    expect(inspectorEl(element).inspectorTab).toBe("json");
    await select(element, "fullName");
    expect(inspectorEl(element).inspectorTab).toBe("properties");
    inspector(element).querySelector<HTMLElement>('[data-inspector-tab="json"]')!.click();
    // An edit, then the same component again, and the same after nothing was selected for a moment.
    controller.setDraftProperty("fullName", "placeholder", "Ada");
    controller.commitDraft("fullName");
    controller.select("fullName");
    expect(inspectorEl(element).inspectorTab).toBe("json");
    controller.select(undefined);
    controller.select("fullName");
    await until(() => inspector(element).querySelector("[data-json-view]"));
    expect(inspectorEl(element).inspectorTab).toBe("json");
    // The Rules tab asked for the new selection (the Logic workspace's way) is kept for it.
    controller.select("email");
    inspectorEl(element).inspectorTab = "rules";
    expect(inspectorEl(element).inspectorTab).toBe("rules");
    controller.select("email");
    expect(inspectorEl(element).inspectorTab).toBe("rules");
  });
});

describe("Escape and Discard put the footer back", () => {
  it("a discard from Escape in a box typed in live leaves no Not applied and a disabled Apply", async () => {
    const element = await mount();
    await select(element, "email");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Emailx");
    expect(inspector(element).querySelector("[data-not-applied]")).not.toBeNull();
    expect(apply(element).disabled).toBe(false);
    press(label, "Escape");
    inspector(element).querySelector<HTMLButtonElement>("dialog[data-discard-prompt] [data-discard-confirm]")!.click();
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(false);
    expect(box(element, "label").value).toBe("Email");
    expect(inspector(element).querySelector("[data-not-applied]")).toBeNull();
    expect(apply(element).disabled).toBe(true);
    expect(inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.disabled).toBe(true);
  });

  it("Discard pressed straight after typing does the same", async () => {
    const element = await mount();
    await select(element, "email");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Emailx");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(false);
    expect(box(element, "label").value).toBe("Email");
    expect(inspector(element).querySelector("[data-not-applied]")).toBeNull();
    expect(apply(element).disabled).toBe(true);
  });

  it("typing in Label paints no other panel", async () => {
    const element = await mount();
    await select(element, "email");
    const others = countOtherPaints(element);
    try {
      const label = box(element, "label");
      label.focus();
      for (const text of ["E", "Em", "Ema", ""]) {
        keystroke(label, text);
      }
      expect(others.count()).toBe(0);
      // The counter counts: leaving the box is one plain change, which the canvas draws. (The
      // empty label's warning repainted the inspector, so the box is the one drawn now.)
      box(element, "label").dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      expect(others.count()).toBeGreaterThan(0);
    } finally {
      others.restore();
    }
  });
});

describe("Enter and Escape in the filter box and on the panel's buttons", () => {
  /** A keydown as a key press sends it; the event comes back to read whether the panel took it. */
  function pressed(target: HTMLElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }
  const filterBox = (element: DatumFormBuilderElement): HTMLInputElement =>
    inspector(element).querySelector<HTMLInputElement>("[data-property-filter]")!;

  async function withUnappliedLabel(): Promise<DatumFormBuilderElement> {
    const element = await mount();
    await select(element, "email");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Emailx");
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(true);
    return element;
  }

  it("Enter in the filter box applies no unapplied change", async () => {
    const element = await withUnappliedLabel();
    const filter = filterBox(element);
    filter.focus();
    keystroke(filter, "place");
    pressed(filter, "Enter");
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(true);
    expect(configOf(element, "email").label).toBe("Email");
    expect(inspector(element).querySelector("[data-not-applied]")).not.toBeNull();
  });

  it("Escape in the filter box clears its text and leaves an unapplied change alone", async () => {
    const element = await withUnappliedLabel();
    const filter = filterBox(element);
    filter.focus();
    keystroke(filter, "place");
    // What it finds is Placeholder, not the Label the change is in.
    expect(inspector(element).querySelector('input[data-prop="label"]')).toBeNull();
    const clearing = pressed(filter, "Escape");
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(true);
    expect(element.builder!.controller.draftProperty("email", "label")).toBe("Emailx");
    expect(filterBox(element).value).toBe("");
    expect(box(element, "label").value).toBe("Emailx");
    // The panel took the key: on a phone, the sheet stays up.
    expect(clearing.defaultPrevented).toBe(true);
    // An empty filter box has nothing to clear: the key is left for whatever is behind the panel.
    const again = pressed(filterBox(element), "Escape");
    expect(again.defaultPrevented).toBe(false);
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(true);
  });

  it("Enter on a tab, the ⋯, a ? or Discard is left to press the button, and applies nothing", async () => {
    const element = await withUnappliedLabel();
    const buttons: Array<[string, string]> = [
      ["a tab", '[data-inspector-tab="style"]'],
      ["the ⋯", "[data-inspector-more]"],
      ["a ?", "[data-help-toggle]"],
      ["Discard", "[data-inspector-cancel]"]
    ];
    for (const [name, selector] of buttons) {
      const button = inspector(element).querySelector<HTMLButtonElement>(selector)!;
      expect(button, name).not.toBeNull();
      button.focus();
      const enter = pressed(button, "Enter");
      expect(element.builder!.controller.hasPendingChanges("email"), name).toBe(true);
      expect(configOf(element, "email").label, name).toBe("Email");
      // Not prevented: the browser's own Enter goes on to click the button.
      expect(enter.defaultPrevented, name).toBe(false);
    }
  });
});

describe("Escape asks before it discards an unapplied change", () => {
  // jsdom lays nothing out, and CodeMirror takes it for Safari: a key in the formula or JSON
  // editor reads a Range's rects and places the selection with execCommand. Both are stubbed
  // here, and put back after.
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
    for (const undo of restore.splice(0)) {
      undo();
    }
  });

  /** A keydown as a key press sends it; the event comes back to read whether the panel took it. */
  function pressed(target: HTMLElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }
  const askDialog = (element: DatumFormBuilderElement): HTMLDialogElement | null =>
    inspector(element).querySelector<HTMLDialogElement>("dialog[data-discard-prompt]");
  const keepButton = (element: DatumFormBuilderElement): HTMLButtonElement =>
    askDialog(element)!.querySelector<HTMLButtonElement>("[data-discard-keep]")!;
  const discardButton = (element: DatumFormBuilderElement): HTMLButtonElement =>
    askDialog(element)!.querySelector<HTMLButtonElement>("[data-discard-confirm]")!;
  const firstTab = (element: DatumFormBuilderElement): HTMLElement =>
    inspector(element).querySelector<HTMLElement>('[role="tab"]')!;
  /** What `find` finds, once it finds it. */
  async function found<T extends Element>(find: () => T | null | undefined): Promise<T> {
    await until(find);
    return find()!;
  }

  async function withUnappliedLabel(): Promise<DatumFormBuilderElement> {
    const element = await mount();
    await select(element, "email");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Emailx");
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(true);
    return element;
  }

  it("asks from a text box, a select, a tick, a button, Saves to and the bare panel, and keeps the draft", async () => {
    const element = await withUnappliedLabel();
    const controller = element.builder!.controller;
    const targets: Array<[string, () => HTMLElement | null]> = [
      ["a text box", () => box(element, "label")],
      ["a select", () => inspector(element).querySelector<HTMLElement>(".inspector-body select[data-prop]")],
      [
        "a tick",
        () => inspector(element).querySelector<HTMLElement>('.inspector-body input[type="checkbox"][data-prop]')
      ],
      ["a tab", () => inspector(element).querySelector<HTMLElement>('[data-inspector-tab="style"]')],
      ["the ⋯", () => inspector(element).querySelector<HTMLElement>("[data-inspector-more]")],
      ["a ?", () => inspector(element).querySelector<HTMLElement>("[data-help-toggle]")],
      ["Apply", () => apply(element)],
      ["Discard", () => inspector(element).querySelector<HTMLElement>("[data-inspector-cancel]")],
      ["Saves to", () => inspector(element).querySelector<HTMLElement>("[data-saved-as] textarea")],
      ["the bare panel", () => inspector(element).querySelector<HTMLElement>(".inspector-body")]
    ];
    for (const [name, find] of targets) {
      const target = find();
      expect(target, name).not.toBeNull();
      target!.focus();
      const escape = pressed(target!, "Escape");
      // Taken, so a browser cannot cancel the question it has just opened, and a phone's sheet stays up.
      expect(escape.defaultPrevented, name).toBe(true);
      expect(askDialog(element), name).not.toBeNull();
      expect(askDialog(element)!.textContent, name).toContain("Discard changes?");
      expect(askDialog(element)!.textContent, name).toContain("has changes that are not applied.");
      expect(controller.hasPendingChanges("email"), name).toBe(true);
      expect(controller.draftProperty("email", "label"), name).toBe("Emailx");
      keepButton(element).click();
      expect(askDialog(element), name).toBeNull();
    }
    expect(configOf(element, "email").label).toBe("Email");
  });

  it("asks nothing from the filter box, a section heading or a box of several lines, and keeps the draft", async () => {
    const element = await withUnappliedLabel();
    const controller = element.builder!.controller;
    const filter = inspector(element).querySelector<HTMLInputElement>("[data-property-filter]")!;
    filter.focus();
    pressed(filter, "Escape");
    const heading = inspector(element).querySelector<HTMLElement>(".inspector-body summary")!;
    expect(heading).not.toBeNull();
    heading.focus();
    pressed(heading, "Escape");
    expect(askDialog(element)).toBeNull();
    expect(controller.draftProperty("email", "label")).toBe("Emailx");

    // The Logic tab's formula box, as the plain textarea and once its editor has taken its place.
    inspector(element).querySelector<HTMLButtonElement>('[data-inspector-tab="rules"]')!.click();
    const textarea = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="visibleWhen"][data-rule-formula]')
    );
    pressed(textarea, "Escape");
    expect(askDialog(element)).toBeNull();
    const formula = await found(() =>
      inspector(element).querySelector<HTMLElement>(
        '[data-rule-formula-host="visibleWhen"] .formula-editor .cm-content'
      )
    );
    formula.focus();
    pressed(formula, "Escape");
    expect(askDialog(element)).toBeNull();
    expect(controller.draftProperty("email", "label")).toBe("Emailx");

    // The JSON view's editor.
    inspector(element).querySelector<HTMLButtonElement>('[data-inspector-tab="json"]')!.click();
    const json = await found(() => inspector(element).querySelector<HTMLElement>(".json-editor .cm-content"));
    json.focus();
    pressed(json, "Escape");
    expect(askDialog(element)).toBeNull();
    expect(controller.hasPendingChanges("email")).toBe(true);
    expect(controller.draftProperty("email", "label")).toBe("Emailx");
  });

  it("leaves Escape to a select whose list is open: it closes the list and asks nothing", async () => {
    const element = await withUnappliedLabel();
    const select = inspector(element).querySelector<HTMLSelectElement>(".inspector-body select[data-prop]")!;
    select.focus();
    // jsdom draws no list: the select says its list is open, as a browser's does while it shows one.
    const matches = select.matches.bind(select);
    select.matches = ((selectors: string): boolean =>
      selectors === ":open" || matches(selectors)) as typeof select.matches;
    const escape = pressed(select, "Escape");
    expect(askDialog(element)).toBeNull();
    expect(element.builder!.controller.draftProperty("email", "label")).toBe("Emailx");
    // Left to the browser, whose own Escape closes the list.
    expect(escape.defaultPrevented).toBe(false);
  });

  it("leaves alone an Escape something inside the panel already used", async () => {
    const element = await withUnappliedLabel();
    const label = box(element, "label");
    label.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    pressed(label, "Escape");
    expect(askDialog(element)).toBeNull();
    expect(element.builder!.controller.draftProperty("email", "label")).toBe("Emailx");
  });

  it("asks nothing when nothing is unapplied", async () => {
    const element = await mount();
    await select(element, "email");
    const label = box(element, "label");
    label.focus();
    const escape = pressed(label, "Escape");
    expect(askDialog(element)).toBeNull();
    // Left for whatever is behind the panel (on a phone, the sheet closes).
    expect(escape.defaultPrevented).toBe(false);
  });

  it("Keep editing, and Escape on the question, keep the draft and go back to the box and its caret, a problem or not", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "email");
    const pattern = box(element, "pattern");
    pattern.focus();
    // A pattern that is no regular expression: a problem that holds Apply back.
    keystroke(pattern, "(ab");
    box(element, "pattern").setSelectionRange(2, 2);
    expect(apply(element).disabled).toBe(true);
    pressed(box(element, "pattern"), "Escape");
    expect(askDialog(element)).not.toBeNull();
    keepButton(element).click();
    expect(askDialog(element)).toBeNull();
    expect(controller.draftProperty("email", "pattern")).toBe("(ab");
    expect(inspector(element).activeElement).toBe(box(element, "pattern"));
    expect(box(element, "pattern").selectionStart).toBe(2);

    // Escape on the question is Keep editing: taken, so it closes nothing behind the panel.
    box(element, "pattern").setSelectionRange(1, 1);
    pressed(box(element, "pattern"), "Escape");
    keepButton(element).focus();
    // Enter on its buttons is theirs to press.
    expect(pressed(keepButton(element), "Enter").defaultPrevented).toBe(false);
    expect(askDialog(element)).not.toBeNull();
    const again = pressed(keepButton(element), "Escape");
    expect(again.defaultPrevented).toBe(true);
    expect(askDialog(element)).toBeNull();
    expect(controller.draftProperty("email", "pattern")).toBe("(ab");
    expect(inspector(element).activeElement).toBe(box(element, "pattern"));
    expect(box(element, "pattern").selectionStart).toBe(1);

    // A browser's own close request on the question (its cancel event) is Keep editing too.
    pressed(box(element, "pattern"), "Escape");
    askDialog(element)!.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(askDialog(element)).toBeNull();
    expect(controller.draftProperty("email", "pattern")).toBe("(ab");
    expect(inspector(element).activeElement).toBe(box(element, "pattern"));
  });

  it("Discard on the question discards and goes back to the box", async () => {
    const element = await withUnappliedLabel();
    const controller = element.builder!.controller;
    box(element, "label").setSelectionRange(2, 2);
    pressed(box(element, "label"), "Escape");
    discardButton(element).click();
    expect(askDialog(element)).toBeNull();
    expect(controller.hasPendingChanges("email")).toBe(false);
    expect(configOf(element, "email").label).toBe("Email");
    expect(box(element, "label").value).toBe("Email");
    expect(inspector(element).querySelector("[data-not-applied]")).toBeNull();
    expect(inspector(element).activeElement).toBe(box(element, "label"));
    expect(box(element, "label").selectionStart).toBe(2);
  });

  it("Discard on the question goes to the first tab from a button, or from a control the discard took away", async () => {
    const element = await withUnappliedLabel();
    const controller = element.builder!.controller;
    const more = inspector(element).querySelector<HTMLElement>("[data-inspector-more]")!;
    more.focus();
    pressed(more, "Escape");
    discardButton(element).click();
    expect(controller.hasPendingChanges("email")).toBe(false);
    expect(inspector(element).activeElement).toBe(firstTab(element));

    // A rule the draft turned on: its controls go with the discard.
    await select(element, "fullName");
    inspector(element).querySelector<HTMLButtonElement>('[data-inspector-tab="rules"]')!.click();
    const formulaPill = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="visibleWhen"][data-rule-mode="formula"]')
    );
    formulaPill.click();
    const formulaBox = await found(() =>
      inspector(element).querySelector<HTMLTextAreaElement>('textarea[data-rule="visibleWhen"][data-rule-formula]')
    );
    formulaBox.focus();
    formulaBox.value = "subscribe";
    formulaBox.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(controller.hasPendingChanges("fullName")).toBe(true);
    const runs = await found(() =>
      inspector(element).querySelector<HTMLButtonElement>('[data-rule="visibleWhen"][data-rule-run]')
    );
    runs.focus();
    pressed(runs, "Escape");
    discardButton(element).click();
    expect(controller.hasPendingChanges("fullName")).toBe(false);
    expect(inspector(element).querySelector('[data-rule="visibleWhen"][data-rule-run]')).toBeNull();
    expect(inspector(element).activeElement).toBe(firstTab(element));
  });

  it("the footer's Discard discards without asking", async () => {
    const element = await withUnappliedLabel();
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-cancel]")!.click();
    expect(askDialog(element)).toBeNull();
    expect(element.builder!.controller.hasPendingChanges("email")).toBe(false);
  });

  it("the Form panel asks in the form's own words", async () => {
    const element = await mount();
    const controller = element.builder!.activeController;
    const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
    const title = await found(() => panel.shadowRoot?.querySelector<HTMLInputElement>('input[data-prop="title"]'));
    title.focus();
    keystroke(title, "Sample, retitled");
    expect(controller.hasPendingChanges(controller.rootId())).toBe(true);
    pressed(title, "Escape");
    const dialog = panel.shadowRoot!.querySelector<HTMLDialogElement>("dialog[data-discard-prompt]")!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("The form's settings have changes that are not applied.");
    dialog.querySelector<HTMLButtonElement>("[data-discard-confirm]")!.click();
    expect(controller.hasPendingChanges(controller.rootId())).toBe(false);
    expect(panel.shadowRoot!.activeElement).toBe(panel.shadowRoot!.querySelector('input[data-prop="title"]'));
  });
});

describe("the delete confirmation's references", () => {
  it("lists what reads the component, and Also remove references takes them in one undo step", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "subscribe");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-delete]")!.click();
    const dialog = inspector(element).querySelector<HTMLElement>("[data-delete-prompt]")!;
    const lines = [...dialog.querySelectorAll<HTMLElement>("[data-confirm-dependents] li")].map(
      (line) => line.textContent
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Email");
    expect(dialog.textContent).toContain("1 other place uses it");
    const also = dialog.querySelector<HTMLInputElement>("input[data-confirm-also-remove]")!;
    expect(also.checked).toBe(false);
    also.checked = true;
    dialog.querySelector<HTMLButtonElement>("[data-confirm-delete]")!.click();
    const content = (): ComponentNode[] => controller.snapshot().children!.content!;
    expect(content().some((node) => node.id === "subscribe")).toBe(false);
    expect(content().find((node) => node.id === "email")!.rules?.visibleWhen).toBeUndefined();
    controller.undo();
    expect(content().some((node) => node.id === "subscribe")).toBe(true);
    expect(content().find((node) => node.id === "email")!.rules).toEqual({ visibleWhen: "subscribe" });
  });

  it("leaves the references when the box stays unticked, and draws the plain dialog for a component nothing reads", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    await select(element, "age");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-delete]")!.click();
    expect(inspector(element).querySelector("[data-confirm-dependents]")).toBeNull();
    expect(inspector(element).querySelector("input[data-confirm-also-remove]")).toBeNull();
    inspector(element).querySelector<HTMLButtonElement>("[data-confirm-cancel]")!.click();
    await select(element, "subscribe");
    inspector(element).querySelector<HTMLButtonElement>("[data-inspector-delete]")!.click();
    inspector(element).querySelector<HTMLButtonElement>("[data-confirm-delete]")!.click();
    const content = controller.snapshot().children!.content!;
    expect(content.some((node) => node.id === "subscribe")).toBe(false);
    expect(content.find((node) => node.id === "email")!.rules).toEqual({ visibleWhen: "subscribe" });
  });

  it("does the same from the canvas's own confirmation", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.select("subscribe");
    await until(() => canvas(element).querySelector('[data-selection-action="delete"]'));
    canvas(element).querySelector<HTMLButtonElement>('[data-selection-action="delete"]')!.click();
    const dialog = canvas(element).querySelector<HTMLElement>("[data-delete-prompt]")!;
    expect(dialog.querySelectorAll("[data-confirm-dependents] li")).toHaveLength(1);
    dialog.querySelector<HTMLInputElement>("input[data-confirm-also-remove]")!.checked = true;
    dialog.querySelector<HTMLButtonElement>("[data-confirm-delete]")!.click();
    const content = (): ComponentNode[] => controller.snapshot().children!.content!;
    expect(content().some((node) => node.id === "subscribe")).toBe(false);
    expect(content().find((node) => node.id === "email")!.rules?.visibleWhen).toBeUndefined();
    controller.undo();
    expect(content().some((node) => node.id === "subscribe")).toBe(true);
    expect(content().find((node) => node.id === "email")!.rules).toEqual({ visibleWhen: "subscribe" });
  });
});

describe("Enter in Label", () => {
  it("applies and moves on to the next control, never the box's ?", async () => {
    const element = await mount();
    await select(element, "email");
    const label = box(element, "label");
    label.focus();
    keystroke(label, "Email address");
    press(label, "Enter");
    expect(configOf(element, "email").label).toBe("Email address");
    const active = inspector(element).activeElement as HTMLElement | null;
    expect(active).not.toBeNull();
    expect(active).not.toBe(box(element, "label"));
    expect(active!.classList.contains("property-help-toggle")).toBe(false);
    expect(active!.matches("input, select, textarea, button")).toBe(true);
    // The control right after Label in the panel, as drawn.
    const controls = [
      ...inspector(element).querySelectorAll<HTMLElement>(
        ".inspector-body input, .inspector-body select, .inspector-body textarea, .inspector-body button"
      )
    ].filter(
      (control) => !control.classList.contains("property-help-toggle") && !(control as HTMLButtonElement).disabled
    );
    expect(controls[controls.indexOf(box(element, "label")) + 1]).toBe(active);
  });
});
