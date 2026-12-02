/**
 * The component types the controller falls back to with none of its own, and the distinct types a
 * list of definitions holds.
 */
import type { ComponentDefinition } from "../../core/schema/contracts.js";
import type { BuilderComponentType } from "./controller-types.js";

/** The distinct types of `definitions`, in their order (a type registered at two versions once). */
export function typesOf(definitions: readonly ComponentDefinition[]): string[] {
  return [...new Set(definitions.map((definition) => definition.type))];
}

export const DEFAULT_TYPES: BuilderComponentType[] = [
  { type: "text", label: "Text" },
  { type: "number", label: "Number" },
  { type: "checkbox", label: "Checkbox" }
];
