// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { buildInspectorIndex } from "../../form-engine/builder/property-editor/inspector-index-model.js";
import { drawnInspectorModel, type InspectorField } from "../../form-engine/builder/property-editor/inspector-model.js";
import {
  isShortBox,
  SETTING_PAIRS,
  sideBySide,
  type PairedSetting
} from "../../form-engine/builder/property-editor/setting-pairs-model.js";
import { inspectorSectionRowsHtml } from "../../form-engine/builder/web-component/shared/inspector-fields.js";
import { STYLE_SECTION_IDS } from "../../form-engine/builder/web-component/shared/properties-panel.js";
import { pdfComponentDefinitions } from "../../form-engine/render/pdf/pdf-components.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * Settings that go together and are short enough to share a row (Min length and Max length): which
 * two pair, from the table by property path, only where the two sit next to each other with short
 * boxes; the index naming each one's partner; and the rows drawn for a section pairing them.
 */

const setting = (propertyPath: string, control: InspectorField["control"] = "number"): PairedSetting => ({
  propertyPath,
  control
});
const shape = (runs: ReturnType<typeof sideBySide<PairedSetting>>): string[][] =>
  runs.map((run) => run.items.map((item) => item.propertyPath));

describe("which settings share a row", () => {
  it("pairs a pair's two when the first is followed by the second, and leaves every other row alone", () => {
    const runs = sideBySide(
      [
        setting("required", "checkbox"),
        setting("minLength"),
        setting("maxLength"),
        setting("characterCount", "checkbox")
      ],
      (item) => item
    );
    expect(shape(runs)).toEqual([["required"], ["minLength", "maxLength"], ["characterCount"]]);
    const paired = runs[1]!;
    expect("pair" in paired && paired.pair).toEqual({ start: "minLength", end: "maxLength", fit: "narrow" });
  });

  it("does not pair two that are apart, out of order, or a box that is not short", () => {
    expect(
      shape(sideBySide([setting("minLength"), setting("pattern", "text"), setting("maxLength")], (item) => item))
    ).toEqual([["minLength"], ["pattern"], ["maxLength"]]);
    expect(shape(sideBySide([setting("maxLength"), setting("minLength")], (item) => item))).toEqual([
      ["maxLength"],
      ["minLength"]
    ]);
    // A tick is no box; an item drawn some other way is no setting.
    expect(
      shape(sideBySide([setting("prefix", "localized-text"), setting("suffix", "checkbox")], (item) => item))
    ).toEqual([["prefix"], ["suffix"]]);
    expect(
      shape(
        sideBySide([setting("minLength"), setting("maxLength")], (item) =>
          item.propertyPath === "maxLength" ? undefined : item
        )
      )
    ).toEqual([["minLength"], ["maxLength"]]);
  });

  it("takes a number, a select and a one-line translatable text as short, and no text that grows with its sentences", () => {
    expect(isShortBox(setting("min"))).toBe(true);
    expect(isShortBox(setting("inputmode", "select"))).toBe(true);
    expect(isShortBox(setting("prefix", "localized-text"))).toBe(true);
    // Description, Tooltip and an HTML block's markup grow with their text, so none shares a row.
    for (const path of ["description", "tooltip", "content"]) {
      expect(isShortBox(setting(path, "localized-text")), path).toBe(false);
    }
    expect(isShortBox(setting("pattern", "text"))).toBe(false);
    expect(isShortBox(setting("required", "checkbox"))).toBe(false);
  });

  it("pairs a one-line translatable text and a select, and starts no pair on the second of one", () => {
    expect(
      shape(sideBySide([setting("prefix", "localized-text"), setting("suffix", "localized-text")], (item) => item))
    ).toEqual([["prefix", "suffix"]]);
    expect(
      shape(
        sideBySide(
          [setting("inputmode", "select"), setting("spellcheck", "select"), setting("min"), setting("max")],
          (item) => item
        )
      )
    ).toEqual([
      ["inputmode", "spellcheck"],
      ["min", "max"]
    ]);
    const fitOf = (start: string): string | undefined => SETTING_PAIRS.find((pair) => pair.start === start)?.fit;
    expect(fitOf("min")).toBe("narrow");
    expect(fitOf("inputmode")).toBe("wide");
  });

  it("names each setting once, so no setting starts one pair and ends another", () => {
    const paths = SETTING_PAIRS.flatMap((pair) => [pair.start, pair.end]);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("finds every pair in the PDF layout's declarations next to each other, first then second", () => {
    const declared = pdfComponentDefinitions().map((definition) =>
      (definition.propertyEditor?.fields ?? []).map((field) => field.propertyPath)
    );
    const pdfPairs = SETTING_PAIRS.filter((pair) =>
      declared.some((paths) => paths.indexOf(pair.end) === paths.indexOf(pair.start) + 1 && paths.includes(pair.start))
    ).map((pair) => pair.start);
    expect(pdfPairs).toEqual(
      expect.arrayContaining(["page.size", "page.header.height", "rows", "anchor.x", "anchor.width", "width"])
    );
  });
});

function form(): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: { title: "Intake" },
    children: {
      content: [
        { id: "fullName", type: "text", configuration: { label: "Full name" } },
        { id: "age", type: "number", configuration: { label: "Age" } }
      ]
    }
  };
}

