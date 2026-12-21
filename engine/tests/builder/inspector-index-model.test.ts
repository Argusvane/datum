import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  buildInspectorIndex,
  INSPECTOR_KEYWORDS,
  type InspectorEntry,
  type InspectorEntryTab,
  type InspectorIndexInput
} from "../../form-engine/builder/property-editor/inspector-index-model.js";
import { builderText } from "../../form-engine/builder/logic/builder-texts.js";
import { drawnInspectorModel, type InspectorModel } from "../../form-engine/builder/property-editor/inspector-model.js";
import { applicableRuleDescriptors } from "../../form-engine/builder/property-editor/rules-model.js";
import { STYLE_SECTION_IDS } from "../../form-engine/builder/web-component/shared/properties-panel.js";
import {
  createJourneyBuilderMode,
  type JourneyBuilderMode
} from "../../form-engine/builder/journey-designer/journey-builder-mode.js";
import { JOURNEY_PAGES_SLOT } from "../../form-engine/builder/journey-designer/journey-mode-model.js";
import type {
  BuilderModeContext,
  BuilderModeRules
} from "../../form-engine/builder/web-component/shell/builder-modes.js";
import type { JourneyConfiguration } from "../../form-engine/core/schema/journey.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * The inspector index: every row the inspector's tabs draw, as one list in the order the panel
 * draws them (tab, section, row), over the inspector model of a Text field, a Select, a Panel,
 * a Data grid, the form root and a journey's step. The engine has the field capabilities but not
 * the standard set's containers, so a Panel and a Data grid here have their content settings
 * alone; the builder's own tests list a Panel's and a Data grid's every row through the panel.
 */

function form(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: {
      content: [
        { id: "fullName", type: "text", configuration: { label: "Full name" } },
        { id: "country", type: "select", configuration: { label: "Country" } },
        { id: "box", type: "panel", configuration: { label: "Box" }, children: { content: [] } },
        {
          id: "items",
          type: "dataGrid",
          configuration: { label: "Items" },
          collection: {},
          children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
        },
        { id: "subscribe", type: "checkbox", configuration: { label: "Subscribe" } }
      ]
    }
  };
}

const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

/** The model as the panel draws it, for `id`. */
function modelOf(id: string, builder: BuilderController = controller): InspectorModel {
  return drawnInspectorModel(builder.inspectorModel(id)!);
}

/** What a component's panel hands the index: its three tabs, its about card, the rules its type offers. */
function componentInput(id: string, extra: Partial<InspectorIndexInput> = {}): InspectorIndexInput {
  const model = modelOf(id);
  return {
    tabs: ["properties", "style", "rules"],
    model,
    styleSectionIds: STYLE_SECTION_IDS,
    about: [
      { key: "id", label: "ID", help: "A name for the component." },
      { key: "savedAs", label: "Saves to", help: "Where the answer is stored." }
    ],
    rules: applicableRuleDescriptors(model.nodeType).map((rule) => ({
      key: rule.key,
      label: rule.label,
      help: rule.description
    })),
    ...extra
  };
}

/** The model's settings on a tab, by property path, in the model's order. */
function modelPaths(model: InspectorModel, tab: InspectorEntryTab, styleTab = true): string[] {
  return model.sections
    .filter((section) => (styleTab && STYLE_SECTION_IDS.has(section.id) ? "style" : "properties") === tab)
    .flatMap((section) => section.fields.map((field) => field.propertyPath));
}

const keysOf = (entries: readonly InspectorEntry[], kind: InspectorEntry["kind"], tab?: InspectorEntryTab): string[] =>
  entries.filter((entry) => entry.kind === kind && (tab === undefined || entry.tab === tab)).map((entry) => entry.key);

/** Each tab's entries come together, in the order the tabs are offered, and no key is listed twice in its kind. */
function expectWellFormed(entries: readonly InspectorEntry[], tabs: readonly InspectorEntryTab[]): void {
  const order = entries.map((entry) => tabs.indexOf(entry.tab));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  const seen = entries.map((entry) => `${entry.kind}:${entry.key}`);
  expect(new Set(seen).size).toBe(seen.length);
  // A row's everyday words are its text's, and a row the table names none for has none.
  for (const entry of entries) {
    const key = INSPECTOR_KEYWORDS[`${entry.kind}:${entry.key}`];
    expect(entry.keywords, `${entry.kind}:${entry.key}`).toEqual(key === undefined ? [] : builderText(key).split(", "));
  }
}

