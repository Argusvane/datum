// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BuilderController,
  type BuilderBindingOption
} from "../../form-engine/builder/controller/builder-controller.js";
import { defineBuilderPanels } from "../../form-engine/builder/web-component/builder-panels.js";
import type {
  DatumBuilderCanvasElement,
  DatumBuilderPropertiesElement
} from "../../form-engine/builder/web-component/builder-panels.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { BuilderWorkspace } from "../../form-engine/builder/web-component/shell/workspace-ids.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { defineDataSources } from "../../form-engine/data/host/data-source-set.js";
import { extendBinding } from "../../form-engine/render/live/contract.js";
import { createDatumBinding } from "../../form-engine/render/live/datum/options.js";
import type { DatumFormRendererElement } from "../../form-engine/render/web-component/form-renderer-element.js";

/*
 * Logic, Data, Languages, Print and the overviews stand in the canvas's and the inspector's place.
 * The shell tells both so (`covered`): they draw nothing for a change made there, draw it once when
 * the author is back, before the page is drawn, and draw it earlier for whoever reads the drawing.
 */

defineBuilderPanels();
defineDatumBuilderElement();

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const text = (id: string, label: string, more: Partial<ComponentNode> = {}): ComponentNode => ({
  id,
  type: "text",
  configuration: { label },
  ...more
});

const formRoot = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: {
    content: [
      text("a", "A"),
      text("b", "B"),
      text("c", "C", { rules: { visibleWhen: 'a == "yes"' } }),
      {
        id: "tabs",
        type: "tabs",
        configuration: {
          tabs: [
            { id: "one", label: "One" },
            { id: "two", label: "Two" }
          ]
        },
        children: { one: [text("t1", "In one")], two: [text("t2", "In two")] }
      },
      {
        id: "more",
        type: "tabs",
        configuration: {
          tabs: [
            { id: "three", label: "Three" },
            { id: "four", label: "Four" }
          ]
        },
        children: { three: [text("t3", "In three")], four: [text("t4", "In four")] }
      }
    ]
  }
});

type Painted<E> = E & { render(): void; paint(): void };

interface Shown {
  element: DatumBuilderElement;
  controller: BuilderController;
  canvas: Painted<DatumBuilderCanvasElement>;
  inspector: Painted<DatumBuilderPropertiesElement>;
  renderer: DatumFormRendererElement;
  /** The drawn form, read as it is: `previewRoot()` would draw what a covered canvas missed. */
  form: ShadowRoot;
  /** How often each panel was drawn, and the form on the canvas, since the last call. */
  draws(): { canvas: number; inspector: number; form: number };
  go(workspace: BuilderWorkspace): Promise<void>;
}

async function until(check: () => unknown): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 8000) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const tasks = async (renderer: DatumFormRendererElement): Promise<void> => {
  await renderer.painted();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const partsOf = (element: DatumBuilderElement) => {
  const canvas = element.shadowRoot!.querySelector(".canvas") as Painted<DatumBuilderCanvasElement>;
  const inspector = element.shadowRoot!.querySelector(".props") as Painted<DatumBuilderPropertiesElement>;
  const renderer = canvas.shadowRoot!.querySelector("[data-preview]") as DatumFormRendererElement;
  return { canvas, inspector, renderer };
};

async function mount(setup?: (element: DatumBuilderElement) => void): Promise<Shown> {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: formRoot(), componentTypes: [{ type: "text", label: "Text" }] };
  setup?.(element);
  document.body.append(element);
  await until(() =>
    (partsOf(element).renderer as DatumFormRendererElement | null)?.shadowRoot?.querySelector(
      ".db-node[data-component-id]"
    )
  );
  const { canvas, inspector, renderer } = partsOf(element);
  const canvasDraws = vi.spyOn(canvas, "render");
  const inspectorDraws = vi.spyOn(inspector, "render");
  let formDraws = renderer.live!.draws();
  return {
    element,
    controller: element.controller,
    canvas,
    inspector,
    renderer,
    form: renderer.shadowRoot!,
    draws: () => {
      const now = renderer.live!.draws();
      const since = {
        canvas: canvasDraws.mock.calls.length,
        inspector: inspectorDraws.mock.calls.length,
        form: now - formDraws
      };
      canvasDraws.mockClear();
      inspectorDraws.mockClear();
      formDraws = now;
      return since;
    },
    go: async (workspace) => {
      expect(element.setWorkspace(workspace)).toBe(true);
      const surface = (): Element | null | undefined =>
        element.shadowRoot!.querySelector(`[data-${workspace}-host] > :not(.logic-state)`);
      if (workspace !== "form") {
        await until(surface);
      }
      await tasks(renderer);
    }
  };
}

