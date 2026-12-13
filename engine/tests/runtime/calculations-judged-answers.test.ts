// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { normalizeDataGrids } from "../../form-engine/core/schema/data-grid.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/*
 * The browser and the kernel work calculations out from the judged answers alone (a hidden and
 * excluded answer counts as empty), the kernel never keeping a sent calculation; both hold a
 * locked cell of each entry to its fixed default; neither holds a locked field hidden with
 * `hiddenValueBehavior: "clear"`.
 */
const formOf = (children: unknown[]): FormDefinition =>
  ({
    id: "f",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content: children } }
  }) as unknown as FormDefinition;

function browserOf(definition: FormDefinition): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    today: "2026-12-05",
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(normalizeDataGrids(definition.root))])
  });
}

function server(definition: FormDefinition, values: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const outcome = runKernel(
    { formId: "f", values, locale: "en", form: definition.root, today: "2026-12-05", ...extra } as never,
    [],
    undefined,
    formulaFunctionSignatures()
  );
  return {
    errors: outcome.errors.map((error) => `${error.path ?? error.componentId}:${error.code}`),
    values: outcome.values,
    clientDerived: outcome.clientDerived
  };
}

const sent = (browser: FormRuntime) =>
  JSON.parse(JSON.stringify(browser.submittableValues())) as Record<string, unknown>;

describe("a calculation reads a hidden answer as empty, in the browser and the kernel alike", () => {
  const definition = formOf([
    { id: "coupon", type: "checkbox", configuration: { label: "Coupon" } },
    {
      id: "discount",
      type: "number",
      configuration: { label: "Discount", min: 0, max: 10 },
      rules: { visibleWhen: "coupon" }
    },
    { id: "total", type: "number", configuration: { label: "Total" }, rules: { value: "100 - coalesce(discount, 0)" } }
  ] as ComponentNode[]);

  it("the browser drops the hidden discount from the total, and the kernel agrees on its body", async () => {
    const browser = browserOf(definition);
    browser.setValue("coupon", true);
    browser.setValue("discount", 7);
    expect(browser.submittableValues()).toEqual({ coupon: true, discount: 7, total: 93 });
    browser.setValue("coupon", false);
    expect(await browser.validate()).toEqual([]);
    expect(browser.submittableValues()).toEqual({ coupon: false, total: 100 });
    expect(server(definition, sent(browser))).toEqual({ errors: [], values: { coupon: false, total: 100 } });
  });

  it("the kernel ignores a hidden answer sent anyway, and replaces a forged total", () => {
    expect(server(definition, { coupon: false, discount: 99999, total: -99899 }).values).toEqual({
      coupon: false,
      total: 100
    });
    expect(server(definition, { coupon: false, discount: "1e400" }).values).toEqual({ coupon: false, total: 100 });
  });
});

describe("a row calculation over an optional cell left out is worked out, never taken on trust", () => {
  const definition = formOf([
    {
      id: "lines",
      type: "dataGrid",
      configuration: { label: "Lines" },
      collection: { collectionPath: "items" },
      children: {
        content: [
          { id: "price", type: "number", configuration: { label: "Price", required: true, min: 1 } },
          { id: "discount", type: "number", configuration: { label: "Discount", min: 0, max: 5 } },
          {
            id: "net",
            type: "number",
            configuration: { label: "Net" },
            rules: { value: "row.price - coalesce(row.discount, 0)" }
          }
        ]
      }
    },
    { id: "grand", type: "number", configuration: { label: "Grand" }, rules: { value: 'sum(pluck(lines, "net"))' } },
    { id: "approver", type: "text", configuration: { label: "Approver" }, rules: { requiredWhen: "grand > 1000" } }
  ] as ComponentNode[]);

  it("the kernel requires the approver whether or not the net and the grand total are sent", async () => {
    const browser = browserOf(definition);
    browser.setValue("items[0].price", 5000);
    expect(sent(browser)).toEqual({ "items[0].price": 5000, "items[0].net": 5000, grand: 5000 });
    expect(server(definition, sent(browser)).errors).toEqual(["approver:required"]);
    expect(server(definition, { "items[0].price": 5000 }).errors).toEqual(["approver:required"]);
    expect(server(definition, { "items[0].price": 5000, "items[0].net": 1, grand: 1 }).errors).toEqual([
      "approver:required"
    ]);
  });
});

describe("a locked cell of a data grid is held entry by entry", () => {
  const definition = formOf([
    {
      id: "lines",
      type: "dataGrid",
      configuration: { label: "Lines" },
      collection: { collectionPath: "items" },
      children: {
        content: [
          { id: "qty", type: "number", configuration: { label: "Qty", required: true, min: 1 } },
          {
            id: "unit",
            type: "number",
            configuration: { label: "Unit", readOnly: true },
            rules: { defaultValue: "100" }
          },
          { id: "total", type: "number", configuration: { label: "Total" }, rules: { value: "row.qty * row.unit" } }
        ]
      }
    }
  ] as ComponentNode[]);

  it("the browser puts each entry's default back, and the kernel accepts what it sends", async () => {
    const browser = browserOf(definition);
    browser.setValue("items[0].qty", 3);
    browser.setValue("items[1].qty", 2);
    browser.setValue("items[1].unit", 0.01);
    expect(await browser.validate()).toEqual([]);
    const body = sent(browser);
    expect(body).toMatchObject({ "items[1].unit": 100, "items[1].total": 200 });
    expect(server(definition, body).errors).toEqual([]);
  });

  it("the kernel refuses another price at the entry's key, or puts the default back under reset", () => {
    const forged = { "items[0].qty": 3, "items[0].unit": 0.01 };
    expect(server(definition, forged).errors).toEqual(["items[0].unit:field.locked"]);
    expect(server(definition, forged, { lockedAnswers: "reset" })).toMatchObject({
      errors: [],
      values: { "items[0].qty": 3, "items[0].unit": 100, "items[0].total": 300 }
    });
  });
});

describe("a locked field hidden with hiddenValueBehavior clear is not held", () => {
  const definition = formOf([
    { id: "show", type: "checkbox", configuration: { label: "Show" } },
    {
      id: "plan",
      type: "text",
      configuration: { label: "Plan", disabled: true, hiddenValueBehavior: "clear" },
      rules: { defaultValue: '"basic"', visibleWhen: "show" }
    }
  ] as ComponentNode[]);

  it("the browser's body is accepted under refuse and reset alike", async () => {
    const browser = browserOf(definition);
    expect(await browser.validate()).toEqual([]);
    const body = sent(browser);
    expect(body.plan).toBeUndefined();
    expect(server(definition, body).errors).toEqual([]);
    expect(server(definition, body, { lockedAnswers: "reset" }).errors).toEqual([]);
    // Shown, the field is held to its default.
    expect(server(definition, { show: true, plan: "gold" }).errors).toEqual(["plan:field.locked"]);
  });
});
