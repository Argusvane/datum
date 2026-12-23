import { afterEach, describe, expect, it } from "vitest";

import type { DatumFormBuilderElement } from "../src/builder.js";
import { sourceHash } from "@argusvane/datum-engine";

import { until } from "./helpers.js";
import { canvasPanelOf, formOf, keystroke, mountBuilder, press, propsOf, shellOf } from "./builder-ported-fixture.js";

/*
 * What the builder has up over the page goes with the workspace it is drawn in, and the keyboard's
 * place stays in the builder: across a repaint, a workspace change and a click that lands on
 * nothing that takes focus.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const EVENT = { bubbles: true, composed: true };
const LONG = "A description long enough that the box offers the larger editor for it. ".repeat(6);

const definition = () => ({
  ...formOf([
    {
      id: "pick",
      type: "select",
      configuration: {
        label: "Pick one",
        required: true,
        description: LONG,
        options: [
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" }
        ]
      }
    },
    { id: "name", type: "text", configuration: { label: "Name" } },
    { id: "note", type: "text", configuration: { label: "Note" }, rules: { visibleWhen: 'pick == "a"' } }
  ]),
  localization: {
    defaultLocale: "en",
    supportedLocales: [
      { code: "en", label: "English" },
      { code: "fr", label: "Français" }
    ]
  },
  translations: { fr: { components: { name: { label: { text: "Nom", source: sourceHash("Name") } } } } }
});

const formPanelOf = (element: DatumFormBuilderElement): ShadowRoot =>
  shellOf(element).querySelector("datum-builder-form-panel")!.shadowRoot!;
const outlineOf = (element: DatumFormBuilderElement): ShadowRoot =>
  shellOf(element).querySelector("datum-builder-outline")!.shadowRoot!;
const wrapOf = (element: DatumFormBuilderElement): HTMLElement => shellOf(element).querySelector("[data-shell=wrap]")!;
const paletteUp = (element: DatumFormBuilderElement): boolean =>
  shellOf(element).querySelector("datum-builder-palette")?.shadowRoot?.querySelector("dialog")?.open === true;

/** Every dialog open in the canvas, the inspector and the Form panel. */
const dialogsUp = (element: DatumFormBuilderElement): string[] =>
  [canvasPanelOf(element), propsOf(element), formPanelOf(element)].flatMap((root) =>
    [...root.querySelectorAll("dialog[open]")].map((dialog) => dialog.getAttributeNames().join(" "))
  );

async function mount(): Promise<DatumFormBuilderElement> {
  const element = await mountBuilder(definition() as never);
  element.builder!.controller.select("pick");
  await until(() => propsOf(element).querySelector("[data-options-edit]"));
  return element;
}

const click = (root: ShadowRoot, selector: string): void => root.querySelector<HTMLElement>(selector)!.click();

function ctrlK(target: HTMLElement): void {
  press(target, "k", { ctrlKey: true });
}

/** A frame and the task after it: when the builder looks at where focus landed. */
const settled = async (): Promise<void> => {
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
};

const MODALS: ReadonlyArray<[string, (element: DatumFormBuilderElement) => void]> = [
  ["the options editor", (element) => click(propsOf(element), "[data-options-edit]")],
  ["the messages editor", (element) => click(propsOf(element), "[data-messages-edit]")],
  ["the larger text editor", (element) => click(propsOf(element), '[data-open-larger="description"]')],
  ["the inspector's delete question", (element) => click(propsOf(element), "[data-inspector-delete]")],
  ["the canvas's delete question", (element) => click(canvasPanelOf(element), '[data-selection-action="delete"]')],
  ["Move to…", (element) => click(canvasPanelOf(element), '[data-selection-action="move"]')],
  [
    "the Form panel's messages editor",
    (element) => {
      element.builder!.panel = "form";
      click(formPanelOf(element), "[data-messages-edit]");
    }
  ]
];

