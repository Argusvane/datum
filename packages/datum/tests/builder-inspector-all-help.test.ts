import { afterEach, describe, expect, it } from "vitest";

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import {
  createPdfTemplateResolver,
  type ComponentNode,
  type FormDefinition,
  type PdfRenderProvider,
  type PdfTemplateLayout
} from "@argusvane/datum-engine";

import { modesReady, pdfAlone, sampleDefinition, until } from "./helpers.js";

/**
 * "Show all help", in the ⋯ menu beside the component's name: chosen, every row with a "?" has its
 * help open, on every tab, and stays so from one tab and one component to the next. One line at the
 * top of the body says so, with Hide. A "?" pressed while it is on closes or reopens its own row
 * alone. Hide and unticking the item do the same: everything closed, what was opened one at a time
 * included, and focus on the ⋯. The Form panel has its own. The menu is drawn while it has an item,
 * whatever the host's features, and its keys walk items of both kinds.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const shell = (element: DatumFormBuilderElement): ShadowRoot => element.builder!.shadowRoot!;
const inspector = (element: DatumFormBuilderElement): ShadowRoot =>
  shell(element).querySelector("datum-builder-properties")!.shadowRoot!;

/** The sample form with a data section (too few settings for a filter) and a Panel (Looks on its Style tab). */
function definition(): FormDefinition {
  const base = sampleDefinition();
  base.root.children!.content!.push({
    id: "box",
    type: "panel",
    configuration: { label: "Box" },
    children: { content: [] }
  } as ComponentNode);
  return base;
}

async function mount(
  attributes: Record<string, string> = {},
  form: FormDefinition = definition()
): Promise<DatumFormBuilderElement> {
  const element = document.createElement("datum-form-builder");
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  element.definition = form;
  document.body.append(element);
  await until(() => element.builder?.shadowRoot?.querySelector("datum-builder-canvas"));
  await modesReady(element);
  return element;
}

async function select(element: DatumFormBuilderElement, id: string): Promise<ShadowRoot> {
  element.builder!.controller.select(id);
  await until(() => {
    const name = inspector(element).querySelector("[data-inspector-title] strong")?.textContent;
    return name && element.builder!.controller.selectedComponentId() === id;
  });
  return inspector(element);
}

async function formPanel(element: DatumFormBuilderElement): Promise<ShadowRoot> {
  const panel = shell(element).querySelector("datum-builder-form-panel") as HTMLElement;
  if (panel.hidden) {
    shell(element).querySelector<HTMLElement>('[data-strip] [data-panel="form"]')!.click();
  }
  await until(() => panel.shadowRoot!.querySelector("[data-inspector-save]"));
  return panel.shadowRoot!;
}

const more = (root: ShadowRoot): HTMLButtonElement | null =>
  root.querySelector<HTMLButtonElement>("[data-inspector-more]");
const menu = (root: ShadowRoot): HTMLElement => root.querySelector<HTMLElement>("[data-inspector-menu]")!;
const item = (root: ShadowRoot): HTMLButtonElement | null =>
  root.querySelector<HTMLButtonElement>("[data-inspector-all-help]");
const line = (root: ShadowRoot): HTMLElement | null => root.querySelector<HTMLElement>(".inspector-all-help");
const hide = (root: ShadowRoot): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>("[data-inspector-all-help-hide]")!;
const toggles = (root: ShadowRoot): HTMLButtonElement[] => [
  ...root.querySelectorAll<HTMLButtonElement>(".inspector-body [data-help-toggle]")
];
const toggleOf = (root: ShadowRoot, path: string): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>(`[data-help-toggle="${path}"]`)!;
const filterBox = (root: ShadowRoot): HTMLInputElement =>
  root.querySelector<HTMLInputElement>("[data-property-filter]")!;

/** The paths whose help is open: the "?" says it is expanded and the text it controls is drawn, or neither. */
function openPaths(root: ShadowRoot): string[] {
  return toggles(root)
    .filter((toggle) => {
      const text = root.querySelector<HTMLElement>(`[id="${toggle.getAttribute("aria-controls")}"]`)!;
      const open = toggle.getAttribute("aria-expanded") === "true";
      expect(text.hidden, toggle.dataset.helpToggle).toBe(!open);
      return open;
    })
    .map((toggle) => toggle.dataset.helpToggle!);
}

