// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { normalizeDataGrids } from "../../form-engine/core/schema/data-grid.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { FormDraft } from "../../form-engine/persistence/core/draft-store.js";
import type { LiveBinding } from "../../form-engine/render/live/contract.js";
import { datumChoiceComponents } from "../../form-engine/render/live/datum/choice-fields.js";
import { typedNumberAnswer, typedNumberStandsFor } from "../../form-engine/render/live/fields.js";
import { readTypedNumber } from "../../form-engine/core/localization/typed-answers.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { WrongShapeAnswerError } from "../../form-engine/runtime/browser/runtime-errors.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";
import { definitionOf, runtimeOf, settled, unmountAll, wrapper } from "../live-chrome-harness.js";
import { mountDatum } from "../live-datum-kit.js";

afterEach(unmountAll);

const formOf = (children: ComponentNode[], extra: Partial<FormDefinition> = {}): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } },
    ...extra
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

function server(definition: FormDefinition, values: Record<string, unknown>, today = "2026-12-04") {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today, kinds: definition.kinds } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return { errors: outcome.errors.map((error) => `${error.componentId}:${error.code}`), values: outcome.values };
}

const draftOf = (values: Record<string, unknown>): FormDraft =>
  ({
    id: "d",
    formId: "f",
    values,
    state: { mode: "normal", touched: [], dirty: [], visitedSteps: [], completedSteps: [] }
  }) as unknown as FormDraft;

const codesOf = (runtime: FormRuntime): string[] =>
  runtime.errors().map((error) => `${error.componentId}:${error.code}`);

describe("locked answers: the browser and the server hold the same default", () => {
  it("does not hold a default that reads the clock: a draft resumed the next day submits", async () => {
    const definition = formOf([
      {
        id: "applied",
        type: "date",
        configuration: { label: "Applied", disabled: true },
        rules: { defaultValue: "today()" }
      } as ComponentNode
    ]);
    const draftValues = browserOf(definition, "2026-12-04").formValues();
    const nextDay = browserOf(definition, "2026-12-05");
    await nextDay.hydrateFromDraft(draftOf(draftValues));
    expect(await nextDay.validate()).toEqual([]);
    const sent = nextDay.submittableValues();
    expect(sent).toEqual({ applied: "2026-12-04" });
    expect(server(definition, sent, "2026-12-05").errors).toEqual([]);
  });

  it("puts a fixed default back when a rule locks a field typed into while editable", async () => {
    const definition = formOf([
      { id: "confirm", type: "checkbox", configuration: { label: "Lock" } } as ComponentNode,
      {
        id: "plan",
        type: "text",
        configuration: { label: "Plan" },
        rules: { defaultValue: '"basic"', readonlyWhen: "confirm = true" }
      } as ComponentNode
    ]);
    const runtime = browserOf(definition);
    runtime.setValue("plan", "pro");
    expect(runtime.submittableValues().plan).toBe("pro");
    runtime.setValue("confirm", true);
    expect(runtime.effectiveState("plan")?.readonly).toBe(true);
    expect(runtime.formValues().plan).toBe("basic");
    const sent = runtime.submittableValues();
    expect(sent).toEqual({ confirm: true, plan: "basic" });
    expect(server(definition, sent).errors).toEqual([]);
  });

  it("still refuses a changed answer on a field locked to a literal default", () => {
    const definition = formOf([
      {
        id: "plan",
        type: "text",
        configuration: { label: "Plan", disabled: true },
        rules: { defaultValue: '"basic"' }
      } as ComponentNode
    ]);
    expect(server(definition, { plan: "pro" }).errors).toEqual(["plan:field.locked"]);
    expect(server(definition, { plan: "basic" }).errors).toEqual([]);
  });
});