const NOTHING = { canvas: 0, inspector: 0, form: 0 };
const ONCE = { canvas: 1, inspector: 1, form: 1 };

const node = (root: ShadowRoot, id: string): HTMLElement | null =>
  root.querySelector<HTMLElement>(`.db-node[data-component-id="${id}"]`);
const labelOf = (root: ShadowRoot, id: string): string => node(root, id)?.textContent ?? "";
const labelBox = (inspector: HTMLElement): HTMLInputElement | null =>
  inspector.shadowRoot!.querySelector<HTMLInputElement>('.inspector-body [data-prop="label"]');
const rename = (controller: BuilderController, id: string, value: string): void =>
  controller.setProperties([{ componentId: id, propertyPath: "label", value }]);
const selectedTab = (root: ShadowRoot): string[] =>
  [...root.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]')].map((tab) => tab.textContent!.trim());

describe.each(["data", "logic", "print", "languages"] as const)(
  "the canvas and the inspector behind %s",
  (workspace) => {
    it("draw nothing for what is done there, and all of it once when the author is back", async () => {
      const shown = await mount();
      const { controller, form, inspector } = shown;
      controller.select("a");
      await tasks(shown.renderer);
      await shown.go(workspace);
      shown.draws();

      controller.select("b");
      rename(controller, "b", "Before undo");
      rename(controller, "b", "Undone");
      controller.undo();
      controller.remove("c");
      controller.add("text", "root", "content");
      const added = controller.selectedComponentId()!;
      controller.select("a");
      rename(controller, "a", "Renamed there");
      await tasks(shown.renderer);
      expect(shown.draws()).toEqual(NOTHING);
      expect(labelOf(form, "a")).not.toContain("Renamed there");

      await shown.go("form");
      expect(shown.draws()).toEqual(ONCE);
      expect(labelOf(form, "a")).toContain("Renamed there");
      expect(labelOf(form, "b")).toContain("Before undo");
      expect(node(form, "c")).toBeNull();
      expect(node(form, added)).not.toBeNull();
      expect(node(form, "a")!.classList.contains("db-selected")).toBe(true);
      expect(labelBox(inspector)!.value).toBe("Renamed there");
    });

    it("draw nothing when nothing changed there", async () => {
      const shown = await mount();
      shown.controller.select("a");
      await tasks(shown.renderer);
      shown.draws();
      await shown.go(workspace);
      await shown.go("form");
      const { canvas, form } = shown.draws();
      expect({ canvas, form }).toEqual({ canvas: 0, form: 0 });
    });

    it("follow a language chosen there, and a form loaded there", async () => {
      const shown = await mount((element) => {
        element.options = {
          locale: "en",
          localization: { defaultLocale: "en", supportedLocales: ["en", "fr"] },
          translations: { fr: { a: { label: "Premier" } } }
        } as unknown as DatumBuilderElement["options"];
      });
      const { controller, form, inspector } = shown;
      controller.select("a");
      await shown.go(workspace);
      shown.draws();
      controller.setOptions({ locale: "fr" });
      await tasks(shown.renderer);
      expect(shown.draws()).toEqual(NOTHING);
      await shown.go("form");
      expect(shown.draws().canvas).toBe(1);
      expect(shown.canvas.previewRuntime()!.state().locale).toBe("fr");

      await shown.go(workspace);
      shown.draws();
      controller.setOptions({
        initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [text("z", "Another form")] } }
      });
      await tasks(shown.renderer);
      expect(shown.draws()).toEqual(NOTHING);
      await shown.go("form");
      expect(shown.draws().canvas).toBe(1);
      expect(labelOf(form, "z")).toContain("Another form");
      expect(node(form, "a")).toBeNull();
      expect(labelBox(inspector)).toBeNull();
    });

    it("name what draws a component added there, one of the type selected before", async () => {
      const shown = await mount();
      const line = (): string => shown.inspector.shadowRoot!.querySelector("[data-inspector-drawn]")?.textContent ?? "";
      shown.controller.select("a");
      await until(() => line().includes("Drawn by"));
      await shown.go(workspace);
      shown.controller.add("text", "root", "content");
      expect(shown.controller.selectedComponentId()).not.toBe("a");
      await shown.go("form");
      expect(line()).toContain("Drawn by");
    });
  }
);

