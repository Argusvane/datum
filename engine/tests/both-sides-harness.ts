/**
 * One form filled in the browser and judged on the server, for the tests that hold the two to
 * each other: the browser's runtime with the field-constraints stage, as a page builds it, and
 * the kernel a server runs over the envelope that runtime posts. Both report their errors as
 * sorted `componentId:code:path` strings, so a test compares the two lists as they are.
 */
import type { FormulaErrorPolicy } from "../form-engine/core/expressions/expression.js";
import { formulaFunctionSignatures } from "../form-engine/core/expressions/function-table.js";
import type { ComponentPath, FormDefinition } from "../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../form-engine/core/submission/submission-modes.js";
import { stringifyComponentPath } from "../form-engine/core/tree/component-path.js";
import { FormRuntime } from "../form-engine/runtime/browser/form-runtime.js";
import { compileFormDefinition } from "../form-engine/runtime/browser/compile-form-definition.js";
import { createFieldConstraintsStage } from "../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../form-engine/validation/wasm/portable-kernel.js";

/** The day both sides read, so no case turns on the day it runs. */
export const TODAY = "2026-12-04";

const VERSION_CONTEXT = {
  form: { id: "f", version: "1" },
  client: { runtimeVersion: "0", rendererVersion: "0", schemaVersion: "1" }
};

/** An answer a step writes: what a text box, a number box, a tick or a choice holds. */
export type Answer = string | number | boolean;

/** One thing done to the form through the runtime's public API. Plain JSON, so a failing case prints and replays. */
export type Step =
  | { do: "addRow"; at: string }
  | { do: "removeRow"; at: string; row: number }
  | { do: "set"; path: string; value: Answer }
  | { do: "clear"; path: string }
  | { do: "setValues"; values: Record<string, Answer> };

export interface BrowserSide {
  runtime: FormRuntime;
  /** The blocking errors `validate()` left, as sorted `componentId:code:path`. */
  errors: string[];
  /** The values of the envelope `submit()` built: rows whole, an empty row as `{}`. */
  envelope: Record<string, unknown>;
  /** The steps the runtime refused (a row past the cap, a write it threw on), by position. */
  refused: number[];
}

export interface ServerSide {
  /** The blocking errors of the run, as sorted `componentId:code:path`. */
  errors: string[];
  /** The values a server stores: the run's `values`, or the judged values of a run that blocked. */
  values: Record<string, unknown>;
  /** Whether the run blocked (and `values` are the judged ones, not stored). */
  blocked: boolean;
  clientDerived: string[];
  /** The delivered keys the fold withheld. */
  withheld: string[];
}

/** What a run may add to the kernel's context beside the form and the values. */
export interface ServerExtras {
  reportFold?: boolean;
  unknownFields?: "strip" | "keep" | "reject";
  lockedAnswers?: "refuse" | "reset";
  formulaErrors?: FormulaErrorPolicy;
  hostContext?: unknown;
  /** The host's cap on a collection's rows; 500 when absent. */
  rowsCap?: number;
}

interface ReportedError {
  componentId?: string | undefined;
  code: string;
  path?: ComponentPath | string | undefined;
  severity?: string | undefined;
}

function pathText(path: ComponentPath | string | undefined): string {
  if (path === undefined || typeof path === "string") {
    return path ?? "";
  }
  return stringifyComponentPath(path);
}

function errorStrings(errors: readonly ReportedError[]): string[] {
  return errors
    .filter((error) => (error.severity ?? "error") === "error")
    .map((error) => `${error.componentId ?? ""}:${error.code}:${pathText(error.path)}`)
    .sort();
}

/**
 * The browser's runtime over a definition, as a page builds it: the field-constraints stage over
 * the compiled tree, a mode that validates (`submit`) and one that does not (`post`). Throws
 * what the runtime throws for a definition it will not open (a calculation cycle).
 */
