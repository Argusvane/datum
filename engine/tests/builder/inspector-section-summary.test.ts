import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  buildInspectorIndex,
  sectionSummary,
  type InspectorEntry,
  type InspectorIndexInput
} from "../../form-engine/builder/property-editor/inspector-index-model.js";
import { drawnInspectorModel } from "../../form-engine/builder/property-editor/inspector-model.js";
import { STYLE_SECTION_IDS } from "../../form-engine/builder/web-component/shared/properties-panel.js";
import { EMAIL_PRESET_PATTERN } from "../../form-engine/core/schema/control-hints.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * What a folded section says of itself: the names of the rows in it that are set, and the names
 * of every row it holds, in the order the panel draws them, read from the inspector index.
 */

function form(configuration: Record<string, unknown>): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: { content: [{ id: "email", type: "text", configuration: { label: "Email", ...configuration } }] }
  };
}

function entriesOf(configuration: Record<string, unknown>, extra: Partial<InspectorIndexInput> = {}): InspectorEntry[] {
  const controller = new BuilderController({
    initialRoot: form(configuration),
    componentDefinitions: AGENT_BUILDER_DEFINITIONS
  });
  return buildInspectorIndex({
    tabs: ["properties", "style", "rules"],
    model: drawnInspectorModel(controller.inspectorModel("email")!),
    styleSectionIds: STYLE_SECTION_IDS,
    about: [
      { key: "id", label: "ID" },
      { key: "savedAs", label: "Saves to" }
    ],
    stored: {
      configuration: controller.editedNode("email")!.configuration,
      applied: controller.snapshotNode("email")!.configuration
    },
    ...extra
  });
}

describe("what a folded section says it holds", () => {
  it("names the rows that are set, in panel order, and every row it holds", () => {
    const entries = entriesOf({ tooltip: "As on the letter", description: "Where we reply" });
    expect(sectionSummary(entries, "properties", "content")).toEqual({
      set: ["Label", "Description", "Tooltip"],
      holds: ["Label", "Description", "Placeholder", "Tooltip"]
    });
  });

  it("names no row as set where nothing in the section holds a value", () => {
    expect(sectionSummary(entriesOf({}), "properties", "data")).toEqual({
      set: [],
      holds: ["Data key", "When hidden"]
    });
  });

  it("names each thing set once: the format chosen, not the pattern it wrote", () => {
    const entries = entriesOf({ pattern: EMAIL_PRESET_PATTERN, required: true });
    expect(sectionSummary(entries, "properties", "validation").set).toEqual(["Required", "Check the answer as"]);
  });

  it("reads the section on the tab asked for, so a section of the Style tab is not the Field tab's", () => {
    const entries = entriesOf({ cssClass: "wide" });
    expect(sectionSummary(entries, "style", "presentation")).toEqual({
      set: ["CSS classes"],
      holds: ["Hide label", "CSS classes"]
    });
    expect(sectionSummary(entries, "properties", "presentation")).toEqual({ set: [], holds: [] });
  });

  it("leaves out the line pointing to Languages, which is not a setting", () => {
    // The line sits at the end of the last section that holds a text: On paper, with its Note on paper.
    const entries = entriesOf({ print: { note: "Sign below" } }, { pointer: { label: "Translated in French" } });
    expect(entries.some((entry) => entry.kind === "pointer" && entry.sectionId === "print")).toBe(true);
    expect(sectionSummary(entries, "properties", "print")).toEqual({
      set: ["Note on paper"],
      holds: ["Shown", "Start on a new page", "When a rule hides it", "Note on paper"]
    });
  });

  it("says nothing of a section the index does not list", () => {
    expect(sectionSummary(entriesOf({}), "properties", "nowhere")).toEqual({ set: [], holds: [] });
  });
});
