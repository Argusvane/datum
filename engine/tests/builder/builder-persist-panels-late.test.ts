// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import { clearPanelMemory, writePanelMemory } from "../../form-engine/builder/web-component/shell/panel-memory.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * `persist-panels` given after the builder is on the page (once the host knows whose layout it
 * is): the remembered workspace is entered the way `setWorkspace` enters one, so the `workspace`
 * property, the attribute and the workspace drawn agree.
 */

defineDatumBuilderElement();

const KEY = "late-key";

afterEach(() => {
  document.body.innerHTML = "";
  clearPanelMemory(KEY);
});

const formRoot = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
});

function mount(): DatumBuilderElement {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: formRoot(), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  return element;
}

const drawn = (element: DatumBuilderElement): string | undefined =>
  element.shadowRoot!.querySelector<HTMLElement>(".db-wrap, [data-workspace]")?.dataset.workspace;

const selectedTab = (element: DatumBuilderElement): string | undefined =>
  element.shadowRoot!.querySelector<HTMLElement>('[data-workspace-tab][aria-selected="true"]')?.dataset.workspaceTab;

describe("persist-panels set after connect", () => {
  it("enters the remembered workspace: the property, the attribute and the page agree", () => {
    writePanelMemory(KEY, { panel: null, propsCollapsed: false, workspace: "logic" });
    const element = mount();
    expect(element.workspace).toBe("form");
    const heard: string[] = [];
    element.addEventListener("builder-workspace-change", (event) =>
      heard.push((event as CustomEvent<{ workspace: string }>).detail.workspace)
    );
    element.setAttribute("persist-panels", KEY);
    expect(element.workspace).toBe("logic");
    expect(element.getAttribute("workspace")).toBe("logic");
    expect(drawn(element)).toBe("logic");
    expect(selectedTab(element)).toBe("logic");
    expect(heard).toEqual(["logic"]);
    // And back: the author's switch to Form is a real switch.
    expect(element.setWorkspace("form")).toBe(true);
    expect(drawn(element)).toBe("form");
  });

  it("is held behind the unsaved-edits prompt like any switch, and stays put when the author stays", () => {
    writePanelMemory(KEY, { panel: null, propsCollapsed: false, workspace: "logic" });
    const element = mount();
    element.controller.select("fullName");
    element.controller.setDraftProperty("fullName", "label", "Changed");
    element.setAttribute("persist-panels", KEY);
    expect(element.controller.unsavedChangesPrompt()).toBeTruthy();
    expect(element.workspace).toBe("form");
    expect(element.getAttribute("workspace")).toBe("form");
    expect(drawn(element)).toBe("form");
  });
});
