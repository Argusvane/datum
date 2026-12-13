import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { normalizeDataGrids } from "../../form-engine/core/schema/data-grid.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import {
  DEFAULT_VALIDATION_MESSAGES,
  ENGINE_VALIDATION_CODES,
  resolveValidationMessage
} from "../../form-engine/core/localization/validation-messages.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/**
 * A `readonlyWhen` (or `enabledWhen`) only the server applies as it does: the browser leaves the
 * field editable, the person changes the answer, and the server, deciding the rule on its own
 * values, finds the field locked. It refuses the change as `field.lockedByServer`, a code of its
 * own, never as the forged answer `field.locked` names; a lock the browser holds too is still
 * `field.locked`.
 */

const formOf = (children: ComponentNode[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as FormDefinition;

function browserOf(definition: FormDefinition, today = "2026-12-04"): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    today,
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(normalizeDataGrids(definition.root))])
  });
}

function server(
  definition: FormDefinition,
  values: Record<string, unknown>,
  extra: { today?: string; hostContext?: Record<string, unknown>; lockedAnswers?: "refuse" | "reset" } = {}
) {
  const outcome = runKernel(
    {
      formId: "f",
      values,
      locale: "en",
      form: definition.root,
      today: extra.today ?? "2026-12-04",
      ...(extra.hostContext !== undefined ? { hostContext: extra.hostContext } : {}),
      ...(extra.lockedAnswers !== undefined ? { lockedAnswers: extra.lockedAnswers } : {})
    } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return {
    errors: outcome.errors.map((error) => `${error.componentId}:${error.code}`),
    values: outcome.values as Record<string, unknown>
  };
}

const confirm = { id: "confirm", type: "checkbox", configuration: { label: "Confirm" } } as ComponentNode;

/** A plan locked to `"basic"` by `rule`, beside the box the rule reads. */
const planLockedBy = (rule: unknown, key = "readonlyWhen"): FormDefinition =>
  formOf([
    confirm,
    {
      id: "plan",
      type: "text",
      configuration: { label: "Plan" },
      rules: { defaultValue: '"basic"', [key]: rule }
    } as ComponentNode
  ]);

/** What the browser sends after the person ticks the box and types a plan of their own. */
function honestEdit(definition: FormDefinition, today?: string): Record<string, unknown> {
  const runtime = browserOf(definition, today);
  runtime.setValue("confirm", true);
  runtime.setValue("plan", "pro");
  expect(runtime.effectiveState("plan")?.readonly ?? false, "the browser leaves the plan editable").toBe(false);
  expect(runtime.effectiveState("plan")?.disabled ?? false).toBe(false);
  return runtime.submittableValues();
}

describe("a lock only the server decides: the browser leaves the field editable", () => {
  it.each([
    ["run: server", { formula: "confirm = true", run: "server" }],
    ["run: server-secret", { formula: "confirm = true", run: "server-secret" }]
  ])("a readonlyWhen with %s refuses the honest edit as field.lockedByServer", (_name, rule) => {
    const definition = planLockedBy(rule);
    const sent = honestEdit(definition);
    expect(sent).toEqual({ confirm: true, plan: "pro" });
    expect(server(definition, sent).errors).toEqual(["plan:field.lockedByServer"]);
    // The rule decided on the server's values: not locked, the answer stands.
    expect(server(definition, { confirm: false, plan: "pro" }).errors).toEqual([]);
    // The default itself passes.
    expect(server(definition, { confirm: true, plan: "basic" }).errors).toEqual([]);
  });

  it("an enabledWhen only the server runs is the server's lock too", () => {
    const definition = planLockedBy({ formula: "confirm = false", run: "server" }, "enabledWhen");
    const sent = honestEdit(definition);
    expect(server(definition, sent).errors).toEqual(["plan:field.lockedByServer"]);
  });

  it("a readonlyWhen reading host. decided with the server's host context", () => {
    const definition = planLockedBy("host.frozen = true");
    const runtime = browserOf(definition);
    runtime.setValue("plan", "pro");
    expect(runtime.effectiveState("plan")?.readonly ?? false).toBe(false);
    const sent = runtime.submittableValues();
    expect(server(definition, sent, { hostContext: { frozen: true } }).errors).toEqual(["plan:field.lockedByServer"]);
    expect(server(definition, sent, { hostContext: { frozen: false } }).errors).toEqual([]);
    // Without a host context the server skips the rule, and the field is not locked.
    expect(server(definition, sent).errors).toEqual([]);
  });

  it("a readonlyWhen reading the day: the server's day may not be the one the person answered on", () => {
    const definition = formOf([
      {
        id: "plan",
        type: "text",
        configuration: { label: "Plan" },
        rules: { defaultValue: '"basic"', readonlyWhen: 'today() > "2026-12-04"' }
      } as ComponentNode
    ]);
    const runtime = browserOf(definition, "2026-12-04");
    runtime.setValue("plan", "pro");
    const sent = runtime.submittableValues();
    expect(server(definition, sent, { today: "2026-12-04" }).errors).toEqual([]);
    expect(server(definition, sent, { today: "2026-12-05" }).errors).toEqual(["plan:field.lockedByServer"]);
  });

  it("a readonlyWhen reading a calculation only the server works out", () => {
    const definition = formOf([
      { id: "seats", type: "number", configuration: { label: "Seats" } } as ComponentNode,
      {
        id: "total",
        type: "number",
        configuration: { label: "Total" },
        rules: { value: { formula: "seats * 10", run: "server" } }
      } as ComponentNode,
      {
        id: "plan",
        type: "text",
        configuration: { label: "Plan" },
        rules: { defaultValue: '"basic"', readonlyWhen: "total > 50" }
      } as ComponentNode
    ]);
    const runtime = browserOf(definition);
    runtime.setValue("seats", 9);
    runtime.setValue("plan", "pro");
    expect(runtime.effectiveState("plan")?.readonly ?? false, "the browser has no total to read").toBe(false);
    const sent = runtime.submittableValues();
    expect(server(definition, sent).errors).toEqual(["plan:field.lockedByServer"]);
  });

  it.each([
    ["stored under a data key of its own", { dataKey: "grand" }, false],
    ["inside a container that scopes its data", {}, true]
  ])("a readonlyWhen reading a server calculation %s", (_name, data, scoped) => {
    const total = {
      id: "total",
      type: "number",
      configuration: { label: "Total", ...data },
      rules: { value: { formula: "seats * 10", run: "server" } }
    } as ComponentNode;
    const definition = formOf([
      { id: "seats", type: "number", configuration: { label: "Seats" } } as ComponentNode,
      scoped
        ? ({
            id: "box",
            type: "container",
            configuration: { dataKey: "billing" },
            children: { content: [total] }
          } as unknown as ComponentNode)
        : total,
      {
        id: "plan",
        type: "text",
        configuration: { label: "Plan" },
        rules: { defaultValue: '"basic"', readonlyWhen: "total > 50" }
      } as ComponentNode
    ]);
    expect(server(definition, { seats: 9, plan: "pro" }).errors).toEqual(["plan:field.lockedByServer"]);
  });

  it("is put back like any locked answer under lockedAnswers: reset", () => {
    const definition = planLockedBy({ formula: "confirm = true", run: "server" });
    const outcome = server(definition, { confirm: true, plan: "pro" }, { lockedAnswers: "reset" });
    expect(outcome.errors).toEqual([]);
    expect(outcome.values.plan).toBe("basic");
  });

  it("a server rule inside a section locks each entry's cell, refused at the entry's key", () => {
    const definition = formOf([
      {
        id: "items",
        type: "section",
        collection: "items",
        configuration: { label: "Items", repeatable: true },
        children: {
          content: [
            {
              id: "unit",
              type: "text",
              configuration: { label: "Unit" },
              rules: { defaultValue: '"each"', readonlyWhen: { formula: "true", run: "server" } }
            } as ComponentNode
          ]
        }
      } as unknown as ComponentNode
    ]);
    const outcome = runKernel(
      {
        formId: "f",
        values: { items: [{ unit: "box" }, { unit: "each" }] },
        locale: "en",
        form: definition.root,
        today: "2026-12-04"
      } as never,
      [],
      undefined,
      formulaFunctionSignatures()
    );
    const locked = outcome.errors.filter((error) => error.code.startsWith("field.locked"));
    expect(locked.map((error) => `${error.path}:${error.code}`)).toEqual(["items[0].unit:field.lockedByServer"]);
  });
});

describe("a lock the browser holds too stays field.locked", () => {
  it("a readonlyWhen both sides run: the browser puts the default back, and a forged answer is field.locked", () => {
    const definition = planLockedBy("confirm = true");
    const runtime = browserOf(definition);
    runtime.setValue("plan", "pro");
    runtime.setValue("confirm", true);
    expect(runtime.effectiveState("plan")?.readonly).toBe(true);
    expect(server(definition, runtime.submittableValues()).errors).toEqual([]);
    expect(server(definition, { confirm: true, plan: "pro" }).errors).toEqual(["plan:field.locked"]);
  });

  it("a field its configuration locks, whatever server rule it also has", () => {
    const definition = formOf([
      confirm,
      {
        id: "plan",
        type: "text",
        configuration: { label: "Plan", readOnly: true },
        rules: { defaultValue: '"basic"', readonlyWhen: { formula: "confirm = true", run: "server" } }
      } as ComponentNode
    ]);
    expect(server(definition, { confirm: true, plan: "pro" }).errors).toEqual(["plan:field.locked"]);
  });

  it("a field under a group its configuration locks", () => {
    const definition = formOf([
      confirm,
      {
        id: "box",
        type: "group",
        configuration: { label: "Box", disabled: true },
        rules: { readonlyWhen: { formula: "confirm = true", run: "server" } },
        children: {
          content: [
            {
              id: "plan",
              type: "text",
              configuration: { label: "Plan" },
              rules: { defaultValue: '"basic"' }
            } as ComponentNode
          ]
        }
      } as unknown as ComponentNode
    ]);
    expect(server(definition, { confirm: true, plan: "pro" }).errors).toEqual(["plan:field.locked"]);
  });

  it("an ancestor's server rule makes the lock the server's", () => {
    const definition = formOf([
      confirm,
      {
        id: "box",
        type: "group",
        configuration: { label: "Box" },
        rules: { readonlyWhen: { formula: "confirm = true", run: "server" } },
        children: {
          content: [
            {
              id: "plan",
              type: "text",
              configuration: { label: "Plan" },
              rules: { defaultValue: '"basic"' }
            } as ComponentNode
          ]
        }
      } as unknown as ComponentNode
    ]);
    expect(server(definition, { confirm: true, plan: "pro" }).errors).toEqual(["plan:field.lockedByServer"]);
  });
});

describe("the code is listed and worded", () => {
  it("is an engine code with no parameters, worded so the browser shows it on the field", () => {
    const entry = ENGINE_VALIDATION_CODES.find((code) => code.code === "field.lockedByServer");
    expect(entry?.parameters).toEqual([]);
    expect(DEFAULT_VALIDATION_MESSAGES["field.lockedByServer"]).toBe("This answer can no longer be changed");
    expect(resolveValidationMessage({ code: "field.lockedByServer" }, undefined, "en")).toBe(
      "This answer can no longer be changed"
    );
  });
});
