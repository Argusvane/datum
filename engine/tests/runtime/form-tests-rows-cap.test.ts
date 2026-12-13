// A form's tests under a host's row cap. The cap is the host's (`rowsCap`), never the form's, so a
// form meant for a host that raised it is tested with the same number on both sides: the browser
// side's runtime is built with it (the driver reads it off the runtime) and the kernel side
// carries it in every run's context and holds its own row steps to it. The sandbox's `test` op
// takes it as the request's `rowsCap`.
import { describe, expect, it } from "vitest";

import { kernelParseFormTests } from "../../form-engine/core/form-tests/form-test-parse.js";
import { runFormTestScenarios } from "../../form-engine/core/form-tests/form-test-run.js";
import type { FormTestScenarioResult } from "../../form-engine/core/form-tests/form-test-types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { EagerJourneyEngine } from "../../form-engine/runtime/browser/journey-engine-eager.js";
import {
  createFormTestRuntimeDriver,
  type FormTestRuntimeFactory
} from "../../form-engine/runtime/form-tests/form-test-runtime-driver.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { createFormTestKernelDriver } from "../../form-engine/runtime/form-tests/form-test-kernel-driver.js";
import {
  createInProcessWasmValidationHost,
  InProcessWasmHostAdapter
} from "../../form-engine/validation/wasm/in-process-host.js";
import {
  kernelFormTestServerIndex,
  kernelFormTestServerInitialRows,
  kernelFormTestServerRowLimit
} from "../../form-engine/validation/wasm/portable-kernel.js";
import {
  JsonWasmAbi,
  WASM_ABI_VERSION,
  stableStringify
} from "../../form-engine/validation/wasm/wasm-validation-host.js";

const text = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } }) as ComponentNode;

const grid = (id: string, configuration: Record<string, unknown> = {}): ComponentNode =>
  ({
    id,
    type: "dataGrid",
    configuration: { label: id, initialRows: 0, ...configuration },
    collection: { collectionPath: id },
    children: { content: [text(`${id}_sku`)] }
  }) as ComponentNode;

const section = (id: string): ComponentNode =>
  ({
    id,
    type: "repeatingSection",
    configuration: { label: id },
    collection: { collectionPath: id, itemFields: [`${id}_name`] },
    children: { content: [text(`${id}_name`)] }
  }) as ComponentNode;

const formOf = (...content: ComponentNode[]): FormDefinition =>
  ({
    id: "tests-rows-cap",
    version: "1.0.0",
    schemaVersion: "1.0.0",
    root: { id: "form", type: "form", configuration: {}, children: { content } }
  }) as unknown as FormDefinition;

const FORM = formOf(grid("lines"), section("people"), grid("bounded", { maxRows: 4 }));

const factoryOf =
  (rowsCap?: number): FormTestRuntimeFactory =>
  (definition, givens) => {
    const modes = new SubmissionModeRegistry();
    modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
    return new FormRuntime(definition, {
      submissionModes: modes,
      validationPipeline: new ValidationPipeline([createFieldConstraintsStage(definition.root)]),
      journeyEngine: EagerJourneyEngine,
      wasmValidationHost: createInProcessWasmValidationHost([]),
      ...(rowsCap !== undefined ? { rowsCap } : {}),
      ...givens
    });
  };

const kernelHost = createInProcessWasmValidationHost();

/** One scenario on a driver of each side, both under `rowsCap` (none: the default). */
async function runBoth(
  definition: FormDefinition,
  source: string,
  rowsCap?: number
): Promise<{ browser: FormTestScenarioResult; kernel: FormTestScenarioResult }> {
  const parsed = kernelParseFormTests(source, formulaFunctionSignatures());
  expect(parsed.problems).toEqual([]);
  const [browser] = await runFormTestScenarios(parsed.scenarios, () =>
    createFormTestRuntimeDriver(definition, { makeRuntime: factoryOf(rowsCap) })
  );
  const [kernel] = await runFormTestScenarios(parsed.scenarios, () =>
    createFormTestKernelDriver(definition, { host: kernelHost, ...(rowsCap !== undefined ? { rowsCap } : {}) })
  );
  return { browser: browser!, kernel: kernel! };
}

