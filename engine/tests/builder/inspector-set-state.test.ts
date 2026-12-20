import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  buildInspectorIndex,
  type InspectorEntry,
  type InspectorIndexInput
} from "../../form-engine/builder/property-editor/inspector-index-model.js";
import {
  drawnInspectorModel,
  PATTERN_PRESET_PATH,
  type InspectorControl,
  type InspectorModel
} from "../../form-engine/builder/property-editor/inspector-model.js";
import { STYLE_SECTION_IDS } from "../../form-engine/builder/web-component/shared/properties-panel.js";
import { EMAIL_PRESET_PATTERN } from "../../form-engine/core/schema/control-hints.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * Whether each row of the inspector index is set: the subject stores a value for it, its draft
 * included. A setting is set when its property path holds a value in the configuration, whatever
 * its control; a rule when it is on; a Style option when one of its classes is on the component.
 * Each thing once: the Format box rather than the Pattern it wrote, a Look rather than CSS classes
 * that hold only its class. The about card's rows are never set. Each row also says whether its
 * value is a change not applied.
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
        { id: "box", type: "panel", configuration: { label: "Box" }, children: { content: [] } }
      ]
    }
  };
}

function controllerOf(root: ComponentNode = form()): BuilderController {
  return new BuilderController({ initialRoot: root, componentDefinitions: AGENT_BUILDER_DEFINITIONS });
}

/** What a component's panel hands the index, with what it stores read from the controller: the draft, and as applied. */
function inputOf(
  controller: BuilderController,
  id: string,
  extra: Partial<InspectorIndexInput> = {}
): InspectorIndexInput {
  return {
    tabs: ["properties", "style", "rules"],
    model: drawnInspectorModel(controller.inspectorModel(id)!),
    styleSectionIds: STYLE_SECTION_IDS,
    about: [
      { key: "id", label: "ID", set: true },
      { key: "savedAs", label: "Saves to", set: true }
    ],
    stored: {
      configuration: controller.editedNode(id)!.configuration,
      applied: controller.snapshotNode(id)!.configuration
    },
    ...extra
  };
}

/** The rows set, as `kind:key`. */
const setKeys = (entries: readonly InspectorEntry[]): string[] =>
  entries.filter((entry) => entry.isSet).map((entry) => `${entry.kind}:${entry.key}`);

const entryOf = (entries: readonly InspectorEntry[], kind: string, key: string): InspectorEntry =>
  entries.find((entry) => entry.kind === kind && entry.key === key)!;

