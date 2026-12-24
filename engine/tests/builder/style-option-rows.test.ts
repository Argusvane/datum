// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { bindingClassChoices } from "../../form-engine/builder/property-editor/css-classes.js";
import { PANEL_LOOK_CLASSES, PANEL_LOOK_GROUP } from "../../form-engine/render/live/look-classes.js";
import { styleOptionRows } from "../../form-engine/builder/web-component/shared/properties-panel.js";
import { styleOptionsMarkup } from "./panel-groups.js";
import type { BuilderTextOptions } from "../../form-engine/builder/logic/builder-texts.js";

/*
 * The Style options a search lists are the ones the Style tab draws, worded the same way and with
 * the classes the tab's boxes put on: each case draws the options, reads back what the tab shows,
 * and compares it with the rows.
 */

type Choices = Parameters<typeof styleOptionsMarkup>[0];

const text = (element: Element | null | undefined): string => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

/** What the Style tab draws for `view`: its legend, then each toggle or group as a row. */
function drawn(view: Choices, words?: BuilderTextOptions) {
  const host = document.createElement("div");
  host.innerHTML = styleOptionsMarkup(view, words);
  const options = host.querySelector("fieldset[data-style-options]");
  if (!options) {
    return undefined;
  }
  const rows = [...options.children].flatMap((part) => {
    if (part.matches("label.style-option")) {
      const input = part.querySelector<HTMLInputElement>("input[data-style-option]")!;
      const help = text(part.querySelector(".style-option-help"));
      return [
        {
          key: `option:${input.dataset.styleOption}`,
          label: text(part.querySelector(".style-option-text > span")),
          help: help === "" ? undefined : help,
          choices: [],
          classes: [input.dataset.styleOption]
        }
      ];
    }
    if (part.matches("fieldset[data-style-group]")) {
      // The members, without the Default that clears the group.
      const inputs = [...part.querySelectorAll<HTMLInputElement>("input[data-style-option]")];
      const members = inputs.map((input) => input.closest("label")!);
      const help = members
        .map((member) => text(member.querySelector(".style-option-help")))
        .filter((said) => said !== "")
        .join(" ");
      return [
        {
          key: `group:${(part as HTMLElement).dataset.styleGroup}`,
          label: text(part.querySelector("legend")),
          help: help === "" ? undefined : help,
          choices: members.map((member) => text(member.querySelector(".style-option-text > span"))),
          classes: inputs.map((input) => input.dataset.styleOption)
        }
      ];
    }
    return [];
  });
  return { label: text(options.querySelector(":scope > legend")), rows };
}

describe("the Style options a search lists", () => {
  it("lists a class with no group as a toggle under its own label and help", () => {
    const view = {
      choices: bindingClassChoices({
        cssClasses: [
          { name: "x-wide", label: "Wide", description: "Full width." },
          { name: "x-quiet", label: "Quiet" }
        ]
      }),
      active: []
    };
    const rows = styleOptionRows(view);
    expect(rows).toEqual(drawn(view));
    expect(rows!.rows.map((row) => row.key)).toEqual(["option:x-wide", "option:x-quiet"]);
    expect(rows!.rows[0]).toMatchObject({ label: "Wide", help: "Full width.", choices: [], classes: ["x-wide"] });
  });

  it("lists a group with one class offered as a toggle, not under the group's label", () => {
    const view = {
      choices: bindingClassChoices({
        cssClasses: [
          { name: "x-narrow", label: "Narrow", description: "Half width.", group: "x-width", groupLabel: "Width" }
        ]
      }),
      active: []
    };
    const rows = styleOptionRows(view);
    expect(rows).toEqual(drawn(view));
    expect(rows!.rows).toEqual([
      { key: "option:x-narrow", label: "Narrow", help: "Half width.", choices: [], classes: ["x-narrow"] }
    ]);
  });

  it("lists a group under the binding's own label, with its members as choices and their help together", () => {
    const view = {
      choices: bindingClassChoices({
        cssClasses: [
          { name: "x-narrow", label: "Narrow", description: "Half width.", group: "x-width", groupLabel: "Width" },
          { name: "x-wide", label: "Wide", group: "x-width" },
          { name: "x-full", label: "Full", description: "Edge to edge.", group: "x-width" },
          { name: "y-a", label: "A", group: "y-set" },
          { name: "y-b", label: "B", group: "y-set" }
        ]
      }),
      active: ["x-wide"]
    };
    const rows = styleOptionRows(view);
    expect(rows).toEqual(drawn(view));
    expect(rows!.rows).toEqual([
      {
        key: "group:x-width",
        label: "Width",
        help: "Half width. Edge to edge.",
        choices: ["Narrow", "Wide", "Full"],
        classes: ["x-narrow", "x-wide", "x-full"]
      },
      { key: "group:y-set", label: "Choose one", help: undefined, choices: ["A", "B"], classes: ["y-a", "y-b"] }
    ]);
  });

  it("words the shared panel looks as the Style tab does, in the builder's words", () => {
    const choices = bindingClassChoices({ cssClasses: [...PANEL_LOOK_CLASSES] }, { type: "panel" });
    const view = { choices, active: [] };
    expect(styleOptionRows(view)).toEqual(drawn(view));
    expect(styleOptionRows(view)!.rows.map((row) => row.key)).toEqual([`group:${PANEL_LOOK_GROUP}`]);
    const words = {
      locale: "fr",
      catalog: { fr: { "inspector.styleLook.plain": "Simple", "inspector.styleGroup.panelLook": "Apparence" } }
    };
    const worded = styleOptionRows(view, words);
    expect(worded).toEqual(drawn(view, words));
    expect(worded!.rows[0]).toMatchObject({ label: "Apparence" });
    expect(worded!.rows[0]!.choices).toContain("Simple");
  });

  it("lists nothing when the binding declares no option that applies", () => {
    expect(styleOptionRows({ choices: [], active: [] })).toBeUndefined();
    expect(styleOptionRows(undefined)).toBeUndefined();
  });
});