export function runtimeFor(definition: FormDefinition): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  modes.register({ id: "post", validate: false, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    today: TODAY,
    validationPipeline: new ValidationPipeline([
      createFieldConstraintsStage(compileFormDefinition(definition).definition.root)
    ])
  });
}

/**
 * Applies the steps in order; a step the runtime refuses is skipped and its position handed back.
 * Throws when the form's calculations do not settle ({@link isUnsettled}).
 */
export function fill(runtime: FormRuntime, steps: readonly Step[]): number[] {
  const refused: number[] = [];
  steps.forEach((step, at) => {
    try {
      if (step.do === "addRow") {
        runtime.addRow(step.at);
      } else if (step.do === "removeRow") {
        runtime.removeRow(step.at, step.row);
      } else if (step.do === "set") {
        runtime.setValue(step.path, step.value);
      } else if (step.do === "clear") {
        runtime.setValue(step.path, undefined);
      } else if (runtime.setValues(step.values).length > 0) {
        refused.push(at);
      }
    } catch (error) {
      if (isUnsettled(error)) {
        throw error;
      }
      refused.push(at);
    }
  });
  return refused;
}

/**
 * Whether a throw is the runtime giving up on calculations that do not settle. A cycle among the
 * form's own fields is thrown when the form is opened; one that runs through a section's rows only
 * once a row is there, from whichever call recomputes next. Either way the browser has refused
 * the form, which no step can be said to have been refused by.
 */
export function isUnsettled(error: unknown): boolean {
  return error instanceof Error && /^Calculation rules? (cycle detected|did not converge)/.test(error.message);
}

/**
 * Fills an opened form, validates it and takes the envelope from `submit()` itself: through the
 * validating mode when the browser found nothing, which must then accept; through a mode that
 * does not validate when it found something, since a validating submit stops there and builds no
 * envelope. Either way the values are the ones `runSubmit` hands the canonical submission.
 */
export async function posted(runtime: FormRuntime, steps: readonly Step[]): Promise<BrowserSide> {
  const refused = fill(runtime, steps);
  await runtime.validate();
  const errors = errorStrings(runtime.errors());
  const result = await runtime.submit(errors.length === 0 ? "submit" : "post", VERSION_CONTEXT);
  if (!result.accepted || result.canonicalSubmission === undefined) {
    throw new Error(
      `submit() refused answers validate() had ${errors.length === 0 ? "passed" : "not been asked about"}: ` +
        JSON.stringify(errorStrings(result.errors))
    );
  }
  return { runtime, errors, envelope: result.canonicalSubmission.submission.values, refused };
}

/** {@link posted} over a runtime opened for the definition. */
export function browser(definition: FormDefinition, steps: readonly Step[]): Promise<BrowserSide> {
  return posted(runtimeFor(definition), steps);
}

/**
 * The kernel's run over `values` (an envelope's, rows whole, or a stored record's flat keys). It
 * is asked to report its fold (`reportFold`), which adds the withheld keys and a blocked run's
 * judged values to the outcome and changes nothing else.
 */
export function server(
  definition: FormDefinition,
  values: Record<string, unknown>,
  extras: ServerExtras = {}
): ServerSide {
  const outcome = runKernel(
    { formId: definition.id, values, locale: "en", form: definition.root, today: TODAY, reportFold: true, ...extras },
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return {
    errors: errorStrings(outcome.errors),
    values: outcome.values ?? outcome.submittable ?? {},
    blocked: outcome.values === undefined,
    clientDerived: outcome.clientDerived ?? [],
    withheld: outcome.withheld ?? []
  };
}

/**
 * An envelope's answers as a server stores them: each row's answers at their entry keys
 * (`items[1].qty`), a row posted as `{}` leaving nothing, an undefined answer left out.
 */
export function flattened(envelope: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(envelope)) {
    if (Array.isArray(value) && value.every(isRow)) {
      value.forEach((row, index) => {
        for (const [field, answer] of Object.entries(row)) {
          if (answer !== undefined) {
            out[`${key}[${index}].${field}`] = answer;
          }
        }
      });
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