const paths = (root: ShadowRoot): string[] => toggles(root).map((toggle) => toggle.dataset.helpToggle!);

/** Every "?" of the body is open, and there is one at least. */
function expectAllOpen(root: ShadowRoot, where = ""): void {
  expect(paths(root).length, where).toBeGreaterThan(0);
  expect(openPaths(root), where).toEqual(paths(root));
}

/** Chooses Show all help in the menu, as a pointer does. */
function choose(root: ShadowRoot): void {
  more(root)!.click();
  expect(menu(root).hidden).toBe(false);
  item(root)!.click();
}

function tab(root: ShadowRoot, id: string): void {
  root.querySelector<HTMLButtonElement>(`.inspector-tablist [data-inspector-tab="${id}"]`)!.click();
  expect(root.querySelector(`.inspector-tablist [data-inspector-tab="${id}"]`)!.getAttribute("aria-selected")).toBe(
    "true"
  );
}

function filterBy(root: ShadowRoot, text: string): void {
  const filter = filterBox(root);
  filter.value = text;
  filter.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

/** A key pressed on the control with focus; returns the event, to read whether it was taken. */
function press(root: ShadowRoot, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
  root.activeElement!.dispatchEvent(event);
  return event;
}

function duplicateIds(root: ShadowRoot): string[] {
  const ids = [...root.querySelectorAll("[id]")].map((element) => element.id);
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}

describe("the ⋯ menu", () => {
  it("holds Edit JSON and Show all help, which is a tickable item, not ticked", async () => {
    const root = await select(await mount(), "fullName");
    const items = [...menu(root).querySelectorAll("button")];
    expect(items.map((entry) => [entry.textContent!.trim(), entry.getAttribute("role")])).toEqual([
      ["Edit JSON", "menuitem"],
      ["Show all help", "menuitemcheckbox"]
    ]);
    expect(item(root)!.getAttribute("aria-checked")).toBe("false");
    expect(line(root)).toBeNull();
  });

  it("is drawn for Show all help alone when the host leaves the JSON view out, and focus enters it", async () => {
    const root = await select(await mount({ features: "minimal" }), "fullName");
    expect([...menu(root).querySelectorAll("button")].map((entry) => entry.textContent!.trim())).toEqual([
      "Show all help"
    ]);
    more(root)!.click();
    expect(menu(root).hidden).toBe(false);
    expect(root.activeElement).toBe(item(root));
  });

  it("is not drawn when it would hold nothing: no JSON view, and too few settings to need all help", async () => {
    const element = await mount({ features: "-json,-pdf" }, withJourney());
    const { root } = await onRoute(element);
    expect(more(root)).toBeNull();
    expect(root.querySelector("[data-inspector-menu]")).toBeNull();
  });

  it("leaves Show all help out on a subject too small to filter, and in the JSON view", async () => {
    const element = await mount({ features: "-pdf" }, withJourney());
    const { root: route } = await onRoute(element);
    expect(filterBox(route)).toBeNull();
    expect(more(route)).not.toBeNull();
    expect(item(route)).toBeNull();
    document.body.innerHTML = "";

    const root = await select(await mount(), "fullName");
    choose(root);
    expect(line(root)).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-inspector-menu] [data-inspector-tab="json"]')!.click();
    await until(() => root.querySelector("textarea[data-json-edit]"));
    expect(item(root)).toBeNull();
    expect(line(root)).toBeNull();
    // Back on a tab, it is as it was.
    tab(root, "properties");
    expectAllOpen(root);
    expect(line(root)).not.toBeNull();
  });

  it("closes when a feature the host changes closes it, on the page as in the panel's own state", async () => {
    const element = await mount({ features: "minimal" });
    const root = await select(element, "fullName");
    more(root)!.click();
    expect(menu(root).hidden).toBe(false);
    element.setAttribute("features", "minimal translations");
    await until(() => root.querySelector("[data-translation-pointer]"));
    expect(menu(root).hidden).toBe(more(root)!.getAttribute("aria-expanded") !== "true");
    // One press of the button does what its state says it will.
    const open = !menu(root).hidden;
    more(root)!.click();
    expect(menu(root).hidden).toBe(open);
  });
});

