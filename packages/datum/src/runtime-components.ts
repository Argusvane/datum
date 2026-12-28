import {
  BUTTON_COMPONENT_TYPE,
  BUTTON_GROUP_COMPONENT_TYPE,
  DATA_GRID_COMPONENT_TYPE,
  FILE_COMPONENT_TYPE,
  HTML_COMPONENT_TYPE,
  IMAGE_COMPONENT_TYPE,
  STEPS_COMPONENT_TYPE,
  STEP_COMPONENT_TYPE,
  type ComponentDefinition
} from "@argusvane/datum-engine";

/**
 * The standard catalogue as a runtime reads it: each type and its version, which a submission's
 * manifest names. What an author needs of a type (its inspector fields, what a new one starts
 * with, its palette entry) is `standard-components.ts`, which the builder and `datum-engine.js`
 * carry and `datum-form.js` must not. `tests/runtime-components.test.ts` holds the two to the same
 * types and versions, in the same order.
 */
const STANDARD_TYPES: readonly string[] = [
  "form",
  "fieldset",
  "grid",
  BUTTON_GROUP_COMPONENT_TYPE,
  DATA_GRID_COMPONENT_TYPE,
  "panel",
  "tabs",
  STEPS_COMPONENT_TYPE,
  STEP_COMPONENT_TYPE,
  "container",
  "text",
  "number",
  "checkbox",
  "select",
  "textarea",
  "date",
  FILE_COMPONENT_TYPE,
  "radio",
  "checkboxes",
  HTML_COMPONENT_TYPE,
  IMAGE_COMPONENT_TYPE,
  BUTTON_COMPONENT_TYPE
];

const STANDARD_VERSION = "1.0.0";

function runtimeDefinition(type: string): ComponentDefinition {
  return {
    type,
    version: STANDARD_VERSION,
    createDefault: () => ({ id: type, type, configuration: {} }),
    capabilities: []
  };
}

/** `over` laid on `base`: a definition whose type is in `over` is replaced (the last one given wins), any other appended. */
export function layerDefinitions(
  base: readonly ComponentDefinition[],
  over: readonly ComponentDefinition[]
): ComponentDefinition[] {
  const byType = new Map<string, ComponentDefinition>();
  for (const definition of over) {
    byType.set(definition.type, definition);
  }
  return [...base.filter((definition) => !byType.has(definition.type)), ...byType.values()];
}

/**
 * The definitions a runtime is built over: the standard types, the registered plugins' over them,
 * then the host's own. The same layering as `mergeComponentDefinitions`, without the authoring side.
 */
export function runtimeComponentDefinitions(
  extra: readonly ComponentDefinition[] = [],
  registered: readonly ComponentDefinition[] = []
): ComponentDefinition[] {
  return layerDefinitions(layerDefinitions(STANDARD_TYPES.map(runtimeDefinition), registered), extra);
}