describe("draft and prefill answers of the wrong shape are dropped and reported, never converted", () => {
  const definition = formOf([
    { id: "name", type: "text", configuration: { label: "Name" } } as ComponentNode,
    {
      id: "amount",
      type: "number",
      configuration: { label: "Amount", hidden: true, hiddenValueBehavior: "retain" }
    } as ComponentNode,
    { id: "shown", type: "number", configuration: { label: "Shown" } } as ComponentNode,
    {
      id: "agree",
      type: "checkbox",
      configuration: { label: "Agree", hidden: true, hiddenValueBehavior: "retain" }
    } as ComponentNode,
    { id: "consent", type: "checkbox", configuration: { label: "Consent" } } as ComponentNode,
    { id: "doc", type: "file", configuration: { label: "Doc", storage: "base64" } } as ComponentNode
  ]);
  const urlFile = {
    name: "a.pdf",
    type: "application/pdf",
    size: 3,
    storage: "url",
    url: "https://example.test/a.pdf"
  };

  it("restores a draft without them, and nothing blocks on a field the person cannot see", async () => {
    // A visible number field's text is the exception: restored as typed, for validation to name.
    const runtime = browserOf(definition);
    const result = await runtime.hydrateFromDraft(
      draftOf({ name: "x", amount: "12", shown: "7", agree: "on", consent: "true", doc: urlFile })
    );
    expect(result.dropped.map((entry) => entry.path).sort()).toEqual(["agree", "amount", "doc"]);
    for (const entry of result.dropped) {
      expect(entry.error).toBeInstanceOf(WrongShapeAnswerError);
    }
    expect(result.dropped.find((entry) => entry.path === "doc")?.error).toMatchObject({ kind: "file.storage" });
    const values = runtime.formValues();
    expect(values).not.toHaveProperty("amount");
    expect(values.shown).toBe("7");
    expect(values).not.toHaveProperty("agree");
    expect(values).not.toHaveProperty("doc");
    // The existing "true" / "false" spelling of a lone checkbox is still read as the boolean.
    expect(values.consent).toBe(true);
    await runtime.validate();
    expect(codesOf(runtime)).toEqual(["shown:number"]);
  });

  it("leaves them out of a host prefill and hands them back", async () => {
    const runtime = browserOf(definition);
    const failed = runtime.setValues({ name: "x", amount: "12", agree: 1, doc: urlFile });
    expect(failed.map((entry) => entry.path).sort()).toEqual(["agree", "amount", "doc"]);
    expect(failed.every((entry) => entry.error instanceof WrongShapeAnswerError)).toBe(true);
    expect(runtime.formValues()).toEqual({ name: "x" });
    await runtime.validate();
    expect(codesOf(runtime)).toEqual([]);
  });
});

describe("a row cell hidden by its own rule is withdrawn per row", () => {
  for (const kind of ["dataGrid", "repeatingSection"] as const) {
    it(`is left out of the submitted and printed answers in the rows it is hidden in, as the server leaves it out (${kind})`, () => {
      const cells = [
        { id: "a", type: "checkbox", configuration: { label: "Has a second ID" } },
        { id: "b", type: "text", configuration: { label: "Second ID" }, rules: { visibleWhen: "row.a" } }
      ];
      const grid =
        kind === "dataGrid"
          ? {
              id: "items",
              type: "dataGrid",
              configuration: { label: "G" },
              collection: { collectionPath: "items" },
              children: { content: cells }
            }
          : {
              id: "items",
              type: "repeatingSection",
              configuration: { label: "G" },
              collection: { itemFields: ["a", "b"] },
              children: { content: cells }
            };
      const definition = formOf([grid as unknown as ComponentNode]);
      const runtime = runtimeOf(definition);
      (runtime as unknown as { addRow(path: string): number }).addRow("items");
      runtime.setValue("items[0].a", true);
      runtime.setValue("items[0].b", "WITHDRAWN-123");
      runtime.setValue("items[0].a", false);
      // A second row whose own `a` is ticked shows its `b`: the rule reads each row's own `a`.
      (runtime as unknown as { addRow(path: string): number }).addRow("items");
      runtime.setValue("items[1].a", true);
      runtime.setValue("items[1].b", "KEPT-456");
      expect(runtime.submittableValues()).not.toHaveProperty("items[0].b");
      expect(runtime.printableValues()).not.toHaveProperty("items[0].b");
      expect(runtime.submittableValues()["items[0].a"]).toBe(false);
      expect(runtime.submittableValues()["items[1].b"]).toBe("KEPT-456");
      expect(runtime.printableValues()["items[1].b"]).toBe("KEPT-456");
      const judged = server(definition, runtime.formValues());
      expect(judged.errors).toEqual([]);
      expect(judged.values).not.toHaveProperty("items[0].b");
      expect(judged.values?.["items[1].b"]).toBe("KEPT-456");
    });
  }
});