describe("the ⋯ menu left open", () => {
  it("closes when another component is selected, and one press of the ⋯ opens it there", async () => {
    const element = await mount();
    await select(element, "fullName");
    const root = inspector(element);
    more(root)!.click();
    expect(menu(root).hidden).toBe(false);
    await select(element, "country");
    expect(menu(root).hidden).toBe(true);
    expect(more(root)!.getAttribute("aria-expanded")).toBe("false");
    more(root)!.click();
    expect(menu(root).hidden).toBe(false);
  });

  it("is not open when the same component is selected again after the selection was cleared", async () => {
    const element = await mount();
    const root = await select(element, "fullName");
    more(root)!.click();
    element.builder!.controller.select(undefined);
    await until(() => !more(root));
    await select(element, "fullName");
    expect(menu(root).hidden).toBe(true);
  });

  it("closes on a press anywhere outside the panel, with the same component selected", async () => {
    const root = await select(await mount(), "fullName");
    more(root)!.click();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    expect(menu(root).hidden).toBe(true);
    expect(more(root)!.getAttribute("aria-expanded")).toBe("false");
  });

  it("stays open through the press that chooses one of its items, which the click then answers", async () => {
    const root = await select(await mount(), "fullName");
    more(root)!.click();
    item(root)!.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    expect(menu(root).hidden).toBe(false);
    item(root)!.click();
    expect(line(root)).not.toBeNull();
    expect(menu(root).hidden).toBe(true);
  });
});

describe("the ⋯ menu's keys", () => {
  it("walk items of both kinds with the arrows, Home and End, wrapping", async () => {
    const root = await select(await mount(), "fullName");
    more(root)!.focus();
    more(root)!.click();
    const json = menu(root).querySelector('[data-inspector-tab="json"]');
    expect(root.activeElement).toBe(json);
    for (const [key, at] of [
      ["ArrowDown", item(root)],
      ["ArrowDown", json],
      ["ArrowUp", item(root)],
      ["Home", json],
      ["End", item(root)],
      ["ArrowUp", json]
    ] as const) {
      expect(press(root, key).defaultPrevented, key).toBe(true);
      expect(root.activeElement, key).toBe(at);
    }
  });

  it("open it from the ⋯: Down at the first item, Up at the last", async () => {
    const root = await select(await mount(), "fullName");
    more(root)!.focus();
    expect(press(root, "ArrowDown").defaultPrevented).toBe(true);
    expect(menu(root).hidden).toBe(false);
    expect(more(root)!.getAttribute("aria-expanded")).toBe("true");
    expect(root.activeElement).toBe(menu(root).querySelector('[data-inspector-tab="json"]'));
    press(root, "Escape");
    expect(menu(root).hidden).toBe(true);
    press(root, "ArrowUp");
    expect(menu(root).hidden).toBe(false);
    expect(root.activeElement).toBe(item(root));
  });

  it("close it on Tab, which goes on as the browser moves it, and on Escape, back on the ⋯", async () => {
    const root = await select(await mount(), "fullName");
    more(root)!.click();
    press(root, "ArrowDown");
    expect(root.activeElement).toBe(item(root));
    expect(press(root, "Tab").defaultPrevented).toBe(false);
    expect(menu(root).hidden).toBe(true);
    expect(more(root)!.getAttribute("aria-expanded")).toBe("false");
    more(root)!.click();
    press(root, "ArrowDown");
    expect(press(root, "Escape").defaultPrevented).toBe(true);
    expect(menu(root).hidden).toBe(true);
    expect(root.activeElement).toBe(more(root));
  });

  it("are the menu's only on the menu: an arrow in a box is the box's, with the menu open", async () => {
    const root = await select(await mount(), "fullName");
    more(root)!.click();
    filterBox(root).focus();
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      expect(press(root, key).defaultPrevented, key).toBe(false);
      expect(root.activeElement, key).toBe(filterBox(root));
    }
  });
});