describe("a dialog up as the workspace changes", () => {
  for (const width of [1440, 1100, 390]) {
    it(`closes with the canvas and the inspector at ${width}px, and does not come back with them`, async () => {
      const element = await mount();
      wrapOf(element).getBoundingClientRect = () =>
        ({ width, height: 900, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 900, toJSON: () => ({}) }) as DOMRect;
      window.dispatchEvent(new Event("resize"));
      for (const [name, open] of MODALS) {
        // A phone comes back to Form with no sheet up: Edit opens the inspector's.
        canvasPanelOf(element).host.dispatchEvent(new CustomEvent("canvas-edit-selection", EVENT));
        open(element);
        await until(() => dialogsUp(element).length > 0).catch(() => {
          throw new Error(`${name} did not open`);
        });
        element.builder!.setWorkspace("data");
        expect(dialogsUp(element), name).toEqual([]);
        element.builder!.setWorkspace("form");
        expect(dialogsUp(element), `${name}, back in Form`).toEqual([]);
        element.builder!.controller.select("pick");
      }
    });
  }

  it("closes the prompt of a panel the page takes away with its workspace", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    controller.setDraftProperty("pick", "label", "Changed");
    controller.requestSelect("name");
    expect(propsOf(element).querySelector("dialog[data-unsaved-prompt]")).not.toBeNull();
    element.hiddenWorkspaces = ["form"];
    await until(() => element.builder!.workspace !== "form");
    expect(dialogsUp(element)).toEqual([]);
  });

  it("closes a dialog of the Form panel when code opens another panel in its place", async () => {
    const element = await mount();
    element.builder!.panel = "form";
    click(formPanelOf(element), "[data-messages-edit]");
    await until(() => formPanelOf(element).querySelector("dialog[open]"));
    element.builder!.panel = "outline";
    expect(dialogsUp(element)).toEqual([]);
  });

  it("does not open the command palette over a dialog, and keeps the rows typed in it", async () => {
    const element = await mount();
    click(propsOf(element), "[data-options-edit]");
    await until(() => propsOf(element).querySelector("[data-options-dialog]"));
    const box = propsOf(element).querySelector<HTMLInputElement>('[data-options-new="value"]')!;
    keystroke(box, "c");
    ctrlK(box);
    await element.builder!.openPalette();
    expect(paletteUp(element)).toBe(false);
    expect(propsOf(element).querySelector<HTMLInputElement>('[data-options-new="value"]')!.value).toBe("c");
    click(propsOf(element), "[data-options-cancel]");
    await element.builder!.openPalette();
    expect(paletteUp(element)).toBe(true);
  });
});

describe("the inspector's head", () => {
  it("names the component in the language the form is shown in", async () => {
    const element = await mount();
    element.builder!.controller.select("name");
    const title = (): string => propsOf(element).querySelector("[data-inspector-title] strong")!.textContent!;
    expect(title()).toBe("Name");
    element.builder!.controller.setOptions({ locale: "fr" });
    expect(title()).toBe("Nom");
    element.builder!.controller.setOptions({ locale: "en" });
    expect(title()).toBe("Name");
  });
});