it("the inspector names what draws a component added on Form, one of the type selected before", async () => {
  const shown = await mount();
  const line = (): string => shown.inspector.shadowRoot!.querySelector("[data-inspector-drawn]")?.textContent ?? "";
  shown.controller.select("a");
  await until(() => line().includes("Drawn by"));
  shown.controller.add("text", "root", "content");
  await tasks(shown.renderer);
  expect(line()).toContain("Drawn by");
});

describe("a form that comes back on the page", () => {
  it("is drawn before a frame could show it as it was, though a data source is slow to answer", async () => {
    let answer: (() => void) | undefined;
    const shown = await mount((element) => {
      const initialRoot = formRoot();
      initialRoot.children!["content"]!.push({
        id: "country",
        type: "select",
        configuration: { label: "Country", data: { sourceId: "countries" } }
      } as unknown as ComponentNode);
      element.options = {
        initialRoot,
        dataSources: defineDataSources({
          countries: () => new Promise((done) => (answer = () => done({ items: [{ value: "ca", label: "Canada" }] })))
        })
      } as unknown as DatumBuilderElement["options"];
    });
    expect(answer).toBeDefined();
    shown.element.setWorkspace("data");
    rename(shown.controller, "a", "Renamed there");
    shown.controller.select("t2");
    shown.element.setWorkspace("form");
    // Microtasks alone: no turn of the event loop, so no frame, has passed.
    for (let turn = 0; turn < 1000; turn += 1) {
      await Promise.resolve();
    }
    expect(labelOf(shown.form, "a")).toContain("Renamed there");
    expect(selectedTab(shown.form)).toEqual(["Two", "Three"]);
    answer?.();
  });

  it("is whole at once after a designer and another workspace, though a data source is slow to answer", async () => {
    const answers: Array<() => void> = [];
    const answer = (): void => answers.splice(0).forEach((done) => done());
    const shown = await mount((element) => {
      const initialRoot = formRoot();
      initialRoot.children!["content"]!.push({
        id: "country",
        type: "select",
        configuration: { label: "Country", data: { sourceId: "countries" } }
      } as unknown as ComponentNode);
      element.options = {
        initialRoot,
        dataSources: defineDataSources({
          countries: () =>
            new Promise((done) => answers.push(() => done({ items: [{ value: "ca", label: "Canada" }] })))
        })
      } as unknown as DatumBuilderElement["options"];
    });
    const designer = new BuilderController({
      initialRoot: { id: "doc", type: "form", configuration: {}, children: { content: [text("p", "On paper")] } }
    });
    shown.element.addMode({ id: "designer", label: "Designer", controller: designer });
    answer();
    shown.controller.select("t2");
    await until(() => selectedTab(shown.form).includes("Two"));
    expect(shown.element.setMode("designer")).toBe(true);
    await until(() => labelOf(shown.form, "p").includes("On paper"));

    shown.element.setWorkspace("data");
    // The form is mounted again as the author leaves the designer, and its data source asked.
    await until(() => node(shown.form, "b"));
    shown.draws();
    rename(shown.controller, "b", "Renamed there");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(shown.draws()).toEqual(NOTHING);

    shown.element.setWorkspace("form");
    // Microtasks alone: no turn of the event loop, so no frame, has passed.
    for (let turn = 0; turn < 1000; turn += 1) {
      await Promise.resolve();
    }
    expect(labelOf(shown.form, "a")).toContain("A");
    expect(labelOf(shown.form, "b")).toContain("Renamed there");
    answer();
    await until(() => selectedTab(shown.form).includes("Two"));
  });

  it("keeps the panels' draft, and applies nothing by itself", async () => {
    const shown = await mount();
    const { controller, inspector, form } = shown;
    await shown.go("data");
    controller.select("a");
    controller.setDraftProperty("a", "label", "Not applied");
    expect(shown.draws().canvas).toBe(0);
    // The host moves the workspace past the prompt, as a mode's own switch does.
    vi.spyOn(controller, "requestLeave").mockImplementation((run) => (run(), true));
    await shown.go("form");
    expect(labelBox(inspector)!.value).toBe("Not applied");
    expect(controller.hasPendingChanges("a")).toBe(true);
    expect(controller.snapshotNode("a")!.configuration).toMatchObject({ label: "A" });
    // The canvas draws the draft, as it does one made in the inspector.
    expect(labelOf(form, "a")).toContain("Not applied");
  });

  it("opens the tab of every component selected meanwhile, not of the last one alone", async () => {
    const shown = await mount();
    expect(selectedTab(shown.form)).toEqual(["One", "Three"]);
    await shown.go("logic");
    shown.controller.select("t2");
    shown.controller.select("t4");
    shown.controller.select("a");
    await shown.go("form");
    expect(selectedTab(shown.form)).toEqual(["Two", "Four"]);
  });

  it("opens the tabs in the order of the selections, though one is of a component not drawn yet", async () => {
    const shown = await mount();
    await shown.go("data");
    shown.controller.duplicate("t2");
    expect(shown.controller.selectedComponentId()).not.toBe("t2");
    shown.controller.select("t1");
    shown.controller.select("a");
    await shown.go("form");
    expect(selectedTab(shown.form)).toEqual(["One", "Three"]);
  });

  it("keeps open a step moved there, though another was selected after it", async () => {
    const step = (id: string, label: string): ComponentNode => ({
      id,
      type: "step",
      configuration: { label },
      children: { content: [text(`${id}-field`, label)] }
    });
    const shown = await mount((element) => {
      const initialRoot = formRoot();
      initialRoot.children!["content"]!.push({
        id: "steps",
        type: "steps",
        configuration: {},
        children: { steps: [step("s1", "First"), step("s2", "Second")] }
      });
      element.options = { initialRoot } as unknown as DatumBuilderElement["options"];
    });
    const open = (): string | undefined =>
      shown.form.querySelector<HTMLElement>("[data-step-active]")?.dataset["stepActive"];
    expect(open()).toBe("s1");
    await shown.go("data");
    shown.controller.select("s1");
    shown.controller.moveBy("s1", 1);
    shown.controller.select("a");
    await shown.go("form");
    expect(open()).toBe("s1");
  });

  it("opens the tab of a component selected again meanwhile", async () => {
    const shown = await mount();
    shown.controller.select("t2");
    await tasks(shown.renderer);
    [...shown.form.querySelectorAll<HTMLElement>('[role="tab"]')]
      .find((tab) => tab.textContent!.trim() === "One")!
      .click();
    await tasks(shown.renderer);
    expect(selectedTab(shown.form)).toEqual(["One", "Three"]);
    await shown.go("data");
    shown.controller.select(undefined);
    shown.controller.select("t2");
    await shown.go("form");
    expect(selectedTab(shown.form)).toEqual(["Two", "Three"]);
  });

  it("does not scroll to what was added elsewhere, nor take focus for it", async () => {
    const shown = await mount();
    await shown.go("data");
    const scrolled = vi.spyOn(shown.canvas as unknown as { scrollToAdded(id: string): void }, "scrollToAdded");
    shown.controller.add("text", "root", "content");
    await shown.go("form");
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    expect(scrolled).not.toHaveBeenCalled();
    expect(shown.canvas.shadowRoot!.activeElement).toBeNull();
    // Beside it, an add on the Form workspace still does.
    shown.controller.add("text", "root", "content");
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("shows the edits made there though the last left calculations that feed one another", async () => {
    const shown = await mount();
    await shown.go("logic");
    rename(shown.controller, "a", "Kept");
    shown.controller.setRules("a", { value: "b" });
    shown.controller.setRules("b", { value: "a" });
    expect(shown.controller.snapshotNode("a")!.rules?.value).toBeDefined();
    await shown.go("form");
    expect(labelOf(shown.form, "a")).toContain("Kept");
    // The form itself is as the author left it.
    expect(shown.controller.snapshotNode("a")!.rules?.value).toBeDefined();
    expect(shown.controller.snapshotNode("b")!.rules?.value).toBeDefined();
  });

  it("tells its listeners of each change and of the return once", async () => {
    const shown = await mount();
    await shown.go("data");
    const heard: string[] = [];
    for (const type of ["builder-change", "builder-workspace-change", "canvas-preview-change", "panel-toggle"]) {
      shown.element.addEventListener(type, () => heard.push(type));
    }
    shown.controller.on("drawing", () => heard.push("drawing"));
    rename(shown.controller, "a", "Renamed there");
    await shown.go("form");
    expect(heard).toEqual(["builder-change", "builder-workspace-change"]);
  });
});

describe("a reader of the drawing while another workspace is on", () => {
  it("finds the preview runtime over the form as it stands, drawn once for however many ask", async () => {
    const shown = await mount();
    await shown.go("data");
    rename(shown.controller, "a", "Renamed there");
    shown.controller.setRules("c", { visibleWhen: "b == null" });
    shown.draws();
    const root = shown.canvas.previewRuntime()!.formRoot();
    expect(root.children!["content"]![0]!.configuration).toMatchObject({ label: "Renamed there" });
    expect(shown.canvas.previewRuntime()!.effectiveStatesMap().get("c")?.visible).toBe(true);
    expect(shown.canvas.hiddenComponentIds().has("c")).toBe(false);
    expect(shown.element.triedAnswers()).toEqual({});
    await tasks(shown.renderer);
    expect(shown.draws()).toEqual({ canvas: 1, inspector: 0, form: 1 });
    await shown.go("form");
    expect(shown.draws().canvas).toBe(0);
  });

  it("does not have the canvas drawn for a selection, which no runtime reads", async () => {
    const shown = await mount();
    await shown.go("logic");
    shown.controller.select("b");
    shown.draws();
    shown.canvas.previewRuntime();
    shown.canvas.hiddenComponentIds();
    shown.element.triedAnswers();
    expect(shown.draws()).toEqual(NOTHING);
  });

  it("gives Print the answers of the form as it stands", async () => {
    const shown = await mount();
    await shown.go("print");
    shown.controller.setRules("b", { value: '"worked out"' });
    const sources = (
      shown.element as unknown as { printSourcesValue: { tryAnswers(): Record<string, unknown> | undefined } }
    ).printSourcesValue;
    expect(sources.tryAnswers()).toMatchObject({ b: "worked out" });
  });

  it("marks the outline's hidden components from the form as it stands", async () => {
    const shown = await mount();
    await shown.go("logic");
    shown.element.panel = "outline";
    const outline = shown.element.shadowRoot!.querySelector<HTMLElement>(".outline")!;
    const row = (id: string): string => outline.shadowRoot!.querySelector(`[data-tree-select="${id}"]`)!.outerHTML;
    const hidden = row("c");
    shown.controller.setRules("c", { visibleWhen: "b == null" });
    expect(row("c")).not.toBe(hidden);
  });

  it("reveals and marks a component an assistant just added", async () => {
    const shown = await mount();
    await shown.go("data");
    shown.controller.add("text", "tabs", "two");
    const added = shown.controller.selectedComponentId()!;
    shown.element.revealComponent(added);
    shown.element.highlightComponents([added]);
    await tasks(shown.renderer);
    expect(node(shown.form, added)!.hasAttribute("data-agent-touched")).toBe(true);
    expect(selectedTab(shown.form)).toContain("Two");
  });

  it("hears which adapter draws a component added there", async () => {
    const shown = await mount();
    await shown.go("data");
    shown.controller.add("text", "root", "content");
    const added = shown.controller.selectedComponentId()!;
    shown.controller.drawingOf(added);
    await tasks(shown.renderer);
    expect(shown.controller.drawingOf(added)!.adapter).toBeDefined();
  });

  it("clears the answers tried of the form as it stands", async () => {
    const shown = await mount();
    shown.canvas.previewRuntime()!.setValue("a", "typed");
    await shown.go("data");
    rename(shown.controller, "a", "Renamed there");
    shown.draws();
    shown.element.clearTriedAnswers();
    await tasks(shown.renderer);
    expect(shown.element.triedAnswers()).toEqual({});
    expect(shown.draws()).toEqual({ canvas: 1, inspector: 0, form: 1 });
  });
});

describe("a change of what the form is drawn with", () => {
  it("is drawn at once behind another workspace, so its files are in when the author is back", async () => {
    const plain = extendBinding(createDatumBinding(), { id: "plain", label: "Plain" });
    const bindings: BuilderBindingOption[] = [
      { id: "datum", label: "Datum" },
      { id: "plain", label: "Plain", binding: plain }
    ];
    const shown = await mount((element) => {
      element.options = { availableBindings: bindings };
    });
    await shown.go("data");
    expect(shown.element.setBindingForAgent("plain")).toBe(true);
    expect(shown.renderer.binding).toBe(plain);
  });
});

describe("the inspector behind another workspace", () => {
  it("leaves a component as it does in sight: its filter goes, though the same component is back", async () => {
    const shown = await mount();
    const box = (): HTMLInputElement =>
      shown.inspector.shadowRoot!.querySelector<HTMLInputElement>("[data-property-filter]")!;
    shown.controller.select("a");
    box().value = "label";
    box().dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await shown.go("data");
    // Gone and back on nothing but another workspace: the filter stays.
    await shown.go("form");
    expect(box().value).toBe("label");
    await shown.go("data");
    shown.controller.select("b");
    shown.controller.select("a");
    await shown.go("form");
    expect(box().value).toBe("");
  });

  it("opens a view from its top when another stood there meanwhile, as in sight", async () => {
    const shown = await mount();
    const body = (): HTMLElement => shown.inspector.shadowRoot!.querySelector<HTMLElement>(".inspector-body")!;
    shown.controller.select("a");
    body().scrollTop = 40;
    await shown.go("data");
    rename(shown.controller, "a", "Renamed there");
    await shown.go("form");
    expect(body().scrollTop).toBe(40);
    // Logic opens the inspector on its rules, and Form on its settings.
    await shown.go("logic");
    await shown.go("form");
    expect(body().scrollTop).toBe(0);
    body().scrollTop = 40;
    await shown.go("data");
    shown.controller.select("b");
    shown.controller.select("a");
    await shown.go("form");
    expect(body().scrollTop).toBe(0);
  });

  it("draws the prompt it owes when the author is back, not behind the workspace", async () => {
    const shown = await mount();
    await shown.go("data");
    shown.controller.select("a");
    shown.controller.setDraftProperty("a", "label", "Not applied");
    shown.controller.requestSelect("b");
    expect(shown.controller.unsavedChangesPrompt()).toBeDefined();
    expect(shown.inspector.shadowRoot!.querySelector("dialog[data-prompt]")).toBeNull();
  });
});

describe("where the panels are never covered", () => {
  it.each([
    ["phone", 390],
    ["narrow", 800],
    ["laptop", 1100]
  ])("a %s-wide shell draws both behind Data as before", async (_name, width) => {
    const shown = await mount();
    const wrap = shown.element.shadowRoot!.querySelector<HTMLElement>("[data-shell=wrap]")!;
    vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 900));
    window.dispatchEvent(new Event("resize"));
    await shown.go("data");
    shown.draws();
    rename(shown.controller, "a", "Renamed there");
    expect(shown.canvas.covered).toBe(false);
    expect(shown.draws().canvas).toBe(1);
    // Made wide with Data still on, they are covered from then on; made small again, drawn at once.
    vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1440, 900));
    window.dispatchEvent(new Event("resize"));
    shown.draws();
    rename(shown.controller, "a", "Renamed again");
    expect(shown.draws().canvas).toBe(0);
    vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 900));
    window.dispatchEvent(new Event("resize"));
    await tasks(shown.renderer);
    expect(labelOf(shown.form, "a")).toContain("Renamed again");
  });

  it("a panel used without the shell draws every change", async () => {
    const controller = new BuilderController({ initialRoot: formRoot() });
    const canvas = document.createElement("datum-builder-canvas") as Painted<DatumBuilderCanvasElement>;
    const inspector = document.createElement("datum-builder-properties") as Painted<DatumBuilderPropertiesElement>;
    canvas.controller = controller;
    inspector.controller = controller;
    document.body.append(canvas, inspector);
    const canvasDraws = vi.spyOn(canvas, "render");
    const inspectorDraws = vi.spyOn(inspector, "render");
    controller.select("a");
    expect(canvasDraws).toHaveBeenCalled();
    expect(inspectorDraws).toHaveBeenCalled();
  });
});