describe("choice answers: drawn, checked and judged as the kernel takes them", () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B" }
  ];
  const binding: LiveBinding = { id: "datum", label: "Datum", components: { ...datumChoiceComponents() } };

  it("stores a kinds-mapped group's list as its record, and refuses a number for a radio on both sides", async () => {
    const definition = definitionOf(
      [
        { id: "mapped", type: "ds-checks", configuration: { label: "Mapped", options } } as ComponentNode,
        {
          id: "r",
          type: "radio",
          configuration: { label: "R", options: [{ value: "1", label: "One" }] }
        } as ComponentNode
      ],
      { kinds: { "ds-checks": "checkboxes" } }
    );
    const runtime = runtimeOf(definition);
    // A host prefill leaves the number out (`option.notAllowed`); `setValue` stores it as given.
    expect(runtime.setValues({ mapped: ["a"], r: 1 }).map((entry) => entry.path)).toEqual(["r"]);
    runtime.setValue("r", 1);
    const sent = runtime.submittableValues();
    expect(sent.mapped).toEqual({ a: true, b: false });

    const m = await mountDatum(definition, {
      runtime,
      binding: { ...binding, components: { ...binding.components, "ds-checks": datumChoiceComponents().checkboxes! } },
      datum: binding
    });
    await settled(m.form);
    const ticked = Array.from(wrapper(m.root, "mapped").querySelectorAll<HTMLInputElement>("input[type=checkbox]"))
      .filter((box) => box.checked)
      .map((box) => box.value);
    expect(ticked).toEqual(["a"]);
    // A number is not option "1": not drawn chosen.
    expect(wrapper(m.root, "r").querySelector<HTMLInputElement>("input[type=radio]")!.checked).toBe(false);

    const browser = (await runtime.validate()).map((error) => `${error.componentId}:${error.code}`);
    expect(browser).toEqual(["r:option.notAllowed"]);
    expect(server(definition, sent).errors).toEqual(["r:option.notAllowed"]);
  });

  it("refuses a list for a checkbox group in the browser as the server does", async () => {
    const definition = formOf([
      { id: "c", type: "checkboxes", configuration: { label: "C", options } } as ComponentNode
    ]);
    const stage = createFieldConstraintsStage(definition.root);
    const result = await stage.validate({ formId: "f", values: { c: ["a"] }, locale: "en" } as never);
    expect(result.errors.map((error) => `${error.componentId}:${error.code}`)).toEqual(["c:option.notAllowed"]);
    expect(server(definition, { c: ["a"] }).errors).toEqual(["c:option.notAllowed"]);
    const fine = await stage.validate({ formId: "f", values: { c: { a: true, b: false } }, locale: "en" } as never);
    expect(fine.errors).toEqual([]);
  });
});

describe("a typed number is read only when the box shows the number stored", () => {
  it("keeps a numeral of more than 15 significant digits as text", () => {
    expect(typedNumberAnswer("9007199254740993", "en")).toBe("9007199254740993");
    expect(readTypedNumber("1234567890123456", "en")).toBeUndefined();
    expect(readTypedNumber("0.1000000000000001", "en")).toBeUndefined();
    expect(readTypedNumber("123456789012345", "en")).toBe(123456789012345);
    expect(readTypedNumber("1000000000000000000", "en")).toBe(1e18);
    expect(readTypedNumber("1,234,567,890,123,456", "en")).toBeUndefined();
  });

  it('does not read dot-grouped digits where "." is neither the decimal nor the grouping mark', () => {
    expect(typedNumberAnswer("1.000", "fr")).toBe("1.000");
    expect(typedNumberStandsFor("1.000", "1", "fr")).toBe(false);
    expect(readTypedNumber("12.345.678", "fr")).toBeUndefined();
    // Everything else reads as before.
    expect(readTypedNumber("1.5", "fr")).toBe(1.5);
    expect(readTypedNumber("0.500", "fr")).toBe(0.5);
    expect(readTypedNumber("2,5", "fr")).toBe(2.5);
    expect(readTypedNumber("1.000", "de")).toBe(1000);
    expect(readTypedNumber("1.000", "en")).toBe(1);
  });
});
