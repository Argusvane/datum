// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { createTestsRunner } from "../../form-engine/builder/form-tests/tests-runner.js";
import type { TestsEntryModel } from "../../form-engine/builder/form-tests/tests-model.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import {
  defineDatumBuilderElement,
  type DatumBuilderElement
} from "../../form-engine/builder/web-component/default-builder-element.js";
import type { DatumBuilderCanvasElement } from "../../form-engine/builder/web-component/panels/canvas-element.js";
import { checkAnswerErrors, createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import type { TryItServerChecks } from "../../form-engine/builder/web-component/try-it-types.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { DATA_GRID_ROWS_CAP } from "../../form-engine/core/schema/data-grid.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/*
 * The builder under a host's row cap (`rowsCap`): the canvas's preview, Try it's checks and the
 * form's tests hold a data grid and a repeating section to the number the host gives its form
 * and its server, so a form meant for a host that raised the cap is tried and tested as that
 * host runs it. The cap is the builder's, handed through its controller; it is never written to
 * the form.
 */

defineDatumBuilderElement();

afterEach(() => {
  document.body.innerHTML = "";
});

const root = (configuration: Record<string, unknown> = {}): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      {
        id: "lines",
        type: "dataGrid",
        configuration: { label: "Lines", initialRows: 0, ...configuration },
        collection: { collectionPath: "lines" },
        children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
      },
      {
        id: "people",
        type: "repeatingSection",
        configuration: { label: "People" },
        collection: { collectionPath: "people", itemFields: ["person"] },
        children: { content: [{ id: "person", type: "text", configuration: { label: "Person" } }] }
      }
    ]
  }
});

describe("the builder controller's rowsCap", () => {
  it("is what the host set, none by default, and a preview option like the data sources", () => {
    const controller = new BuilderController({ initialRoot: root() });
    expect(controller.rowsCap()).toBeUndefined();
    controller.setOptions({ rowsCap: 2000 });
    expect(controller.rowsCap()).toBe(2000);
    // An assignment that does not name it leaves it; one that names `undefined` puts the default back.
    controller.setOptions({ previewWidths: false });
    expect(controller.rowsCap()).toBe(2000);
    controller.setOptions({ rowsCap: undefined });
    expect(controller.rowsCap()).toBeUndefined();
  });

  it("refuses a value that is no cap, taking nothing of the assignment", () => {
    const controller = new BuilderController({ initialRoot: root(), rowsCap: 7 });
    for (const bad of [0, -1, 2.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, "9" as unknown as number]) {
      expect(() => controller.setOptions({ rowsCap: bad, previewWidths: false })).toThrow(RangeError);
    }
    expect(controller.rowsCap()).toBe(7);
  });

  it("never reaches the form", () => {
    const controller = new BuilderController({ initialRoot: root(), rowsCap: 2000 });
    expect(JSON.stringify(controller.snapshot())).not.toContain("2000");
    expect(JSON.stringify(controller.snapshot())).not.toContain("rowsCap");
  });
});

describe("<datum-builder>'s rowsCap", () => {
  function mount(): DatumBuilderElement {
    const element = document.createElement("datum-builder") as DatumBuilderElement;
    element.options = { initialRoot: root(), componentTypes: [{ type: "text", label: "Text" }] };
    document.body.append(element);
    return element;
  }

  it("reaches the controller, keeps the form and its history, and reads back", () => {
    const element = mount();
    expect(element.rowsCap).toBeUndefined();
    expect(element.controller.requestAddAfter("text")).toBe(true);
    const before = JSON.stringify(element.controller.snapshot());
    element.rowsCap = 800;
    expect(element.rowsCap).toBe(800);
    expect(element.options.rowsCap).toBe(800);
    expect(element.controller.rowsCap()).toBe(800);
    expect(JSON.stringify(element.controller.snapshot())).toBe(before);
    expect(element.controller.canUndo()).toBe(true);
    element.rowsCap = undefined;
    expect(element.controller.rowsCap()).toBeUndefined();
  });

  it("reaches the canvas's preview, which adds rows up to it", async () => {
    const element = mount();
    const canvas = (): DatumBuilderCanvasElement | null =>
      element.shadowRoot?.querySelector<DatumBuilderCanvasElement>("datum-builder-canvas") ?? null;
    await vi.waitFor(() => expect(canvas()?.previewRuntime()).toBeDefined());
    expect(canvas()!.previewRuntime()!.rowsCap()).toBe(DATA_GRID_ROWS_CAP);
    element.rowsCap = 1;
    await vi.waitFor(() => expect(canvas()!.previewRuntime()!.rowsCap()).toBe(1));
    const preview = canvas()!.previewRuntime()!;
    preview.addRow("people");
    expect(() => preview.addRow("people")).toThrow("(1)");
    element.rowsCap = undefined;
    await vi.waitFor(() => expect(canvas()!.previewRuntime()!.rowsCap()).toBe(DATA_GRID_ROWS_CAP));
  });

  it("refuses anything but a whole number above 0", () => {
    const element = mount();
    element.rowsCap = 800;
    for (const bad of [0, -5, 1.5, Number.NaN, "800" as unknown as number]) {
      expect(() => {
        element.rowsCap = bad;
      }).toThrow(RangeError);
    }
    expect(element.rowsCap).toBe(800);
  });
});