describe("whether a row of the inspector index is set", () => {
  it("sets a setting whose property path holds a value, whatever its control, and no other", () => {
    const controls: Array<[InspectorControl, string]> = [
      ["localized-text", "description"],
      ["messages", "messages"],
      ["select", "inputmode"],
      ["chrome", "chrome.header"],
      ["checkbox", "required"],
      ["text", "placeholder"],
      ["number", "maxLength"],
      ["options", "options"],
      ["file", "image.src"],
      ["formula", "content.formula"],
      ["value-map", "valueMap"],
      ["expression", "calc"]
    ];
    const model: InspectorModel = {
      nodeType: "anything",
      mode: "replace",
      sections: [
        {
          id: "content",
          title: "Content",
          fields: controls.map(([control, path]) => ({
            propertyPath: path,
            label: path,
            control,
            value: undefined,
            choices: [],
            ...(control === "value-map" ? { valueMap: { rows: [], targets: [] } } : {})
          }))
        }
      ]
    } as unknown as InspectorModel;
    const stored = {
      description: "Shown under the label.",
      messages: { required: "Fill this in" },
      inputmode: "email",
      chrome: { header: [{ id: "logo", type: "image" }] },
      required: true,
      placeholder: "name@example.com",
      maxLength: 80,
      options: [{ value: "a", label: "A" }],
      image: { src: "data:image/png;base64,AA==" },
      content: { formula: "1 + 1" },
      valueMap: { yes: "Y" },
      calc: { op: "add" }
    };
    const set = buildInspectorIndex({
      tabs: ["properties"],
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [],
      stored: { configuration: stored, applied: stored }
    });
    expect(set.map((entry) => [entry.key, entry.isSet, entry.notApplied])).toEqual(
      controls.map(([, path]) => [path, true, false])
    );
    const none = buildInspectorIndex({
      tabs: ["properties"],
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [],
      stored: { configuration: {}, applied: {} }
    });
    expect(setKeys(none)).toEqual([]);
    // A part of a path set does not set the path under it.
    const partly = buildInspectorIndex({
      tabs: ["properties"],
      model,
      styleSectionIds: STYLE_SECTION_IDS,
      about: [],
      stored: { configuration: { chrome: { footer: [] } }, applied: {} }
    });
    expect(setKeys(partly)).toEqual([]);
    // Nothing handed over: nothing is set.
    expect(
      setKeys(buildInspectorIndex({ tabs: ["properties"], model, styleSectionIds: STYLE_SECTION_IDS, about: [] }))
    ).toEqual([]);
  });

  it("sets a field just added by its Label, and never the about card's ID or Saves to", () => {
    const controller = controllerOf();
    const entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(setKeys(entries)).toEqual(["field:label"]);
    expect(entryOf(entries, "about", "id").isSet).toBe(false);
    expect(entryOf(entries, "about", "savedAs").isSet).toBe(false);
    expect(entries.some((entry) => entry.notApplied)).toBe(false);
  });

  it("reads the draft: a value typed is set and not applied; put back to its default or emptied it is not set", () => {
    const controller = controllerOf();
    controller.setDraftProperty("fullName", "placeholder", "Jane Doe");
    controller.setDraftProperty("fullName", "required", true);
    let entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(setKeys(entries)).toEqual(["field:label", "field:placeholder", "field:required"]);
    expect(entryOf(entries, "field", "placeholder").notApplied).toBe(true);
    expect(entryOf(entries, "field", "label").notApplied).toBe(false);

    // Back to the default (not required) and emptied: the draft no longer stores them.
    controller.setDraftProperty("fullName", "required", false);
    controller.setDraftProperty("fullName", "placeholder", "");
    entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(setKeys(entries)).toEqual(["field:label"]);
    expect(entries.some((entry) => entry.notApplied)).toBe(false);

    // An applied value emptied in the draft: the draft stores the empty text, which Apply writes.
    // Empty text is no value, so it is not set, and it is a change not applied; applied, it is
    // neither. An applied tick unticked is stored as false, which is a value.
    controller.setDraftProperty("fullName", "placeholder", "Jane Doe");
    controller.setDraftProperty("fullName", "required", true);
    controller.commitDraft("fullName");
    controller.setDraftProperty("fullName", "placeholder", "");
    controller.setDraftProperty("fullName", "required", false);
    entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(entryOf(entries, "field", "placeholder")).toMatchObject({ isSet: false, notApplied: true });
    expect(entryOf(entries, "field", "required")).toMatchObject({ isSet: true, notApplied: true });
    controller.commitDraft("fullName");
    entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(entryOf(entries, "field", "placeholder")).toMatchObject({ isSet: false, notApplied: false });
    expect(setKeys(entries)).toEqual(["field:label", "field:required"]);
    // Typed again it is set and not applied; emptied again it is as applied.
    controller.setDraftProperty("fullName", "placeholder", "Jane Doe");
    entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(entryOf(entries, "field", "placeholder")).toMatchObject({ isSet: true, notApplied: true });
    controller.setDraftProperty("fullName", "placeholder", "");
    entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(entryOf(entries, "field", "placeholder")).toMatchObject({ isSet: false, notApplied: false });
  });

  it("sets the Format box, not the Pattern, while the Pattern is a preset's; a pattern of the author's own is the Pattern", () => {
    const controller = controllerOf();
    controller.setDraftProperty("fullName", "pattern", EMAIL_PRESET_PATTERN);
    let entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(entryOf(entries, "field", PATTERN_PRESET_PATH)).toMatchObject({ isSet: true, notApplied: true });
    expect(entryOf(entries, "field", "pattern").isSet).toBe(false);
    expect(entryOf(entries, "field", "pattern").label).toBe("Pattern");

    controller.setDraftProperty("fullName", "pattern", "[A-Z]{2}");
    entries = buildInspectorIndex(inputOf(controller, "fullName"));
    expect(entryOf(entries, "field", PATTERN_PRESET_PATH).isSet).toBe(false);
    expect(entryOf(entries, "field", "pattern")).toMatchObject({ isSet: true, notApplied: true });
  });

  it("sets a Look when its class is on the component, and CSS classes only when they hold a class of no Style option", () => {
    // The engine's fixtures draw CSS classes on a field, not on a Panel: the field stands in for it.
    const controller = controllerOf();
    const styleOptions = {
      label: "Style options",
      rows: [
        {
          key: "group:panel-look",
          label: "Look",
          choices: ["Plain", "Card"],
          classes: ["panel-plain", "panel-card"]
        },
        { key: "option:wide", label: "Wide", classes: ["wide"] }
      ]
    };
    controller.setDraftProperty("fullName", "cssClass", "panel-card");
    let entries = buildInspectorIndex(inputOf(controller, "fullName", { styleOptions }));
    expect(setKeys(entries)).toEqual(["field:label", "styleOption:group:panel-look"]);
    expect(entryOf(entries, "styleOption", "group:panel-look").notApplied).toBe(true);
    expect(entryOf(entries, "styleOption", "option:wide")).toMatchObject({ isSet: false, notApplied: false });
    // The box still holds the class; it is the Look that is listed for it.
    expect(entryOf(entries, "field", "cssClass").notApplied).toBe(true);

    controller.setDraftProperty("fullName", "cssClass", "panel-card wide");
    entries = buildInspectorIndex(inputOf(controller, "fullName", { styleOptions }));
    expect(setKeys(entries)).toEqual(["field:label", "styleOption:group:panel-look", "styleOption:option:wide"]);

    // A class of no Style option: the box is set too.
    controller.setDraftProperty("fullName", "cssClass", "panel-card my-own");
    entries = buildInspectorIndex(inputOf(controller, "fullName", { styleOptions }));
    expect(setKeys(entries)).toEqual(["field:label", "styleOption:group:panel-look", "field:cssClass"]);

    // Without a Style tab no option stands in for the class: the box is set.
    controller.setDraftProperty("fullName", "cssClass", "panel-card");
    entries = buildInspectorIndex(inputOf(controller, "fullName", { styleOptions, tabs: ["properties", "rules"] }));
    expect(setKeys(entries)).toEqual(["field:label", "field:cssClass"]);
  });

  it("sets a rule while it is on, once, and a row of the panel's own as the panel says, never the line to Languages", () => {
    const controller = controllerOf();
    const entries = buildInspectorIndex(
      inputOf(controller, "fullName", {
        rules: [
          { key: "visibleWhen", label: "Visible when", set: true, notApplied: true },
          { key: "requiredWhen", label: "Required when", set: false }
        ],
        pointer: { label: "Translated in French" }
      })
    );
    expect(setKeys(entries)).toEqual(["field:label", "rule:visibleWhen"]);
    expect(entryOf(entries, "rule", "visibleWhen").notApplied).toBe(true);
    expect(entryOf(entries, "pointer", "pointer").isSet).toBe(false);

    const root = buildInspectorIndex({
      tabs: ["properties"],
      model: drawnInspectorModel(controller.inspectorModel("root")!),
      styleSectionIds: STYLE_SECTION_IDS,
      about: [],
      stored: {
        configuration: controller.editedNode("root")!.configuration,
        applied: controller.snapshotNode("root")!.configuration
      },
      formSections: [
        {
          id: "identity",
          label: "Identity",
          rows: [
            { key: "identity.id", label: "Form ID", set: true },
            { key: "identity.version", label: "Version", set: false }
          ]
        }
      ],
      modeSettings: [
        {
          id: "mode-journeys",
          label: "Journeys",
          rows: [{ key: "journeys.opensAs", label: "Opens as", set: true }],
          notes: [{ key: "order", label: "Order", set: true }]
        }
      ]
    });
    expect(setKeys(root)).toEqual(["field:title", "formSetting:identity.id", "modeSetting:journeys.opensAs"]);
  });
});