describe("Show all help", () => {
  it("opens the help of every row with one, on every tab, ticks its item, and puts focus back on the ⋯", async () => {
    const root = await select(await mount(), "fullName");
    expect(openPaths(root)).toEqual([]);
    choose(root);
    expectAllOpen(root, "Field");
    expect(paths(root)).toEqual(expect.arrayContaining(["id", "savedAs", "tooltip", "hiddenValueBehavior"]));
    expect(menu(root).hidden).toBe(true);
    expect(root.activeElement).toBe(more(root));
    expect(more(root)!.getAttribute("aria-expanded")).toBe("false");
    expect(item(root)!.getAttribute("aria-checked")).toBe("true");
    tab(root, "style");
    expectAllOpen(root, "Style");
    tab(root, "rules");
    expect(line(root)).not.toBeNull();
    tab(root, "properties");
    expectAllOpen(root, "Field again");
    expect(duplicateIds(root)).toEqual([]);
  });

  it("says so in one line at the top of the body, read out when it comes on, with Hide after it", async () => {
    const root = await select(await mount(), "fullName");
    choose(root);
    const body = root.querySelector(".inspector-body")!;
    expect(body.firstElementChild).toBe(line(root));
    expect(line(root)!.querySelector("p")!.textContent).toBe("Showing help for every setting.");
    expect(hide(root).textContent!.trim()).toBe("Hide");
    expect(root.querySelector(`[id="${hide(root).getAttribute("aria-describedby")}"]`)).toBe(
      line(root)!.querySelector("p")
    );
    expect(root.querySelector("[data-inspector-status]")!.textContent).toBe("Showing help for every setting.");
  });

  it("stays on from one component to the next, and from nothing selected to a component", async () => {
    const element = await mount();
    let root = await select(element, "fullName");
    choose(root);
    root = await select(element, "country");
    expectAllOpen(root, "country");
    expect(line(root)).not.toBeNull();
    element.builder!.controller.select(undefined);
    await until(() => root.querySelector("[data-inspector-title]") === null);
    root = await select(element, "box");
    expectAllOpen(root, "box");
    expect(item(root)!.getAttribute("aria-checked")).toBe("true");
  });

  it("lets a ? close its own row and nothing else, through the next paint, and open it again", async () => {
    const element = await mount();
    let root = await select(element, "fullName");
    choose(root);
    const every = paths(root);
    toggleOf(root, "tooltip").click();
    const rest = every.filter((path) => path !== "tooltip");
    expect(openPaths(root)).toEqual(rest);
    expect(line(root)).not.toBeNull();
    expect(item(root)!.getAttribute("aria-checked")).toBe("true");
    tab(root, "style");
    tab(root, "properties");
    expect(openPaths(root)).toEqual(rest);
    await select(element, "country");
    root = await select(element, "fullName");
    expect(openPaths(root)).toEqual(rest);
    toggleOf(root, "tooltip").click();
    expect(openPaths(root)).toEqual(every);
    tab(root, "style");
    tab(root, "properties");
    expect(openPaths(root)).toEqual(every);
  });

  it.each(["Hide", "unticking"])("is taken back by %s: every help closed, focus on the ⋯", async (way) => {
    const root = await select(await mount(), "fullName");
    // Two opened one at a time before it, one of them closed again while it is on.
    toggleOf(root, "tooltip").click();
    toggleOf(root, "id").click();
    choose(root);
    toggleOf(root, "id").click();
    if (way === "Hide") {
      hide(root).focus();
      hide(root).click();
    } else {
      choose(root);
    }
    expect(openPaths(root)).toEqual([]);
    expect(line(root)).toBeNull();
    expect(item(root)!.getAttribute("aria-checked")).toBe("false");
    expect(menu(root).hidden).toBe(true);
    expect(root.activeElement).toBe(more(root));
    expect(root.querySelector("[data-inspector-status]")!.textContent).toBe("");
    tab(root, "style");
    expect(openPaths(root)).toEqual([]);
    tab(root, "properties");
    // One at a time works as before, and what was closed under it opens with the rest the next time.
    toggleOf(root, "tooltip").click();
    expect(openPaths(root)).toEqual(["tooltip"]);
    choose(root);
    expectAllOpen(root);
  });

  it("keeps what is typed and not applied, and stays on through an Apply", async () => {
    const element = await mount();
    const root = await select(element, "fullName");
    const type = (text: string): void => {
      const box = root.querySelector<HTMLInputElement>('[data-prop="label"]')!;
      box.value = text;
      box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    };
    type("Your name");
    choose(root);
    expect(root.querySelector<HTMLInputElement>('[data-prop="label"]')!.value).toBe("Your name");
    type("Your full name");
    root.querySelector<HTMLButtonElement>("[data-inspector-save]")!.click();
    expect(element.builder!.controller.getProperty("fullName", "label")).toBe("Your full name");
    expectAllOpen(root);
  });

  it("closes its menu on the tab already open and on a click elsewhere in the panel, help left as it was", async () => {
    const root = await select(await mount(), "fullName");
    choose(root);
    more(root)!.click();
    expect(menu(root).hidden).toBe(false);
    tab(root, "properties");
    expect(menu(root).hidden).toBe(true);
    more(root)!.click();
    root.querySelector<HTMLElement>(".inspector-title strong")!.click();
    expect(menu(root).hidden).toBe(true);
    expectAllOpen(root);
  });
});

