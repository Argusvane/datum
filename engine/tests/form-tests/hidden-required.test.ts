import { describe, expect, it } from "vitest";

import { kernelParseFormTests } from "../../form-engine/core/form-tests/form-test-parse.js";
import { runFormTestScenarios } from "../../form-engine/core/form-tests/form-test-run.js";
import type { FormTestScenario, FormTestScenarioResult } from "../../form-engine/core/form-tests/form-test-types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { EagerJourneyEngine } from "../../form-engine/runtime/browser/journey-engine-eager.js";
import {
  createFormTestRuntimeDriver,
  type FormTestRuntimeFactory,
  type FormTestRuntimeGivens
} from "../../form-engine/runtime/form-tests/form-test-runtime-driver.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { createInProcessWasmValidationHost } from "../../form-engine/validation/wasm/in-process-host.js";
import { createFormTestKernelDriver } from "../../form-engine/runtime/form-tests/form-test-kernel-driver.js";

/**
 * A form test's `expect f required` reads the hidden-field rule as submit holds it: a hidden
 * field is required only when it opts in to both `hiddenRequiredBehavior: "required"` and
 * `hiddenValidationBehavior: "validate"`. `hiddenRequiredBehavior: "required"` alone enforces
 * nothing. Both drivers, the browser runtime's and the kernel's, must agree with the submit's
 * verdict and with `FormRuntime.requiredMap()`, on the whole form and through a journey.
 */

const NONE = {};
const ONLY = { hiddenRequiredBehavior: "required" };
const BOTH = { hiddenRequiredBehavior: "required", hiddenValidationBehavior: "validate" };
const OPT_INS: Array<[string, Record<string, unknown>]> = [
  ["no setting", NONE],
  ["hiddenRequiredBehavior alone", ONLY],
  ["both settings", BOTH]
];
const HIDE = { visibleWhen: 'gate = "show"' };

const text = (
  id: string,
  configuration: Record<string, unknown>,
  extra: Partial<ComponentNode> = {}
): ComponentNode => ({ id, type: "text", configuration, ...extra });
const box = (
  type: string,
  configuration: Record<string, unknown>,
  child: ComponentNode,
  extra: Partial<ComponentNode> = {}
): ComponentNode => ({
  id: "box",
  type,
  configuration,
  ...extra,
  children: { content: [child] }
});

/** Each case's field `f`, with the opt-ins given: hidden by itself, by a container, or required by a rule. */
const CASES: Array<[string, (optIns: Record<string, unknown>) => ComponentNode]> = [
  ["hidden: true", (optIns) => text("f", { hidden: true, required: true, ...optIns })],
  ["a visibleWhen that does not hold", (optIns) => text("f", { required: true, ...optIns }, { rules: HIDE })],
  ["inside a hidden fieldset", (optIns) => box("fieldset", { hidden: true }, text("f", { required: true, ...optIns }))],
  [
    "inside a rule-hidden container",
    (optIns) => box("container", {}, text("f", { required: true, ...optIns }), { rules: HIDE })
  ],
  [
    "a requiredWhen that holds, hidden: true",
    (optIns) => text("f", { hidden: true, ...optIns }, { rules: { requiredWhen: "true" } })
  ]
];

function definitionOver(node: ComponentNode, journey: boolean): FormDefinition {
  const root: ComponentNode = {
    id: "form",
    type: "form",
    configuration: {},
    children: { content: [text("gate", {}), node] }
  };
  return {
    id: "p",
    version: "1",
    schemaVersion: "1",
    root,
    ...(journey ? { journey: { journeys: [{ id: "j", pages: [{ id: "one", components: ["gate", node.id] }] }] } } : {})
  } as FormDefinition;
}

const makeRuntime: FormTestRuntimeFactory = (definition: FormDefinition, givens: FormTestRuntimeGivens) => {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(definition.root)]),
    journeyEngine: EagerJourneyEngine,
    wasmValidationHost: createInProcessWasmValidationHost([]),
    ...givens
  });
};

const kernelHost = createInProcessWasmValidationHost();
const ENVELOPE = {
  form: { id: "p", version: "1" },
  client: { runtimeVersion: "1.0.0", rendererVersion: "1.0.0", schemaVersion: "1" }
};

