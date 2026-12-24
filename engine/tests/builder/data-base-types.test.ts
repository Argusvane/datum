// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  dataModelClassifier,
  dataModelExample,
  dataModelToJsonSchema,
  formDataModel,
  planDataModelAdd,
  readDataModelInput
} from "../../form-engine/builder/data/data-model-plan.js";
import { DATUM_BUILDER_DATA_TAG, defineBuilderData } from "../../form-engine/builder/data/data-surface.js";
import { buildSchemaTable } from "../../form-engine/builder/data/schema-rows.js";
import { dataModelFromForm } from "../../form-engine/builder/data-model/from-form.js";
import type { FormulaField } from "../../form-engine/builder/formula/formula-fields.js";
import { JourneyRulesTab } from "../../form-engine/builder/journey-designer/journey-rules-tab.js";
import { LogicFormReads } from "../../form-engine/builder/logic/logic-form-reads.js";
import { pdfConditionFormulaFields } from "../../form-engine/builder/pdf-designer/layout-conditions.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import {
  cssClassCapability,
  labelCapability,
  requiredCapability,
  standardFieldCapabilities
} from "../../form-engine/registry/capabilities/field-capabilities.js";
import { FORM_TESTS_CLOCK_FIXTURE, FORM_TESTS_FIXTURE } from "../form-tests/fixtures/form-tests-fixture.js";

/*
 * A design system's type is read as the engine type the form's `kinds` map gives it, wherever the
 * builder says what an answer is: the Data workspace's table, JSON Schema, example and checks, the
 * import's comparison, and the fields a formula box suggests. A type that holds no answer is in
 * none of the Data views.
 */

defineBuilderData();

const definition = (type: string, extra: Record<string, unknown> = {}): ComponentDefinition =>
  ({
    type,
    version: "1.0.0",
    createDefault: () => ({ id: type, type, configuration: { label: type } }),
    capabilities: standardFieldCapabilities(),
    ...extra
  }) as ComponentDefinition;

const DEFINITIONS: ComponentDefinition[] = [
  definition("form", { capabilities: [], children: { slots: [{ id: "content", multiple: true }] } }),
  ...["text", "date", "select", "checkboxes"].map((type) => definition(type)),
  definition("acme-date", { base: "date" }),
  definition("acme-select", { base: "select" }),
  definition("acme-stars"),
  definition("acme-notice", { capabilities: [cssClassCapability] }),
  // No capabilities: the inspector offers its own fields, a Data key and Required among them.
  definition("acme-bare", { capabilities: undefined }),
  definition("acme-empty", { capabilities: [] }),
  definition("acme-required", { capabilities: [labelCapability, requiredCapability] })
];

const OPTIONS = [
  { value: "on", label: "Ontario" },
  { value: "qc", label: "Quebec" }
];

const formOf = (content: ComponentNode[]): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: {},
  children: { content }
});

const leaf = (id: string, type: string, configuration: Record<string, unknown> = {}): ComponentNode => ({
  id,
  type,
  configuration: { label: id, ...configuration }
});

const FORM = formOf([
  leaf("born", "date", { required: true }),
  leaf("when", "acme-date", { required: true }),
  leaf("pick", "select", { options: OPTIONS }),
  leaf("choose", "acme-select", { options: OPTIONS }),
  leaf("stars", "acme-stars"),
  leaf("tip", "acme-notice"),
  leaf("elsewhere", "nobody-knows")
]);

const controllerOf = (root: ComponentNode): BuilderController =>
  new BuilderController({ initialRoot: structuredClone(root), componentDefinitions: DEFINITIONS });

afterEach(() => {
  document.body.innerHTML = "";
});

type Surface = HTMLElement & { controller: BuilderController | undefined };

function mount(controller: BuilderController): ShadowRoot {
  const surface = document.createElement(DATUM_BUILDER_DATA_TAG) as Surface;
  surface.controller = controller;
  document.body.append(surface);
  return surface.shadowRoot!;
}

