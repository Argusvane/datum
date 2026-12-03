/**
 * Small drawing helpers the Datum adapters for buttons, files, signatures, content blocks,
 * chrome parts and the form-level lines share: a class list, a heading of a level, and the
 * reading of what a state does not carry from the engine's model.
 */
import type { FieldState, View } from "../contract.js";
import type { TemplateResult } from "../lit.js";
import { asRecord } from "../../../core/util/values.js";
import { headingElement } from "../heading.js";

/** A class list from names, skipping empty ones. */
export function classes(...names: ReadonlyArray<string | false | undefined>): string {
  return names.filter((name): name is string => typeof name === "string" && name !== "").join(" ");
}

/**
 * A heading element of `level` (clamped to what HTML has: a form nested deep still gets a real
 * heading), with the class and, when given, the part marker the chrome finds it by and the id a
 * `aria-labelledby` or a focus move names.
 */
export function headingOf(
  level: number,
  className: string,
  content: View | string,
  part?: string,
  id?: string
): TemplateResult {
  return headingElement(level, { className, part, id }, content);
}

/** The component's configuration as a plain record. */
export function configurationOf(state: Pick<FieldState, "model">): Readonly<Record<string, unknown>> {
  return asRecord(state.model.node.configuration);
}
