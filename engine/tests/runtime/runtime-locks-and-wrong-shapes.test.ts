// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { normalizeDataGrids } from "../../form-engine/core/schema/data-grid.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { WrongShapeAnswerError } from "../../form-engine/runtime/browser/runtime-errors.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";
import type { FormDraft } from "../../form-engine/persistence/core/draft-store.js";
import { InMemoryDraftStore } from "../../form-engine/persistence/local-storage/in-memory-draft-store.js";
import { readTypedNumber } from "../../form-engine/core/localization/typed-answers.js";
import { typedNumberAnswer } from "../../form-engine/render/live/fields.js";

const formOf = (children: ComponentNode[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as FormDefinition;

function runtimeOf(definition: FormDefinition, extra: Record<string, unknown> = {}): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    today: "2026-12-04",
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(normalizeDataGrids(definition.root))]),
    versionContext: { formVersion: "1", schemaVersion: "1", rendererVersion: "1.0.0" },
    ...extra
  } as never);
}

const kernelErrors = (
  definition: FormDefinition,
  values: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) =>
  runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today: "2026-12-04", ...extra } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  ).errors.map((error) => `${error.componentId}:${error.code}`);

const codes = async (runtime: FormRuntime): Promise<string[]> =>
  (await runtime.validate()).map((error) => `${error.componentId}:${error.code}`);

const draftOf = (values: Record<string, unknown>): FormDraft =>
  ({
    id: "d",
    formId: "f",
    formVersion: "1",
    runtime: { schemaVersion: "1", rendererVersion: "1.0.0" },
    locale: "en",
    updatedAt: 0,
    values,
    state: { mode: "normal", touched: [], dirty: [], visitedSteps: [], completedSteps: [] }
  }) as unknown as FormDraft;

const lockedPlan = (defaultValue: string): FormDefinition =>
  formOf([
    { id: "confirm", type: "checkbox", configuration: { label: "Lock" } } as ComponentNode,
    {
      id: "plan",
      type: "text",
      configuration: { label: "Plan" },
      rules: { defaultValue, readonlyWhen: "confirm = true" }
    } as ComponentNode
  ]);

describe("locked fixed defaults are put back as the kernel holds them", () => {
  it("a host. default is put back when the host context arrives after the runtime is built", async () => {
    const definition = lockedPlan("host.plan");
    const host = { plan: "basic" };
    const runtime = runtimeOf(definition);
    runtime.setHostContext(host);
    expect(runtime.formValues().plan).toBe("basic");
    runtime.setValue("plan", "pro");
    runtime.setValue("confirm", true);
    expect(runtime.effectiveState("plan")?.readonly).toBe(true);
    expect(runtime.submittableValues().plan).toBe("basic");
    expect(await codes(runtime)).toEqual([]);
    expect(kernelErrors(definition, runtime.submittableValues(), { hostContext: host })).toEqual([]);
  });

  it("clearing the host context again stops holding the field to a host. default", () => {
    const definition = lockedPlan("host.plan");
    const runtime = runtimeOf(definition, { hostContext: { plan: "basic" } });
    runtime.setHostContext(undefined);
    runtime.setValue("plan", "pro");
    runtime.setValue("confirm", true);
    expect(runtime.submittableValues().plan).toBe("pro");
  });

  it("a fixed default that comes to nothing clears the locked field's answer", async () => {
    const definition = lockedPlan("host.plan");
    const host = { role: "staff" };
    const runtime = runtimeOf(definition, { hostContext: host });
    runtime.setValue("plan", "pro");
    runtime.setValue("confirm", true);
    expect(runtime.effectiveState("plan")?.readonly).toBe(true);
    expect(runtime.submittableValues().plan).toBeUndefined();
    expect(await codes(runtime)).toEqual([]);
    expect(kernelErrors(definition, runtime.submittableValues(), { hostContext: host })).toEqual([]);
  });

  it("a chain of locks settles within the one recompute", () => {
    const definition = formOf([
      { id: "d", type: "checkbox", configuration: { label: "D" } } as ComponentNode,
      ...[
        ["a", '"lockB"', "d = true"],
        ["b", '"lockC"', 'a = "lockB"'],
        ["c", '"lockD"', 'b = "lockC"'],
        ["e", '"z"', 'c = "lockD"']
      ].map(
        ([id, defaultValue, readonlyWhen]) =>
          ({ id, type: "text", configuration: { label: id }, rules: { defaultValue, readonlyWhen } }) as ComponentNode
      )
    ]);
    const runtime = runtimeOf(definition);
    for (const id of ["a", "b", "c", "e"]) {
      runtime.setValue(id, "typed");
    }
    runtime.setValue("d", true);
    const sent = runtime.submittableValues();
    expect(sent).toMatchObject({ a: "lockB", b: "lockC", c: "lockD", e: "z" });
    expect(kernelErrors(definition, sent)).toEqual([]);
  });
});