const jsonView = (shadow: ShadowRoot, view: "schema" | "example"): Record<string, unknown> => {
  shadow.querySelector<HTMLElement>(`[data-data-view="${view}"]`)!.click();
  return JSON.parse(shadow.querySelector("[data-json-view]")!.textContent) as Record<string, unknown>;
};

describe("the Data workspace over a design system's types", () => {
  it("lists a mapped type as its base, and leaves out a type that holds no answer", () => {
    const shadow = mount(controllerOf(FORM));
    const rows = [...shadow.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((row) => row.textContent);
    expect(rows.find((row) => row.includes("when"))).toContain("Date");
    expect(rows.find((row) => row.includes("choose"))).toContain("One of 2");
    // A type of unknown kind stays an answer, and so does one the page has no definition of.
    expect(rows.find((row) => row.includes("stars"))).toContain("Value");
    expect(rows.find((row) => row.includes("elsewhere"))).toContain("Value");
    expect(rows.some((row) => row.includes("tip"))).toBe(false);
  });

  it("exports the same schema and example for a mapped type as for its base", () => {
    const shadow = mount(controllerOf(FORM));
    const schema = jsonView(shadow, "schema") as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    const untitled = (id: string): Record<string, unknown> => ({ ...schema.properties[id], title: "" });
    expect(schema.properties.when).toEqual({ title: "when", type: "string", format: "date" });
    expect(untitled("when")).toEqual(untitled("born"));
    expect(schema.properties.choose).toBeDefined();
    expect(untitled("choose")).toEqual(untitled("pick"));
    expect(JSON.stringify(schema.properties.choose)).toContain("Quebec");
    expect(schema.required).toEqual(["born", "when"]);
    expect(Object.keys(schema.properties)).toEqual(["born", "when", "pick", "choose", "stars", "elsewhere"]);
    const example = jsonView(shadow, "example");
    expect(example.when).toBe(example.born);
    expect(example.choose).toBe("on");
    expect(example).not.toHaveProperty("tip");
  });

  it("says what the server checks of a mapped choice", () => {
    const shadow = mount(controllerOf(FORM));
    const checksOf = (id: string): string => {
      shadow.querySelector<HTMLElement>(`[data-data-row="${id}"]`)!.click();
      return shadow.querySelector(".checks")!.textContent;
    };
    expect(checksOf("choose")).toBe(checksOf("pick"));
  });

  it("reads the map of the file that is open, for a type the page does not offer", () => {
    const controller = controllerOf(formOf([leaf("when", "gcds-date")]));
    const kindOf = (): string => formDataModel(controller).root.children![0]!.kind;
    expect(kindOf()).toBe("unknown");
    controller.openedKinds = () => ({ "gcds-date": "date" });
    expect(kindOf()).toBe("string");
  });

  it("reads a type named as a host's own by the base the map gives it", () => {
    const controller = controllerOf(formOf([leaf("score", "rating", { options: OPTIONS })]));
    expect(formDataModel(controller).root.children![0]!.kind).toBe("number");
    controller.openedKinds = () => ({ rating: "radio" });
    expect(formDataModel(controller).root.children![0]).toMatchObject({ kind: "string", options: OPTIONS });
  });

  it("keeps a mapped type that holds children a group, as every read of the data does", () => {
    const controller = controllerOf(
      formOf([{ ...leaf("box", "acme-date"), children: { content: [leaf("inside", "text")] } }])
    );
    expect(formDataModel(controller).root.children!.map((child) => child.path)).toEqual(["inside"]);
  });

  it("offers nothing new for the form's own schema read back in", () => {
    const controller = controllerOf(FORM);
    const read = readDataModelInput(JSON.stringify(dataModelToJsonSchema(formDataModel(controller))));
    expect(read.ok).toBe(true);
    if (read.ok) {
      const plan = planDataModelAdd(controller, read.model);
      expect(plan.entries).toEqual([]);
      expect(plan.comparison.counts).toMatchObject({ new: 0, "kind-differs": 0, "form-only": 0 });
    }
  });
});

describe("a plugin's type whose definition declares no Data key", () => {
  it.each(["acme-bare", "acme-empty", "acme-required"])("stays an answer where it offers Required: %s", (type) => {
    const controller = controllerOf(formOf([leaf("stars", type, { required: true }), leaf("tip", "acme-notice")]));
    const shadow = mount(controller);
    const rows = [...shadow.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((row) => row.textContent);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("stars");
    expect(rows[0]).toContain("Value");
    const schema = jsonView(shadow, "schema") as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(schema.properties)).toEqual(["stars"]);
    expect(schema.required).toEqual(["stars"]);
    expect(Object.keys(jsonView(shadow, "example"))).toEqual(["stars"]);
  });
});

describe("the fields a formula box suggests over a design system's types", () => {
  const twins = (fields: FormulaField[]): void => {
    const field = (path: string): FormulaField | undefined => fields.find((entry) => entry.path === path);
    expect(field("when")?.kind).toBe("date");
    expect(field("choose")).toMatchObject({ kind: "choice", options: OPTIONS });
    expect(field("choose")?.options).toEqual(field("pick")?.options);
    expect(field("stars")?.kind).toBe("other");
  };

  it("gives the Logic workspace a mapped type's base kind and its options", () => {
    const controller = controllerOf(FORM);
    twins(new LogicFormReads({ controller: () => controller, stamp: () => 1 } as never).formulaFields());
  });

  it("gives a journey's page-only rule the same", () => {
    const controller = controllerOf(FORM);
    const tab = new JourneyRulesTab({
      options: { form: controller },
      designer: () => undefined,
      builtEntry: () => undefined,
      formRoot: () => controller.snapshot(),
      locale: () => "en",
      ways: () => undefined
    });
    twins(tab.rules.formulaFields!("page"));
  });

  it("gives a PDF layout's condition the same", () => {
    twins(
      pdfConditionFormulaFields({
        formRoot: FORM,
        kinds: { "acme-date": "date", "acme-select": "select" }
      })
    );
  });
});

describe("a form with no mapped and no plugin type", () => {
  /** Every type the data model knows by name, in a container, a grid and a section too. */
  const PLAIN = formOf([
    ...["text", "tel", "email", "url", "textarea", "number", "currency", "rating", "checkbox", "toggle"].map((type) =>
      leaf(`a_${type}`, type)
    ),
    ...["select", "radio", "checkboxes", "multiselect"].map((type) => leaf(`a_${type}`, type, { options: OPTIONS })),
    ...["date", "time", "datetime", "file", "html", "image", "button", "signature"].map((type) =>
      leaf(`a_${type}`, type)
    ),
    { ...leaf("billing", "container"), children: { content: [leaf("street", "text", { required: true })] } },
    {
      ...leaf("items", "dataGrid"),
      collection: { collectionPath: "items" },
      children: { content: [leaf("qty", "number")] }
    }
  ]);
  const FORMS: Array<[string, Pick<FormDefinition, "root" | "journey">]> = [
    ["a form of every type the model names", { root: PLAIN }],
    ["the form-tests fixture", FORM_TESTS_FIXTURE],
    ["the clock fixture", FORM_TESTS_CLOCK_FIXTURE]
  ];

  it.each(FORMS)("gives the text of the table, the schema and the example unchanged: %s", (_name, form) => {
    const controller = controllerOf(form.root);
    const journeys = form.journey?.journeys;
    // The model read with no classifier: what each type is by its own name.
    const own = dataModelFromForm(form.root, { locale: "en", ...(journeys ? { journeys } : {}) });
    const model = formDataModel(controller, journeys);
    expect(JSON.stringify(dataModelToJsonSchema(model), null, 2)).toBe(
      JSON.stringify(dataModelToJsonSchema(own), null, 2)
    );
    expect(JSON.stringify(dataModelExample(model), null, 2)).toBe(JSON.stringify(dataModelExample(own), null, 2));
    const options = { definition: form as FormDefinition };
    expect(JSON.stringify(buildSchemaTable(form.root, { ...options, classify: dataModelClassifier(controller) }))).toBe(
      JSON.stringify(buildSchemaTable(form.root, options))
    );
  });
});