describe("focus across a repaint", () => {
  it("stays on the outline's row, so Undo is heard again and again", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    element.builder!.panel = "outline";
    controller.moveBy("pick", 1);
    controller.moveBy("pick", 1);
    const order = (): string[] => controller.snapshot().children!.content!.map((node) => node.id);
    const moved = order();
    expect(moved).not.toEqual(["pick", "name", "note"]);
    const row = outlineOf(element).querySelector<HTMLElement>('[data-tree-select="name"]')!;
    row.focus();
    press(row, "z", { ctrlKey: true });
    const focused = outlineOf(element).activeElement as HTMLElement | null;
    expect(focused?.dataset.treeSelect).toBe("name");
    press(focused!, "z", { ctrlKey: true });
    expect(order()).toEqual(["pick", "name", "note"]);
    (outlineOf(element).activeElement as HTMLElement).click();
    expect((outlineOf(element).activeElement as HTMLElement | null)?.dataset.treeSelect).toBe("name");
  });

  it("goes to the outline's selected row when the Undo took the focused one away", async () => {
    const element = await mount();
    const controller = element.builder!.controller;
    element.builder!.panel = "outline";
    controller.requestAddAfter("text", "name");
    const added = controller.selectedComponentId()!;
    const row = outlineOf(element).querySelector<HTMLElement>(`[data-tree-select="${added}"]`)!;
    row.focus();
    press(row, "z", { ctrlKey: true });
    expect(outlineOf(element).querySelector(`[data-tree-select="${added}"]`)).toBeNull();
    expect((outlineOf(element).activeElement as HTMLElement | null)?.dataset.treeSelect).toBeDefined();
  });

  it("is not taken by the outline from elsewhere", async () => {
    const element = await mount();
    element.builder!.panel = "outline";
    const box = propsOf(element).querySelector<HTMLElement>('[data-prop="label"]')!;
    box.focus();
    element.builder!.controller.select("name");
    expect(outlineOf(element).activeElement).toBeNull();
  });

  it("stays on the inspector's tab that was pressed, and on the ⋯ whose menu opened the JSON view", async () => {
    const element = await mount();
    for (const tab of ["style", "rules", "properties"]) {
      const button = propsOf(element).querySelector<HTMLElement>(`.inspector-tablist [data-inspector-tab="${tab}"]`)!;
      button.focus();
      button.click();
      expect((propsOf(element).activeElement as HTMLElement | null)?.dataset.inspectorTab, tab).toBe(tab);
    }
    click(propsOf(element), "[data-inspector-more]");
    const json = propsOf(element).querySelector<HTMLElement>('[role="menuitem"][data-inspector-tab="json"]')!;
    json.focus();
    json.click();
    expect((propsOf(element).activeElement as HTMLElement | null)?.dataset.inspectorMore).toBe("");
  });

  it("goes back to Delete when its question is dismissed, by Escape or by Cancel", async () => {
    const element = await mount();
    for (const dismiss of [
      () => press(propsOf(element).activeElement as HTMLElement, "Escape"),
      () => click(propsOf(element), "[data-confirm-cancel]")
    ]) {
      const button = propsOf(element).querySelector<HTMLElement>("[data-inspector-delete]")!;
      button.focus();
      button.click();
      expect(propsOf(element).activeElement?.closest("dialog")).not.toBeNull();
      dismiss();
      expect(propsOf(element).querySelector("dialog")).toBeNull();
      expect((propsOf(element).activeElement as HTMLElement | null)?.dataset.inspectorDelete).toBe("");
    }
  });
});

describe("the inspector's tabs", () => {
  it("are one Tab stop, walked by the arrows, Home and End, and opened by a press", async () => {
    const element = await mount();
    const tabs = (): HTMLElement[] => [
      ...propsOf(element).querySelectorAll<HTMLElement>(".inspector-tablist [role=tab]")
    ];
    const stops = (): string[] =>
      tabs()
        .filter((tab) => tab.tabIndex === 0)
        .map((tab) => tab.dataset.inspectorTab!);
    const at = (): string | undefined => (propsOf(element).activeElement as HTMLElement | null)?.dataset.inspectorTab;
    const key = (name: string): void => press(propsOf(element).activeElement as HTMLElement, name);
    expect(tabs().map((tab) => tab.dataset.inspectorTab)).toEqual(["properties", "style", "rules"]);
    expect(stops()).toEqual(["properties"]);
    tabs()[0]!.focus();
    const walk: Array<[string, string]> = [
      ["ArrowRight", "style"],
      ["ArrowRight", "rules"],
      ["ArrowRight", "properties"],
      ["ArrowLeft", "rules"],
      ["Home", "properties"],
      ["End", "rules"]
    ];
    for (const [name, to] of walk) {
      key(name);
      expect(at(), name).toBe(to);
      expect(stops(), name).toEqual([to]);
    }
    // Moving opens nothing; a press does, and the open tab is the stop.
    expect(tabs()[0]!.getAttribute("aria-selected")).toBe("true");
    (propsOf(element).activeElement as HTMLElement).click();
    expect(tabs()[2]!.getAttribute("aria-selected")).toBe("true");
    expect(stops()).toEqual(["rules"]);
    expect(at()).toBe("rules");
  });

  it("read right to left, are walked in that direction", async () => {
    const element = await mount();
    (shellOf(element).querySelector("datum-builder-properties") as HTMLElement).style.direction = "rtl";
    const first = propsOf(element).querySelector<HTMLElement>(".inspector-tablist [role=tab]")!;
    first.focus();
    press(first, "ArrowLeft");
    expect((propsOf(element).activeElement as HTMLElement).dataset.inspectorTab).toBe("style");
  });

  it("keep one Tab stop while the JSON view is open", async () => {
    const element = await mount();
    click(propsOf(element), '[role="menuitem"][data-inspector-tab="json"]');
    const stops = [...propsOf(element).querySelectorAll<HTMLElement>(".inspector-tablist [role=tab]")].filter(
      (tab) => tab.tabIndex === 0
    );
    expect(stops.map((tab) => tab.dataset.inspectorTab)).toEqual(["properties"]);
  });
});