/** What the browser runtime itself says of `f`: its `requiredMap()` and whether a submit refuses it as required. */
async function runtimeTruth(definition: FormDefinition): Promise<{ map: boolean | undefined; submit: boolean }> {
  const runtime = makeRuntime(definition, {} as FormTestRuntimeGivens);
  runtime.setValue("gate", "no");
  expect(runtime.effectiveState("f")?.visible).toBe(false);
  const map = runtime.requiredMap().get("f");
  const outcome = await runtime.submit("submit", ENVELOPE as never);
  return { map, submit: outcome.errors.some((error) => error.componentId === "f" && error.code === "required") };
}

function scenarioOf(source: string): FormTestScenario {
  const parsed = kernelParseFormTests(source, formulaFunctionSignatures());
  expect(parsed.problems).toEqual([]);
  expect(parsed.scenarios).toHaveLength(1);
  return parsed.scenarios[0]!;
}

/** `f`'s data path: a `container` scopes its children's answers under its own key. */
function pathOf(node: ComponentNode): string {
  return node.type === "container" ? "box.f" : "f";
}

/** The scenario's text: `f` is (or is not) required, and the submit agrees. */
function sourceOf(journey: boolean, required: boolean, f: string): string {
  return [
    'test "the hidden-field rule"',
    ...(journey ? [] : ["  given journey = none"]),
    '  set gate = "no"',
    `  expect ${f} hidden`,
    `  expect ${f} ${required ? "required" : "optional"}`,
    "  submit",
    ...(required
      ? ["  expect refused", `  expect error on ${f}: required`]
      : ["  expect accepted", `  expect no error on ${f}`])
  ].join("\n");
}

async function runBoth(
  definition: FormDefinition,
  source: string
): Promise<{ runtime: FormTestScenarioResult; kernel: FormTestScenarioResult }> {
  const scenario = scenarioOf(source);
  const [runtime] = await runFormTestScenarios([scenario], () =>
    createFormTestRuntimeDriver(definition, { makeRuntime })
  );
  const [kernel] = await runFormTestScenarios([scenario], () =>
    createFormTestKernelDriver(definition, { host: kernelHost })
  );
  return { runtime: runtime!, kernel: kernel! };
}

/** A failed step, compactly, for the assertion message. */
function failures(result: FormTestScenarioResult): string {
  return result.steps
    .filter((step) => step.status !== "passed")
    .map((step) => `line ${step.line} ${step.status} ${step.code ?? ""} ${JSON.stringify(step.actual ?? null)}`)
    .join("; ");
}

describe("form tests: `required` follows the hidden-field rule on both drivers", () => {
  for (const journey of [false, true]) {
    for (const [name, make] of CASES) {
      for (const [setting, optIns] of OPT_INS) {
        const where = `${journey ? "through a journey" : "the whole form"}, ${name}, ${setting}`;
        const required = optIns === BOTH;

        it(`${where}: ${required ? "required" : "optional"}, as submit and requiredMap() say`, async () => {
          const node = make(optIns);
          const definition = definitionOver(node, journey);
          // The ground truth: the runtime's own map and submit agree with the rule.
          expect(await runtimeTruth(definition), where).toEqual({ map: required, submit: required });

          const { runtime, kernel } = await runBoth(definition, sourceOf(journey, required, pathOf(node)));
          expect(runtime.status, `runtime driver: ${failures(runtime)}`).toBe("passed");
          expect(kernel.status, `kernel driver: ${failures(kernel)}`).toBe("passed");
        });
      }
    }
  }

  it("both drivers come to the same verdict on every line, whichever way the scenario guesses", async () => {
    for (const journey of [false, true]) {
      for (const [, make] of CASES) {
        for (const [, optIns] of OPT_INS) {
          const node = make(optIns);
          const definition = definitionOver(node, journey);
          for (const guess of [false, true]) {
            const { runtime, kernel } = await runBoth(definition, sourceOf(journey, guess, pathOf(node)));
            const label = `${journey ? "journey" : "form"} ${node.id === "box" ? node.type : "field"} ${JSON.stringify(optIns)} guess=${guess}`;
            expect(runtime.status, label).toBe(kernel.status);
            expect(
              runtime.steps.map((step) => [step.line, step.status, step.code]),
              label
            ).toEqual(kernel.steps.map((step) => [step.line, step.status, step.code]));
          }
        }
      }
    }
  });
});
