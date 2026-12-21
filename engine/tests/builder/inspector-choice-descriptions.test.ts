// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  buildInspectorIndex,
  searchInspector,
  type InspectorIndexInput
} from "../../form-engine/builder/property-editor/inspector-index-model.js";
import type { InspectorField } from "../../form-engine/builder/property-editor/inspector-model.js";
import { BuilderWords } from "../../form-engine/builder/logic/builder-texts.js";
import {
  followChoice,
  hasHelpToggle,
  inspectorFieldHtml,
  inspectorSectionRowsHtml,
  syncChoicesToPainted,
  type FieldRenderContext
} from "../../form-engine/builder/web-component/shared/inspector-fields.js";
import { propertyInfos } from "../../form-engine/agent/builder/reads.js";
import { withStated } from "../../form-engine/builder/journey-designer/journey-components.js";
import { JOURNEY_EN } from "../../form-engine/builder/journey-designer/journey-texts-en.js";
import { PDF_DOCUMENT_COMPONENT_TYPE } from "../../form-engine/core/schema/pdf-layout.js";
import { pdfComponentDefinitions } from "../../form-engine/render/pdf/pdf-components.js";
import { HIDDEN_VALUE_FIELD } from "../../form-engine/registry/capabilities/field-capabilities.js";
import type { ComponentDefinition, PropertyEditorChoice } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { AGENT_BUILDER_DEFINITIONS } from "../fixtures/agent-builder-definitions.js";

/**
 * A select's choices may each say what they do. Under the select, one quiet line says what the
 * choice now chosen does, and the box is described by it; with the setting's help open, every choice
 * that says something is listed under the help, outside what the box is described by. The words go
 * through the same lookup as the choice's label, the agent reads them, and the filter finds a
 * setting by them as it finds one by its help.
 */

function form(configuration: Record<string, unknown> = {}): ComponentNode {
  return {
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "detail", type: "text", configuration: { label: "Detail", ...configuration } },
        { id: "other", type: "text", configuration: { label: "Other" } }
      ]
    }
  } as ComponentNode;
}

function controllerOf(configuration: Record<string, unknown> = {}): BuilderController {
  return new BuilderController({ initialRoot: form(configuration), componentDefinitions: AGENT_BUILDER_DEFINITIONS });
}

function fieldOf(controller: BuilderController, id: string, path: string): InspectorField {
  const field = controller
    .inspectorModel(id)
    ?.sections.flatMap((section) => section.fields)
    .find((entry) => entry.propertyPath === path);
  expect(field, path).toBeDefined();
  return field!;
}

function context(open: string[] = []): FieldRenderContext {
  return {
    openHelp: new Set(open),
    problems: new Map(),
    cssClassWarning: undefined,
    notes: new Map(),
    expressionDrafts: new Map(),
    expressionErrors: new Map(),
    fileErrors: new Map(),
    formulas: new Map()
  };
}

/** The row drawn into a fresh element, so the DOM can be asked what it says. */
function drawn(field: InspectorField, open: string[] = []): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = inspectorFieldHtml(field, context(open));
  return host;
}

const selectOf = (host: ParentNode): HTMLSelectElement => host.querySelector<HTMLSelectElement>("select[data-prop]")!;
const lineOf = (host: ParentNode): HTMLElement | null => host.querySelector<HTMLElement>("[data-choice-line]");
const describedBy = (element: Element): string[] =>
  (element.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id !== "");

/** The text the box is described by, as its ids name it, in their order. */
function description(host: ParentNode, box: Element): string {
  return describedBy(box)
    .map((id) => host.querySelector(`[id="${id}"]`)?.textContent.trim() ?? `<missing ${id}>`)
    .join(" | ");
}

const WHEN_HIDDEN = {
  exclude: "Nothing is sent for the field, which suits an answer that only counts while the field shows.",
  retain: "Sent as it stands on the form, for an answer your server needs whether or not the field shows.",
  clear: "Your server gets no answer, just as when it is left out; only code on your page sees a difference."
};