describe("Show all help with a filter, what is set, and folded sections", () => {
  it("opens the help of what the filter finds, the line over it, and the tab's again after", async () => {
    const root = await select(await mount(), "fullName");
    choose(root);
    filterBy(root, "tooltip");
    expect(root.querySelector(".inspector-found")).not.toBeNull();
    expect(root.querySelector(".inspector-body")!.firstElementChild).toBe(line(root));
    expectAllOpen(root, "found");
    toggleOf(root, "tooltip").click();
    expect(openPaths(root)).not.toContain("tooltip");
    expect(duplicateIds(root)).toEqual([]);
    root.querySelector<HTMLButtonElement>("[data-inspector-find-clear]")!.click();
    expect(openPaths(root)).toEqual(paths(root).filter((path) => path !== "tooltip"));
  });

  it("can be chosen and hidden with only what is set listed, and leaves that on", async () => {
    const root = await select(await mount(), "fullName");
    const setOnly = (): HTMLButtonElement => root.querySelector<HTMLButtonElement>("[data-inspector-set-only]")!;
    const box = root.querySelector<HTMLInputElement>('[data-prop="tooltip"]')!;
    box.value = "As on your passport";
    box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    setOnly().click();
    expect(paths(root)).toContain("tooltip");
    choose(root);
    expect(setOnly().getAttribute("aria-pressed")).toBe("true");
    expectAllOpen(root);
    hide(root).click();
    expect(setOnly().getAttribute("aria-pressed")).toBe("true");
    expect(openPaths(root)).toEqual([]);
  });

  it("opens the help inside a folded section and leaves the section folded", async () => {
    const element = await mount();
    const root = await formPanel(element);
    const folded = [...root.querySelectorAll<HTMLDetailsElement>("details.inspector-section:not([open])")].map(
      (section) => section.dataset.inspectorSection
    );
    choose(root);
    expectAllOpen(root);
    expect(
      [...root.querySelectorAll<HTMLDetailsElement>("details.inspector-section:not([open])")].map(
        (section) => section.dataset.inspectorSection
      )
    ).toEqual(folded);

    const field = await select(element, "fullName");
    const section = (): HTMLDetailsElement =>
      field.querySelector<HTMLDetailsElement>('[data-inspector-section="content"]')!;
    const heading = section();
    heading.open = false;
    heading.dispatchEvent(new Event("toggle"));
    choose(field);
    expect(section().open).toBe(false);
    expect(openPaths(field)).toContain("tooltip");
  });

  it("gives a setting the site manages no help and no ?", async () => {
    const root = await select(await mount({ "managed-settings": "hiddenValueBehavior" }), "fullName");
    choose(root);
    const managed = root.querySelector('[data-managed-setting="hiddenValueBehavior"]')!;
    expect(managed.querySelector("[data-help-toggle], .property-help")).toBeNull();
    expectAllOpen(root);
  });
});

