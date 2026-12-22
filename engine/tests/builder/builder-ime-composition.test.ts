// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  DATUM_BUILDER_CHROME_PANEL_TAG,
  defineBuilderChromePanel,
  type DatumBuilderChromePanelElement
} from "../../form-engine/builder/chrome/builder-chrome-panel.js";
import {
  DATUM_BUILDER_CANVAS_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  defineBuilderPanels,
  type DatumBuilderCanvasElement,
  type DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { DatumFormRendererElement } from "../../form-engine/render/web-component/form-renderer-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";
import { languagesController } from "../fixtures/builder-languages.js";
import {
  DATUM_BUILDER_PALETTE_TAG,
  defineBuilderPalette,
  type DatumBuilderPaletteElement
} from "../../form-engine/builder/palette/command-palette.js";
import { createJourneyAddPopover } from "../../form-engine/builder/journey-designer/journey-designer-panels.js";
import { createAddPopover } from "../../form-engine/builder/pdf-designer/pdf-designer-panels.js";
import { mountFormulaTextarea } from "../../form-engine/builder/formula/formula-textarea.js";
import {
  DATUM_BUILDER_LANGUAGES_TAG,
  defineLanguagesSurface,
  type DatumBuilderLanguagesElement
} from "../../form-engine/builder/languages/languages-surface.js";

/*
 * Enter and Escape typed through an input method (Japanese, Chinese, Korean) pick a candidate
 * or cancel the composition: they are the input method's, never a box's Apply or Discard. A
 * composing key comes with `isComposing`, or (Safari's Enter that ends one) with keyCode 229.
 */

defineBuilderPanels();
defineBuilderChromePanel();
defineDatumBuilderElement();
defineBuilderPalette();
defineLanguagesSurface();

afterEach(() => {
  document.body.innerHTML = "";
});

const form = (): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
  }) as ComponentNode;

function type(box: HTMLInputElement, text: string): void {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** The composing keys: one marked `isComposing`, and Safari's, which carries keyCode 229 instead. */
const composing: Array<[string, (key: string) => KeyboardEvent]> = [
  [
    "isComposing",
    (key) => new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, composed: true, cancelable: true })
  ],
  [
    "keyCode 229",
    (key) =>
      new KeyboardEvent("keydown", {
        key,
        keyCode: 229,
        bubbles: true,
        composed: true,
        cancelable: true
      } as KeyboardEventInit)
  ]
];

const press = (key: string): KeyboardEvent =>
  new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });

function inspector(): { controller: BuilderController; root: ShadowRoot } {
  const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
  const panel = document.createElement(DATUM_BUILDER_PROPERTIES_TAG) as DatumBuilderPropertiesElement;
  panel.controller = controller;
  document.body.append(panel);
  controller.select("fullName");
  return { controller, root: panel.shadowRoot! };
}

const labelOf = (controller: BuilderController): unknown => controller.getProperty("fullName", "label");

describe("the inspector while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`leaves the draft pending on Enter (${how}), and applies it on the Enter after`, () => {
      const { controller, root } = inspector();
      const box = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
      type(box, "氏名");
      const event = compose("Enter");
      box.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(controller.hasPendingChanges("fullName")).toBe(true);
      expect(labelOf(controller)).toBe("Full name");
      root.querySelector<HTMLInputElement>('[data-prop="label"]')!.dispatchEvent(press("Enter"));
      expect(controller.hasPendingChanges("fullName")).toBe(false);
      expect(labelOf(controller)).toBe("氏名");
    });

    it(`keeps the draft on Escape (${how})`, () => {
      const { controller, root } = inspector();
      const box = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
      type(box, "氏名");
      box.dispatchEvent(compose("Escape"));
      expect(controller.hasPendingChanges("fullName")).toBe(true);
      expect(controller.draftProperty("fullName", "label")).toBe("氏名");
    });

    it(`adds no row from the options editor's add row on Enter, nor closes it on Escape (${how})`, async () => {
      const { root } = inspector();
      root.querySelector<HTMLElement>("[data-messages-edit]")!.click();
      // The dialogs are a lazy chunk: the first open waits for it.
      await vi.waitFor(() => expect(root.querySelector("dialog[data-options-dialog]")).not.toBeNull(), {
        timeout: 5000
      });
      const code = root.querySelector<HTMLInputElement>('[data-options-new="value"]')!;
      type(code, "custom.taken");
      const message = root.querySelector<HTMLInputElement>('[data-options-new="label"]')!;
      type(message, "使用済み");
      const rows = root.querySelectorAll("[data-options-row]").length;
      message.dispatchEvent(compose("Enter"));
      expect(root.querySelectorAll("[data-options-row]").length).toBe(rows);
      expect(root.querySelector<HTMLInputElement>('[data-options-new="label"]')?.value).toBe("使用済み");
      root.querySelector<HTMLInputElement>('[data-options-new="label"]')!.dispatchEvent(compose("Escape"));
      expect(root.querySelector("[data-options-apply]")).not.toBeNull();
    });
  }
});

