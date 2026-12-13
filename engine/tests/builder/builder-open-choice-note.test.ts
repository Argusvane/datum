import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BUILDER_TEXTS_EN } from "../../form-engine/builder/logic/builder-texts.js";
import type { BuilderBindingOption } from "../../form-engine/builder/controller/controller-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * A select, radio or checkbox group with no option of its own and no data source at
 * `data.sourceId` is noted under its options box as a warning: the server can hold its answers
 * only to options the site passes it (`choiceOptions`), and takes any answer of its shape without
 * them. A note, never a problem: the form saves and runs as it is.
 */

const NOTE = {
  target: "options",
  message: BUILDER_TEXTS_EN["options.open.noServerCheck"],
  severity: "warning",
  code: "choice.options.open"
};

function make(content: ComponentNode[], kinds?: Record<string, string>): BuilderController {
  return new BuilderController({
    initialRoot: { id: "root", type: "form", configuration: {}, children: { content } },
    // A binding the picker offers names the kinds map the builder reads types by.
    ...(kinds !== undefined
      ? {
          availableBindings: [
            { id: "kinds", label: "Kinds", binding: { kinds } as unknown as BuilderBindingOption["binding"] }
          ]
        }
      : {})
  });
}

describe("a choice with no options and no source", () => {
  it("is noted under its options box for a select, a radio and a checkbox group, and is not a problem", () => {
    const ctrl = make([
      { id: "pick", type: "select", configuration: { label: "Pick" } },
      { id: "one", type: "radio", configuration: { label: "One", options: [] } },
      { id: "many", type: "checkboxes", configuration: { label: "Many", lookup: { source: "pets" } } }
    ]);
    for (const id of ["pick", "one", "many"]) {
      expect(ctrl.notesOf(id), id).toContainEqual(NOTE);
      expect(ctrl.problemsOf(id), id).toEqual([]);
    }
  });

  it("is not noted once the choice has an option or names a data source, nor on another type", () => {
    const ctrl = make([
      { id: "inline", type: "select", configuration: { label: "Inline", options: [{ value: "a", label: "A" }] } },
      { id: "sourced", type: "radio", configuration: { label: "Sourced", data: { sourceId: "towns" } } },
      { id: "name", type: "text", configuration: { label: "Name" } },
      { id: "agree", type: "checkbox", configuration: { label: "Agree" } }
    ]);
    for (const id of ["inline", "sourced", "name", "agree"]) {
      expect(ctrl.notesOf(id), id).not.toContainEqual(NOTE);
    }
  });

  it("follows the draft: the note goes once the author adds an option", () => {
    const ctrl = make([{ id: "pick", type: "select", configuration: { label: "Pick" } }]);
    ctrl.select("pick");
    expect(ctrl.notesOf("pick")).toContainEqual(NOTE);
    ctrl.setDraftProperty("pick", "options", [{ value: "a", label: "A" }]);
    expect(ctrl.notesOf("pick")).not.toContainEqual(NOTE);
  });

  it("reads a binding's type by the base the kinds map gives it", () => {
    const ctrl = make([{ id: "pick", type: "gcds-select", configuration: { label: "Pick" } }], {
      "gcds-select": "select"
    });
    expect(ctrl.notesOf("pick")).toContainEqual(NOTE);
  });
});
