import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import { sourceHash, type FormDefinition } from "@argusvane/datum-engine";
import type { DatumFormBuilderElement } from "../src/builder.js";

import { sampleDefinition, until } from "./helpers.js";

/**
 * Long texts in the Languages workspace: a row whose text is written in sentences (a
 * description), is HTML (a block's content, a header part), holds a line break, or whose default
 * wording is over 40 characters draws each of its language cells as a box that grows with the
 * text; every other row keeps a one-line box. The keys are the workspace's as before: Enter never
 * types a line break and, in the one-language view, moves on to the next text that needs the
 * author. A pasted line break becomes a space in wrapping text and is kept in HTML. Typing waits
 * in the pending bar as in a one-line box.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const DESCRIPTION = "components/fullName/description";
const CONTENT = "components/intro/content";
const BANNER = "chrome/banner/html";
const LABEL = "components/country/label";
const BROKEN = "components/subscribe/label";

function definition(): FormDefinition {
  const base = sampleDefinition();
  base.localization = {
    defaultLocale: "en",
    supportedLocales: [
      { code: "en", label: "English" },
      { code: "fr-CA", label: "Français (Canada)" },
      { code: "es", label: "Español" }
    ]
  };
  const root = base.root.configuration as Record<string, unknown>;
  root.chrome = { header: [{ id: "banner", type: "html", html: "<p>Welcome</p>" }] };
  const content = base.root.children!.content!;
  (content.find((node) => node.id === "fullName")!.configuration as Record<string, unknown>).description =
    "As on your passport.";
  content.splice(1, 0, { id: "intro", type: "html", configuration: { tag: "div", content: "<p>Hello</p>" } });
  // A label whose French holds a line break, stored by hand.
  base.translations = {
    "fr-CA": {
      components: {
        fullName: { label: { text: "Nom complet", source: sourceHash("Full name") } },
        subscribe: { label: { text: "S'abonner\nà l'infolettre", source: sourceHash("Subscribe") } }
      }
    }
  };
  return base;
}

async function mount(setup?: (element: DatumFormBuilderElement) => void): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  element.definition = definition();
  setup?.(element);
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  return element;
}

const surfaceOf = (element: DatumFormBuilderElement): ShadowRoot | null =>
  element.builder!.shadowRoot!.querySelector("datum-builder-languages")?.shadowRoot ?? null;

async function languages(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  element.builder!.setWorkspace("languages");
  await until(() => surfaceOf(element)?.querySelector("[data-languages-row]"));
  return surfaceOf(element)!;
}

type Box = HTMLInputElement | HTMLTextAreaElement;

const cell = (root: ShadowRoot, key: string, locale = "fr-CA"): Box =>
  root.querySelector<Box>(`[data-languages-cell="${key}"][data-languages-locale="${locale}"]`)!;

const boxesOf = (root: ShadowRoot, key: string): Box[] => [
  ...root.querySelectorAll<Box>(`[data-languages-cell="${key}"]`)
];

/** One keystroke's worth of text, as the browser reports it. */
function keystroke(box: Box, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

function pressed(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** The line break a phone's keyboard asks for, which often comes with no keydown to read. */
function lineBreakAsked(target: HTMLElement, inputType = "insertLineBreak"): InputEvent {
  const event = new InputEvent("beforeinput", { inputType, bubbles: true, composed: true, cancelable: true });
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

const pendingCount = (root: ShadowRoot): string | null =>
  root.querySelector("[data-languages-pending]")!.hasAttribute("hidden")
    ? null
    : root.querySelector("[data-languages-pending-count]")!.textContent;

describe("long texts in the Languages workspace", () => {
  it("draws a description, an HTML block's content and a header's HTML as growing boxes in every language", async () => {
    const root = await languages(await mount());
    for (const [key, kind] of [
      [DESCRIPTION, "wrap"],
      [CONTENT, "source"],
      [BANNER, "source"]
    ] as const) {
      const boxes = boxesOf(root, key);
      expect(boxes.map((box) => box.dataset.languagesLocale)).toEqual(["fr-CA", "es"]);
      for (const box of boxes) {
        expect(box.tagName).toBe("TEXTAREA");
        expect(box.dataset.textKind).toBe(kind);
        expect(box.closest("[data-grow-text]")).not.toBeNull();
      }
    }
    // HTML is set in the monospace face.
    expect(cell(root, CONTENT).closest(".grow-box")!.classList.contains("grow-box--source")).toBe(true);
    expect(cell(root, DESCRIPTION).closest(".grow-box")!.classList.contains("grow-box--source")).toBe(false);
  });

  it("keeps a label a one-line box, with everything the box carried", async () => {
    const root = await languages(await mount());
    for (const box of boxesOf(root, LABEL)) {
      expect(box.tagName).toBe("INPUT");
      expect((box as HTMLInputElement).type).toBe("text");
    }
    const description = cell(root, DESCRIPTION);
    expect(description.getAttribute("lang")).toBe("fr-CA");
    expect(description.getAttribute("dir")).toBe("ltr");
    expect(description.getAttribute("placeholder")).toBe("As on your passport.");
    expect(description.getAttribute("aria-label")).toMatch(/Description/);
    expect(description.getAttribute("aria-label")).toMatch(/Français/);
    // Missing, so its cell is marked for the dashed border.
    expect(description.closest("td")!.dataset.status).toBe("missing");
  });

  it("draws the engine's own words over 40 characters as growing boxes, and shorter ones on one line", async () => {
    const root = await languages(await mount());
    const engineRows = [...root.querySelectorAll<HTMLElement>('[data-languages-row^="texts/"]')];
    const englishOf = (row: HTMLElement): string => row.querySelector("td.default")!.textContent!.trim();
    const long = engineRows.find((row) => englishOf(row).length > 40)!;
    const short = engineRows.find((row) => englishOf(row).length <= 40 && !englishOf(row).includes("\n"))!;
    expect(long).toBeDefined();
    expect([...long.querySelectorAll("[data-languages-cell]")].map((box) => box.tagName)).toEqual([
      "TEXTAREA",
      "TEXTAREA"
    ]);
    expect([...short.querySelectorAll("[data-languages-cell]")].map((box) => box.tagName)).toEqual(["INPUT", "INPUT"]);
  });

  it("draws a row whose stored translation holds a line break as growing boxes, and keeps the break", async () => {
    const element = await mount();
    const root = await languages(element);
    const box = cell(root, BROKEN);
    expect(box.tagName).toBe("TEXTAREA");
    expect(box.value).toBe("S'abonner\nà l'infolettre");
    expect(box.closest<HTMLElement>("[data-grow-text]")!.dataset.growText).toBe("S'abonner\nà l'infolettre");
    expect(cell(root, BROKEN, "es").tagName).toBe("TEXTAREA");
    // Another cell typed and applied leaves the stored break as it was.
    keystroke(cell(root, LABEL), "Pays");
    root.querySelector<HTMLButtonElement>("[data-languages-apply]")!.click();
    expect(element.definition.translations!["fr-CA"]!.components!.subscribe!.label).toMatchObject({
      text: "S'abonner\nà l'infolettre"
    });
    expect(cell(root, BROKEN).value).toBe("S'abonner\nà l'infolettre");
  });

  it("holds typing in a growing box in the pending bar, tints the cell and follows the text with the box's copy", async () => {
    const element = await mount();
    const root = await languages(element);
    const before = JSON.stringify(element.definition.translations);
    const box = cell(root, DESCRIPTION);
    keystroke(box, "Comme sur votre passeport.");
    expect(pendingCount(root)).toBe("1 change");
    expect(box.closest("td")!.classList.contains("changed")).toBe(true);
    expect(box.closest("td")!.dataset.status).toBe("present");
    expect(box.closest<HTMLElement>("[data-grow-text]")!.dataset.growText).toBe("Comme sur votre passeport.");
    expect(JSON.stringify(element.definition.translations)).toBe(before);
    root.querySelector<HTMLButtonElement>("[data-languages-apply]")!.click();
    expect(element.definition.translations!["fr-CA"]!.components!.fullName!.description).toEqual({
      text: "Comme sur votre passeport.",
      source: sourceHash("As on your passport.")
    });
  });

  it("does not change a row's kind while it is typed in", async () => {
    const root = await languages(await mount());
    const label = cell(root, LABEL);
    keystroke(label, "Un pays dont le nom est bien plus long que quarante caractères");
    expect(cell(root, LABEL)).toBe(label);
    expect(label.tagName).toBe("INPUT");
  });

  it("moves Enter on from a growing box to the next text that needs the author, typing no line break", async () => {
    const root = await languages(await mount());
    root.querySelector<HTMLElement>('[data-languages-view="one"]')!.click();
    const box = cell(root, DESCRIPTION);
    keystroke(box, "Comme sur votre passeport.");
    const order = [...root.querySelectorAll<Box>("[data-languages-cell]")];
    const next = order.slice(order.indexOf(box) + 1).find((candidate) => {
      const status = candidate.closest("td")!.dataset.status;
      return !candidate.readOnly && (status === "missing" || status === "stale");
    })!;
    const enter = pressed(box, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(next);
    expect(box.value).toBe("Comme sur votre passeport.");
    // Shift+Enter is Enter too: no line break.
    const description = cell(root, DESCRIPTION);
    description.focus();
    expect(pressed(description, "Enter", { shiftKey: true }).defaultPrevented).toBe(true);
  });

  it("refuses a line break a phone's keyboard asks for, and moves on as Enter does", async () => {
    const root = await languages(await mount());
    const grid = cell(root, CONTENT);
    grid.focus();
    // The all-languages grid: refused, and focus stays.
    expect(lineBreakAsked(grid).defaultPrevented).toBe(true);
    expect(lineBreakAsked(grid, "insertParagraph").defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(grid);
    root.querySelector<HTMLElement>('[data-languages-view="one"]')!.click();
    const box = cell(root, DESCRIPTION);
    box.focus();
    expect(lineBreakAsked(box).defaultPrevented).toBe(true);
    expect(root.activeElement).not.toBe(box);
    expect((root.activeElement as HTMLElement).closest("td")!.dataset.status).toMatch(/missing|stale/);
  });

  it("refuses a phone's line break that ends a composed word, without moving on", async () => {
    const root = await languages(await mount());
    root.querySelector<HTMLElement>('[data-languages-view="one"]')!.click();
    const box = cell(root, DESCRIPTION);
    box.focus();
    const event = new InputEvent("beforeinput", {
      inputType: "insertLineBreak",
      isComposing: true,
      bubbles: true,
      composed: true,
      cancelable: true
    });
    box.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(box);
  });

  it("names what Enter does on a phone's keyboard: next in the one-language view, done in the grid", async () => {
    const root = await languages(await mount());
    // HTML too: Enter is the workspace's here, never a new line.
    for (const key of [DESCRIPTION, CONTENT]) {
      expect(cell(root, key).getAttribute("enterkeyhint")).toBe("done");
    }
    root.querySelector<HTMLElement>('[data-languages-view="one"]')!.click();
    for (const key of [DESCRIPTION, CONTENT]) {
      expect(cell(root, key).getAttribute("enterkeyhint")).toBe("next");
    }
  });

  it("names a language in place around growing boxes typed in: each box, its text and the focus stay", async () => {
    const root = await languages(await mount());
    // One box typed into from empty, one emptied of its stored text.
    const description = cell(root, DESCRIPTION);
    keystroke(description, "Comme sur votre passeport.");
    const broken = cell(root, BROKEN);
    keystroke(broken, "");
    // The language's name changed, then a click back into the description: the change arrives
    // while focus moves there.
    const name = root.querySelector<HTMLInputElement>('[data-languages-label="fr-CA"]')!;
    name.focus();
    name.value = "Français canadien";
    description.focus();
    name.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    expect(root.querySelector('thead th[lang="fr-CA"]')!.textContent).toContain("Français canadien");
    expect(cell(root, DESCRIPTION)).toBe(description);
    expect(cell(root, BROKEN)).toBe(broken);
    expect(root.activeElement).toBe(description);
    expect(description.value).toBe("Comme sur votre passeport.");
    expect(broken.value).toBe("");
    // What each box was painted with follows, as a one-line box's value attribute does.
    expect(description.defaultValue).toBe("Comme sur votre passeport.");
    expect(broken.defaultValue).toBe("");
    // Every French cell, to the last one, is named for the language's new name.
    const french = [...root.querySelectorAll<Box>('[data-languages-cell][data-languages-locale="fr-CA"]')];
    expect(french.at(-1)!.getAttribute("aria-label")).toContain("Français canadien");
    expect(pendingCount(root)).toBe("2 changes");
  });

  it("turns a pasted line break into a space in wrapping text and keeps it in HTML", async () => {
    const root = await languages(await mount());
    const box = cell(root, DESCRIPTION);
    box.focus();
    box.setSelectionRange(0, 0);
    expect(pasted(box, "Comme sur\nvotre\r\n\npasseport.").defaultPrevented).toBe(true);
    expect(box.value).toBe("Comme sur votre passeport.");
    expect(pendingCount(root)).toBe("1 change");

    const html = cell(root, CONTENT);
    html.focus();
    expect(pasted(html, "<p>\nBonjour\n</p>").defaultPrevented).toBe(false);
  });

  it("keeps a growing box's caret through a repaint of the table", async () => {
    const element = await mount();
    const root = await languages(element);
    const box = cell(root, DESCRIPTION) as HTMLTextAreaElement;
    keystroke(box, "Comme sur votre passeport.");
    box.setSelectionRange(5, 9);
    // A write from elsewhere repaints the page.
    element.controller!.setProperty("country", "label", "Country of residence");
    await until(() => cell(root, DESCRIPTION) !== box);
    const after = cell(root, DESCRIPTION) as HTMLTextAreaElement;
    expect(root.activeElement).toBe(after);
    expect(after.value).toBe("Comme sur votre passeport.");
    expect([after.selectionStart, after.selectionEnd]).toEqual([5, 9]);
  });

  it("puts focus back in the growing box typed into last after Apply and after Discard", async () => {
    for (const button of ["apply", "discard"] as const) {
      const root = await languages(await mount());
      keystroke(cell(root, DESCRIPTION), "Comme sur votre passeport.");
      const pressedButton = root.querySelector<HTMLButtonElement>(`[data-languages-${button}]`)!;
      pressedButton.focus();
      pressedButton.click();
      expect(root.activeElement).toBe(cell(root, DESCRIPTION));
      expect(cell(root, DESCRIPTION).value).toBe(button === "apply" ? "Comme sur votre passeport." : "");
      document.body.innerHTML = "";
    }
  });

  it("draws a growing box the page's catalog words as read-only", async () => {
    const element = await mount((el) => {
      el.translations = {
        "fr-CA": { components: { fullName: { description: "Comme sur le passeport (catalogue)" } } }
      };
    });
    const root = await languages(element);
    const box = cell(root, DESCRIPTION);
    expect(box.tagName).toBe("TEXTAREA");
    expect(box.readOnly).toBe(true);
    expect(box.getAttribute("aria-readonly")).toBe("true");
    expect(box.value).toBe("Comme sur le passeport (catalogue)");
    // A paste of several lines is left to the browser, which writes nothing into a read-only box.
    box.focus();
    box.setSelectionRange(0, 0);
    expect(pasted(box, "Collé\nsur deux lignes").defaultPrevented).toBe(false);
    expect(box.value).toBe("Comme sur le passeport (catalogue)");
    expect(pendingCount(root)).toBeNull();
    keystroke(box, "Typed anyway");
    expect(pendingCount(root)).toBeNull();
  });
});