/** A result without its timings, so the two sides compare whole. */
const shape = (result: FormTestScenarioResult): unknown => ({
  status: result.status,
  reason: result.reason,
  steps: result.steps.map((step) => ({ status: step.status, code: step.code, params: step.params }))
});

const refusedAt = (path: string, max: number, action: "set" | "addRow") => ({
  status: "error",
  code: "action.refused",
  params: { action, reason: "rows.max", path, max }
});

describe("a form test under the default row cap", () => {
  it("refuses row 501 of a grid and of a section on both sides", async () => {
    for (const collection of ["lines", "people"]) {
      const cell = collection === "lines" ? "lines_sku" : "people_name";
      const pair = await runBoth(FORM, `test "past the default"\n  set ${collection}[500].${cell} = "x"\n`);
      expect(shape(pair.browser)).toEqual(shape(pair.kernel));
      expect(pair.kernel.steps.at(-1)).toMatchObject(refusedAt(collection, 500, "set"));
    }
  });

  it("takes row 500 on both sides", async () => {
    const pair = await runBoth(
      FORM,
      `test "at the default"\n  set lines[499].lines_sku = "x"\n  expect rows of lines = 500\n  submit\n  expect accepted\n`
    );
    expect(shape(pair.browser)).toEqual(shape(pair.kernel));
    expect(pair.kernel.status).toBe("passed");
  });
});

describe("a form test under a raised row cap", () => {
  const source = (collection: string, cell: string, index: number): string =>
    `test "raised"\n  set ${collection}[${index}].${cell} = "x"\n  expect rows of ${collection} = ${index + 1}\n  submit\n  expect accepted\n`;

  it("holds 501 rows and is accepted on both sides, a grid and a section alike", async () => {
    for (const [collection, cell] of [
      ["lines", "lines_sku"],
      ["people", "people_name"]
    ] as const) {
      const pair = await runBoth(FORM, source(collection, cell, 500), 600);
      expect(shape(pair.browser)).toEqual(shape(pair.kernel));
      expect([pair.browser.status, pair.kernel.status]).toEqual(["passed", "passed"]);
    }
  });

  it("refuses the row past the raised cap on both sides, naming the host's number", async () => {
    const pair = await runBoth(FORM, source("lines", "lines_sku", 600), 600);
    expect(shape(pair.browser)).toEqual(shape(pair.kernel));
    expect(pair.browser.steps.at(-1)).toMatchObject(refusedAt("lines", 600, "set"));
    expect(pair.kernel.steps.at(-1)).toMatchObject(refusedAt("lines", 600, "set"));
  });

  it("leaves a grid's own maxRows in force below it", async () => {
    const pair = await runBoth(FORM, `test "own bound"\n  set bounded[4].bounded_sku = "x"\n`, 600);
    expect(shape(pair.browser)).toEqual(shape(pair.kernel));
    expect(pair.kernel.steps.at(-1)).toMatchObject(refusedAt("bounded", 4, "set"));
  });

  it("is what one side alone would miss: the kernel side at the default refuses what the browser side at 600 took", async () => {
    const parsed = kernelParseFormTests(source("lines", "lines_sku", 500), formulaFunctionSignatures());
    const [browser] = await runFormTestScenarios(parsed.scenarios, () =>
      createFormTestRuntimeDriver(FORM, { makeRuntime: factoryOf(600) })
    );
    const [kernel] = await runFormTestScenarios(parsed.scenarios, () =>
      createFormTestKernelDriver(FORM, { host: kernelHost })
    );
    expect(browser!.status).toBe("passed");
    expect(kernel!.steps.at(-1)).toMatchObject(refusedAt("lines", 500, "set"));
  });
});

