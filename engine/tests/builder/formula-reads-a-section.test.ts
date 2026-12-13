import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import type { Expression } from "../../form-engine/core/expressions/expression.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { kernelRekeyById, kernelSectionEntries } from "../../form-engine/core/state/submittable-fold.js";
import { buildComponentIdsByPath, valuesByComponentId } from "../../form-engine/core/tree/data-scope.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { DependencyGraph } from "../../form-engine/core/rules/dependencies/dependency-graph.js";
import { kernelParseFormula } from "../../form-engine/core/expressions/formula.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import {
  kernelCollectionOwners,
  kernelComponentIdsByPath,
  kernelTreeIndex,
  runKernel
} from "../../form-engine/validation/wasm/portable-kernel.js";
import { formulaFieldsOf } from "../../form-engine/builder/formula/formula-fields.js";
import { formulaEditorState } from "../../form-engine/builder/formula/formula-textarea.js";
import { normalizeDataGrids } from "../../form-engine/core/schema/data-grid.js";
import { selectPdfLayoutForValues } from "../../form-engine/render/pdf/pdf-layout-selection.js";

/**
 * A formula that names a repeating section or a data grid reads the section's entries as a
 * list, each entry an object of its answers keyed within the entry: `count(items)`,
 * `len(items)` and `sum(pluck(items, "amount"))` in the browser's runtime and in the kernel
 * alike.
 */

const formOf = (...content: ComponentNode[]): ComponentNode => ({
  id: "form",
  type: "form",
  configuration: {},
  children: { content }
});
const definitionOf = (root: ComponentNode): FormDefinition => ({ id: "f", version: "1", schemaVersion: "1", root });
const number = (id: string, value?: string, configuration: Record<string, unknown> = {}): ComponentNode => ({
  id,
  type: "number",
  configuration,
  ...(value !== undefined ? { rules: { value } } : {})
});
const text = (
  id: string,
  configuration: Record<string, unknown> = {},
  rules?: Record<string, unknown>
): ComponentNode => ({
  id,
  type: "text",
  configuration,
  ...(rules !== undefined ? { rules } : {})
});
const section = (id: string, children: ComponentNode[], extra: Partial<ComponentNode> = {}): ComponentNode => ({
  id,
  type: "repeatingSection",
  configuration: {},
  collection: { itemFields: children.map((child) => child.id), ...(extra.collection ?? {}) },
  children: { content: children },
  ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== "collection"))
});

function runtimeOf(root: ComponentNode): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definitionOf(root), {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(root)])
  });
}

const parse = (text: string): Expression =>
  (kernelParseFormula(text, formulaFunctionSignatures()) as { expression?: Expression }).expression as Expression;

const judge = (root: ComponentNode, values: Record<string, unknown>) =>
  runKernel({ formId: "f", values, locale: "en", form: root }, [], undefined, formulaFunctionSignatures());

const invoice = (): ComponentNode =>
  formOf(
    section("items", [text("sku"), number("qty"), number("price"), number("line", "row.qty * row.price")]),
    number("total", 'sum(pluck(items, "line"))'),
    number("lines", "count(items)"),
    number("length", "len(items)"),
    { id: "has_a", type: "checkbox", configuration: {}, rules: { value: 'contains(pluck(items, "sku"), "A")' } },
    {
      id: "skus",
      type: "text",
      configuration: {},
      rules: { value: 'concat(first(pluck(items, "sku")), "-", last(pluck(items, "sku")))' }
    }
  );

