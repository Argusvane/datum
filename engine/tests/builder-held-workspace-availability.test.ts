// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { defineDatumBuilderElement, type DatumBuilderElement } from "../form-engine/builder/web-component/default-builder-element.js";
import type { ComponentNode } from "../form-engine/core/schema/types.js";

/*
 * A workspace switch held behind the unsaved-edits prompt runs when the author answers it. The
 * host may have taken the workspace away meanwhile (`features`, `hidden-workspaces`), and an
 * excluded workspace is never entered, and its chunk never fetched: the answer then lands nothing.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

function formRoot(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: { content: [{ id: "fullName", type: "text", configuration: { label: "Full name" } }] }
  };
}

function mount(): DatumBuilderElement {
  const element = document.createElement("datum-builder") as DatumBuilderElement;
  element.options = { initialRoot: formRoot(), componentTypes: [{ type: "text", label: "Text" }] };
  document.body.append(element);
  return element;
}

/** An inspector draft on the form, so a leave is held behind the prompt. */
function draft(element: DatumBuilderElement): void {
  element.controller.select("fullName");
  element.controller.setDraftProperty("fullName", "label", "Your name");
}

const takeAway: Array<[string, (element: DatumBuilderElement) => void]> = [
  ["the features list", (element) => (element.features = "minimal")],
  ["hidden-workspaces", (element) => element.setAttribute("hidden-workspaces", "languages logic data print")]
];

describe("a workspace switch held behind the prompt, the workspace taken away meanwhile", () => {
  for (const [how, hide] of takeAway) {
    it(`setWorkspace: a Discard enters no workspace ${how} took away`, () => {
      const element = mount();
      const changes: string[] = [];
      element.addEventListener("builder-workspace-change", (event) => changes.push((event as CustomEvent).detail.workspace));
      draft(element);
      expect(element.setWorkspace("languages")).toBe(false);
      hide(element);
      expect(element.availableWorkspaces()).not.toContain("languages");
      element.controller.answerUnsavedChangesPrompt("discard");
      expect(element.workspace).toBe("form");
      expect(changes).toEqual([]);
      expect(element.shadowRoot!.querySelector<HTMLElement>("[data-languages-host]")?.hidden ?? true).toBe(true);
    });

    it(`the panel setter: a Discard enters no workspace ${how} took away`, () => {
      const element = mount();
      draft(element);
      element.panel = "variables";
      expect(element.controller.unsavedChangesPrompt()).toBeDefined();
      hide(element);
      expect(element.availableWorkspaces()).not.toContain("logic");
      element.controller.answerUnsavedChangesPrompt("discard");
      expect(element.workspace).toBe("form");
    });
  }

  it("still enters a workspace that is offered when the answer comes", () => {
    const element = mount();
    draft(element);
    expect(element.setWorkspace("logic")).toBe(false);
    element.controller.answerUnsavedChangesPrompt("discard");
    expect(element.workspace).toBe("logic");
  });
});