describe("Header & footer while text is composed", () => {
  function chrome(): { controller: BuilderController; box: HTMLInputElement } {
    const controller = languagesController();
    const panel = document.createElement(DATUM_BUILDER_CHROME_PANEL_TAG) as DatumBuilderChromePanelElement;
    panel.controller = controller;
    document.body.append(panel);
    const box = panel.shadowRoot!.querySelector<HTMLInputElement>('input[type="text"][data-chrome-row]')!;
    return { controller, box };
  }

  for (const [how, compose] of composing) {
    it(`neither applies on Enter nor discards on Escape (${how})`, () => {
      const { controller, box } = chrome();
      type(box, "ようこそ");
      const root = controller.rootId();
      expect(controller.hasPendingChanges(root)).toBe(true);
      box.dispatchEvent(compose("Enter"));
      expect(controller.hasPendingChanges(root)).toBe(true);
      box.dispatchEvent(compose("Escape"));
      expect(controller.hasPendingChanges(root)).toBe(true);
    });
  }
});

describe("the document rename box while text is composed", () => {
  async function renaming(): Promise<{
    element: DatumBuilderElement;
    renamed: string[];
    box: () => HTMLInputElement | null;
  }> {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: form(), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    const renamed: string[] = [];
    let label = "Receipt";
    element.addMode({
      id: "docs",
      label: "Docs",
      controller: new BuilderController({ initialRoot: form() }),
      documents: {
        list: () => [{ id: "a", label }],
        selectedId: () => "a",
        select: () => undefined,
        rename: (_id: string, name: string) => {
          renamed.push(name);
          label = name;
        },
        subscribe: () => () => undefined
      }
    });
    element.setMode("docs");
    for (let i = 0; i < 50 && element.mode !== "docs"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const box = (): HTMLInputElement | null =>
      element.shadowRoot!.querySelector<HTMLInputElement>("[data-document-rename]");
    element.shadowRoot!.querySelector<HTMLElement>("[data-document-menu]")!.click();
    element.shadowRoot!.querySelector<HTMLElement>('[data-document-action="rename"]')!.click();
    return { element, renamed, box };
  }

  for (const [how, compose] of composing) {
    it(`neither commits on Enter nor cancels on Escape (${how})`, async () => {
      const { renamed, box } = await renaming();
      expect(box()).not.toBeNull();
      type(box()!, "領収書");
      box()!.dispatchEvent(compose("Enter"));
      expect(renamed).toEqual([]);
      expect(box()?.value).toBe("領収書");
      box()!.dispatchEvent(compose("Escape"));
      expect(box()?.value).toBe("領収書");
      box()!.dispatchEvent(press("Enter"));
      expect(renamed).toEqual(["領収書"]);
    });
  }
});

describe("the command palette while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`runs no command on Enter (${how}), and runs the top one on the Enter after`, () => {
      const palette = document.createElement(DATUM_BUILDER_PALETTE_TAG) as DatumBuilderPaletteElement;
      document.body.append(palette);
      const ran: string[] = [];
      palette.open({
        commands: [
          { id: "view:outline", label: "Show outline", group: "view", run: () => void ran.push("view:outline") }
        ],
        recent: []
      });
      const box = palette.shadowRoot!.querySelector<HTMLInputElement>("[data-palette-input]")!;
      box.dispatchEvent(compose("Enter"));
      expect(ran).toEqual([]);
      expect(palette.isOpen).toBe(true);
      box.dispatchEvent(press("Enter"));
      expect(ran).toEqual(["view:outline"]);
    });
  }
});