describe("a form test under a lowered row cap", () => {
  it("refuses an added row past it on both sides, below a grid's own maxRows too", async () => {
    for (const collection of ["lines", "people", "bounded"]) {
      const pair = await runBoth(
        FORM,
        `test "lowered"\n  add row to ${collection}\n  add row to ${collection}\n  expect rows of ${collection} = 2\n  add row to ${collection}\n`,
        2
      );
      expect(shape(pair.browser)).toEqual(shape(pair.kernel));
      expect(pair.kernel.steps.at(-1)).toMatchObject(refusedAt(collection, 2, "addRow"));
    }
  });

  it("opens a grid with no more starting rows than the cap, on both sides", async () => {
    const seeded = formOf(grid("lines", { initialRows: 5 }));
    const pair = await runBoth(seeded, `test "seeded"\n  expect rows of lines = 2\n`, 2);
    expect(shape(pair.browser)).toEqual(shape(pair.kernel));
    expect([pair.browser.status, pair.kernel.status]).toEqual(["passed", "passed"]);
  });
});

describe("the kernel driver's rowsCap", () => {
  it("is a positive safe integer or absent", () => {
    for (const bad of [0, -1, 2.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, "600" as unknown as number]) {
      expect(() => createFormTestKernelDriver(FORM, { host: kernelHost, rowsCap: bad })).toThrow(RangeError);
    }
    expect(() => createFormTestKernelDriver(FORM, { host: kernelHost, rowsCap: 1 })).not.toThrow();
  });
});

describe("the kernel's row readings under a cap", () => {
  const index = kernelFormTestServerIndex(FORM.root);

  it("limit a collection to the cap, a grid's own maximum below it standing", () => {
    expect(kernelFormTestServerRowLimit(index, "lines")).toBe(500);
    expect(kernelFormTestServerRowLimit(index, "lines", undefined, 600)).toBe(600);
    expect(kernelFormTestServerRowLimit(index, "people", undefined, 600)).toBe(600);
    expect(kernelFormTestServerRowLimit(index, "bounded", undefined, 600)).toBe(4);
    expect(kernelFormTestServerRowLimit(index, "bounded", undefined, 2)).toBe(2);
    // A value that is no cap reads as the default, as `kernelRowsCap` reads it.
    expect(kernelFormTestServerRowLimit(index, "lines", undefined, "600")).toBe(500);
  });

  it("seed a grid within the cap", () => {
    const node = grid("lines", { initialRows: 5 });
    expect(kernelFormTestServerInitialRows(node)).toBe(5);
    expect(kernelFormTestServerInitialRows(node, 2)).toBe(2);
    expect(kernelFormTestServerInitialRows(node, 600)).toBe(5);
  });
});

describe("the test op's rowsCap", () => {
  const instance = new InProcessWasmHostAdapter().instantiate([], new JsonWasmAbi());
  /** The op's answer, as far as these tests read it. */
  interface TestOpAnswer {
    ok: boolean;
    error?: { code: string; where?: string };
    report: {
      summary: Record<string, number>;
      scenarios: Array<{ steps: Array<Record<string, unknown>> }>;
    };
  }
  const ask = (request: Record<string, unknown>): TestOpAnswer =>
    JSON.parse(
      instance.inspect!(stableStringify({ abi: WASM_ABI_VERSION, op: "test", definition: FORM, ...request })) as string
    );
  const tests = (index: number): string =>
    `test "rows"\n  set lines[${index}].lines_sku = "x"\n  expect rows of lines = ${index + 1}\n  submit\n  expect accepted\n`;

  it("is 500 when the request names none", () => {
    const answer = ask({ tests: tests(500) });
    expect(answer.report.scenarios[0]?.steps[0]).toMatchObject(refusedAt("lines", 500, "set"));
  });

  it("raises what a scenario may hold, and every run is made under it", () => {
    const answer = ask({ tests: tests(500), rowsCap: 600 });
    expect(answer.report.summary).toMatchObject({ total: 1, passed: 1 });
    const over = ask({ tests: tests(600), rowsCap: 600 });
    expect(over.report.scenarios[0]?.steps[0]).toMatchObject(refusedAt("lines", 600, "set"));
  });

  it("reads null as absent", () => {
    expect(ask({ tests: tests(499), rowsCap: null }).report.summary).toMatchObject({ total: 1, passed: 1 });
  });

  it.each([0, -3, 2.5, "600", true, {}])("refuses %j as invalid_request, before any scenario runs", (rowsCap) => {
    const answer = ask({ tests: tests(1), rowsCap });
    expect(answer).toMatchObject({ ok: false, error: { code: "invalid_request", where: "rowsCap" } });
  });
});