describe("buildInspectorIndex over a component", () => {
  it("lists a Text field's about rows, then every setting on its tab in the model's order, then its rules", () => {
    const input = componentInput("fullName");
    const entries = buildInspectorIndex(input);
    expectWellFormed(entries, input.tabs);
    const model = input.model!;
    expect(keysOf(entries, "about")).toEqual(["id", "savedAs"]);
    expect(entries.slice(0, 2).map((entry) => entry.tab)).toEqual(["properties", "properties"]);
    expect(keysOf(entries, "field", "properties")).toEqual(modelPaths(model, "properties"));
    expect(keysOf(entries, "field", "style")).toEqual(modelPaths(model, "style"));
    expect(entries.filter((entry) => entry.tab === "style").map((entry) => entry.label)).toEqual([
      "Hide label",
      "CSS classes",
      "PDF rendition",
      "Leave out of PDFs"
    ]);
    expect(keysOf(entries, "rule")).toEqual(applicableRuleDescriptors("text").map((rule) => rule.key));
    expect(entries.filter((entry) => entry.tab === "rules").every((entry) => entry.kind === "rule")).toBe(true);

    const required = entries.find((entry) => entry.key === "required")!;
    expect(required).toMatchObject({
      kind: "field",
      tab: "properties",
      sectionId: "validation",
      sectionLabel: "Validation"
    });
    const visible = entries.find((entry) => entry.key === "visibleWhen")!;
    expect(visible).toMatchObject({
      kind: "rule",
      tab: "rules",
      sectionId: "rules",
      sectionLabel: "",
      label: "Visible when"
    });
    expect(visible.help).toBe(
      applicableRuleDescriptors("text").find((rule) => rule.key === "visibleWhen")!.description
    );
  });

  it("gives a select its choices' labels, a setting its description and its choices' as help, and nothing where it has none", () => {
    const entries = buildInspectorIndex(componentInput("country"));
    const model = modelOf("country");
    const fields = model.sections.flatMap((section) => section.fields);
    for (const field of fields) {
      const entry = entries.find((candidate) => candidate.kind === "field" && candidate.key === field.propertyPath)!;
      const said = field.control === "select" ? field.choices.flatMap((choice) => choice.description ?? []) : [];
      const help = [field.description ?? "", ...said].filter((text) => text !== "").join(" ");
      expect(entry.label).toBe(field.label);
      expect(entry.choices).toEqual(field.control === "select" ? field.choices.map((choice) => choice.label) : []);
      expect(entry.help).toBe(help || undefined);
      expect("help" in entry).toBe(help !== "");
    }
    // When hidden's choices each say what they do, after its own help.
    const whenHidden = entries.find((entry) => entry.key === "hiddenValueBehavior")!;
    expect(whenHidden.help).toContain("Nothing is sent for the field");
    expect(fields.some((field) => field.control === "select" && field.choices.length > 0)).toBe(true);
    expect(fields.some((field) => field.control === "options")).toBe(true);
  });

  it("puts a Panel's Style options first on its Style tab, under their legend", () => {
    const entries = buildInspectorIndex(
      componentInput("box", {
        styleOptions: {
          label: "Style options",
          rows: [
            { key: "group:panel-look", label: "Look", choices: ["Plain", "Outlined", "Shaded", "Card"] },
            { key: "option:wide", label: "Wide", help: "Spans the row." }
          ]
        }
      })
    );
    const style = entries.filter((entry) => entry.tab === "style");
    expect(style.map((entry) => `${entry.kind}:${entry.key}`)).toEqual([
      "styleOption:group:panel-look",
      "styleOption:option:wide",
      ...modelPaths(modelOf("box"), "style").map((path) => `field:${path}`)
    ]);
    expect(style[0]).toMatchObject({
      sectionId: "styleOptions",
      sectionLabel: "Style options",
      label: "Look",
      choices: ["Plain", "Outlined", "Shaded", "Card"]
    });
    expect(style[1]!.help).toBe("Spans the row.");
    // Without a Style tab the options are not drawn, and neither are they listed.
    const noStyle = buildInspectorIndex(
      componentInput("box", {
        tabs: ["properties", "rules"],
        styleOptions: { label: "Style options", rows: [{ key: "option:wide", label: "Wide" }] }
      })
    );
    expect(keysOf(noStyle, "styleOption")).toEqual([]);
  });

  it("lists a Data grid's content settings, then the rules it offers, its row counts among them", () => {
    const input = componentInput("items");
    const entries = buildInspectorIndex(input);
    expectWellFormed(entries, input.tabs);
    expect(keysOf(entries, "about")).toEqual(["id", "savedAs"]);
    expect(keysOf(entries, "field", "properties")).toEqual(modelPaths(input.model!, "properties"));
    expect(keysOf(entries, "field", "properties")).toEqual(["label", "description"]);
    expect(entries.find((entry) => entry.key === "label")).toMatchObject({
      kind: "field",
      sectionId: "content",
      sectionLabel: "Content"
    });
    const rules = applicableRuleDescriptors("dataGrid");
    expect(keysOf(entries, "rule")).toEqual(rules.map((rule) => rule.key));
    expect(keysOf(entries, "rule")).toEqual(expect.arrayContaining(["minRows", "maxRows"]));
    expect(entries.find((entry) => entry.key === "minRows")).toMatchObject({
      kind: "rule",
      tab: "rules",
      label: rules.find((rule) => rule.key === "minRows")!.label
    });
  });

  it("keeps the Style sections on the Field tab when the subject offers no Style tab, and lists no rules without a Logic tab", () => {
    const input = componentInput("fullName", { tabs: ["properties"] });
    const entries = buildInspectorIndex(input);
    expect(entries.every((entry) => entry.tab === "properties")).toBe(true);
    expect(keysOf(entries, "field")).toEqual(modelPaths(input.model!, "properties", false));
    expect(keysOf(entries, "rule")).toEqual([]);
  });

  it("draws the pointer once, at the end of the last section that holds a text on the first tab that has one", () => {
    const pointer = { label: "Translated in Français" };
    const entries = buildInspectorIndex(componentInput("fullName", { pointer }));
    const at = entries.findIndex((entry) => entry.kind === "pointer");
    expect(entries.filter((entry) => entry.kind === "pointer")).toHaveLength(1);
    // Note on paper is the last text, in On paper.
    expect(entries[at]).toMatchObject({ key: "pointer", tab: "properties", sectionId: "print", label: pointer.label });
    expect(entries[at - 1]!.key).toBe("print.note");
    expect(entries[at + 1]!.tab).not.toBe("properties");
    expect(buildInspectorIndex(componentInput("fullName")).some((entry) => entry.kind === "pointer")).toBe(false);

    // A tab with no text before one that has some: the pointer goes where the text is.
    const model = modelOf("fullName");
    const onlyStyleText: InspectorModel = {
      ...model,
      sections: model.sections.map((section) =>
        STYLE_SECTION_IDS.has(section.id)
          ? section
          : { ...section, fields: section.fields.filter((field) => field.control !== "localized-text") }
      )
    };
    const styled = onlyStyleText.sections.find((section) => section.id === "presentation")!;
    styled.fields = [...styled.fields, { ...model.sections[0]!.fields[0]!, propertyPath: "styleText" }];
    const moved = buildInspectorIndex(componentInput("fullName", { model: onlyStyleText, pointer }));
    expect(moved.find((entry) => entry.kind === "pointer")).toMatchObject({ tab: "style", sectionId: "presentation" });
  });

  it("lists no settings for a model that has none, and leaves out a value map with nothing to draw", () => {
    const model = modelOf("fullName");
    const none = buildInspectorIndex(componentInput("fullName", { model: { ...model, mode: "none" } }));
    expect(keysOf(none, "field")).toEqual([]);
    expect(keysOf(none, "about")).toEqual(["id", "savedAs"]);

    const withMap: InspectorModel = {
      ...model,
      sections: [
        {
          id: "content",
          title: undefined,
          fields: [
            { ...model.sections[0]!.fields[0]!, propertyPath: "map", control: "value-map" },
            { ...model.sections[0]!.fields[0]!, propertyPath: "label" }
          ]
        }
      ]
    };
    const mapped = buildInspectorIndex(componentInput("fullName", { model: withMap }));
    expect(keysOf(mapped, "field")).toEqual(["label"]);
    // A section with no title is the panel's "Properties".
    expect(mapped.find((entry) => entry.key === "label")!.sectionLabel).toBe("Properties");
  });
});