describe("a canvas a mode's tree passed through while it was covered", () => {
  it("draws the tree that came back afresh: its pan starts over, as it does in sight", async () => {
    const controller = new BuilderController({ initialRoot: formRoot() });
    const other = new BuilderController({
      initialRoot: { id: "other", type: "form", configuration: {}, children: { content: [text("o", "Other")] } }
    });
    const canvas = document.createElement("datum-builder-canvas") as Painted<DatumBuilderCanvasElement>;
    canvas.controller = controller;
    document.body.append(canvas);
    const renderer = canvas.shadowRoot!.querySelector("[data-preview]") as DatumFormRendererElement;
    await tasks(renderer);
    canvas.panTo(30, 40);
    canvas.covered = true;
    canvas.controller = other;
    canvas.controller = controller;
    canvas.covered = false;
    await tasks(renderer);
    expect(canvas.pan).toEqual({ x: 0, y: 0 });
    expect(labelOf(renderer.shadowRoot!, "a")).toContain("A");
    expect(node(renderer.shadowRoot!, "o")).toBeNull();
  });
});

describe("a builder that opens on another workspace", () => {
  it("shows the form when the author first goes to it", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: formRoot() };
    element.setAttribute("workspace", "data");
    document.body.append(element);
    rename(element.controller, "a", "Renamed there");
    element.setWorkspace("form");
    const { renderer } = partsOf(element);
    await until(() => labelOf(renderer.shadowRoot!, "a").includes("Renamed there"));
  });

  it("takes what the shell and a mode hand its canvas before it was ever drawn", async () => {
    const canvas = document.createElement("datum-builder-canvas") as Painted<DatumBuilderCanvasElement>;
    canvas.covered = true;
    canvas.controller = new BuilderController({ initialRoot: formRoot() });
    document.body.append(canvas);
    const render = vi.spyOn(canvas, "render");
    const action = document.createElement("button");
    const surface = document.createElement("div");
    canvas.setModeActions([action], "PDF");
    canvas.showSurface(surface);
    canvas.zoomTo(1.5);
    canvas.fitIfOverflowing();
    canvas.tryRefresh();
    canvas.syncSheetScheme();
    expect(render).not.toHaveBeenCalled();
    canvas.covered = false;
    expect(render).toHaveBeenCalledTimes(1);
    expect(surface.isConnected).toBe(true);
    expect(action.isConnected).toBe(true);
    expect(canvas.zoom).toBe(1.5);
  });

  it("has a runtime to read, and a form to show, though its canvas was never drawn", async () => {
    const shown = await mount();
    await shown.go("data");
    // Put back in the document on Data, the shell draws its markup, and the canvas in it, anew.
    shown.element.remove();
    document.body.append(shown.element);
    const canvas = (): DatumBuilderCanvasElement => partsOf(shown.element).canvas;
    expect(partsOf(shown.element).renderer).toBeNull();
    expect(canvas().previewRuntime()!.formRoot().id).toBe("root");
    shown.element.remove();
    document.body.append(shown.element);
    rename(shown.controller, "a", "Renamed there");
    shown.element.setWorkspace("form");
    await until(() => labelOf(partsOf(shown.element).renderer.shadowRoot!, "a").includes("Renamed there"));
  });
});