const rowsForm = formOf([
  {
    id: "items",
    type: "repeatingSection",
    configuration: { label: "Items" },
    collection: {},
    children: {
      content: [
        { id: "sku", type: "text", configuration: { label: "SKU" } },
        {
          id: "amount",
          type: "number",
          configuration: { label: "Amount", hidden: true, hiddenValueBehavior: "retain" }
        }
      ]
    }
  } as ComponentNode
]);

describe("wrong-shape answers in rows written whole and rows added", () => {
  it("setValues with whole rows drops each wrong-shaped cell, reports it by entry key, writes the rest", () => {
    const runtime = runtimeOf(rowsForm);
    const failed = runtime.setValues({
      items: [
        { sku: "A", amount: "12" },
        { sku: "B", amount: 3 }
      ]
    });
    expect(failed.map((f) => f.path)).toEqual(["items[0].amount"]);
    const error = failed[0]?.error as WrongShapeAnswerError;
    expect(error).toBeInstanceOf(WrongShapeAnswerError);
    expect(error.code).toBe("value.wrongShape");
    expect(error.kind).toBe("number");
    const values = runtime.formValues();
    expect(values["items[0].sku"]).toBe("A");
    expect(values["items[0].amount"]).toBeUndefined();
    expect(values["items[1].amount"]).toBe(3);
  });

  it("setValue with whole rows throws the wrong-shaped cell before anything is written", () => {
    const runtime = runtimeOf(rowsForm);
    expect(() => runtime.setValue("items", [{ sku: "A", amount: "12" }])).toThrow(WrongShapeAnswerError);
    expect(runtime.formValues()["items[0].sku"]).toBeUndefined();
  });

  it("addRow and addRows refuse a wrong-shaped cell before any row is added", () => {
    const runtime = runtimeOf(rowsForm);
    expect(() => runtime.addRow("items", { sku: "A", amount: "12" })).toThrow(WrongShapeAnswerError);
    expect(() => runtime.addRows("items", [{ sku: "B" }, { sku: "C", amount: "1e400" }])).toThrow(
      expect.objectContaining({ path: "items[1].amount", kind: "number" })
    );
    expect(runtime.formValues()["items[0].sku"]).toBeUndefined();
    expect(runtime.addRow("items", { sku: "A", amount: 12 })).toBe(0);
    expect(runtime.formValues()["items[0].amount"]).toBe(12);
  });
});

describe("choice answers of a shape no choice takes", () => {
  const options = [
    { value: "1", label: "One" },
    { value: "2", label: "Two" }
  ];
  const choiceForm = formOf([
    { id: "name", type: "text", configuration: { label: "Name" } } as ComponentNode,
    {
      id: "tier",
      type: "radio",
      configuration: { label: "Tier", options, hidden: true, hiddenValueBehavior: "retain" }
    } as ComponentNode,
    {
      id: "extras",
      type: "checkboxes",
      configuration: { label: "Extras", options, hidden: true, hiddenValueBehavior: "retain" }
    } as ComponentNode
  ]);

  it("setValues drops them as option.notAllowed and keeps the right shapes", () => {
    const runtime = runtimeOf(choiceForm);
    const failed = runtime.setValues({ name: "Ada", tier: 1, extras: { "1": "yes" } });
    expect(failed.map((f) => [f.path, (f.error as WrongShapeAnswerError).kind])).toEqual([
      ["tier", "option.notAllowed"],
      ["extras", "option.notAllowed"]
    ]);
    expect(runtime.setValues({ tier: "1", extras: ["2"] })).toEqual([]);
    expect(runtime.submittableValues()).toMatchObject({ tier: "1", extras: { "1": false, "2": true } });
  });

  it("hydrateFromDraft drops them", async () => {
    const runtime = runtimeOf(choiceForm);
    const restored = await runtime.hydrateFromDraft(draftOf({ name: "Ada", tier: 1, extras: { "1": 1 } }));
    expect(restored.dropped.map((d) => d.path)).toEqual(["tier", "extras"]);
    expect(runtime.submittableValues().tier).toBeUndefined();
  });
});