describe("buildInspectorIndex over the form root", () => {
  it("lists the root's sections, then its own sections, then each mode's chosen rows and the rows that only say something", () => {
    const model = modelOf("root");
    const input: InspectorIndexInput = {
      tabs: ["properties", "rules"],
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [{ key: "id", label: "ID" }],
      formSections: [
        {
          id: "identity",
          label: "Identity",
          rows: [
            { key: "identity.id", label: "Form ID" },
            { key: "identity.version", label: "Version" }
          ]
        },
        {
          id: "formulas",
          label: "Formulas",
          rows: [{ key: "formulaErrors", label: "Formula errors", choices: ["Fail", "Warn"] }]
        }
      ],
      modeSettings: [
        {
          id: "mode-pdf",
          label: "PDF",
          rows: [{ key: "pdf.default", label: "Default layout", choices: ["Letter"] }],
          notes: [{ key: "pdf.order", label: "Which layout prints", help: "Letter, else Summary." }]
        }
      ],
      rules: applicableRuleDescriptors("form").map((rule) => ({
        key: rule.key,
        label: rule.label,
        help: rule.description
      }))
    };
    const entries = buildInspectorIndex(input);
    expectWellFormed(entries, input.tabs);
    expect(entries.map((entry) => `${entry.kind}:${entry.key}`)).toEqual([
      "about:id",
      ...modelPaths(model, "properties", false).map((path) => `field:${path}`),
      "formSetting:identity.id",
      "formSetting:identity.version",
      "formSetting:formulaErrors",
      "modeSetting:pdf.default",
      "modeNote:pdf.order",
      ...applicableRuleDescriptors("form").map((rule) => `rule:${rule.key}`)
    ]);
    expect(entries.find((entry) => entry.key === "formulaErrors")).toMatchObject({
      sectionId: "formulas",
      sectionLabel: "Formulas",
      choices: ["Fail", "Warn"]
    });
    expect(entries.find((entry) => entry.key === "pdf.order")).toMatchObject({
      sectionId: "mode-pdf",
      sectionLabel: "PDF",
      help: "Letter, else Summary."
    });
  });
});