describe("the new journey's name box while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`neither starts a journey on Enter nor closes on Escape (${how})`, async () => {
      const host = document.createElement("div");
      document.body.append(host);
      const chosen: string[] = [];
      const pop = createJourneyAddPopover(host, {
        defaultName: () => "Journey",
        canCopy: () => false,
        questionCount: () => 0,
        onChoose: (choice, name) => void chosen.push(`${choice}:${name}`)
      });
      pop.open(undefined);
      const box = host.querySelector<HTMLInputElement>("[data-journey-add-name]")!;
      box.value = "旅程";
      box.dispatchEvent(compose("Enter"));
      box.dispatchEvent(compose("Escape"));
      await Promise.resolve();
      expect(chosen).toEqual([]);
      expect(pop.isOpen).toBe(true);
      box.dispatchEvent(press("Enter"));
      await Promise.resolve();
      expect(chosen).toEqual(["blank:旅程"]);
    });
  }
});

describe("the new PDF layout's name box while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`neither makes a layout on Enter nor closes on Escape (${how})`, () => {
      const host = document.createElement("div");
      document.body.append(host);
      const made: string[] = [];
      const pop = createAddPopover(host, {
        locale: () => "en",
        templates: async () => [],
        canPopulate: () => true,
        onCustom: (from, name) => void made.push(`${from}:${name}`),
        onTemplate: () => undefined
      });
      pop.open(undefined);
      host.querySelector<HTMLButtonElement>('[data-add-custom="blank"]')!.click();
      const box = host.querySelector<HTMLInputElement>("[data-add-name]")!;
      box.value = "書類";
      box.dispatchEvent(compose("Enter"));
      box.dispatchEvent(compose("Escape"));
      expect(made).toEqual([]);
      expect(pop.isOpen).toBe(true);
      host.querySelector<HTMLInputElement>("[data-add-name]")!.dispatchEvent(press("Enter"));
      expect(made).toEqual(["blank:書類"]);
    });
  }
});

describe("a single-line formula box while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`does not commit on Enter (${how})`, () => {
      const parent = document.createElement("div");
      document.body.append(parent);
      const commits: string[] = [];
      const editor = mountFormulaTextarea(parent, {
        text: "",
        label: "Formula",
        fields: [],
        functions: [],
        signatures: [],
        onChange: () => undefined,
        onCommit: (text) => void commits.push(text)
      });
      const box = parent.querySelector<HTMLTextAreaElement>("textarea")!;
      box.value = '"東京"';
      box.dispatchEvent(compose("Enter"));
      expect(commits).toEqual([]);
      box.dispatchEvent(press("Enter"));
      expect(commits).toEqual(['"東京"']);
      editor.destroy();
    });
  }
});

describe("a language's rename box while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`stays open on Escape (${how}), and closes on the Escape after`, () => {
      const surface = document.createElement(DATUM_BUILDER_LANGUAGES_TAG) as DatumBuilderLanguagesElement;
      surface.controller = languagesController();
      document.body.append(surface);
      const root = surface.shadowRoot!;
      root.querySelector<HTMLElement>('[data-languages-rename="fr"]')!.click();
      const box = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>("[data-languages-rename-code]");
      type(box()!, "fr-CA");
      box()!.dispatchEvent(compose("Escape"));
      expect(box()?.value).toBe("fr-CA");
      box()!.dispatchEvent(press("Escape"));
      expect(box()).toBeNull();
    });
  }
});

describe("the quick add's filter while text is composed", () => {
  for (const [how, compose] of composing) {
    it(`adds nothing on Enter and stays open on Escape (${how}), and adds the first match on the Enter after`, async () => {
      const controller = new BuilderController({
        initialRoot: form(),
        componentDefinitions: AGENT_BUILDER_DEFINITIONS
      });
      controller.select("fullName");
      const canvas = document.createElement(DATUM_BUILDER_CANVAS_TAG) as DatumBuilderCanvasElement;
      canvas.controller = controller;
      document.body.append(canvas);
      const renderer = canvas.shadowRoot!.querySelector("[data-preview]") as DatumFormRendererElement;
      await renderer.painted();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const card = (): HTMLElement | null => canvas.shadowRoot!.querySelector<HTMLElement>("[data-quick-add]");
      canvas.openAddAfter();
      for (let i = 0; i < 100 && card() === null; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const filter = card()!.querySelector<HTMLInputElement>("[data-quick-add-filter]")!;
      const count = (): number => controller.treeView().slots[0]?.children.length ?? 0;
      const before = count();
      type(filter, "text");
      filter.dispatchEvent(compose("Enter"));
      filter.dispatchEvent(compose("Escape"));
      expect(count()).toBe(before);
      expect(card()).not.toBeNull();
      filter.dispatchEvent(press("Enter"));
      expect(count()).toBe(before + 1);
    });
  }
});
