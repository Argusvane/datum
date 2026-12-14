/**
 * The form-level error codes the runtime adds itself (a fold, a mapping or a rule that did not
 * settle), and how it reads and stores a validation stage's errors: blocking or not, the path in
 * the engine's one spelling, a stage's error as a stored `FormError`.
 */
import { parseComponentPath, stringifyComponentPath } from "../../../core/tree/component-path.js";
import type { ValidationResult } from "../../../core/schema/contracts.js";
import type { FormError } from "../../../core/errors/form-error.js";

/**
 * The form-level error for a fold that did not settle: rules feeding each other
 * through answers they hide, so there is no one submittable view to judge. Worded by the
 * message catalogs alone.
 */
export const FOLD_UNSETTLED_CODE = "fold.unsettled";

/**
 * The form-level error for worked-out values that did not settle: which of their
 * sources show keeps changing with what they write, so there is no one value to submit.
 * Blocks like {@link FOLD_UNSETTLED_CODE}; worded by the message catalogs alone.
 */
export const MAP_UNSETTLED_CODE = "map.unsettled";

/**
 * Whether an error blocks: any severity but `warning` and `info`. An error with none is an
 * error, and so is one whose severity is none of the three words (a typo is not a pass).
 */
export function isBlocking(error: { severity?: string | undefined }): boolean {
  return error.severity !== "warning" && error.severity !== "info";
}

/**
 * A rule that cannot run: a plugin function threw while a rule was evaluated,
 * under `formulaErrors: "fail"`. Blocks every page, like an unsettled fold, and is the same code
 * the kernel raises for a formula it cannot use.
 */
export const FORMULA_INVALID_CODE = "formula.invalid";

/** Whether an error says the answers did not settle — the fold's rules, or a presentation's worked-out values — or that a rule could not run, which blocks every page. */
export function isFoldUnsettled(error: { code: string; componentId?: string | undefined }): boolean {
  return (
    (error.code === FOLD_UNSETTLED_CODE || error.code === MAP_UNSETTLED_CODE || error.code === FORMULA_INVALID_CODE) &&
    error.componentId === undefined
  );
}

/** A stage's error path in the engine's one spelling, or undefined for a path that does not parse. */
export function normalizedValuePath(path: string | undefined): string | undefined {
  if (path === undefined) {
    return undefined;
  }
  try {
    return stringifyComponentPath(parseComponentPath(path));
  } catch {
    return undefined;
  }
}

export function toFormError(error: ValidationResult["errors"][number], id: string): FormError {
  const formError: FormError = {
    id,
    code: error.code,
    stage: error.stage,
    source: error.source
  };
  if (error.componentId !== undefined) {
    formError.componentId = error.componentId;
  }
  if (error.path !== undefined) {
    formError.path = parseComponentPath(error.path);
  }
  if (error.severity !== undefined) {
    formError.severity = error.severity;
  }
  if (error.parameters !== undefined) {
    formError.parameters = error.parameters;
    /*
     * A stage that knows a better message than its code can carry says so in
     * `parameters.message` — an author's own "Use a 6-digit code", for instance. A host
     * `ValidationMessageCatalog` entry for the code still wins over it (see
     * `resolveValidationMessage`), so this adds a fallback rather than taking control of the
     * wording away from the host.
     */
    if (typeof error.parameters.message === "string") {
      formError.message = error.parameters.message;
    }
  }
  return formError;
}
