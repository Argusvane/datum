// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { createJourneyDesigner } from "../../form-engine/builder/journey-designer/journey-designer.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { Journey } from "../../form-engine/core/schema/journey.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { standardFieldCapabilities } from "../../form-engine/registry/capabilities/field-capabilities.js";

/**
 * A plugin's definition, written in plain JavaScript, may leave `capabilities` out. The Form
 * workspace takes that as none (`BuilderController.capabilitiesFor`); the journey designer, which
 * offers the form's types on its pages, does the same.
 */
function definitions(): ComponentDefinition[] {
  return [
    {
      type: "text",
      version: "1.0.0",
      createDefault: () => ({ id: "text", type: "text", configuration: { label: "Text" } }),
      capabilities: standardFieldCapabilities({ placeholder: true })
    },
    {
      type: "rating",
      version: "1.0.0",
      createDefault: () => ({ id: "rating", type: "rating", configuration: { label: "Rating" } })
    } as unknown as ComponentDefinition
  ];
}

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "Feedback" },
  children: {
    content: [
      { id: "name", type: "text", configuration: { label: "Name" } },
      { id: "stars", type: "rating", configuration: { label: "Stars" } }
    ]
  }
};

const JOURNEY = {
  id: "feedback",
  name: "Feedback",
  pages: [
    {
      id: "about",
      title: "About you",
      components: ["name", { id: "mood", type: "rating", configuration: { label: "Mood" } }]
    },
    { id: "rate", title: "Rate us", components: ["stars"] }
  ]
} as Journey;

describe("a plugin type with no capabilities in a journey", () => {
  it("is offered on a page, and its own field placed there opens, as a type that declares none", async () => {
    const form = new BuilderController({
      initialRoot: FORM,
      componentTypes: [
        { type: "text", label: "Text" },
        { type: "rating", label: "Rating" }
      ],
      componentDefinitions: definitions()
    });
    const designer = createJourneyDesigner({
      formRoot: () => form.snapshot(),
      locale: () => "en",
      formDefinitions: () => definitions(),
      formTypes: () => form.componentTypes()
    });
    await designer.loadAuthoring();
    const pageIds = new Map<string, string>();
    const references = new Map<string, Record<string, unknown>>();
    const tree = designer.treeFromJourney(JOURNEY, { pageIds, references, formIds: ["root", "name", "stars"] });
    const design = designer.entry({ journeyId: () => "feedback", tree: () => tree, pageIds, references, root: tree });
    const offered = (design.builderOptions.componentDefinitions ?? []).find(
      (definition) => definition.type === "rating"
    );
    expect(offered).toBeDefined();
    expect(offered?.capabilities).toEqual([]);
  });
});
