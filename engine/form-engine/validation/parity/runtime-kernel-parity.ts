import { formulaFunctionSignatures } from "../../core/expressions/function-table.js";
import type { ComponentPath, FormDefinition } from "../../core/schema/types.js";
import { SubmissionModeRegistry } from "../../core/submission/submission-modes.js";
import { stringifyComponentPath } from "../../core/tree/component-path.js";
import { FormRuntime } from "../../runtime/browser/form-runtime.js";
import { compileFormDefinition } from "../../runtime/browser/compile-form-definition.js";
import { createFieldConstraintsStage } from "../core/field-constraints.js";
import { ValidationPipeline } from "../core/validation-pipeline.js";
import { kernelStableStringify, runKernel } from "../wasm/portable-kernel.js";

/**
 * The browser's runtime held to the validation program over real forms: each case is filled
 * through the runtime's public API, validated there, posted through `submit()`, and the envelope
 * judged by `runKernel`. Both must report the same errors, and where there are none the program
 * must store what was posted. A form the browser will not open (a calculation cycle, a
 * calculation reading a key no component owns) must be refused by the program too.
 *
 * This is what the release gate `runtime-kernel-parity` runs (`verification/gate-inputs.ts`),
 * over {@link runtimeKernelCases}: one case per rule the two sides have been found to read
 * differently. The seeded suite in `engine/tests/core/both-sides-invariants.test.ts` holds the same
 * over generated forms.
 */

/** One thing done to the form through the runtime's public API. */
export type RuntimeKernelStep = { addRow: string } | { set: string; value: unknown };

export interface RuntimeKernelCase {
  name: string;
  definition: FormDefinition;
  steps: RuntimeKernelStep[];
}

export interface RuntimeKernelMismatch {
  name: string;
  /** What differed, in a sentence. */
  reason: string;
  browser: string[];
  kernel: string[];
}

export interface RuntimeKernelParityOptions {
  /**
   * The program's side, for a test of the comparison itself: the errors (as
   * `componentId:code:path`) and the stored values for a definition and an envelope's values.
   * Default: `runKernel` in process.
   */
  judge?: (
    definition: FormDefinition,
    values: Record<string, unknown>
  ) => { errors: string[]; values: Record<string, unknown> | undefined };
}

/** The day both sides read, so no case turns on the day it runs. */
const TODAY = "2026-12-04";

const VERSION_CONTEXT = {
  form: { id: "parity", version: "1" },
  client: { runtimeVersion: "0", rendererVersion: "0", schemaVersion: "1" }
};

interface ReportedError {
  componentId?: string | undefined;
  code: string;
  path?: ComponentPath | string | undefined;
  severity?: string | undefined;
}

function errorStrings(errors: readonly ReportedError[]): string[] {
  return errors
    .filter((error) => (error.severity ?? "error") === "error")
    .map((error) => {
      const path =
        error.path === undefined || typeof error.path === "string" ? error.path : stringifyComponentPath(error.path);
      return `${error.componentId ?? ""}:${error.code}:${path ?? ""}`;
    })
    .sort();
}