describe("the preview runtime under a rowsCap", () => {
  it("answers the cap it was given, else the default", () => {
    expect(new BuilderPreviewRuntime(root()).rowsCap()).toBe(DATA_GRID_ROWS_CAP);
    expect(new BuilderPreviewRuntime(root(), { rowsCap: 3 }).rowsCap()).toBe(3);
    expect(new BuilderPreviewRuntime(root(), { rowsCap: 2000 }).rowsCap()).toBe(2000);
  });

  it("refuses an added row past a lowered cap, a grid and a section alike", () => {
    for (const collection of ["lines", "people"]) {
      const preview = new BuilderPreviewRuntime(root(), { rowsCap: 2 });
      preview.addRow(collection);
      preview.addRow(collection);
      expect(() => preview.addRow(collection)).toThrow(`Collection ${collection} holds the most rows it may (2)`);
    }
  });

  it("adds past 500 under a raised cap and stops at it, where the default stops at 500", () => {
    const fill = (preview: BuilderPreviewRuntime, count: number): void => {
      preview.setValue(`lines[${count - 1}].sku`, "last");
    };
    const raised = new BuilderPreviewRuntime(root(), { rowsCap: DATA_GRID_ROWS_CAP + 1 });
    fill(raised, DATA_GRID_ROWS_CAP);
    expect(raised.addRow("lines")).toBe(DATA_GRID_ROWS_CAP);
    expect(() => raised.addRow("lines")).toThrow(`(${DATA_GRID_ROWS_CAP + 1})`);
    const plain = new BuilderPreviewRuntime(root());
    fill(plain, DATA_GRID_ROWS_CAP);
    expect(() => plain.addRow("lines")).toThrow(`(${DATA_GRID_ROWS_CAP})`);
  });

  it("leaves a grid's own maxRows in force below the cap", () => {
    const preview = new BuilderPreviewRuntime(root({ maxRows: 1 }), { rowsCap: 2000 });
    preview.addRow("lines");
    expect(() => preview.addRow("lines")).toThrow("(1)");
  });

  it("opens a grid with no more starting rows than the cap", () => {
    const rowsOf = (preview: BuilderPreviewRuntime): number =>
      Object.keys(preview.state().values).filter((key) => key.startsWith("lines[")).length;
    expect(rowsOf(new BuilderPreviewRuntime(root({ initialRows: 5 })))).toBe(5);
    expect(rowsOf(new BuilderPreviewRuntime(root({ initialRows: 5 }), { rowsCap: 2 }))).toBe(2);
  });

  it("follows a cap set later", () => {
    const preview = new BuilderPreviewRuntime(root(), { rowsCap: 1 });
    preview.addRow("lines");
    expect(() => preview.addRow("lines")).toThrow("(1)");
    preview.setRowsCap(2);
    expect(preview.rowsCap()).toBe(2);
    expect(preview.addRow("lines")).toBe(1);
    preview.setRowsCap(undefined);
    expect(preview.rowsCap()).toBe(DATA_GRID_ROWS_CAP);
  });
});

describe("Try it's browser checks under a rowsCap", () => {
  const answers = (count: number): Record<string, unknown> =>
    Object.fromEntries(Array.from({ length: count }, (_unused, index) => [`lines[${index}].sku`, `s${index}`]));
  const check = (count: number, rowsCap?: number) =>
    checkAnswerErrors(root(), answers(count), {
      locale: "en",
      required: new Map(),
      invalid: {},
      hidden: () => false,
      ...(rowsCap !== undefined ? { rowsCap } : {})
    }).map((error) => ({ code: error.code, parameters: error.parameters }));

  it("refuse 501 rows at the default and take them under a raised cap", () => {
    const over = DATA_GRID_ROWS_CAP + 1;
    expect(check(over)).toEqual([{ code: "rows.max", parameters: { max: DATA_GRID_ROWS_CAP, count: over } }]);
    expect(check(over, 600)).toEqual([]);
    expect(check(601, 600)).toEqual([{ code: "rows.max", parameters: { max: 600, count: 601 } }]);
  });
});

