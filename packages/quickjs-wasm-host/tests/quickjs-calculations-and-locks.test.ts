import { describe, expect, it } from "vitest";
import { WasmValidationHost, type ComponentNode } from "@argusvane/datum-engine";
import { createQuickJsValidationHost } from "../src/index.js";

/**
 * Calculations are worked out from the judged answers alone, and never kept as sent; locked
 * cells of a data grid are held entry by entry; a locked field hidden with
 * `hiddenValueBehavior: "clear"` is not held; empty-looking answers of the wrong JSON type are
 * refused. Judged through the real QuickJS program.
 */
const formOf = (...children: unknown[]): ComponentNode =>
  ({ id: "form", type: "form", configuration: {}, children: { content: children } }) as unknown as ComponentNode;

type Outcome = {
  errors: Array<{ code: string; componentId?: string; path?: string }>;
  values?: Record<string, unknown>;
  clientDerived?: string[];
};

describe("QuickJS: calculations from judged answers, locks per entry, wrong shapes", async () => {
  const host = await createQuickJsValidationHost([]);
  const run = (form: ComponentNode, values: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    host.run({
      context: { formId: "f", values, locale: "en", form, ...extra } as never,
      policy: WasmValidationHost.STRICT_POLICY
    }) as Promise<Outcome>;
  const codes = (out: Outcome) => out.errors.map((error) => `${error.componentId}:${error.code}`);

  const grid = formOf(
    { id: "discounts", type: "checkbox", configuration: {} },
    {
      id: "lines",
      type: "dataGrid",
      configuration: {},
      collection: { collectionPath: "items" },
      children: {
        content: [
          { id: "price", type: "number", configuration: { required: true, min: 1 } },
          { id: "off", type: "number", configuration: { min: 0, max: 5 }, rules: { visibleWhen: "discounts" } },
          { id: "net", type: "number", configuration: {}, rules: { value: "row.price - coalesce(row.off, 0)" } }
        ]
      }
    },
    { id: "grand", type: "number", configuration: {}, rules: { value: 'sum(pluck(lines, "net"))' } },
    { id: "approver", type: "text", configuration: {}, rules: { requiredWhen: "grand > 1000" } }
  );

  it("works a line total out with an optional cell left out, replacing a forged one", async () => {
    const out = await run(grid, { discounts: true, "items[0].price": 5000, "items[0].net": 1 });
    expect(codes(out)).toEqual(["approver:required"]);
    expect((await run(grid, { discounts: true, "items[0].price": 5000 })).errors.map((e) => e.code)).toEqual([
      "required"
    ]);
  });

  it("reads a hidden cell as empty: its sent answer, unchecked, reaches no total", async () => {
    const out = await run(grid, { discounts: false, "items[0].price": 100, "items[0].off": 100 });
    expect(out.errors).toEqual([]);
    expect(out.values).toEqual({ discounts: false, "items[0].price": 100, "items[0].net": 100, grand: 100 });
  });

  it("reads a hidden form field as empty, however it was sent", async () => {
    const order = formOf(
      { id: "amount", type: "number", configuration: { required: true, min: 0 } },
      { id: "hasCredit", type: "checkbox", configuration: {} },
      { id: "credit", type: "number", configuration: { min: 0, max: 50 }, rules: { visibleWhen: "hasCredit" } },
      { id: "total", type: "number", configuration: {}, rules: { value: "amount - coalesce(credit, 0)" } },
      { id: "approver", type: "text", configuration: {}, rules: { requiredWhen: "total > 10000" } }
    );
    for (const credit of [49990, "-1e3"]) {
      const out = await run(order, { amount: 50000, hasCredit: false, credit, total: 10 });
      expect(codes(out), String(credit)).toEqual(["approver:required"]);
    }
    // Shown and left empty, the forged total is replaced.
    expect(codes(await run(order, { amount: 50000, hasCredit: true, total: 1 }))).toEqual(["approver:required"]);
    const accepted = await run(order, { amount: 500, hasCredit: false, credit: 49990, total: 1 });
    expect(accepted.errors).toEqual([]);
    expect(accepted.values).toEqual({ amount: 500, hasCredit: false, total: 500 });
    expect(accepted.clientDerived).toBeUndefined();
  });

  it("holds a read-only cell of each entry to its default, refusing or resetting", async () => {
    const priced = formOf({
      id: "lines",
      type: "dataGrid",
      configuration: {},
      collection: { collectionPath: "items" },
      children: {
        content: [
          { id: "qty", type: "number", configuration: { required: true, min: 1 } },
          { id: "unit", type: "number", configuration: { readOnly: true }, rules: { defaultValue: "100" } },
          { id: "total", type: "number", configuration: {}, rules: { value: "row.qty * row.unit" } }
        ]
      }
    });
    const forged = { "items[0].qty": 3, "items[0].unit": 100, "items[1].qty": 2, "items[1].unit": 0.01 };
    const refused = await run(priced, forged);
    expect(refused.errors.map((error) => `${error.path}:${error.code}`)).toEqual(["items[1].unit:field.locked"]);
    const reset = await run(priced, forged, { lockedAnswers: "reset" });
    expect(reset.errors).toEqual([]);
    expect(reset.values).toEqual({
      "items[0].qty": 3,
      "items[0].unit": 100,
      "items[0].total": 300,
      "items[1].qty": 2,
      "items[1].unit": 100,
      "items[1].total": 200
    });
  });

  it("does not hold a locked field hidden with hiddenValueBehavior clear, in either mode", async () => {
    const form = formOf(
      { id: "show", type: "checkbox", configuration: {} },
      {
        id: "plan",
        type: "text",
        configuration: { disabled: true, hiddenValueBehavior: "clear" },
        rules: { defaultValue: '"basic"', visibleWhen: "show" }
      }
    );
    for (const lockedAnswers of ["refuse", "reset"]) {
      const out = await run(form, { show: false }, { lockedAnswers });
      expect(out.errors, lockedAnswers).toEqual([]);
      expect(out.values, lockedAnswers).toEqual({ show: false });
    }
    // Shown, it is held.
    expect(codes(await run(form, { show: true, plan: "gold" }))).toEqual(["plan:field.locked"]);
  });

  it("refuses an empty list or a record sent for a number or a date", async () => {
    const form = formOf(
      { id: "amount", type: "number", configuration: {} },
      { id: "when", type: "date", configuration: {} },
      { id: "agree", type: "checkbox", configuration: {} }
    );
    expect(codes(await run(form, { amount: [], when: [] }))).toEqual(["amount:number", "when:date"]);
    expect(codes(await run(form, { amount: {}, when: {} }))).toEqual(["amount:number", "when:date"]);
    // A blank text is no answer: what the browser stores for an emptied box.
    expect((await run(form, { amount: "", when: "", agree: "" })).errors).toEqual([]);
  });
});