function judgeInProcess(
  definition: FormDefinition,
  values: Record<string, unknown>
): { errors: string[]; values: Record<string, unknown> | undefined } {
  const outcome = runKernel(
    { formId: definition.id, values, locale: "en", form: definition.root, today: TODAY },
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return { errors: errorStrings(outcome.errors), values: outcome.values };
}

/** An envelope's answers as a server stores them: each row's answers at their entry keys, a `{}` row leaving nothing. */
function flattened(envelope: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(envelope)) {
    if (Array.isArray(value) && value.every((row) => typeof row === "object" && row !== null && !Array.isArray(row))) {
      (value as Array<Record<string, unknown>>).forEach((row, index) => {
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

/** Runs each case on both sides; every case where they differ is a mismatch. */
export async function runRuntimeKernelParity(
  cases: readonly RuntimeKernelCase[],
  options: RuntimeKernelParityOptions = {}
): Promise<{ mismatches: RuntimeKernelMismatch[] }> {
  const judge = options.judge ?? judgeInProcess;
  const mismatches: RuntimeKernelMismatch[] = [];
  for (const { name, definition, steps } of cases) {
    const modes = new SubmissionModeRegistry();
    modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
    modes.register({ id: "post", validate: false, sign: false, serverValidation: false });
    let runtime: FormRuntime;
    try {
      runtime = new FormRuntime(definition, {
        submissionModes: modes,
        today: TODAY,
        validationPipeline: new ValidationPipeline([
          createFieldConstraintsStage(compileFormDefinition(definition).definition.root)
        ])
      });
    } catch (error) {
      // A form the browser will not open: the program must refuse it too, whatever it is sent, as
      // a definition problem (`formula.invalid`, or a rule reading a key no component owns).
      const refused = judge(definition, {});
      if (
        !refused.errors.some((error) => error === ":formula.invalid:" || error.split(":")[1] === "rule.readsUnownedKey")
      ) {
        mismatches.push({
          name,
          reason: "the browser refuses to open the form and the program does not refuse it",
          browser: [error instanceof Error ? error.message : String(error)],
          kernel: refused.errors
        });
      }
      continue;
    }
    for (const step of steps) {
      if ("addRow" in step) {
        runtime.addRow(step.addRow);
      } else {
        runtime.setValue(step.set, step.value);
      }
    }
    await runtime.validate();
    const browser = errorStrings(runtime.errors());
    // A validating submit stops at the browser's own errors and builds no envelope: one that
    // does not validate posts the same values.
    const result = await runtime.submit(browser.length === 0 ? "submit" : "post", VERSION_CONTEXT);
    if (!result.accepted || result.canonicalSubmission === undefined) {
      mismatches.push({
        name,
        reason: "submit() refused answers validate() passed",
        browser: errorStrings(result.errors),
        kernel: []
      });
      continue;
    }
    const envelope = result.canonicalSubmission.submission.values;
    const judged = judge(definition, envelope);
    if (kernelStableStringify(judged.errors) !== kernelStableStringify(browser)) {
      mismatches.push({ name, reason: "the two report different errors", browser, kernel: judged.errors });
    } else if (
      browser.length === 0 &&
      kernelStableStringify(judged.values ?? {}) !== kernelStableStringify(flattened(envelope))
    ) {
      mismatches.push({
        name,
        reason: `the program stores ${kernelStableStringify(judged.values ?? {})}, the browser posted ${kernelStableStringify(flattened(envelope))}`,
        browser,
        kernel: judged.errors
      });
    }
  }
  return { mismatches };
}

const form = (...content: unknown[]): FormDefinition =>
  ({
    id: "parity",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content } }
  }) as unknown as FormDefinition;

const field = (
  id: string,
  type: string,
  configuration: Record<string, unknown> = {},
  rules?: Record<string, unknown>
) => ({
  id,
  type,
  configuration: { label: id, ...configuration },
  ...(rules ? { rules } : {})
});

const grid = (configuration: Record<string, unknown>, content: unknown[], rules?: Record<string, unknown>) => ({
  id: "lines",
  type: "dataGrid",
  configuration: { label: "Lines", ...configuration },
  ...(rules ? { rules } : {}),
  collection: { collectionPath: "lines" },
  children: { content }
});

const section = (content: Array<{ id: string }>, rules?: Record<string, unknown>) => ({
  id: "items",
  type: "repeatingSection",
  configuration: { label: "Items" },
  ...(rules ? { rules } : {}),
  collection: { itemFields: content.map((cell) => cell.id) },
  children: { content }
});

const RED = [{ value: "red", label: "Red" }];

/** The cases the release gate runs: one per rule the two sides must read alike. */
export const runtimeKernelCases: readonly RuntimeKernelCase[] = [
  {
    name: "a field's own limits and a required answer",
    definition: form(field("name", "text", { required: true }), field("code", "text", { maxLength: 3 })),
    steps: [{ set: "code", value: "too long" }]
  },
  {
    name: "a hidden answer left out, and a rule that reads it",
    definition: form(
      field("more", "checkbox"),
      field("detail", "text", { hiddenValueBehavior: "exclude-from-submission" }, { visibleWhen: "more = true" }),
      field("why", "text", {}, { requiredWhen: "detail != null" })
    ),
    steps: [
      { set: "more", value: true },
      { set: "detail", value: "typed" },
      { set: "more", value: false }
    ]
  },
  {
    name: "a text box sharing a choice's key in a row, held to its own limits",
    definition: form(
      grid({}, [
        field("allow", "checkbox"),
        field("pick", "radio", { options: RED }),
        field("other", "text", { dataKey: "pick", maxLength: 4 }, { visibleWhen: "row.allow = true" })
      ])
    ),
    steps: [
      { set: "lines[0].allow", value: true },
      { set: "lines[0].pick", value: "something" }
    ]
  },
  {
    name: "rowCount() in a row calculation, with a row whose answers are all hidden",
    definition: form(
      field("brief", "checkbox"),
      section([
        field("note", "text", {}, { visibleWhen: "not(brief)" }),
        field("qty", "number"),
        field("of", "number", {}, { value: "if row.qty != null then rowCount()" })
      ])
    ),
    steps: [
      { set: "items[0].note", value: "left before brief" },
      { set: "items[1].qty", value: 5 },
      { set: "brief", value: true }
    ]
  },
  {
    name: "a row calculation reading a cell hidden in its own row",
    definition: form(
      section([
        field("show", "checkbox"),
        field("qty", "number", {}, { visibleWhen: "row.show" }),
        field("total", "number", {}, { value: "row.qty * 10" })
      ])
    ),
    steps: [
      { set: "items[0].show", value: true },
      { set: "items[0].qty", value: 50 },
      { set: "items[0].show", value: false }
    ]
  },
  {
    name: "rowIndex() and rowCount() over an empty middle row",
    definition: form(
      section([
        field("qty", "number"),
        field("share", "number", {}, { value: "row.qty / rowCount()" }),
        field("pos", "number", {}, { value: "if row.qty != null then rowIndex()" })
      ]),
      field("most", "number", {}, { value: 'max(pluck(items, "share"))' }),
      field("note", "text", {}, { requiredWhen: "most > 4" })
    ),
    steps: [
      { addRow: "items" },
      { addRow: "items" },
      { addRow: "items" },
      { set: "items[0].qty", value: 9 },
      { set: "items[2].qty", value: 9 }
    ]
  },
  {
    name: "a grid's rows.min over rows whose cells are all hidden",
    definition: form(
      field("brief", "checkbox"),
      grid({ minRows: 2, initialRows: 2 }, [field("note", "text", {}, { visibleWhen: "not(brief)" })])
    ),
    steps: [
      { set: "lines[0].note", value: "a" },
      { set: "lines[1].note", value: "b" },
      { set: "brief", value: true }
    ]
  },
  {
    name: "a per-row rule that reads a row's place",
    definition: form(
      grid({}, [field("tag", "text", {}, { validWhen: "rowIndex() = 2" }), field("qty", "number", { required: true })])
    ),
    steps: [
      { set: "lines[0].tag", value: "first" },
      { set: "lines[1].tag", value: "second" }
    ]
  },
  {
    name: "an answer validated while hidden but left out of the submission",
    definition: form(
      field("more", "checkbox"),
      field(
        "detail",
        "text",
        { maxLength: 8, hiddenValueBehavior: "exclude-from-submission", hiddenValidationBehavior: "validate" },
        { visibleWhen: "more = true" }
      )
    ),
    steps: [{ set: "detail", value: "two words" }]
  },
  {
    name: "rows past a grid's maximum",
    definition: form(grid({ maxRows: 1 }, [field("qty", "number", { max: 10 })])),
    steps: [{ set: "lines[1].qty", value: 100 }]
  },
  {
    name: "a row calculation that reads a hidden cell and comes to nothing",
    definition: form(
      grid({}, [field("base", "number", { hidden: true }), field("twice", "number", {}, { value: "row.base * 2" })])
    ),
    steps: [{ set: "lines[0].base", value: 3 }]
  },
  {
    name: "an answer required while hidden and left out of the submission",
    definition: form(
      field("skip", "checkbox"),
      field(
        "amount",
        "number",
        {
          required: true,
          hiddenValueBehavior: "exclude-from-submission",
          hiddenRequiredBehavior: "required",
          hiddenValidationBehavior: "validate"
        },
        { visibleWhen: "not(skip)" }
      )
    ),
    steps: [
      { set: "amount", value: 1 },
      { set: "skip", value: true }
    ]
  },
  {
    name: "a kept answer and a required cell in a grid that is hidden and posts no row",
    definition: form(
      field("show", "checkbox"),
      grid(
        {},
        [
          field("code", "text", { maxLength: 2, hiddenValueBehavior: "retain" }),
          field("must", "text", {
            required: true,
            hiddenRequiredBehavior: "required",
            hiddenValidationBehavior: "validate"
          })
        ],
        { visibleWhen: "show" }
      )
    ),
    steps: [{ set: "lines[0].code", value: "long" }]
  },
  {
    name: "a calculation cycle among the form's fields",
    definition: form(
      field("x", "number"),
      field("a", "number", {}, { value: "if b > 100 then x * 2 else x" }),
      field("b", "number", {}, { value: "a" })
    ),
    steps: []
  },
  {
    name: "a calculation cycle through a row's hidden cell",
    definition: form(grid({}, [field("n", "number", { hidden: true }, { value: "row.n + 1" })])),
    steps: []
  },
  {
    name: "a calculation cycle between a total and the column it totals",
    definition: form(
      field("total", "number", {}, { value: 'sum(pluck(lines, "n"))' }),
      grid({}, [field("qty", "number"), field("n", "number", {}, { value: "total + 1" })])
    ),
    steps: []
  },
  {
    name: "a calculation cycle through a column a worked-out key may name",
    definition: form(
      field("key", "text"),
      field("total", "number", {}, { value: "sum(pluck(lines, key))" }),
      grid({}, [field("qty", "number"), field("n", "number", {}, { value: "total + row.qty" })])
    ),
    steps: []
  },
  {
    name: "a default that feeds itself through a calculation",
    definition: form(field("a", "number", {}, { defaultValue: "b + 1" }), field("b", "number", {}, { value: "a * 2" })),
    steps: []
  },
  {
    // The browser's calculations read every key the answers hold, the kernel's only the keys the
    // schema defines: such a form is refused on both sides.
    name: "a calculation reading a key no component owns",
    definition: form(field("code", "text", { required: true }, { value: "concat(campaign)" })),
    steps: [{ set: "campaign", value: "SPRING" }]
  }
];
