// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { DATUM_BUILDER_DATA_TAG, defineBuilderData } from "../../form-engine/builder/data/data-surface.js";
import {
  registerLogicJourneyHost,
  type LogicJourneyHost,
  type LogicOpenRequest
} from "../../form-engine/builder/logic/logic-journey-host.js";
import { DATUM_BUILDER_LOGIC_TAG, defineBuilderLogic } from "../../form-engine/builder/logic/logic-surface.js";
import {
  DATUM_BUILDER_OVERVIEW_TAG,
  defineBuilderOverview
} from "../../form-engine/builder/overview/overview-surface.js";
import {
  DATUM_BUILDER_PRINT_TAG,
  defineBuilderPrint,
  type DatumBuilderPrintElement
} from "../../form-engine/builder/print/print-surface.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { Journey } from "../../form-engine/core/schema/journey.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * A workspace surface stays on the page behind the workspace shown, its host hidden. A change made
 * meanwhile draws nothing there; the surface draws it once when the shell shows it again, which it
 * tells the surface by handing it the controller it already has.
 */

defineBuilderData();
defineBuilderLogic();
defineBuilderOverview();
defineBuilderPrint();
defineDatumBuilderElement();

const offs: Array<() => void> = [];

afterEach(() => {
  for (const off of offs.splice(0)) {
    off();
  }
  document.body.innerHTML = "";
});

const root = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: {
    content: [
      { id: "a", type: "text", configuration: { label: "A" } },
      { id: "b", type: "text", configuration: { label: "B" } }
    ]
  }
});

type Surface = HTMLElement & { controller: BuilderController | undefined };

function mount(
  tag: string,
  controller = new BuilderController({ initialRoot: root() })
): { host: HTMLElement; surface: Surface; controller: BuilderController; paint: ReturnType<typeof vi.fn> } {
  const host = document.createElement("div");
  const surface = document.createElement(tag) as Surface;
  surface.controller = controller;
  host.append(surface);
  document.body.append(host);
  const paint = vi.spyOn(surface as unknown as { paint(): void }, "paint") as unknown as ReturnType<typeof vi.fn>;
  return { host, surface, controller, paint };
}

/** The shell shows the surface again. */
function show(host: HTMLElement, surface: Surface): void {
  host.hidden = false;
  const held = surface.controller;
  surface.controller = held;
}

const rename = (controller: BuilderController, label: string): void =>
  controller.setProperties([{ componentId: "a", propertyPath: "label", value: label }]);

const labels = (surface: Surface): string[] =>
  [...surface.shadowRoot!.querySelectorAll<HTMLElement>("[data-data-row]")].map((row) => row.textContent);

async function until(check: () => unknown): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 4000) {
      throw new Error("until(): condition not met in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("Data behind another workspace", () => {
  it("draws nothing for a keystroke, a selection or an edit, and the lot once when it is shown again", () => {
    const { host, surface, controller, paint } = mount(DATUM_BUILDER_DATA_TAG);
    host.hidden = true;
    const drawn = surface.shadowRoot!.innerHTML;
    controller.select("a");
    controller.setDraftProperty("a", "label", "Typing");
    controller.discardDraft("a");
    controller.select(undefined);
    rename(controller, "Renamed");
    expect(paint).not.toHaveBeenCalled();
    expect(surface.shadowRoot!.innerHTML).toBe(drawn);
    show(host, surface);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(labels(surface).join()).toContain("Renamed");
    // Shown again with nothing changed meanwhile: nothing to draw.
    host.hidden = true;
    show(host, surface);
    expect(paint).toHaveBeenCalledTimes(1);
  });

  it("lets go of a build's message, and tells the import, while it is hidden", () => {
    const { host, surface, controller } = mount(DATUM_BUILDER_DATA_TAG);
    const inner = surface as unknown as { notice: string; importer: { formChanged(): void } };
    inner.notice = "Added 3 fields.";
    const formChanged = vi.spyOn(inner.importer, "formChanged");
    host.hidden = true;
    rename(controller, "Renamed");
    expect(inner.notice).toBe("");
    expect(formChanged).toHaveBeenCalledTimes(1);
    show(host, surface);
    expect(surface.shadowRoot!.querySelector("[data-data-notice]")).toBeNull();
  });

  it("shows a rename made in Form when the builder goes back to Data", async () => {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: root(), componentTypes: [{ type: "text", label: "Text" }] };
    element.setAttribute("features", "minimal data");
    document.body.append(element);
    const data = (): Surface | null | undefined => element.shadowRoot?.querySelector<Surface>("datum-builder-data");
    await until(() => element.shadowRoot?.querySelector(".canvas, datum-builder-canvas"));
    element.setWorkspace("data");
    await until(() => data()?.shadowRoot?.querySelector("[data-data-row]"));
    const surface = data()!;
    element.setWorkspace("form");
    await until(() => surface.parentElement?.hidden === true);
    const drawn = surface.shadowRoot!.innerHTML;
    rename(surface.controller!, "Renamed");
    expect(surface.shadowRoot!.innerHTML).toBe(drawn);
    element.setWorkspace("data");
    await until(() => surface.parentElement?.hidden === false);
    expect(labels(surface).join()).toContain("Renamed");
  });
});