describe("a formula naming a section reads its entries", () => {
  it("in the browser: a total over a row calculation, a count, a length and a search", () => {
    const runtime = runtimeOf(invoice());
    runtime.addRow("items", { sku: "A", qty: 2, price: 3 });
    runtime.addRow("items", { sku: "B", qty: 1, price: 4 });
    const values = runtime.state().values;
    expect(values["items[0].line"]).toBe(6);
    expect(values["items[1].line"]).toBe(4);
    expect(values.total).toBe(10);
    expect(values.lines).toBe(2);
    expect(values.length).toBe(2);
    expect(values.has_a).toBe(true);
    expect(values.skus).toBe("A-B");

    // A row changed: the total follows.
    runtime.setValue("items[1].qty", 5);
    expect(runtime.state().values.total).toBe(26);
    runtime.removeRow("items", 0);
    expect(runtime.state().values.total).toBe(20);
    expect(runtime.state().values.lines).toBe(1);
    expect(runtime.state().values.has_a).toBe(false);
  });

  it("in the kernel: a forged total is worked out again from the entries sent", () => {
    const outcome = judge(invoice(), {
      "items[0].sku": "A",
      "items[0].qty": 2,
      "items[0].price": 3,
      "items[1].sku": "B",
      "items[1].qty": 1,
      "items[1].price": 4,
      total: 999,
      lines: 7,
      length: 7,
      has_a: false,
      skus: "x"
    });
    expect(outcome.errors).toEqual([]);
    expect(outcome.values).toMatchObject({
      "items[0].line": 6,
      "items[1].line": 4,
      total: 10,
      lines: 2,
      length: 2,
      has_a: true,
      skus: "A-B"
    });
    expect(outcome.clientDerived).toBeUndefined();
  });

  it("a section with no entry reads as an empty list on both sides", () => {
    const runtime = runtimeOf(invoice());
    expect(runtime.state().values).toMatchObject({ total: 0, lines: 0, length: 0, has_a: false });
    const outcome = judge(invoice(), { total: 0, lines: 0, length: 0, has_a: false });
    expect(outcome.values).toMatchObject({ total: 0, lines: 0, length: 0, has_a: false });
    expect(outcome.clientDerived).toBeUndefined();
  });

  it("a data grid with no row, and rows with keys missing", () => {
    const grid: ComponentNode = {
      id: "grid",
      type: "dataGrid",
      configuration: {},
      children: { content: [number("amount"), text("note")] }
    };
    const root = formOf(
      grid,
      number("rows", "len(grid)"),
      number("sum", 'sum(pluck(grid, "amount"))'),
      number("notes", 'count(pluck(grid, "note"))')
    );
    const runtime = runtimeOf(root);
    expect(runtime.state().values).toMatchObject({ rows: 0, sum: 0, notes: 0 });
    runtime.addRow("grid", { amount: 5 });
    runtime.addRow("grid", { note: "only a note" });
    expect(runtime.state().values).toMatchObject({ rows: 2, sum: 5, notes: 1 });
    const outcome = judge(root, { "grid[0].amount": 5, "grid[1].note": "only a note", rows: 0, sum: 0, notes: 0 });
    expect(outcome.values).toMatchObject({ rows: 2, sum: 5, notes: 1 });
  });

  it("a condition reads the entries: a field shown and required once there are two", async () => {
    const root = formOf(
      section("items", [text("sku")]),
      text("why", { required: true }, { visibleWhen: "count(items) >= 2" })
    );
    const one = judge(root, { "items[0].sku": "A" });
    expect(one.errors).toEqual([]);
    const two = judge(root, { "items[0].sku": "A", "items[1].sku": "B" });
    expect(two.errors.map((error) => `${error.componentId}:${error.code}`)).toEqual(["why:required"]);
    const runtime = runtimeOf(root);
    runtime.addRow("items", { sku: "A" });
    expect(runtime.effectiveState("why")?.visible).toBe(false);
    runtime.addRow("items", { sku: "B" });
    expect(runtime.effectiveState("why")?.visible).toBe(true);
    const submitted = await runtime.submit("submit", {
      form: { id: "f", version: "1" },
      client: { runtimeVersion: "0.1.0", rendererVersion: "0.1.0", schemaVersion: "1" }
    });
    expect(submitted.errors.map((error) => `${error.componentId}:${error.code}`)).toEqual(["why:required"]);
  });

  it("a hidden, excluded section reads as empty to the rules and to a calculation, on both sides", () => {
    const root = formOf(
      { id: "show", type: "checkbox", configuration: {} },
      section("items", [number("amount")], {
        configuration: { hiddenValueBehavior: "exclude-from-submission" },
        rules: { visibleWhen: "show" }
      }),
      text("note", {}, { visibleWhen: "count(items) > 0" }),
      number("total", 'sum(pluck(items, "amount"))')
    );
    const runtime = runtimeOf(root);
    runtime.setValue("show", true);
    runtime.addRow("items", { amount: 4 });
    expect(runtime.effectiveState("note")?.visible).toBe(true);
    runtime.setValue("show", false);
    // The rules read the submittable view: the section's entries are gone from it.
    expect(runtime.effectiveState("note")?.visible).toBe(false);
    // A calculation reads the submittable view too: the hidden entries are no input, so the total
    // is 0 in the browser, and the server works the same 0 out whatever total is sent.
    expect(runtime.state().values.total).toBe(0);
    const outcome = judge(root, { show: false, total: 4 });
    expect(outcome.values).toMatchObject({ total: 0 });
    expect(outcome.clientDerived).toBeUndefined();
    expect(judge(root, { show: false, "items[0].amount": 4, total: 4 }).values).toEqual({ show: false, total: 0 });
    // Shown and sent, the total is worked out again.
    expect(judge(root, { show: true, "items[0].amount": 4, total: 99 }).values).toMatchObject({ total: 4 });
  });

  it("a line's share of the column total settles on both sides, and is no cycle", () => {
    const root = formOf(
      section("items", [number("amount"), number("share", 'row.amount / sum(pluck(items, "amount"))')])
    );
    const runtime = runtimeOf(root);
    runtime.addRow("items", { amount: 1 });
    runtime.addRow("items", { amount: 3 });
    expect(runtime.state().values).toMatchObject({ "items[0].share": 0.25, "items[1].share": 0.75 });
    const outcome = judge(root, {
      "items[0].amount": 1,
      "items[1].amount": 3,
      "items[0].share": 9,
      "items[1].share": 9
    });
    expect(outcome.values).toMatchObject({ "items[0].share": 0.25, "items[1].share": 0.75 });
  });

  it("a column that reads its own total is a cycle through the column, refused when the form is opened", () => {
    const root = formOf(section("items", [number("amount", 'sum(pluck(items, "amount")) + 1')]));
    const outcome = judge(root, { "items[0].amount": 1 });
    const refusal = outcome.errors.find((error) => error.code === "calculation.cycle") ?? outcome.errors[0];
    expect(JSON.stringify(refusal)).toContain("amount");
    expect(() =>
      runtimeOf(formOf(section("items", [number("seed"), number("amount", 'sum(pluck(items, "amount")) + 1')])))
    ).toThrow(/Calculation rule cycle detected: amount -> amount/);
  });

  it("orders a total after the calculations of the entries it reads, in the dependency graph", () => {
    const graph = new DependencyGraph();
    graph.registerRule("total", parse('sum(pluck(items, "line"))'), true);
    graph.registerRule("line", parse("row.qty * row.price"), true);
    expect(graph.dependenciesOf("total")).toEqual(["items"]);
    graph.registerSectionMember("items", "line");
    expect(graph.dependenciesOf("total")).toEqual(["items", "line"]);
    expect(graph.findCalculationCycle(true)).toBeUndefined();
    graph.registerRule("line", parse("total"), true);
    expect(graph.findCalculationCycle(true)).toEqual(["total", "line", "total"]);
  });

  it("nested sections, a section under a container, a collection path of its own, a row key spelled like the section", () => {
    const root = formOf(
      section("orders", [text("ref"), section("lines", [number("qty")])]),
      {
        id: "box",
        type: "container",
        configuration: {},
        children: {
          content: [
            section("parcels", [number("parcel_kg", undefined, { dataKey: "kg" })]),
            section("bags", [number("bag_kg", undefined, { dataKey: "kg" })], {
              collection: { itemFields: ["bag_kg"], collectionPath: "box.bags" } as never
            })
          ]
        }
      },
      section("items", [{ id: "item_qty", type: "number", configuration: { dataKey: "items" } }]),
      number("orders_n", "count(orders)"),
      number("lines_n", 'sum(pluck(lines, "qty"))'),
      number("kg", 'sum(pluck(parcels, "kg")) + sum(pluck(bags, "kg"))'),
      number("items_sum", 'sum(pluck(items, "items"))')
    );
    const values = {
      "orders[0].ref": "a",
      "orders[1].ref": "b",
      "lines[0].qty": 2,
      "lines[1].qty": 3,
      "parcels[0].kg": 1,
      "box.bags[0].kg": 10,
      "items[0].items": 7
    };
    const outcome = judge(root, values);
    expect(outcome.errors).toEqual([]);
    expect(outcome.values).toMatchObject({ orders_n: 2, lines_n: 5, kg: 11, items_sum: 7 });
    const runtime = runtimeOf(root);
    for (const [key, value] of Object.entries(values)) {
      runtime.setValue(key, value);
    }
    expect(runtime.state().values).toMatchObject({ orders_n: 2, lines_n: 5, kg: 11, items_sum: 7 });
  });

  it("re-keys the entries the same way on both sides, in index order, entries without an answer left out", () => {
    const root = formOf(
      section("items", [
        number("amount"),
        { id: "address", type: "container", configuration: {}, children: { content: [text("city")] } }
      ])
    );
    const values: Record<string, unknown> = {
      "items[2].amount": 3,
      "items[0].amount": 1,
      "items[0].address.city": "Oslo",
      "items[1].amount": undefined,
      "items[01].amount": 9,
      "items[3]": 4,
      other: 1
    };
    const owners = kernelCollectionOwners(kernelTreeIndex(root));
    expect(kernelSectionEntries(values, owners)).toEqual({
      items: [{ amount: 1, "address.city": "Oslo" }, { amount: 3 }]
    });
    const byKernel = { ...kernelRekeyById(values, kernelComponentIdsByPath(root), owners) };
    const byBrowser = valuesByComponentId(values, buildComponentIdsByPath(root), owners);
    expect(byBrowser).toEqual(byKernel);
    expect(byBrowser.items).toEqual([{ amount: 1, "address.city": "Oslo" }, { amount: 3 }]);
  });

  it("the builder lists a section and a grid as lists, and its lint knows both", () => {
    const root = normalizeDataGrids(
      formOf(
        section("items", [number("amount")]),
        { id: "grid", type: "dataGrid", configuration: {}, children: { content: [number("qty")] } },
        number("total")
      )
    );
    const fields = formulaFieldsOf(root);
    expect(
      fields
        .filter((field) => field.path === "items" || field.path === "grid")
        .map((field) => `${field.path}:${field.kind}`)
    ).toEqual(["items:list", "grid:list"]);
    const state = formulaEditorState('sum(pluck(items, "amount")) + len(grid) + count(items)', {
      fields,
      signatures: formulaFunctionSignatures()
    });
    expect(state.problems).toEqual([]);
  });

  it("a PDF layout's condition counts the entries the answers carry", () => {
    const layout = (id: string, when?: string) => ({
      id,
      kind: "generated",
      ...(when ? { when } : {}),
      root: { id: `${id}-doc`, type: "pdf-document", configuration: {}, children: { body: [] } }
    });
    const definition = {
      ...definitionOf(formOf(section("items", [number("amount")]))),
      pdf: { layouts: [layout("long", "count(items) > 1"), layout("short")], defaultLayoutId: "short" }
    } as FormDefinition;
    expect(selectPdfLayoutForValues(definition, { "items[0].amount": 1 }).layout?.id).toBe("short");
    expect(selectPdfLayoutForValues(definition, { "items[0].amount": 1, "items[1].amount": 2 }).layout?.id).toBe(
      "long"
    );
    // Rows posted whole read alike.
    expect(selectPdfLayoutForValues(definition, { items: [{ amount: 1 }, { amount: 2 }] }).layout?.id).toBe("long");
  });
});
