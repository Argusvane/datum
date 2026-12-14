// The row cap: the most rows a collection may hold, a data grid and a repeating section alike.
// One number, the host's (`rowsCap`), 500 when the host names none, held by the browser's runtime
// and its field-constraints stage and by the kernel a server runs, with one error: `rows.max` at
// the collection path, `parameters` `{ max, count }`. A grid's own `maxRows` applies below it.
import { describe, expect, it } from "vitest";

import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { DATA_GRID_ROWS_CAP, rowsCapOf } from "../../form-engine/core/schema/data-grid.js";
import type { ComponentNode, ComponentPath, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { stringifyComponentPath } from "../../form-engine/core/tree/component-path.js";
import { collectionEntryCount } from "../../form-engine/render/core/component-model.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { compileFormDefinition } from "../../form-engine/runtime/browser/compile-form-definition.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { kernelDataGridRowsCap, kernelRowsCap, runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";
import {
  JsonWasmAbi,
  WasmValidationHost,
  type WasmSubmissionContext
} from "../../form-engine/validation/wasm/wasm-validation-host.js";
import { createInProcessWasmValidationHost } from "../../form-engine/validation/wasm/in-process-host.js";

const text = (id: string, configuration: Record<string, unknown> = {}): ComponentNode =>
  ({ id, type: "text", configuration: { label: id, ...configuration } }) as ComponentNode;

const section = (id: string, cells: ComponentNode[], extra: Record<string, unknown> = {}): ComponentNode =>
  ({
    id,
    type: "repeatingSection",
    configuration: { label: id },
    collection: { collectionPath: id, itemFields: cells.map((cell) => cell.id) },
    children: { content: cells },
    ...extra
  }) as ComponentNode;

const grid = (id: string, configuration: Record<string, unknown>, cells: ComponentNode[]): ComponentNode =>
  ({
    id,
    type: "dataGrid",
    configuration: { label: id, initialRows: 0, ...configuration },
    collection: { collectionPath: id },
    children: { content: cells }
  }) as ComponentNode;

const formOf = (...content: ComponentNode[]): FormDefinition =>
  ({
    id: "rows-cap",
    version: "1.0.0",
    schemaVersion: "1.0.0",
    root: { id: "form", type: "form", configuration: {}, children: { content } }
  }) as unknown as FormDefinition;

/** `count` rows, each with one answer under `key`. */
const rows = (count: number, key: string): Array<Record<string, unknown>> =>
  Array.from({ length: count }, (_unused, index) => ({ [key]: `r${index}` }));

/** The same rows as the flat keys the runtime holds (`people[0].name`). */
const flat = (collection: string, count: number, key: string): Record<string, unknown> =>
  Object.fromEntries(
    Array.from({ length: count }, (_unused, index) => [`${collection}[${index}].${key}`, `r${index}`])
  );

interface Reported {
  code: string;
  componentId?: string | undefined;
  path?: unknown;
  stage?: string | undefined;
  parameters?: Record<string, unknown> | undefined;
}

/** An error without the side that raised it: what the two sides must agree on. */
const shape = (errors: readonly Reported[]): Array<Omit<Reported, "stage">> =>
  errors.map((error) => ({
    code: error.code,
    componentId: error.componentId,
    path: error.path,
    parameters: error.parameters
  }));

/** The kernel's errors over values posted as rows whole. */
function kernel(definition: FormDefinition, values: Record<string, unknown>, extras: Record<string, unknown> = {}) {
  return runKernel(
    { formId: definition.id, values, locale: "en", form: definition.root, ...extras },
    [],
    undefined,
    formulaFunctionSignatures()
  );
}

/** The browser stage's errors over the flat keys a runtime holds. */
function stage(definition: FormDefinition, values: Record<string, unknown>, rowsCap?: unknown) {
  const built = createFieldConstraintsStage(compileFormDefinition(definition).definition.root);
  const context = { formId: definition.id, values, locale: "en", ...(rowsCap !== undefined ? { rowsCap } : {}) };
  return (built.validate(context as never) as { errors: Reported[] }).errors;
}

function runtimeFor(definition: FormDefinition, rowsCap?: number): FormRuntime {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
  return new FormRuntime(definition, {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([
      createFieldConstraintsStage(compileFormDefinition(definition).definition.root)
    ]),
    ...(rowsCap !== undefined ? { rowsCap } : {})
  });
}

const PEOPLE = formOf(section("people", [text("name")]));
const LINES = formOf(grid("lines", {}, [text("sku")]));

describe("the row cap's two readers", () => {
  it("read a host's number the same way, and anything else as the default", () => {
    expect(kernelDataGridRowsCap()).toBe(DATA_GRID_ROWS_CAP);
    for (const given of [1, 3, 500, 501, 10_000, Number.MAX_SAFE_INTEGER]) {
      expect([rowsCapOf(given), kernelRowsCap(given)]).toEqual([given, given]);
    }
    for (const given of [
      undefined,
      null,
      0,
      -1,
      2.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      "3",
      true,
      {},
      [3]
    ]) {
      expect([rowsCapOf(given), kernelRowsCap(given)]).toEqual([DATA_GRID_ROWS_CAP, DATA_GRID_ROWS_CAP]);
    }
  });
});

describe("a repeating section is capped at the default", () => {
  const over = DATA_GRID_ROWS_CAP + 1;
  const expected = [
    { code: "rows.max", componentId: "people", path: "people", parameters: { max: DATA_GRID_ROWS_CAP, count: over } }
  ];

  it("on the server: one rows.max at the collection path, and no stored values", () => {
    const outcome = kernel(PEOPLE, { people: rows(over, "name") });
    expect(shape(outcome.errors)).toEqual(expected);
    expect(outcome.errors[0]).toMatchObject({ stage: "field-constraints", source: "wasm" });
    expect(outcome.values).toBeUndefined();
    // The same rows as flat keys, as a stored record holds them.
    expect(shape(kernel(PEOPLE, flat("people", over, "name")).errors)).toEqual(expected);
  });

  it("on the server: a section at the cap passes, and empty rows count", () => {
    expect(kernel(PEOPLE, { people: rows(DATA_GRID_ROWS_CAP, "name") }).errors).toEqual([]);
    const empty = Array.from({ length: over }, () => ({}));
    expect(shape(kernel(PEOPLE, { people: empty }).errors)).toEqual(expected);
  });

  it("in the browser's stage: the same error", () => {
    expect(shape(stage(PEOPLE, flat("people", over, "name")))).toEqual(expected);
    expect(stage(PEOPLE, flat("people", DATA_GRID_ROWS_CAP, "name"))).toEqual([]);
    // Rows posted whole, as a host running the stage over an envelope hands them.
    expect(shape(stage(PEOPLE, { people: rows(over, "name") }))).toEqual(expected);
  });

  it("the cells of the rows past the cap are not checked one by one", () => {
    const required = formOf(section("people", [text("name", { required: true })]));
    const empty = Array.from({ length: over + 50 }, () => ({}));
    const outcome = kernel(required, { people: empty });
    expect(outcome.errors.filter((error) => error.code === "rows.max")).toHaveLength(1);
    expect(outcome.errors.filter((error) => error.code === "required")).toHaveLength(DATA_GRID_ROWS_CAP);
  });

  it("a hidden section whose rows are not submitted is not counted", () => {
    const hidden = formOf(
      { id: "show", type: "checkbox", configuration: { label: "show" } } as ComponentNode,
      section("people", [text("name")], { rules: { visibleWhen: "show = true" } })
    );
    expect(kernel(hidden, { people: rows(over, "name") }).errors).toEqual([]);
  });
});

describe("a host's rowsCap", () => {
  const cap = 3;

  it("holds a section and a grid on the server, with one error shape", () => {
    expect(shape(kernel(PEOPLE, { people: rows(4, "name") }, { rowsCap: cap }).errors)).toEqual([
      { code: "rows.max", componentId: "people", path: "people", parameters: { max: 3, count: 4 } }
    ]);
    expect(shape(kernel(LINES, { lines: rows(4, "sku") }, { rowsCap: cap }).errors)).toEqual([
      { code: "rows.max", componentId: "lines", path: "lines", parameters: { max: 3, count: 4 } }
    ]);
    expect(kernel(PEOPLE, { people: rows(3, "name") }, { rowsCap: cap }).errors).toEqual([]);
    expect(kernel(LINES, { lines: rows(3, "sku") }, { rowsCap: cap }).errors).toEqual([]);
  });

  it("gives the same error in the browser's stage as on the server", () => {
    for (const [definition, collection, key] of [
      [PEOPLE, "people", "name"],
      [LINES, "lines", "sku"]
    ] as const) {
      const browser = stage(definition, flat(collection, 4, key), cap);
      const server = kernel(definition, { [collection]: rows(4, key) }, { rowsCap: cap }).errors;
      expect(shape(browser)).toEqual(shape(server));
      expect(shape(browser)).toEqual([
        { code: "rows.max", componentId: collection, path: collection, parameters: { max: 3, count: 4 } }
      ]);
    }
  });

  it("may be above the default: a grid with no maxRows and a section take the host's cap", () => {
    const high = 600;
    expect(kernel(PEOPLE, { people: rows(high, "name") }, { rowsCap: high }).errors).toEqual([]);
    expect(kernel(LINES, { lines: rows(high, "sku") }, { rowsCap: high }).errors).toEqual([]);
    expect(stage(PEOPLE, flat("people", high, "name"), high)).toEqual([]);
    expect(stage(LINES, flat("lines", high, "sku"), high)).toEqual([]);
    expect(shape(kernel(LINES, { lines: rows(high + 1, "sku") }, { rowsCap: high }).errors)).toEqual([
      { code: "rows.max", componentId: "lines", path: "lines", parameters: { max: high, count: high + 1 } }
    ]);
  });

  it("leaves a grid's own maxRows in force below it", () => {
    const two = formOf(grid("lines", { maxRows: 2 }, [text("sku")]));
    const expected = [{ code: "rows.max", componentId: "lines", path: "lines", parameters: { max: 2, count: 3 } }];
    for (const rowsCap of [undefined, 3, 600]) {
      const extras = rowsCap !== undefined ? { rowsCap } : {};
      expect(shape(kernel(two, { lines: rows(3, "sku") }, extras).errors)).toEqual(expected);
      expect(shape(stage(two, flat("lines", 3, "sku"), rowsCap))).toEqual(expected);
      expect(kernel(two, { lines: rows(2, "sku") }, extras).errors).toEqual([]);
    }
  });

  it("wins over a grid's maxRows above it", () => {
    const ten = formOf(grid("lines", { maxRows: 10 }, [text("sku")]));
    const expected = [{ code: "rows.max", componentId: "lines", path: "lines", parameters: { max: 3, count: 4 } }];
    expect(shape(kernel(ten, { lines: rows(4, "sku") }, { rowsCap: cap }).errors)).toEqual(expected);
    expect(shape(stage(ten, flat("lines", 4, "sku"), cap))).toEqual(expected);
  });

  it("does not raise what an author may write: an authored maxRows above 500 is still read as 500", () => {
    const authored = formOf(grid("lines", { maxRows: 900 }, [text("sku")]));
    const expected = [{ code: "rows.max", componentId: "lines", path: "lines", parameters: { max: 500, count: 501 } }];
    expect(shape(kernel(authored, { lines: rows(501, "sku") }, { rowsCap: 1000 }).errors)).toEqual(expected);
    expect(shape(stage(authored, flat("lines", 501, "sku"), 1000))).toEqual(expected);
  });

  it("is not read from the definition", () => {
    const authored = formOf(section("people", [text("name")]));
    (authored.root.configuration as Record<string, unknown>).rowsCap = 5000;
    (authored as unknown as Record<string, unknown>).rowsCap = 5000;
    const over = DATA_GRID_ROWS_CAP + 1;
    expect(kernel(authored, { people: rows(over, "name") }).errors.map((error) => error.code)).toEqual(["rows.max"]);
    expect(runtimeFor(authored).rowsCap()).toBe(DATA_GRID_ROWS_CAP);
  });
});

describe("a rowsCap the kernel cannot read", () => {
  it("refuses the run, whatever the answers", () => {
    for (const bad of [0, -1, 2.5, "3", true, {}, Number.MAX_SAFE_INTEGER + 1]) {
      const outcome = kernel(PEOPLE, { people: rows(1, "name") }, { rowsCap: bad, logLevel: "error" });
      expect(shape(outcome.errors)).toEqual([
        { code: "rowsCap.invalid", componentId: undefined, path: undefined, parameters: undefined }
      ]);
      expect(outcome.errors[0]).toMatchObject({ stage: "validation", source: "wasm" });
      expect(outcome.values).toBeUndefined();
      expect((outcome.logs ?? []).map((entry) => entry.message)).toContain(
        "context.rowsCap is not a positive safe integer; the submission is refused"
      );
    }
  });

  it("still reports the rows over the default beside the refusal", () => {
    const outcome = kernel(PEOPLE, { people: rows(DATA_GRID_ROWS_CAP + 1, "name") }, { rowsCap: 0 });
    expect(outcome.errors.map((error) => error.code)).toEqual(["rowsCap.invalid", "rows.max"]);
  });

  it("reads null, as an absent key, as the default", () => {
    expect(kernel(PEOPLE, { people: rows(DATA_GRID_ROWS_CAP, "name") }, { rowsCap: null }).errors).toEqual([]);
  });
});

describe("the ABI carries rowsCap", () => {
  const without: WasmSubmissionContext = {
    formId: PEOPLE.id,
    values: { people: rows(4, "name") },
    locale: "en",
    form: PEOPLE.root
  };
  const context: WasmSubmissionContext = { ...without, rowsCap: 3 };

  it("in the serialized context", () => {
    const abi = new JsonWasmAbi();
    const payload = abi.serializeContext(context, WasmValidationHost.STRICT_POLICY);
    expect((JSON.parse(payload) as { rowsCap?: unknown }).rowsCap).toBe(3);
    expect(abi.deserializeContext(payload).rowsCap).toBe(3);
    expect("rowsCap" in (JSON.parse(abi.serializeContext(without, WasmValidationHost.STRICT_POLICY)) as object)).toBe(
      false
    );
  });

  it("through a host's run", async () => {
    const host = createInProcessWasmValidationHost([]);
    const capped = await host.run({ context, policy: WasmValidationHost.STRICT_POLICY });
    expect(shape(capped.errors)).toEqual([
      { code: "rows.max", componentId: "people", path: "people", parameters: { max: 3, count: 4 } }
    ]);
    expect((await host.run({ context: without, policy: WasmValidationHost.STRICT_POLICY })).errors).toEqual([]);
  });
});

describe("the browser's runtime under a rowsCap", () => {
  it("answers the host's cap, else the default, and refuses a value that is no cap", () => {
    expect(runtimeFor(PEOPLE).rowsCap()).toBe(DATA_GRID_ROWS_CAP);
    expect(runtimeFor(PEOPLE, 3).rowsCap()).toBe(3);
    for (const bad of [0, -1, 2.5, Number.NaN, "3" as unknown as number]) {
      expect(() => runtimeFor(PEOPLE, bad)).toThrow(RangeError);
    }
  });

  it("refuses adding a row past it, to a section as to a grid", () => {
    for (const [definition, collection] of [
      [PEOPLE, "people"],
      [LINES, "lines"]
    ] as const) {
      const runtime = runtimeFor(definition, 3);
      runtime.addRow(collection);
      runtime.addRow(collection);
      runtime.addRow(collection);
      expect(() => runtime.addRow(collection)).toThrow(`Collection ${collection} holds the most rows it may (3)`);
      expect(runtime.rows(collection)).toHaveLength(3);
    }
  });

  it("refuses a write at an entry past it, to a section as to a grid", () => {
    for (const [definition, collection, key] of [
      [PEOPLE, "people", "name"],
      [LINES, "lines", "sku"]
    ] as const) {
      const runtime = runtimeFor(definition, 3);
      runtime.setValue(`${collection}[2].${key}`, "last");
      expect(runtime.rows(collection)).toHaveLength(3);
      expect(() => runtime.setValue(`${collection}[3].${key}`, "past")).toThrow(RangeError);
      expect(runtime.rows(collection)).toHaveLength(3);
    }
  });

  it("holds a grid to its own maxRows below the cap, and to the cap below its maxRows", () => {
    const two = runtimeFor(formOf(grid("lines", { maxRows: 2 }, [text("sku")])), 3);
    two.addRow("lines");
    two.addRow("lines");
    expect(() => two.addRow("lines")).toThrow("(2)");
    const ten = runtimeFor(formOf(grid("lines", { maxRows: 10 }, [text("sku")])), 3);
    ten.addRow("lines");
    ten.addRow("lines");
    ten.addRow("lines");
    expect(() => ten.addRow("lines")).toThrow("(3)");
  });

  it("opens a grid with no more starting rows than the cap", () => {
    const five = formOf(grid("lines", { initialRows: 5 }, [text("sku")]));
    expect(runtimeFor(five).rows("lines")).toHaveLength(5);
    expect(runtimeFor(five, 3).rows("lines")).toHaveLength(3);
  });

  it("holds a section to the default cap with no rowsCap", () => {
    const runtime = runtimeFor(PEOPLE);
    expect(() => runtime.setValue(`people[${DATA_GRID_ROWS_CAP}].name`, "past")).toThrow(RangeError);
    runtime.setValue(`people[${DATA_GRID_ROWS_CAP - 1}].name`, "last");
    expect(() => runtime.addRow("people")).toThrow(`(${DATA_GRID_ROWS_CAP})`);
  });

  it("validates a full collection clean, and its submission passes the server under the same cap", async () => {
    const runtime = runtimeFor(PEOPLE, 3);
    for (let index = 0; index < 3; index += 1) {
      runtime.setValue(`people[${index}].name`, `r${index}`);
    }
    await runtime.validate();
    expect(runtime.errors()).toEqual([]);
    const values = runtime.formValues();
    expect(kernel(PEOPLE, values, { rowsCap: 3 }).errors).toEqual([]);
    expect(kernel(PEOPLE, values, { rowsCap: 2 }).errors.map((error) => error.code)).toEqual(["rows.max"]);
  });

  it("draws no more entries than the cap", () => {
    const values = flat("people", 5, "name");
    expect(collectionEntryCount(values, "people")).toBe(5);
    expect(collectionEntryCount(values, "people", 3)).toBe(3);
  });
});

describe("a cell's validWhen in the rows a raised rowsCap lets in", () => {
  // The fold reads a grid's rows for their cells' checks up to the row cap. Read up to the
  // default alone, a host that raised the cap would accept row 501 on with its rule unread.
  const checked = (id: string, kind: "grid" | "section"): ComponentNode => {
    const cell = { ...text("sku"), rules: { validWhen: 'component != "bad"' } } as ComponentNode;
    return kind === "grid" ? grid(id, {}, [cell]) : section(id, [cell]);
  };
  const withBadAt = (count: number, at: number): Array<Record<string, unknown>> =>
    Array.from({ length: count }, (_unused, index) => ({ sku: index === at ? "bad" : "ok" }));
  const found = (errors: readonly Reported[]): string[] =>
    errors.map(
      (error) =>
        `${error.code}@${typeof error.path === "string" ? error.path : stringifyComponentPath(error.path as ComponentPath)}`
    );

  it.each(["grid", "section"] as const)("is read on the server past row 500 (%s)", (kind) => {
    const definition = formOf(checked("lines", kind));
    for (const at of [10, 499, 500, 599]) {
      const outcome = kernel(definition, { lines: withBadAt(600, at) }, { rowsCap: 1000 });
      expect(found(outcome.errors), String(at)).toEqual([`rule@lines[${at}].sku`]);
    }
  });

  it("is read in the browser past row 500, and the two sides agree", async () => {
    const definition = formOf(checked("lines", "grid"));
    const runtime = runtimeFor(definition, 1000);
    for (let index = 0; index < 520; index += 1) {
      runtime.setValue(`lines[${index}].sku`, index === 510 ? "bad" : "ok");
    }
    await runtime.validate();
    expect(found(runtime.errors())).toEqual(["rule@lines[510].sku"]);
    expect(found(kernel(definition, runtime.formValues(), { rowsCap: 1000 }).errors)).toEqual(["rule@lines[510].sku"]);
  });

  it("stays unread past the default cap with no rowsCap: rows.max refuses those rows whole", () => {
    const definition = formOf(checked("lines", "grid"));
    const outcome = kernel(definition, { lines: withBadAt(501, 500) });
    expect(outcome.errors.map((error) => error.code)).toEqual(["rows.max"]);
  });
});