describe("Enter on the canvas and Add logic", () => {
  it("go to the first setting, not to its help", async () => {
    const element = await mount();
    const page = canvasPanelOf(element).querySelector<HTMLElement>(".canvas-page")!;
    page.focus();
    press(page, "Enter");
    const focused = propsOf(element).activeElement as HTMLElement;
    expect(focused.id).toBe("prop-id");
    click(canvasPanelOf(element), '[data-selection-action="logic"]');
    // No rule is set, so every section is folded: the first one's heading, which Enter opens.
    const first = propsOf(element).activeElement as HTMLElement;
    expect(first.localName).toBe("summary");
    expect(first.closest<HTMLElement>("[data-rule-section]")?.dataset.ruleSection).toBe("visibleWhen");
    // A rule that is set is drawn open: its first control.
    element.builder!.controller.select("note");
    click(canvasPanelOf(element), '[data-selection-action="logic"]');
    const control = propsOf(element).activeElement as HTMLElement;
    expect(control.localName).not.toBe("summary");
    expect(control.closest<HTMLElement>("[data-rule-section]")?.dataset.ruleSection).toBe("visibleWhen");
  });
});

describe("focus that falls to the page", () => {
  const drop = (): void => (document.activeElement as HTMLElement | null)?.blur();

  it("rests in the builder after a click, so Ctrl+K is heard, and leaves no Tab stop behind", async () => {
    const element = await mount();
    drop();
    const wrap = wrapOf(element);
    expect(wrap.hasAttribute("tabindex")).toBe(false);
    shellOf(element).querySelector<HTMLElement>('[data-panel="outline"]')!.click();
    // Not before the click has run its course: a menu may be closing on it.
    expect(document.activeElement).toBe(document.body);
    await settled();
    expect(shellOf(element).activeElement).toBe(wrap);
    ctrlK(wrap);
    await until(() => paletteUp(element));
    await until(() => !wrap.hasAttribute("tabindex") && !wrap.hasAttribute("data-focus-resting"));
  });

  it("goes on by Tab from what was clicked", async () => {
    const element = await mount();
    drop();
    const help = propsOf(element).querySelector<HTMLElement>("[data-help-toggle]")!;
    help.click();
    await settled();
    expect(shellOf(element).activeElement).toBe(wrapOf(element));
    press(wrapOf(element), "Tab");
    expect(propsOf(element).activeElement).toBe(help);
  });

  it("leaves text just selected as it is", async () => {
    const element = await mount();
    drop();
    const title = propsOf(element).querySelector("[data-inspector-title]")!;
    const text = document.createElement("p");
    text.textContent = "Selected by a drag";
    document.body.append(text);
    getSelection()!.selectAllChildren(text);
    title.dispatchEvent(new MouseEvent("click", EVENT));
    await settled();
    expect(shellOf(element).activeElement).toBeNull();
    getSelection()!.removeAllRanges();
  });

  it("never takes focus from a control: the builder's, or the page's", async () => {
    const element = await mount();
    const outside = document.createElement("input");
    document.body.append(outside);
    const help = propsOf(element).querySelector<HTMLElement>("[data-help-toggle]")!;
    outside.focus();
    help.click();
    await settled();
    expect(document.activeElement).toBe(outside);
    help.focus();
    help.click();
    await settled();
    expect(propsOf(element).activeElement).toBe(help);
  });

  it("goes to the workspace's tab when a palette command took its opener off the page", async () => {
    const element = await mount();
    const box = propsOf(element).querySelector<HTMLElement>('[data-prop="label"]')!;
    box.focus();
    ctrlK(box);
    await until(() => paletteUp(element));
    const palette = shellOf(element).querySelector("datum-builder-palette")!.shadowRoot!;
    const input = palette.querySelector<HTMLInputElement>("[data-palette-input]")!;
    keystroke(input, "logic work");
    press(input, "Enter");
    expect(element.builder!.workspace).toBe("logic");
    // As a browser does with a control that is no longer drawn.
    drop();
    await settled();
    expect((shellOf(element).activeElement as HTMLElement | null)?.dataset.workspaceTab).toBe("logic");
  });
});
