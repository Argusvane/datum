import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";

/**
 * `requiredMap()` says what a submission holds a field to. A hidden field is required only when
 * it opts in to both `hiddenRequiredBehavior: "required"` and `hiddenValidationBehavior:
 * "validate"`; `hiddenRequiredBehavior: "required"` alone enforces nothing, so the map does not
 * report it either. A shown field is reported as before.
 */

const ONLY = { hiddenRequiredBehavior: "required" };
const BOTH = { hiddenRequiredBehavior: "required", hiddenValidationBehavior: "validate" };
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

const ENVELOPE = {
  form: { id: "p", version: "1" },
  client: { runtimeVersion: "1.0.0", rendererVersion: "1.0.0", schemaVersion: "1" }
};

function runtimeOver(node: ComponentNode, journey: boolean, gate = "no"): FormRuntime {
  const root: ComponentNode = {
    id: "form",
    type: "form",
    configuration: {},
    children: { content: [text("gate", {}), node] }
  };
  const definition = {
    id: "p",
    version: "1",
    schemaVersion: "1",
    root,
    ...(journey ? { journey: { journeys: [{ id: "j", pages: [{ id: "one", components: ["gate", node.id] }] }] } } : {})
  } as FormDefinition;
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  const runtime = new FormRuntime(definition, {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(root)])
  });
  runtime.setValue("gate", gate);
  return runtime;
}

async function submitRequires(runtime: FormRuntime): Promise<boolean> {
  const outcome = await runtime.submit("submit", ENVELOPE as never);
  return outcome.errors.some((error) => error.componentId === "f" && error.code === "required");
}

describe("requiredMap(): what a submission holds a field to", () => {
  for (const journey of [false, true]) {
    for (const [name, make] of CASES) {
      const where = `${journey ? "through a journey" : "the whole form"}, ${name}`;

      it(`${where}: not required with hiddenRequiredBehavior alone, or with no opt-in`, async () => {
        for (const optIns of [ONLY, {}]) {
          const runtime = runtimeOver(make(optIns), journey);
          expect(runtime.effectiveState("f")?.visible, where).toBe(false);
          expect(runtime.requiredMap().get("f"), `${where} ${JSON.stringify(optIns)}`).toBe(false);
          expect(await submitRequires(runtime), `${where} ${JSON.stringify(optIns)}`).toBe(false);
        }
      });

      it(`${where}: required with both opt-ins`, async () => {
        const runtime = runtimeOver(make(BOTH), journey);
        expect(runtime.requiredMap().get("f"), where).toBe(true);
        expect(await submitRequires(runtime), where).toBe(true);
      });
    }
  }

  it("reports a shown required field as before, with or without the opt-ins, and follows it when it is hidden", async () => {
    for (const journey of [false, true]) {
      for (const optIns of [{}, ONLY, BOTH]) {
        const runtime = runtimeOver(text("f", { required: true, ...optIns }, { rules: HIDE }), journey, "show");
        const label = `${journey ? "journey" : "form"} ${JSON.stringify(optIns)}`;
        expect(runtime.effectiveState("f")?.visible, label).toBe(true);
        expect(runtime.requiredMap().get("f"), label).toBe(true);
        expect(runtime.isRequired("f"), label).toBe(true);
        expect(await submitRequires(runtime), label).toBe(true);
        runtime.setValue("gate", "no");
        expect(runtime.requiredMap().get("f"), label).toBe(optIns === BOTH);
        // isRequired stays the fold's own fact, before the hidden-required policy.
        expect(runtime.isRequired("f"), label).toBe(true);
      }
    }
  });
});