describe("typed text in a number box survives a draft restore while the field is on screen", () => {
  const numberForm = (configuration: Record<string, unknown> = {}) =>
    formOf([
      { id: "amount", type: "number", configuration: { label: "Amount", ...configuration } } as ComponentNode,
      { id: "name", type: "text", configuration: { label: "Name" } } as ComponentNode
    ]);

  it("a visible field's text is restored as typed, validation names it, and the next save keeps it", async () => {
    const definition = numberForm();
    const store = new InMemoryDraftStore();
    const first = runtimeOf(definition, { draftStore: store });
    first.setValue("amount", typedNumberAnswer("1234567890123456", "en"));
    await first.saveDraft("d");

    const second = runtimeOf(definition, { draftStore: store });
    const restored = await second.hydrateFromDraft(await store.load("d"));
    expect(restored.dropped).toEqual([]);
    expect(second.formValues().amount).toBe("1234567890123456");
    expect(await codes(second)).toContain("amount:number");

    second.setValue("name", "Ada");
    await second.saveDraft("d");
    expect((await store.load("d")).values["amount"]).toBe("1234567890123456");
  });

  it("French dot-grouped text is restored too", async () => {
    expect(readTypedNumber("1.000", "fr")).toBeUndefined();
    const runtime = runtimeOf(numberForm());
    const restored = await runtime.hydrateFromDraft(draftOf({ amount: "1.000" }));
    expect(restored.dropped).toEqual([]);
    expect(runtime.formValues().amount).toBe("1.000");
  });

  it("a hidden-but-retained field's text is still dropped and reported", async () => {
    const runtime = runtimeOf(numberForm({ hidden: true, hiddenValueBehavior: "retain" }));
    const restored = await runtime.hydrateFromDraft(draftOf({ amount: "12", name: "Ada" }));
    expect(restored.dropped.map((d) => [d.path, (d.error as WrongShapeAnswerError).code])).toEqual([
      ["amount", "value.wrongShape"]
    ]);
    expect(runtime.formValues().amount).toBeUndefined();
    expect(runtime.formValues().name).toBe("Ada");
  });

  it("a read-only field's text is dropped: nothing on screen could clear it", async () => {
    const definition = formOf([
      {
        id: "amount",
        type: "number",
        configuration: { label: "Amount" },
        rules: { readonlyWhen: "true" }
      } as ComponentNode
    ]);
    const runtime = runtimeOf(definition);
    expect(runtime.effectiveState("amount")?.readonly).toBe(true);
    const restored = await runtime.hydrateFromDraft(draftOf({ amount: "12" }));
    expect(restored.dropped.map((d) => d.path)).toEqual(["amount"]);
  });

  it("a non-text wrong shape on a visible field is still dropped", async () => {
    const definition = formOf([{ id: "agree", type: "checkbox", configuration: { label: "Agree" } } as ComponentNode]);
    const runtime = runtimeOf(definition);
    const restored = await runtime.hydrateFromDraft(draftOf({ agree: 1 }));
    expect(restored.dropped.map((d) => d.path)).toEqual(["agree"]);
  });

  it("a visible row cell's text is restored, a hidden-retained cell's dropped", async () => {
    const definition = formOf([
      {
        id: "items",
        type: "repeatingSection",
        configuration: { label: "Items" },
        collection: {},
        children: {
          content: [
            { id: "qty", type: "number", configuration: { label: "Qty" } },
            {
              id: "amount",
              type: "number",
              configuration: { label: "Amount", hidden: true, hiddenValueBehavior: "retain" }
            }
          ]
        }
      } as ComponentNode
    ]);
    const runtime = runtimeOf(definition);
    const restored = await runtime.hydrateFromDraft(draftOf({ "items[0].qty": "1.000", "items[0].amount": "12" }));
    expect(restored.dropped.map((d) => d.path)).toEqual(["items[0].amount"]);
    expect(runtime.formValues()["items[0].qty"]).toBe("1.000");
    expect(runtime.formValues()["items[0].amount"]).toBeUndefined();
  });
});

describe("readTypedNumber never reads a non-zero numeral as zero", () => {
  it("keeps underflowing numerals as text", () => {
    expect(readTypedNumber("1e-400", "en")).toBeUndefined();
    expect(readTypedNumber("0." + "0".repeat(400) + "1", "en")).toBeUndefined();
    expect(readTypedNumber("-1e-400", "en")).toBeUndefined();
    expect(typedNumberAnswer("1e-400", "en")).toBe("1e-400");
  });

  it("still reads zero and small numbers", () => {
    expect(readTypedNumber("0", "en")).toBe(0);
    expect(readTypedNumber("0.000", "en")).toBe(0);
    expect(readTypedNumber("0e-400", "en")).toBe(0);
    expect(readTypedNumber("1e-300", "en")).toBe(1e-300);
    expect(readTypedNumber("0,5", "fr")).toBe(0.5);
  });
});