describe("buildInspectorIndex over a journey's step", () => {
  function context(): BuilderModeContext {
    return {
      host: {} as HTMLElement,
      root: {} as ShadowRoot,
      showCanvasSurface: () => undefined,
      holdForInspector: (run) => (run(), true)
    };
  }

  async function journeyMode(): Promise<JourneyBuilderMode> {
    const journey = {
      journeys: [
        {
          id: "intake",
          name: "Intake",
          pages: [
            { id: "about", title: "About you", components: ["fullName"], routes: [{ when: "subscribe", to: "more" }] },
            { id: "more", title: "More", components: ["country"] }
          ]
        }
      ]
    } as unknown as JourneyConfiguration;
    const mode = createJourneyBuilderMode({
      form: new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS }),
      journey,
      onChange: () => undefined,
      onError: () => undefined
    });
    await mode.activate?.(context());
    return mode;
  }

  it("lists the step's settings, its folded Wording among them, and its ways in place of its rules", async () => {
    const mode = await journeyMode();
    const step = mode.controller.snapshot().children![JOURNEY_PAGES_SLOT]![0]!;
    const source = mode.inspector!.rules as BuilderModeRules;
    const ways = source.ways!(step.id)!;
    const model = modelOf(step.id, mode.controller);
    const input: InspectorIndexInput = {
      tabs: ["properties", "rules"],
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [],
      rules: source
        .descriptors(step.type)
        .map((rule) => ({ key: rule.key, label: rule.label, help: rule.description })),
      ways: ways.rows.map((row, index) => ({ key: `way:${index}`, label: row.title, help: row.reads }))
    };
    const entries = buildInspectorIndex(input);
    expectWellFormed(entries, input.tabs);
    expect(keysOf(entries, "field")).toEqual(modelPaths(model, "properties", false));
    expect(model.sections.find((section) => section.id === "wording")?.folded).toBe(true);
    expect(entries.some((entry) => entry.sectionId === "wording")).toBe(true);
    expect(keysOf(entries, "rule")).toEqual([]);
    expect(entries.filter((entry) => entry.tab === "rules").map((entry) => entry.label)).toEqual(
      ways.rows.map((row) => row.title)
    );
    expect(entries.find((entry) => entry.key === "way:0")!.help).toBe(ways.rows[0]!.reads);
    expect("help" in entries.find((entry) => entry.key === `way:${ways.rows.length - 1}`)!).toBe(false);
  });
});
