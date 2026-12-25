import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  buildInspectorIndex,
  type InspectorEntryTab,
  type InspectorIndexInput
} from "../../form-engine/builder/property-editor/inspector-index-model.js";
import { drawnInspectorModel, type InspectorModel } from "../../form-engine/builder/property-editor/inspector-model.js";
import { buildRuleEditorState } from "../../form-engine/builder/property-editor/rules-model.js";
import {
  inspectorEntryHtml,
  inspectorGroupHtml,
  inspectorTabGroups,
  panelDrawContext,
  propertiesPanelHtml,
  STYLE_SECTION_IDS,
  styleOptionRows,
  type PanelEntry,
  type PropertiesPanelOptions
} from "../../form-engine/builder/web-component/shared/properties-panel.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The inspector's tabs draw their rows one entry at a time, inside groups: what a row draws on
 * its own is what the tab draws for it, an entry carries the kind and key the inspector index
 * lists it under, and a Style option group drawn apart from the others names its help as it
 * does among them.
 */

function form(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: {
      content: [
        { id: "fullName", type: "text", configuration: { label: "Full name", required: true } },
        { id: "box", type: "panel", configuration: { label: "Box" }, children: { content: [] } }
      ]
    }
  };
}

const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

function modelOf(id: string): InspectorModel {
  return drawnInspectorModel(controller.inspectorModel(id)!);
}

const STYLE_CHOICES: NonNullable<PropertiesPanelOptions["styleOptions"]>["choices"] = [
  { name: "panel-plain", label: "Plain", group: "panel-look" },
  { name: "panel-card", label: "Card", description: "A border and a surface.", group: "panel-look" },
  { name: "x-narrow", label: "Narrow", description: "Narrow it.", group: "a b", groupLabel: "Width" },
  { name: "x-wide", label: "Wide", group: "a b" },
  { name: "y-one", label: "One", description: "The first.", group: "a-b" },
  { name: "y-two", label: "Two", group: "a-b" },
  { name: "lone", label: "Lone", description: "A toggle on its own." }
];

/** A Text field's panel: its about card, a problem, a note, the pointer, Style options and two rules. */
function fieldOptions(tab: PropertiesPanelOptions["tab"]): PropertiesPanelOptions {
  return {
    tab,
    idEditable: true,
    isRoot: false,
    splitStyle: true,
    dataPath: "fullName",
    problems: [{ target: "label", message: "Say what to ask." }],
    notes: [{ target: "placeholder", message: "A hint is not a label.", severity: "warning" }],
    translationCoverage: [{ code: "fr", label: "French", missing: 1 }],
    styleOptions: { choices: STYLE_CHOICES, active: ["panel-card", "lone"] },
    rules: {
      states: [buildRuleEditorState("visibleWhen", "subscribe"), buildRuleEditorState("requiredWhen", undefined)],
      openRules: new Set(),
      errors: new Map()
    }
  };
}

/** The form root's panel: its own sections and a mode's chosen and said rows. */
function rootOptions(tab: PropertiesPanelOptions["tab"]): PropertiesPanelOptions {
  return {
    tab,
    idEditable: false,
    isRoot: true,
    identity: {
      value: { id: "intake", version: "1.0.0", schemaVersion: "1" },
      problems: { version: "Not a version." }
    },
    formulaSettings: { value: "warn" },
    assistantsSettings: { value: "allowed", managed: false },
    modeSettings: [
      {
        mode: "pdf",
        title: "PDF",
        rows: [
          {
            id: "pdf.layout",
            label: "Which layout prints",
            description: "The layout a download uses.",
            choices: [{ value: "letter", label: "Letter" }],
            value: "letter",
            open: { label: "Open PDF" }
          }
        ],
        readOnlyRows: [
          { id: "pdf.note", label: "Layouts", note: "Two layouts.", open: { label: "Open", document: "x" } }
        ]
      },
      { mode: "empty", title: "Nothing", rows: [] }
    ],
    rules: { states: [buildRuleEditorState("visibleWhen", undefined)], openRules: new Set(), errors: new Map() }
  };
}

/** Each group a tab draws, and each row in it, drawn on its own, is found as it is in the tab's markup. */
function expectDrawnAlone(
  model: InspectorModel,
  node: ComponentNode,
  options: (tab: PropertiesPanelOptions["tab"]) => PropertiesPanelOptions,
  tabs: readonly InspectorEntryTab[]
): void {
  for (const tab of tabs) {
    const html = propertiesPanelHtml(model, node, options(tab));
    const context = panelDrawContext(model, node, options(tab));
    const groups = inspectorTabGroups(tab, model, context);
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(html).toContain(inspectorGroupHtml(group, context));
      for (const entry of group.entries) {
        expect(html).toContain(inspectorEntryHtml(entry, context));
      }
    }
  }
}

/** The entries a tab's groups hold that draw something, as `kind key`, tab by tab. */
function drawnEntries(
  model: InspectorModel,
  node: ComponentNode,
  options: (tab: PropertiesPanelOptions["tab"]) => PropertiesPanelOptions,
  tabs: readonly InspectorEntryTab[]
): string[] {
  return tabs.flatMap((tab) => {
    const context = panelDrawContext(model, node, options(tab));
    return inspectorTabGroups(tab, model, context)
      .flatMap((group) => group.entries)
      .filter((entry: PanelEntry) => inspectorEntryHtml(entry, context) !== "")
      .map((entry) => `${tab} ${entry.kind} ${entry.key}`);
  });
}