const controller = new BuilderController({ initialRoot: form(), componentDefinitions: AGENT_BUILDER_DEFINITIONS });

describe("the index names a setting's partner", () => {
  it("names Min length and Max length on a Text field, each the other, and no other row", () => {
    const entries = buildInspectorIndex({
      tabs: ["properties", "style", "rules"],
      model: drawnInspectorModel(controller.inspectorModel("fullName")!),
      styleSectionIds: STYLE_SECTION_IDS,
      about: []
    });
    const partners = Object.fromEntries(
      entries.flatMap((entry) => (entry.pairedWith !== undefined ? [[entry.key, entry.pairedWith]] : []))
    );
    // The engine's own Text field; the standard set's adds Prefix and Suffix, Keyboard and Spell check (the builder's tests).
    expect(partners).toEqual({ minLength: "maxLength", maxLength: "minLength" });
    expect("pairedWith" in entries.find((entry) => entry.key === "required")!).toBe(false);
  });

  it("names a Number's Minimum and Maximum", () => {
    const entries = buildInspectorIndex({
      tabs: ["properties"],
      model: drawnInspectorModel(controller.inspectorModel("age")!),
      styleSectionIds: STYLE_SECTION_IDS,
      about: []
    });
    expect(entries.find((entry) => entry.key === "min")?.pairedWith).toBe("max");
    expect(entries.find((entry) => entry.key === "max")?.pairedWith).toBe("min");
  });
});

describe("the rows a section draws for another surface", () => {
  it("draws a pair's two rows inside one pair, first then second, and every other row as before", () => {
    const validation = controller.inspectorModel("fullName")!.sections.find((section) => section.id === "validation")!;
    const html = inspectorSectionRowsHtml(validation);
    const document = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    const pairs = [...document.querySelectorAll(".property-pair")];
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.getAttribute("data-setting-pair")).toBe("minLength");
    expect(pairs[0]!.getAttribute("data-pair-fit")).toBe("narrow");
    expect([...pairs[0]!.children].map((row) => row.querySelector("[data-prop]")?.getAttribute("data-prop"))).toEqual([
      "minLength",
      "maxLength"
    ]);
    // Required is still a row of its own, before the pair.
    const top = [...document.body.firstElementChild!.children];
    expect(top.indexOf(document.querySelector('[data-prop="required"]')!.closest(".property-row")!)).toBeLessThan(
      top.indexOf(pairs[0]!)
    );
  });

  it("draws the On paper rows with no pair, as the Print workspace has them", () => {
    const print = controller.inspectorModel("fullName")!.sections.find((section) => section.id === "print");
    expect(print).toBeDefined();
    expect(inspectorSectionRowsHtml(print!)).not.toContain("property-pair");
  });
});