describe("Show all help in the other panels", () => {
  it("is the Form panel's own: neither panel follows the other", async () => {
    const element = await mount();
    const field = await select(element, "fullName");
    const form = await formPanel(element);
    expect(item(form)).not.toBeNull();
    choose(form);
    expectAllOpen(form);
    expect(form.activeElement).toBe(more(form));
    expect(openPaths(field)).toEqual([]);
    expect(item(field)!.getAttribute("aria-checked")).toBe("false");
    choose(field);
    hide(form).click();
    expect(openPaths(form)).toEqual([]);
    expectAllOpen(field);
  });

  it("opens a journey's step's help, and has its line and Hide on a route too small to offer it", async () => {
    const element = await mount({ features: "-pdf,-json" }, withJourney());
    const { root: step, controller } = await onStep(element);
    choose(step);
    expectAllOpen(step, "step");
    const route = controller.snapshot().children!.pages!.flatMap((page) => page.children?.routes ?? [])[0]!;
    controller.select(route.id);
    await until(() => !step.querySelector('[data-prop="pageId"]') && step.querySelector("[data-inspector-save]"));
    expect(item(step)).toBeNull();
    expectAllOpen(step, "route");
    // The way out is on screen though the menu is not; focus stays in the panel, on its open tab.
    hide(step).click();
    expect(openPaths(step)).toEqual([]);
    expect(line(step)).toBeNull();
    expect((step.activeElement as HTMLElement).dataset.inspectorTab).toBe("properties");
  });

  it("opens a PDF widget's help and its layout's, each in its own panel", async () => {
    const element = pdfPaper();
    document.body.append(element);
    await until(() => element.pdfMode!.ready && element.pdfMode!.pdfLayout?.id === "paper");
    await until(() => element.pdfMode?.controller.snapshot().children?.widgets?.length === 1);
    element.pdfMode!.controller.select("widget_since");
    await until(() => inspector(element).querySelector("[data-inspector-save]"));
    const widget = inspector(element);
    const layout = await formPanel(element);
    choose(widget);
    expectAllOpen(widget, "widget");
    expect(openPaths(layout)).toEqual([]);
    choose(layout);
    expectAllOpen(layout, "layout");
    hide(widget).click();
    expect(openPaths(widget)).toEqual([]);
    expect(line(layout)).not.toBeNull();
  });
});

function withJourney(): FormDefinition {
  return {
    ...sampleDefinition(),
    journey: {
      journeys: [
        {
          id: "intake",
          name: "Intake",
          pages: [
            {
              id: "about",
              title: "About you",
              components: ["fullName"],
              routes: [{ when: "subscribe", to: "contact" }]
            },
            { id: "contact", title: "Keeping in touch", components: ["subscribe"] }
          ]
        }
      ]
    }
  } as FormDefinition;
}

type JourneyController = NonNullable<DatumFormBuilderElement["journeyMode"]>["controller"];

async function onStep(element: DatumFormBuilderElement): Promise<{ root: ShadowRoot; controller: JourneyController }> {
  element.mode = "journeys";
  await until(() => element.builder!.mode === "journeys" && element.journeyMode?.ready);
  const controller = element.journeyMode!.controller;
  controller.select(controller.snapshot().children!.pages![0]!.id);
  await until(() => inspector(element).querySelector('[data-prop="pageId"]'));
  return { root: inspector(element), controller };
}

async function onRoute(element: DatumFormBuilderElement): Promise<{ root: ShadowRoot }> {
  const { root: panel, controller } = await onStep(element);
  const route = controller.snapshot().children!.pages!.flatMap((page) => page.children?.routes ?? [])[0]!;
  controller.select(route.id);
  await until(() => !panel.querySelector('[data-prop="pageId"]') && panel.querySelector("[data-inspector-save]"));
  return { root: panel };
}

const PAPER = { storage: "url", name: "paper.pdf", type: "application/pdf", size: 3072, ref: "/templates/paper.pdf" };

/** A builder on a PDF layout with one widget, over a PDF with one box. */
function pdfPaper(): DatumFormBuilderElement {
  const element = pdfAlone();
  element.definition = {
    ...sampleDefinition(),
    pdf: {
      layouts: [
        {
          id: "paper",
          kind: "template",
          name: "Paper form",
          template: PAPER,
          fields: [{ pdfField: "Since", source: { kind: "component", componentId: "fullName" } }]
        } as PdfTemplateLayout
      ],
      defaultLayoutId: "paper"
    }
  };
  element.pdfSupport = {
    provider: {
      id: "fake",
      abiVersion: "1.0.0",
      render: async () => ({
        bytes: new TextEncoder().encode("%PDF-fake"),
        pageCount: 1,
        pages: [],
        warnings: [],
        providerId: "fake"
      }),
      inspect: async () => ({
        pageCount: 1,
        pages: [{ index: 1, width: 612, height: 792 }],
        fields: [
          {
            name: "Since",
            kind: "text",
            page: 1,
            rect: { x: 250, y: 660, width: 140, height: 14 },
            readOnly: false,
            required: false
          }
        ],
        hasXfa: false,
        encrypted: false
      })
    } as unknown as PdfRenderProvider
  };
  element.pdfTemplates = createPdfTemplateResolver(
    { url: async () => new Uint8Array([1, 2, 3]) },
    { templates: [{ id: "paper-host", label: "Paper (host)", source: PAPER }] }
  );
  return element;
}
