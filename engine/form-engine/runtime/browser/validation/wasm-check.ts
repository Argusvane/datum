/**
 * The sandbox's check of the answers a submit sends, as the runtime reads what it returns: the
 * outcome held to the shape the ABI gives it, the browser's hidden-validation policy over its
 * errors, and the one error a run that failed or withheld its values blocks with.
 */
import type { FormError } from "../../../core/errors/form-error.js";
import type { ValidationResult } from "../../../core/schema/contracts.js";
import { isRecord } from "../../../core/util/values.js";
import type {
  WasmLogLevel,
  WasmSubmissionOutcome,
  WasmUnknownFieldsMode
} from "../../../validation/wasm/wasm-validation-host.js";
import { isBlocking, toFormError } from "./runtime-error-codes.js";

/** One run of the sandbox's check, as `submit` and `checkValues` both make it. */
export interface WasmCheck {
  /** Its errors after the browser's hidden policy, with `wasm.values-missing` or `wasm.execution_error` as the run came to. */
  errors: FormError[];
  sanitizedValues: Record<string, unknown> | undefined;
  outcome: WasmSubmissionOutcome | undefined;
  executionError: string | undefined;
  externalData: Record<string, unknown> | undefined;
  /** The values it was sent: the hidden-value policy applied, every row drawn whole. */
  requestValues: Record<string, unknown>;
  unknownFields: WasmUnknownFieldsMode | undefined;
  logLevel: WasmLogLevel | undefined;
  startedAt: number;
}

/**
 * A sandbox outcome as the ABI shapes it: a list of error records, the values (when sent) as one
 * record, and the run log (when sent) as a list.
 */
function isWasmOutcomeShape(value: unknown): value is WasmSubmissionOutcome {
  if (!isRecord(value) || !Array.isArray(value.errors) || !value.errors.every(isRecord)) {
    return false;
  }
  return (
    (value.values === undefined || isRecord(value.values)) && (value.logs === undefined || Array.isArray(value.logs))
  );
}

/**
 * What the sandbox returned, read: its outcome, its errors as stored errors once the browser's
 * hidden-validation policy (`passes`) has had the last word, and the sanitized values. Throws for
 * an outcome not shaped as the contract says: it crossed a boundary (a program, a page-assigned
 * host), and values as a string or a list would otherwise become the submission key by key.
 */
export function readWasmOutcome(
  returned: unknown,
  passes: (error: ValidationResult["errors"][number]) => boolean
): { outcome: WasmSubmissionOutcome; errors: FormError[]; sanitizedValues: Record<string, unknown> | undefined } {
  if (!isWasmOutcomeShape(returned)) {
    throw new Error("The sandbox returned an outcome that is not { errors: [...], values?: {...}, logs?: [...] }.");
  }
  // A plugin validator flagging a field the person cannot see does not block, as on the pipeline's side.
  const errors = returned.errors.filter(passes).map((error, index) => toFormError(error, `wasm_${index}`));
  if (returned.values === undefined && !errors.some(isBlocking)) {
    // The sandbox withholds its sanitized values when it blocked; once that block is
    // filtered away there is nothing sanitized to submit. Fail closed rather than
    // deliver the unsanitized answers.
    errors.push(
      toFormError(
        { code: "wasm.values-missing", stage: "wasm", source: "wasm", severity: "error" },
        "wasm_values_missing"
      )
    );
  }
  return { outcome: returned, errors, sanitizedValues: returned.values };
}

/** The one error a sandbox or host failure blocks the submission with. */
export function wasmExecutionFailure(message: string): FormError {
  return toFormError(
    { code: "wasm.execution_error", stage: "wasm", source: "wasm", severity: "error", parameters: { message } },
    "wasm_execution"
  );
}