describe("the When hidden select's choices", () => {
  it("each say what they do, under the labels they had", () => {
    expect(HIDDEN_VALUE_FIELD.choices).toEqual([
      { value: "exclude-from-submission", label: "Leave the answer out (default)", description: WHEN_HIDDEN.exclude },
      { value: "retain", label: "Keep and send the answer", description: WHEN_HIDDEN.retain },
      { value: "clear", label: "Send it empty", description: WHEN_HIDDEN.clear }
    ]);
    const field = fieldOf(controllerOf(), "detail", "hiddenValueBehavior");
    expect(field.choices.map((choice) => choice.description)).toEqual([
      WHEN_HIDDEN.exclude,
      WHEN_HIDDEN.retain,
      WHEN_HIDDEN.clear
    ]);
  });
});

describe("a choice's description in the model", () => {
  const declared = (choices: PropertyEditorChoice[]): ComponentDefinition => ({
    type: "rated",
    version: "1.0.0",
    createDefault: () => ({ id: "rated", type: "rated", configuration: {} }),
    capabilities: [],
    propertyEditor: {
      mode: "replace",
      fields: [{ id: "tone", type: "select", propertyPath: "tone", label: "Tone", choices }]
    }
  });
  const toneOf = (choices: PropertyEditorChoice[], locale = "en"): InspectorField => {
    const controller = new BuilderController({
      initialRoot: {
        id: "root",
        type: "form",
        configuration: {},
        children: { content: [{ id: "r", type: "rated", configuration: {} }] }
      } as ComponentNode,
      componentDefinitions: [...AGENT_BUILDER_DEFINITIONS, declared(choices)],
      locale
    });
    return fieldOf(controller, "r", "tone");
  };

  it("is resolved for the locale as the label is, and absent where none is declared", () => {
    const choices: PropertyEditorChoice[] = [
      {
        value: "",
        label: { default: "Plain", locales: { fr: "Simple" } },
        description: { default: "No colour.", locales: { fr: "Sans couleur." } }
      },
      { value: "warm", label: "Warm" }
    ];
    expect(toneOf(choices).choices).toEqual([
      { value: "", label: "Plain", description: "No colour." },
      { value: "warm", label: "Warm" }
    ]);
    expect(toneOf(choices, "fr").choices[0]).toEqual({ value: "", label: "Simple", description: "Sans couleur." });
  });
});

