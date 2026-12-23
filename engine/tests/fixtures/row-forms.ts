/** Small forms with data grids in a builder, for the tests of the formulas that read a grid's rows. */
import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode, ComponentRules, FormDefinition } from "../../form-engine/core/schema/types.js";
import { standardFieldCapabilities } from "../../form-engine/registry/capabilities/field-capabilities.js";

const holder = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {}, children: { content: [] } }),
  capabilities: [],
  children: { slots: [{ id: "content", multiple: true }] }
});
const leaf = (type: string): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {} }),
  capabilities: standardFieldCapabilities()
});
const DEFINITIONS: ComponentDefinition[] = [
  ...["form", "container", "fieldset", "dataGrid", "repeatingSection"].map(holder),
  ...["text", "number"].map(leaf)
];

export const field = (
  id: string,
  rules?: Record<string, unknown>,
  configuration: Record<string, unknown> = {},
  type = "number"
): ComponentNode => ({
  id,
  type,
  configuration: { label: id.toUpperCase(), ...configuration },
  ...(rules ? { rules: rules as ComponentRules } : {})
});

/** A group: `container` (its fields' answers in a record of their own) or `fieldset` (left where it sits). */
export const group = (type: "container" | "fieldset", id: string, content: ComponentNode[]): ComponentNode => ({
  id,
  type,
  configuration: { label: id.toUpperCase() },
  children: { content }
});

export const grid = (id: string, content: ComponentNode[], rules?: Record<string, unknown>): ComponentNode => ({
  id,
  type: "dataGrid",
  configuration: { label: id.toUpperCase() },
  collection: { collectionPath: id },
  ...(rules ? { rules: rules as ComponentRules } : {}),
  children: { content }
});

export const rowBuilder = (...content: ComponentNode[]): BuilderController =>
  new BuilderController({
    componentDefinitions: DEFINITIONS,
    initialRoot: { id: "root", type: "form", configuration: {}, children: { content } }
  });

/** Every component's rules, by its id. */
export function rulesOf(controller: BuilderController): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (node: ComponentNode): void => {
    if (node.rules) {
      out[node.id] = node.rules;
    }
    Object.values(node.children ?? {})
      .flat()
      .forEach(walk);
  };
  walk(controller.snapshot());
  return out;
}

export const definitionOf = (controller: BuilderController): FormDefinition => ({
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: controller.snapshot()
});
