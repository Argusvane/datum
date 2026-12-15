import { isScopedExpressionPath as isScopedPath } from "../expressions/condition-shape.js";
import type { Expression } from "../expressions/expression.js";
import type { ComponentNode } from "../schema/types.js";
import { isRecord } from "../util/values.js";
import { FUNCTION_RETURNS } from "./journey-diagnostic-reading.js";

/**
 * The shape of an answer, for what an alias fills and a worked-out value sets: a component's by
 * its type, an expression's by what it comes to, and whether one fits another
 * (`map.shape-mismatch`, `map.options-not-subset`).
 */

/**
 * The shape of the answer a component of an engine type holds (`map.shape-mismatch`):
 * text, one of a list of choices (`select`, `radio`), a list of ticked choices (`checkboxes`),
 * a number, a date (`YYYY-MM-DD`, kind-checked on both sides) or a tick. `undefined`
 * for any other type — a plugin's, whose answer nothing here knows.
 */
export type ValueShape = "text" | "choice" | "list" | "number" | "date" | "boolean";

const SHAPE_OF_TYPE: Record<string, ValueShape> = {
  text: "text",
  textarea: "text",
  select: "choice",
  radio: "choice",
  checkboxes: "list",
  number: "number",
  date: "date",
  checkbox: "boolean"
};

export function shapeOfType(type: unknown): ValueShape | undefined {
  return typeof type === "string" && Object.prototype.hasOwnProperty.call(SHAPE_OF_TYPE, type)
    ? SHAPE_OF_TYPE[type]
    : undefined;
}

/** What JSON carries an answer of a shape as: a choice and a date are text there. */
export function jsonShape(shape: ValueShape): "text" | "list" | "number" | "boolean" {
  return shape === "choice" || shape === "date" ? "text" : shape;
}

/**
 * Whether an answer of shape `from` is one a field of shape `to` can hold: the same shape, or
 * any text-like answer (a choice, a date) in a text field. A free text into a list of choices,
 * a number into text, a tick into anything else do not fit.
 */
export function shapeFits(from: ValueShape, to: ValueShape): boolean {
  return from === to || (to === "text" && (from === "choice" || from === "date"));
}

export const SHAPE_WORDS: Record<ValueShape, string> = {
  text: "text",
  choice: "one of a list of choices",
  list: "a list of ticked choices",
  number: "a number",
  date: "a date",
  boolean: "a tick (yes or no)"
};

/** The values of a choice component's inline options (`configuration.options`), in order. */
export function optionValuesOf(configuration: unknown): string[] {
  const options = isRecord(configuration) ? configuration.options : undefined;
  if (!Array.isArray(options)) {
    return [];
  }
  const values: string[] = [];
  for (const option of options) {
    if (isRecord(option) && typeof option.value === "string") {
      values.push(option.value);
    }
  }
  return values;
}

/** Whether a component takes its options from a data source (`configuration.data.sourceId`). */
export function namesDataSource(configuration: unknown): boolean {
  const data = isRecord(configuration) ? configuration.data : undefined;
  return isRecord(data) && typeof data.sourceId === "string" && data.sourceId !== "";
}

/**
 * Whether an own field of `type` with `configuration` may fill the form field `target`
 * without `map.shape-mismatch` or `map.options-not-subset`: the same tests
 * `diagnoseJourney` applies to an alias in use, for the designer's "Fills form field" picker.
 * A type whose answer nothing here knows (a plugin's) fits anything, as it is never reported.
 */
export function journeyAliasFits(type: string, configuration: unknown, target: ComponentNode): boolean {
  const from = shapeOfType(type);
  const to = shapeOfType(target.type);
  if (from === undefined || to === undefined) {
    return true;
  }
  if (!shapeFits(from, to)) {
    return false;
  }
  if ((from === "choice" || from === "list") && from === to && !namesDataSource(target.configuration)) {
    const has = optionValuesOf(target.configuration);
    return optionValuesOf(configuration).every((value) => has.indexOf(value) >= 0);
  }
  return true;
}

/**
 * The shape of what a worked-out value's expression comes to, as JSON carries it, when the
 * expression says so for certain: arithmetic a number, a comparison and a condition true or
 * false, a function what its table entry says it returns (a date is text in JSON), an `if`
 * the one shape every `then` and the `else` agree on, a source its field's shape; `undefined`
 * when it cannot tell (a `coalesce` or an `if` of mixed shapes, an `if` with no `else`, a
 * function returning anything, a plugin's function, a `null`).
 */
export function expressionShape(
  expression: Expression,
  sourceShape: (id: string) => ValueShape | undefined
): "text" | "list" | "number" | "boolean" | undefined {
  switch (expression.kind) {
    case "literal":
      if (typeof expression.value === "number") {
        return "number";
      }
      if (typeof expression.value === "string") {
        return "text";
      }
      return typeof expression.value === "boolean" ? "boolean" : undefined;
    case "path": {
      const shape = isScopedPath(expression.path) ? undefined : sourceShape(expression.path);
      return shape !== undefined ? jsonShape(shape) : undefined;
    }
    case "arithmetic":
      return "number";
    case "unary":
    case "binary":
    case "logical":
      return "boolean";
    case "call": {
      if (expression.name === "coalesce") {
        const shapes = new Set(expression.args.map((argument) => expressionShape(argument, sourceShape)));
        const [only] = [...shapes];
        return shapes.size === 1 ? only : undefined;
      }
      switch (FUNCTION_RETURNS.get(expression.name)) {
        case "number":
          return "number";
        case "text":
        case "date":
          return "text";
        case "boolean":
          return "boolean";
        case "list":
          return "list";
        default:
          return undefined;
      }
    }
    case "if": {
      if (expression.else === undefined) {
        return undefined;
      }
      const shapes = new Set([
        ...expression.cases.map((entry) => expressionShape(entry.then, sourceShape)),
        expressionShape(expression.else, sourceShape)
      ]);
      const [only] = [...shapes];
      return shapes.size === 1 ? only : undefined;
    }
    default:
      return undefined;
  }
}
