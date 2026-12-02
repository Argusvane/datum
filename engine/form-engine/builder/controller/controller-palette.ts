/**
 * The component types the palette offers: what a list of definitions declares for it, the types
 * a controller with none falls back to, and the distinct types a list of definitions holds.
 * `builder-controller.ts` exports `paletteEntriesOf` as before.
 */
import type { ComponentDefinition } from "../../core/schema/contracts.js";
import type { BuilderComponentType } from "./controller-types.js";

/**
 * The palette entries a list of component definitions declares (`ComponentDefinition.palette`):
 * one {@link BuilderComponentType} per definition that carries one, in the definitions'
 * order. A definition without one is not the palette's to offer — the form root, a type the
 * host lists itself through `componentTypes` — so it is skipped rather than given a made-up
 * label. What a plugin's components (`FormPlugin.components`) contribute to the palette.
 */
export function paletteEntriesOf(definitions: readonly ComponentDefinition[]): BuilderComponentType[] {
  const entries: BuilderComponentType[] = [];
  for (const definition of definitions) {
    const palette = definition.palette;
    if (!palette) {
      continue;
    }
    entries.push({
      type: definition.type,
      label: palette.label,
      ...(palette.icon !== undefined ? { icon: palette.icon } : {}),
      ...(palette.group !== undefined ? { group: palette.group } : {}),
      ...(palette.binding !== undefined ? { binding: palette.binding } : {})
    });
  }
  return entries;
}

/** The distinct types of `definitions`, in their order (a type registered at two versions once). */
export function typesOf(definitions: readonly ComponentDefinition[]): string[] {
  return [...new Set(definitions.map((definition) => definition.type))];
}

export const DEFAULT_TYPES: BuilderComponentType[] = [
  { type: "text", label: "Text" },
  { type: "number", label: "Number" },
  { type: "checkbox", label: "Checkbox" }
];
