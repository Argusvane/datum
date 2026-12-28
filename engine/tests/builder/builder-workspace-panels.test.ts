// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { until } from "../helpers/until.js";

/*
 * Each workspace keeps the panel open in it (ADR 0125, decision 3): the one left does not come along,
 * except where the move is made from the Tests panel or by the host.
 */

defineDatumBuilderElement();

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const root = (id: string): ComponentNode => ({
  id,
  type: "form",
  configuration: {},
  children: { content: [{ id: `${id}-name`, type: "text", configuration: { label: "Name" } }] }
});

async function mount(): Promise<DatumBuilderElement> {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: root("root"), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  await until(() => element.shadowRoot?.querySelector("[data-tests-panel-item]"));
  return element;
}

function resize(element: DatumBuilderElement, width: number): void {
  const wrap = element.shadowRoot!.querySelector<HTMLElement>("[data-shell=wrap]")!;
  vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 900));
  window.dispatchEvent(new Event("resize"));
}

describe("a workspace's own panel", () => {
  it("leaves the Tests panel in the designer it was opened in", async () => {
    const element = await mount();
    element.addMode({
      id: "journeys",
      label: "Journeys",
      controller: new BuilderController({ initialRoot: root("journey") })
    });
    element.setMode("journeys");
    await until(() => element.workspace === "journeys");
    element.panel = "tests";
    expect(element.setWorkspace("print")).toBe(true);
    expect(element.workspace).toBe("print");
    expect(element.panel).toBeUndefined();
  });

  it("opens the panel last open there on the way back, a closed one included", async () => {
    const element = await mount();
    element.panel = "tests";
    element.setWorkspace("print");
    expect(element.panel).toBeUndefined();
    element.panel = "variables";
    element.setWorkspace("logic");
    expect(element.panel).toBeUndefined();
    element.setWorkspace("form");
    expect(element.panel).toBe("tests");
    element.panel = undefined;
    element.setWorkspace("print");
    expect(element.panel).toBe("variables");
    element.setWorkspace("form");
    expect(element.panel).toBeUndefined();
  });

  it("leaves a host's panel behind, and does not reopen one taken off the page", async () => {
    const element = await mount();
    const hosted = document.createElement("div");
    hosted.slot = "panel";
    hosted.dataset.panel = "mine";
    element.append(hosted);
    element.setWorkspace("print");
    element.panel = "mine" as typeof element.panel;
    expect(element.panel).toBe("mine");
    element.setWorkspace("logic");
    expect(element.panel).toBeUndefined();
    element.setWorkspace("print");
    expect(element.panel).toBe("mine");
    element.setWorkspace("logic");
    hosted.remove();
    element.setWorkspace("print");
    expect(element.panel).toBeUndefined();
  });

  it("does not put the left workspace's panel up when a narrow builder widens", async () => {
    const element = await mount();
    resize(element, 1440);
    element.panel = "tests";
    resize(element, 800);
    expect(element.panel).toBeUndefined();
    element.setWorkspace("print");
    resize(element, 1440);
    expect(element.panel).toBeUndefined();
  });
});

describe("a move that keeps the panel", () => {
  it("Open rule keeps the Tests panel beside the rule", async () => {
    const element = await mount();
    element.panel = "tests";
    element
      .shadowRoot!.querySelector(".slot.tests")!
      .dispatchEvent(new CustomEvent("builder-tests-open-rule", { detail: { componentId: "root-name" } }));
    expect(element.workspace).toBe("logic");
    expect(element.panel).toBe("tests");
  });

  it("a workspace the host takes away leaves the panel up", async () => {
    const element = await mount();
    element.setWorkspace("print");
    element.panel = "tests";
    element.setAttribute("hidden-workspaces", "print");
    expect(element.workspace).toBe("form");
    expect(element.panel).toBe("tests");
  });
});
