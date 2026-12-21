import { describe, expect, it } from "vitest";
import { BuilderController, type ComponentNode } from "@argusvane/datum-engine";

import { standardComponentDefinitions, standardComponentTypes } from "../src/standard-components.js";
import { RULE_DESCRIPTORS } from "../../../engine/form-engine/builder/property-editor/rules-model.js";

/**
 * What the help under a setting's "?" claims, held to what the engine does: an "Enabled when"
 * rule decides instead of Disabled where it runs; a data grid's table depends on the grid's own
 * width; a note prints only with When a rule hides it set to Always; a template layout still fills
 * in what Leave out of PDFs leaves out of a generated one; a container's hidden heading is not
 * printed; and a calculation stops the person filling the form, not the author, from typing.
 */

function helpOf(node: ComponentNode, propertyPath: string): string {
  const controller = new BuilderController({
    initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [node] } },
    componentTypes: standardComponentTypes(),
    componentDefinitions: standardComponentDefinitions()
  });
  const fields = controller.inspectorModel(node.id)!.sections.flatMap((section) => section.fields);
  const field = fields.find((candidate) => candidate.propertyPath === propertyPath);
  expect(field, `${node.type} has ${propertyPath}`).toBeDefined();
  return field!.description ?? "";
}

const text: ComponentNode = { id: "name", type: "text", configuration: { label: "Name" } };
const group: ComponentNode = {
  id: "about",
  type: "fieldset",
  configuration: { label: "About you" },
  children: { content: [] }
};
const grid: ComponentNode = {
  id: "items",
  type: "dataGrid",
  collection: { collectionPath: "items" },
  configuration: { label: "Items" },
  children: { content: [] }
};

describe("the help under a setting", () => {
  it("says an Enabled when rule decides instead of Disabled, on a field and on a container", () => {
    for (const node of [text, group, grid]) {
      const help = helpOf(node, "disabled");
      expect(help, node.type).not.toMatch(/always/i);
      expect(help, node.type).toContain("“Enabled when” rule decides instead of this tick");
    }
    expect(helpOf(group, "disabled")).toContain("Everything inside is disabled too");
  });

  it("does not say a data grid's table depends on the form's width", () => {
    expect(helpOf(grid, "layout")).not.toMatch(/form is wide/i);
  });

  it("says a note on paper prints only with When a rule hides it set to Always", () => {
    expect(helpOf(text, "print.note")).toContain("with When a rule hides it set to Always");
  });

  it("says a template layout still fills in what Leave out of PDFs leaves out", () => {
    const help = helpOf(text, "pdf.exclude");
    expect(help).not.toMatch(/every (generated )?PDF/i);
    expect(help).toContain("A template layout that maps it");
  });

  it("does not say a container's hidden heading still prints", () => {
    for (const node of [group, grid]) {
      const help = helpOf(node, "hideLabel");
      expect(help, node.type).not.toMatch(/on screen only/i);
      expect(help, node.type).toContain("on paper and in a PDF too");
    }
  });

  it("says a calculation stops the person filling the form typing over it, where it runs in the browser", () => {
    const help = RULE_DESCRIPTORS.find((rule) => rule.key === "value")!.description;
    expect(help).not.toMatch(/author/i);
    expect(help).toContain("Where the rule runs in the browser, the person filling the form cannot type over it.");
  });
});