describe("the inspector's rows, drawn one entry at a time", () => {
  it("draws each of a Text field's rows on its own as its tab draws it", () => {
    const node = controller.snapshotNode("fullName")!;
    expectDrawnAlone(modelOf("fullName"), node, fieldOptions, ["properties", "style", "rules"]);
  });

  it("draws each of the form root's rows on its own as its tab draws it, its own sections and a mode's included", () => {
    const node = controller.snapshot();
    expectDrawnAlone(modelOf("root"), node, rootOptions, ["properties", "rules"]);
    const context = panelDrawContext(modelOf("root"), node, rootOptions("properties"));
    const groups = inspectorTabGroups("properties", modelOf("root"), context);
    // A mode with no rows draws no section.
    expect(groups.filter((group) => group.kind === "modeSection").map((group) => group.mode)).toEqual(["pdf"]);
    expect(groups.filter((group) => group.kind === "formSection").map((group) => group.id)).toEqual([
      "identity",
      "formulas",
      "assistants"
    ]);
  });

  it("draws a step's ways on their own as its Logic tab draws them", () => {
    const node = controller.snapshotNode("fullName")!;
    const rules = {
      states: [],
      openRules: new Set<string>(),
      errors: new Map<string, string>(),
      ways: {
        note: "Tried in order.",
        rows: [
          { title: "1 · Go to Contact", reads: "subscribe is on", open: () => {} },
          { title: "Otherwise · Finish" }
        ],
        newRule: { label: "New rule", run: () => {} }
      }
    };
    const options = (tab: PropertiesPanelOptions["tab"]): PropertiesPanelOptions => ({ ...fieldOptions(tab), rules });
    expectDrawnAlone(modelOf("fullName"), node, options, ["rules"]);
    // The tab is the ways' line, the ways in order, then New rule.
    const tab = propertiesPanelHtml(modelOf("fullName"), node, options("rules"));
    expect(tab.startsWith('<p class="rules-note">Tried in order.</p>')).toBe(true);
    expect(tab).toContain("1 · Go to Contact");
    expect(tab).toContain("Otherwise · Finish");
    expect(tab).toContain("New rule");
    expect(tab.indexOf("1 · Go to Contact")).toBeLessThan(tab.indexOf("Otherwise · Finish"));
    expect(tab.indexOf("Otherwise · Finish")).toBeLessThan(tab.indexOf("New rule"));
    expect(drawnEntries(modelOf("fullName"), node, options, ["rules"])).toEqual(["rules way way:0", "rules way way:1"]);
  });

  it("gives each entry the kind and key the inspector index lists it under, in the same order", () => {
    const model = modelOf("fullName");
    const node = controller.snapshotNode("fullName")!;
    const style = styleOptionRows(fieldOptions("style").styleOptions);
    const input: InspectorIndexInput = {
      tabs: ["properties", "style", "rules"],
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [
        { key: "id", label: "ID" },
        { key: "savedAs", label: "Saves to" }
      ],
      rules: fieldOptions("rules").rules!.states.map((state) => ({ key: state.key, label: state.descriptor.label })),
      ...(style ? { styleOptions: style } : {}),
      pointer: { label: "French: 1 missing" }
    };
    expect(drawnEntries(model, node, fieldOptions, ["properties", "style", "rules"])).toEqual(
      buildInspectorIndex(input).map((entry) => `${entry.tab} ${entry.kind} ${entry.key}`)
    );

    const rootModel = modelOf("root");
    const root = controller.snapshot();
    const rootInput: InspectorIndexInput = {
      tabs: ["properties", "rules"],
      model: rootModel,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [{ key: "id", label: "ID" }],
      formSections: [
        {
          id: "identity",
          label: "Identity",
          rows: ["identity.id", "identity.version", "identity.schemaVersion"].map((key) => ({ key, label: key }))
        },
        { id: "formulas", label: "Formulas", rows: [{ key: "formulaErrors", label: "Formula errors" }] },
        { id: "assistants", label: "Browser assistants", rows: [{ key: "agentTools", label: "Assistants" }] }
      ],
      modeSettings: [
        {
          id: "mode-pdf",
          label: "PDF",
          rows: [{ key: "pdf.layout", label: "Which layout prints" }],
          notes: [{ key: "pdf.note", label: "Layouts" }]
        }
      ],
      rules: [{ key: "visibleWhen", label: "Visible when" }]
    };
    expect(drawnEntries(rootModel, root, rootOptions, ["properties", "rules"])).toEqual(
      buildInspectorIndex(rootInput).map((entry) => `${entry.tab} ${entry.kind} ${entry.key}`)
    );
  });
});

describe("the Style options, a block at a time", () => {
  const ids = (html: string): string[] => [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]!);

  it("draws each group and toggle alone as it draws among the others, and no two share a help id", () => {
    const node = controller.snapshotNode("box")!;
    const options: PropertiesPanelOptions = {
      ...fieldOptions("style"),
      styleOptions: { choices: STYLE_CHOICES, active: ["panel-card"] }
    };
    const context = panelDrawContext(modelOf("box"), node, options);
    const [group] = inspectorTabGroups("style", modelOf("box"), context);
    expect(group?.kind).toBe("styleOptions");
    const all = inspectorGroupHtml(group!, context);
    const alone = group!.entries.map((entry) => inspectorEntryHtml(entry, context));
    expect(group!.entries.map((entry) => entry.key)).toEqual([
      "group:panel-look",
      "group:a b",
      "group:a-b",
      "option:lone"
    ]);
    for (const block of alone) {
      expect(all).toContain(block);
    }
    const helpIds = ids(all);
    expect(new Set(helpIds).size).toBe(helpIds.length);
    // Groups whose names differ only in a character an id cannot carry still name their help apart.
    expect(ids(alone[1]!).filter((id) => ids(alone[2]!).includes(id))).toEqual([]);
    for (const id of helpIds) {
      expect(all).toContain(`aria-describedby="${id}"`);
    }
  });
});
