// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { BuilderMode } from "../../form-engine/builder/web-component/shell/builder-modes.js";
import type { BuilderCommand } from "../../form-engine/builder/palette/palette-filter.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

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
      element.addEventListener("builder-workspace-change", (event) =>
        changes.push((event as CustomEvent).detail.workspace)
      );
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

/** A host's Journeys mode with two journeys: what it was asked to do is recorded, its add included. */
function journeysMode(): { mode: BuilderMode; activated: string[]; added: string[] } {
  const activated: string[] = [];
  const added: string[] = [];
  let selected = "a";
  const mode: BuilderMode = {
    id: "journeys",
    label: "Journeys",
    controller: new BuilderController({ initialRoot: formRoot() }),
    activate: () => void activated.push("activate"),
    documents: {
      list: () => [
        { id: "a", label: "Apply" },
        { id: "b", label: "Renew" }
      ],
      selectedId: () => selected,
      select: (id: string) => {
        selected = id;
      },
      add: () => void added.push("add"),
      subscribe: () => () => undefined
    }
  };
  return { mode, activated, added };
}

const paletteCommands = (element: DatumBuilderElement): BuilderCommand[] =>
  (element as unknown as { paletteCommands(): BuilderCommand[] }).paletteCommands();
const documentTabs = (element: DatumBuilderElement): Array<{ mode: BuilderMode }> =>
  (element as unknown as { documentTabs(): Array<{ mode: BuilderMode }> }).documentTabs();

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

const excludeJourneys: Array<[string, (element: DatumBuilderElement) => void]> = [
  ["the features list", (element) => (element.features = "minimal")],
  ["hidden-workspaces", (element) => element.setAttribute("hidden-workspaces", "journeys")]
];

describe("a designer whose workspace is excluded", () => {
  for (const [how, exclude] of excludeJourneys) {
    it(`is neither listed nor entered from the palette (${how})`, async () => {
      const element = mount();
      const { mode, activated, added } = journeysMode();
      element.addMode(mode);
      exclude(element);
      expect(element.availableWorkspaces()).not.toContain("journeys");
      const ids = paletteCommands(element).map((command) => command.id);
      expect(ids.filter((id) => id.includes("journeys"))).toEqual([]);
      expect(documentTabs(element).map((tab) => tab.mode.id)).not.toContain("journeys");
      expect(element.setMode("journeys")).toBe(false);
      expect(element.selectDocument("journeys", "b")).toBe(false);
      expect(element.newDocument("journeys")).toBe(false);
      await settle();
      expect(element.mode).toBe("form");
      expect(element.workspace).toBe("form");
      expect(activated).toEqual([]);
      expect(added).toEqual([]);
    });

    it(`is not entered by a held setMode or selectDocument answered after it was excluded (${how})`, async () => {
      const element = mount();
      const { mode, activated } = journeysMode();
      element.addMode(mode);
      for (const hold of [() => element.setMode("journeys"), () => element.selectDocument("journeys", "b")]) {
        draft(element);
        expect(hold()).toBe(false);
        exclude(element);
        element.controller.answerUnsavedChangesPrompt("discard");
        await settle();
        expect(element.mode).toBe("form");
        expect(element.workspace).toBe("form");
        element.removeAttribute("hidden-workspaces");
        element.features = undefined;
      }
      expect(activated).toEqual([]);
    });
  }

  it("is still entered while its workspace is offered", async () => {
    const element = mount();
    const { mode, activated } = journeysMode();
    element.addMode(mode);
    expect(paletteCommands(element).map((command) => command.id)).toContain("document:journeys:b");
    element.selectDocument("journeys", "b");
    await settle();
    expect(element.mode).toBe("journeys");
    expect(element.workspace).toBe("journeys");
    expect(activated).toEqual(["activate"]);
  });
});