describe("Try it's Check under the builder's rowsCap", () => {
  /** Try it over a form whose grid holds 501 rows, under `rowsCap` as the canvas hands it to the preview and the checks. */
  function tried(rowsCap: number | undefined) {
    const seen: Array<{ cap: number | undefined; codes: string[] }> = [];
    const serverChecks: TryItServerChecks = {
      label: "Kernel",
      run: async ({ root: form, answers, locale, rowsCap: cap }) => {
        const context = { formId: "f", values: answers, locale, form, ...(cap !== undefined ? { rowsCap: cap } : {}) };
        const { errors } = runKernel(context, [], undefined, formulaFunctionSignatures());
        seen.push({ cap, codes: errors.map((error) => error.code) });
        return { errors };
      }
    };
    const canvas = document.createElement("div");
    const shadow = canvas.attachShadow({ mode: "open" });
    shadow.innerHTML = `<div data-try-panel></div>`;
    document.body.append(canvas);
    const controller = new BuilderController({ initialRoot: root(), rowsCap });
    const preview = new BuilderPreviewRuntime(root(), { locale: "en", rowsCap });
    preview.setValue(`lines[${DATA_GRID_ROWS_CAP}].sku`, "last");
    const renderer = {
      notice: undefined,
      focusFirstError: () => undefined,
      revealComponent: () => undefined,
      setNotice: () => undefined
    };
    const tryIt = createTryIt({
      canvas,
      root: () => shadow,
      controller: () => controller,
      preview: () => preview,
      renderer: () => renderer as never,
      trySettings: () => controller,
      serverChecks: () => serverChecks,
      pdf: () => undefined,
      mode: () => "interactive",
      setMode: () => undefined
    });
    return { tryIt, seen };
  }

  async function checked(rowsCap: number | undefined) {
    const { tryIt, seen } = tried(rowsCap);
    tryIt.click([{ dataset: { tryServer: "" }, type: "checkbox", checked: true } as unknown as HTMLElement]);
    await vi.waitFor(() => expect(tryIt.serverChecksOn()).toBe(true));
    const outcome = await tryIt.check();
    expect(outcome.server).toBe("ran");
    // The panel's problems name the collection; the server's run is the last one Check made.
    return { flagged: outcome.problems.map((problem) => problem.componentId), server: seen.at(-1) };
  }

  it("refuses 501 rows in the browser and on the server with no cap given, the server sent none", async () => {
    const { flagged, server } = await checked(undefined);
    expect(flagged).toContain("lines");
    expect(server).toEqual({ cap: undefined, codes: ["rows.max"] });
  });

  it("takes them under a raised cap, which the server's checks are handed", async () => {
    const { flagged, server } = await checked(600);
    expect(flagged).not.toContain("lines");
    expect(server).toEqual({ cap: 600, codes: [] });
  });
});

describe("the builder's tests runner under a rowsCap", () => {
  const SOURCE = `test "row 501"\n  set lines[500].sku = "x"\n  expect rows of lines = 501\n  submit\n  expect accepted\n`;

  async function run(rowsCap: (() => number | undefined) | undefined) {
    const runner = createTestsRunner({
      definition: () => undefined,
      root: () => root(),
      ...(rowsCap !== undefined ? { rowsCap } : {})
    });
    const [entry] = runner.parse({ scenarios: [{ id: "t", source: SOURCE }] });
    const outcome = await runner.run([entry as TestsEntryModel]);
    return outcome.results.get("t");
  }

  it("refuses row 501 with no cap given", async () => {
    const result = await run(undefined);
    expect(result?.status).toBe("error");
    expect(result?.steps.at(-1)).toMatchObject({
      code: "action.refused",
      params: { action: "set", reason: "rows.max", path: "lines", max: DATA_GRID_ROWS_CAP }
    });
  });

  it("passes it under the host's raised cap, read when the scenario runs", async () => {
    let cap: number | undefined = 600;
    expect((await run(() => cap))?.status).toBe("passed");
    cap = undefined;
    expect((await run(() => cap))?.status).toBe("error");
  });
});