describe("the line under a select", () => {
  it("says what the stored choice does, and the box is described by it, before its help", () => {
    const host = drawn(fieldOf(controllerOf({ hiddenValueBehavior: "retain" }), "detail", "hiddenValueBehavior"));
    const line = lineOf(host)!;
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe(WHEN_HIDDEN.retain);
    expect(describedBy(selectOf(host))[0]).toBe(line.id);
    expect(description(host, selectOf(host))).toBe(
      `${WHEN_HIDDEN.retain} | ${HIDDEN_VALUE_FIELD.description as string}`
    );
  });

  it("says what the default does while the form stores nothing", () => {
    const controller = controllerOf();
    const host = drawn(fieldOf(controller, "detail", "hiddenValueBehavior"));
    expect(selectOf(host).value).toBe("exclude-from-submission");
    expect(lineOf(host)!.textContent).toBe(WHEN_HIDDEN.exclude);
    // A component kept while hidden by its Required shows that default, and says what it does.
    const kept = drawn(fieldOf(controllerOf({ hiddenRequiredBehavior: "required" }), "detail", "hiddenValueBehavior"));
    expect(selectOf(kept).value).toBe("retain");
    expect(lineOf(kept)!.textContent).toBe(WHEN_HIDDEN.retain);
  });

  it("says what the choice the select shows does when nothing is stored and nothing is the default", () => {
    const field: InspectorField = {
      propertyPath: "tone",
      label: "Tone",
      description: undefined,
      control: "select",
      value: undefined,
      choices: [
        { value: "warm", label: "Warm", description: "Reds and yellows." },
        { value: "cool", label: "Cool", description: "Blues." }
      ]
    };
    const host = drawn(field);
    // The browser shows the first entry of a select none of whose entries is marked.
    expect(selectOf(host).value).toBe("warm");
    expect(lineOf(host)!.textContent).toBe("Reds and yellows.");
  });

  it("is not drawn for a stored value no choice holds, and the box is described by its help alone", () => {
    const host = drawn(fieldOf(controllerOf({ hiddenValueBehavior: "later" }), "detail", "hiddenValueBehavior"));
    expect(selectOf(host).value).toBe("later");
    expect(lineOf(host)!.hidden).toBe(true);
    expect(lineOf(host)!.textContent).toBe("");
    expect(description(host, selectOf(host))).toBe(HIDDEN_VALUE_FIELD.description);
  });

  it("follows the choice in place, and leaves no line and no empty description for one that says nothing", () => {
    const field: InspectorField = {
      ...fieldOf(controllerOf(), "detail", "hiddenValueBehavior"),
      choices: [
        { value: "exclude-from-submission", label: "Leave the answer out (default)", description: WHEN_HIDDEN.exclude },
        { value: "retain", label: "Keep and send the answer" },
        { value: "clear", label: "Send it empty", description: WHEN_HIDDEN.clear }
      ]
    };
    const host = drawn(field);
    const select = selectOf(host);
    select.value = "retain";
    followChoice(select);
    expect(lineOf(host)!.hidden).toBe(true);
    expect(lineOf(host)!.textContent).toBe("");
    expect(describedBy(select)).not.toContain(lineOf(host)!.id);
    expect(description(host, select)).toBe(HIDDEN_VALUE_FIELD.description);
    select.value = "clear";
    followChoice(select);
    expect(lineOf(host)!.hidden).toBe(false);
    expect(description(host, select)).toBe(`${WHEN_HIDDEN.clear} | ${HIDDEN_VALUE_FIELD.description as string}`);
    // Put back to what was painted, the line goes back with it.
    syncChoicesToPainted(host);
    expect(select.value).toBe("exclude-from-submission");
    expect(lineOf(host)!.textContent).toBe(WHEN_HIDDEN.exclude);
    expect(describedBy(select).filter((id) => id === lineOf(host)!.id)).toHaveLength(1);
  });

  it("goes back to a stored choice that is not the first, with its line", () => {
    const host = drawn(fieldOf(controllerOf({ hiddenValueBehavior: "retain" }), "detail", "hiddenValueBehavior"));
    const select = selectOf(host);
    select.value = "exclude-from-submission";
    followChoice(select);
    expect(lineOf(host)!.textContent).toBe(WHEN_HIDDEN.exclude);
    syncChoicesToPainted(host);
    expect(select.value).toBe("retain");
    expect(lineOf(host)!.textContent).toBe(WHEN_HIDDEN.retain);
    expect(describedBy(select)[0]).toBe(lineOf(host)!.id);
  });

  it("is drawn for no select whose choices say nothing, which stays as it was", () => {
    const field: InspectorField = {
      propertyPath: "tone",
      label: "Tone",
      description: undefined,
      control: "select",
      value: "warm",
      choices: [
        { value: "warm", label: "Warm" },
        { value: "cool", label: "Cool" }
      ]
    };
    const html = inspectorFieldHtml(field, context());
    expect(html).not.toContain("data-choice-line");
    expect(html.startsWith('<label class="property-row">')).toBe(true);
    expect(hasHelpToggle(field)).toBe(false);
  });

  it("leaves out a choice the host hid, from the line, the list and the ?", () => {
    const field: InspectorField = {
      propertyPath: "tone",
      label: "Tone",
      description: undefined,
      control: "select",
      value: "warm",
      choices: [
        { value: "warm", label: "Warm" },
        { value: "cool", label: "Cool", description: "Blues." }
      ]
    };
    const html = inspectorFieldHtml(field, { ...context(), hiddenChoices: new Map([["tone", "cool"]]) });
    expect(html).not.toContain("Blues.");
    expect(html).not.toContain("data-help-toggle");
  });
});