describe("Logic behind another workspace", () => {
  /** The Journeys mode's side of the seam: its journeys, and what it tells the surface. */
  function journeys(controller: BuilderController): {
    set(next: readonly Journey[]): void;
    open(request: LogicOpenRequest): void;
  } {
    let list: readonly Journey[] = [];
    let version = 0;
    const changed = new Set<() => void>();
    const opened = new Set<(request: LogicOpenRequest) => void>();
    const host: LogicJourneyHost = {
      version: () => version,
      journeys: () => list,
      ready: () => true,
      prepare: () => Promise.resolve(true),
      subscribe: (listener) => (changed.add(listener), () => void changed.delete(listener)),
      select: () => undefined,
      update: () => false,
      create: () => undefined,
      move: () => undefined,
      remove: () => false,
      askedThrough: () => undefined,
      takePending: () => undefined,
      onOpen: (listener) => (opened.add(listener), () => void opened.delete(listener))
    };
    offs.push(registerLogicJourneyHost(controller, host));
    return {
      set: (next) => {
        list = next;
        version += 1;
        changed.forEach((listener) => listener());
      },
      open: (request) => opened.forEach((listener) => listener(request))
    };
  }

  const intake = [
    {
      id: "intake",
      pages: [
        { id: "about", components: ["a"], routes: [{ to: "end" }] },
        { id: "end", components: ["b"] }
      ]
    }
  ] as unknown as readonly Journey[];
  const rules = (surface: Surface): string[] =>
    [...surface.shadowRoot!.querySelectorAll<HTMLElement>("[data-logic-rule]")].map((r) => r.dataset.logicRule ?? "");

  it("draws nothing for a change of the journeys, and draws it once when it is shown again", () => {
    const controller = new BuilderController({ initialRoot: root() });
    const mode = journeys(controller);
    const { host, surface, paint } = mount(DATUM_BUILDER_LOGIC_TAG, controller);
    host.hidden = true;
    mode.set(intake);
    mode.set([...intake]);
    expect(paint).not.toHaveBeenCalled();
    show(host, surface);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(rules(surface).join()).toContain("intake");
  });

  it("opens a rule the map asks for, though it was added while Logic was hidden", () => {
    const controller = new BuilderController({ initialRoot: root() });
    const mode = journeys(controller);
    const { host, surface } = mount(DATUM_BUILDER_LOGIC_TAG, controller);
    host.hidden = true;
    mode.set(intake);
    // The map asks before the shell shows Logic.
    mode.open({ kind: "rule", ref: { journeyId: "intake", pageId: "about", routeIndex: 0 } });
    show(host, surface);
    expect(surface.shadowRoot!.querySelector("[data-logic-editor]")?.getAttribute("data-logic-kind")).toBe("route");
  });
});

describe.each([
  ["Data", DATUM_BUILDER_DATA_TAG],
  ["Logic", DATUM_BUILDER_LOGIC_TAG]
])("%s owing a paint", (_name, tag) => {
  it("goes on owing it when it is handed its controller while still hidden", () => {
    const { host, surface, controller, paint } = mount(tag);
    host.hidden = true;
    rename(controller, "Renamed");
    // What a change of mode does.
    surface.controller = controller;
    expect(paint).not.toHaveBeenCalled();
    show(host, surface);
    expect(paint).toHaveBeenCalledTimes(1);
  });

  it("owes nothing once it was drawn for another reason", () => {
    const { host, surface, controller, paint } = mount(tag);
    host.hidden = true;
    rename(controller, "Renamed");
    (surface as unknown as { textCatalog: object }).textCatalog = {};
    expect(paint).toHaveBeenCalledTimes(1);
    show(host, surface);
    expect(paint).toHaveBeenCalledTimes(1);
  });
});

describe("the overview behind another workspace", () => {
  it("draws nothing for an edit of the form", () => {
    const { host, controller, paint } = mount(DATUM_BUILDER_OVERVIEW_TAG);
    rename(controller, "Shown");
    expect(paint).toHaveBeenCalledTimes(1);
    host.hidden = true;
    rename(controller, "Hidden");
    expect(paint).toHaveBeenCalledTimes(1);
  });
});

describe("Print handed what it draws from", () => {
  it("draws the same sources again while it is shown, and leaves them to its return while it is hidden", () => {
    const { surface, paint } = mount(DATUM_BUILDER_PRINT_TAG);
    const print = surface as unknown as DatumBuilderPrintElement;
    let journey = false;
    const sources = { hasJourney: () => journey };
    const breaks = (): Element | null => surface.shadowRoot!.querySelector("[data-print-journey-breaks]");
    print.sources = sources;
    expect(paint).toHaveBeenCalledTimes(1);
    expect(breaks()).toBeNull();
    // The Journeys mode arrived: the same sources answer otherwise.
    journey = true;
    print.sources = sources;
    expect(paint).toHaveBeenCalledTimes(2);
    expect(breaks()).not.toBeNull();
    print.shown = false;
    journey = false;
    print.sources = sources;
    expect(paint).toHaveBeenCalledTimes(2);
    print.shown = true;
    expect(paint).toHaveBeenCalledTimes(3);
    expect(breaks()).toBeNull();
  });
});