describe("a select whose choices say what they do and which has no help of its own", () => {
  const tone = (value: string): InspectorField => ({
    propertyPath: "tone",
    label: "Tone",
    description: undefined,
    control: "select",
    value,
    choices: [
      { value: "warm", label: "Warm", description: "Reds and yellows." },
      { value: "cool", label: "Cool" },
      { value: "grey", label: "Grey", description: "No colour at all." }
    ]
  });

  it("is a described row with a ?, its line in the box's description", () => {
    const host = drawn(tone("warm"));
    const select = selectOf(host);
    expect(host.querySelector("label.property-row")).toBeNull();
    expect(select.id).toBe("prop-tone");
    expect(host.querySelector(`label[for="${select.id}"]`)?.textContent).toBe("Tone");
    expect(description(host, select)).toBe("Reds and yellows.");
    expect(hasHelpToggle(tone("warm"))).toBe(true);
    const toggle = host.querySelector<HTMLButtonElement>('[data-help-toggle="tone"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.hasAttribute("title")).toBe(false);
    // What the ? opens is named, and holds the choices that say something.
    const opened = host.querySelector<HTMLElement>(`[id="${toggle.getAttribute("aria-controls")}"]`)!;
    expect(opened.hidden).toBe(true);
    expect(opened.querySelector("[data-choice-list]")).not.toBeNull();
  });

  it("with its help open lists the choices that say something, under their labels", () => {
    const host = drawn(tone("cool"), ["tone"]);
    const toggle = host.querySelector<HTMLButtonElement>('[data-help-toggle="tone"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const list = host.querySelector<HTMLElement>("[data-choice-list]")!;
    expect(list.closest("[hidden]")).toBeNull();
    expect([...list.querySelectorAll("dt")].map((term) => term.textContent)).toEqual(["Warm", "Grey"]);
    expect([...list.querySelectorAll("dd")].map((said) => said.textContent)).toEqual([
      "Reds and yellows.",
      "No colour at all."
    ]);
    // Cool says nothing: no line, and the box is described by nothing.
    expect(lineOf(host)!.hidden).toBe(true);
    expect(selectOf(host).hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("the list of choices under a setting's help", () => {
  it("sits under the help paragraph, outside it and outside everything the box is described by", () => {
    const field = fieldOf(controllerOf(), "detail", "hiddenValueBehavior");
    const host = drawn(field, ["hiddenValueBehavior"]);
    const select = selectOf(host);
    const toggle = host.querySelector<HTMLButtonElement>('[data-help-toggle="hiddenValueBehavior"]')!;
    const opened = host.querySelector<HTMLElement>(`[id="${toggle.getAttribute("aria-controls")}"]`)!;
    expect(opened.hidden).toBe(false);
    const help = host.querySelector<HTMLElement>(".property-help")!;
    const list = host.querySelector<HTMLElement>("[data-choice-list]")!;
    expect(opened.contains(help) && opened.contains(list)).toBe(true);
    expect(help.contains(list)).toBe(false);
    expect(help.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const id of describedBy(select)) {
      const described = host.querySelector(`[id="${id}"]`)!;
      expect(described.contains(list), id).toBe(false);
    }
    expect(description(host, select)).not.toContain(WHEN_HIDDEN.retain);
    expect([...list.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
      "Leave the answer out (default)",
      "Keep and send the answer",
      "Send it empty"
    ]);
    // Closed, the help paragraph and the list go together.
    const closed = drawn(field);
    const closedToggle = closed.querySelector('[data-help-toggle="hiddenValueBehavior"]')!;
    expect(closed.querySelector<HTMLElement>(`[id="${closedToggle.getAttribute("aria-controls")}"]`)!.hidden).toBe(
      true
    );
  });

  it("is drawn by the Print workspace's rows too, with the line", () => {
    const field: InspectorField = {
      propertyPath: "print.show",
      label: "When a rule hides it",
      description: "How it prints from the live form.",
      control: "select",
      value: "always",
      choices: [
        { value: "", label: "As on screen" },
        {
          value: "always",
          label: "Always, with a note while a rule hides it",
          description: "Printed whatever the rule says."
        }
      ]
    };
    const host = document.createElement("div");
    host.innerHTML = inspectorSectionRowsHtml({ fields: [field] }, { openHelp: new Set(["print.show"]) });
    expect(lineOf(host)!.textContent).toBe("Printed whatever the rule says.");
    expect(host.querySelector("[data-choice-list] dd")?.textContent).toBe("Printed whatever the rule says.");
  });
});

describe("the filter's index", () => {
  it("finds a setting by what one of its choices says, as it finds one by its help", () => {
    const controller = controllerOf();
    const input: InspectorIndexInput = {
      tabs: ["properties"],
      model: controller.inspectorModel("detail"),
      styleSectionIds: new Set(),
      about: []
    };
    const entries = buildInspectorIndex(input);
    const found = searchInspector(entries, "server needs");
    expect(found.byName.map((entry) => entry.key)).toEqual([]);
    expect(found.byHelp.map((entry) => entry.key)).toEqual(["hiddenValueBehavior"]);
  });
});

describe("the agent's get_component", () => {
  it("gives each choice what it says", () => {
    const infos = propertyInfos(controllerOf().inspectorModel("detail"));
    expect(infos.find((info) => info.propertyPath === "hiddenValueBehavior")?.choices).toEqual([
      { value: "exclude-from-submission", label: "Leave the answer out (default)", description: WHEN_HIDDEN.exclude },
      { value: "retain", label: "Keep and send the answer", description: WHEN_HIDDEN.retain },
      { value: "clear", label: "Send it empty", description: WHEN_HIDDEN.clear }
    ]);
    // A choice that says nothing has no key for it.
    expect(infos.find((info) => info.propertyPath === "print.on")?.choices?.[0]).toEqual({
      value: "",
      label: "On screen and on paper"
    });
  });
});

describe("a journey's select", () => {
  it("words a declared description through the builder's catalog, as it words the label", () => {
    // Any key the catalog holds stands in for a description's own.
    const key = "journey.designer.ui.kept-and-submitted";
    const entry = {
      choices: [
        { value: "", label: "journey.designer.ui.kept-for-the-person-not-submitted", description: key },
        { value: "clear", label: "journey.designer.ui.cleared" }
      ]
    };
    const english = withStated(entry, undefined, new BuilderWords().options());
    expect(english[0]).toEqual({
      value: "",
      label: JOURNEY_EN["journey.designer.ui.kept-for-the-person-not-submitted"],
      description: JOURNEY_EN[key]
    });
    expect(english[1]).toEqual({ value: "clear", label: JOURNEY_EN["journey.designer.ui.cleared"] });
    const words = new BuilderWords();
    words.locale = "fr";
    words.catalog = { fr: { [key]: "Gardé et envoyé" } };
    expect(withStated(entry, undefined, words.options())[0]?.description).toBe("Gardé et envoyé");
    const host = drawn({
      propertyPath: "offPathValues",
      label: "Off the path",
      description: undefined,
      control: "select",
      value: undefined,
      choices: english
    });
    expect(lineOf(host)!.textContent).toBe(JOURNEY_EN[key]);
  });
});

describe("a PDF layout's select", () => {
  it("carries a declared description from its definition to the line under it", () => {
    const definitions = pdfComponentDefinitions().map((definition) =>
      definition.type !== PDF_DOCUMENT_COMPONENT_TYPE
        ? definition
        : {
            ...definition,
            propertyEditor: {
              ...definition.propertyEditor!,
              fields: definition.propertyEditor!.fields!.map((entry) =>
                entry.propertyPath !== "page.orientation"
                  ? entry
                  : {
                      ...entry,
                      choices: entry.choices!.map((choice, index) =>
                        index === 0 ? { ...choice, description: "Taller than wide." } : choice
                      )
                    }
              )
            }
          }
    );
    const controller = new BuilderController({
      initialRoot: { id: "doc", type: PDF_DOCUMENT_COMPONENT_TYPE, configuration: {}, children: { body: [] } },
      componentDefinitions: definitions
    });
    const field = fieldOf(controller, "doc", "page.orientation");
    expect(field.choices[0]?.description).toBe("Taller than wide.");
    const host = drawn({ ...field, value: field.choices[0]!.value });
    expect(lineOf(host)!.textContent).toBe("Taller than wide.");
  });
});
