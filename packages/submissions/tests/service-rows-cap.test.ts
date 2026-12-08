import { describe, expect, it } from "vitest";
import type { CanonicalSubmission, FormDefinition } from "@argusvane/datum-engine";

import {
  InMemorySubmissionStore,
  RowsCapError,
  createKernelValidator,
  createSubmissionService,
  type SubmissionValidator
} from "../src/index.js";
import { createQuickJsValidator } from "../src/node.js";

/**
 * The host's row cap (`createSubmissionService({ rowsCap })`): one number for every form, handed
 * to the sandbox with each run. A data grid and a repeating section holding more rows are refused
 * alike (`rows.max`); without it the sandbox holds both to 500; a cap that is not a positive safe
 * integer is the host's mistake and refused when the service is created.
 */

const FORM: FormDefinition = {
  id: "rows-form",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "people",
          type: "repeatingSection",
          configuration: {},
          collection: { collectionPath: "people", itemFields: ["name"] },
          children: { content: [{ id: "name", type: "text", configuration: {} }] }
        },
        {
          id: "lines",
          type: "dataGrid",
          configuration: { initialRows: 0 },
          collection: { collectionPath: "lines" },
          children: { content: [{ id: "sku", type: "text", configuration: {} }] }
        },
        {
          id: "pair",
          type: "dataGrid",
          configuration: { initialRows: 0, maxRows: 2 },
          collection: { collectionPath: "pair" },
          children: { content: [{ id: "code", type: "text", configuration: {} }] }
        }
      ]
    }
  }
} as unknown as FormDefinition;

function envelope(values: Record<string, unknown>): CanonicalSubmission {
  return {
    versionContext: {
      form: { id: FORM.id, version: FORM.version },
      client: { runtimeVersion: "1.0.0", rendererVersion: "1.0.0", schemaVersion: "1" }
    },
    submission: { locale: "en", values }
  };
}

const rows = (count: number, key: string): Array<Record<string, unknown>> =>
  Array.from({ length: count }, (_unused, index) => ({ [key]: `r${index}` }));

async function make(rowsCap?: number, validator: SubmissionValidator = createKernelValidator()) {
  const contexts: Array<Record<string, unknown>> = [];
  const spied: SubmissionValidator = {
    ...validator,
    async validate(context) {
      contexts.push(context as unknown as Record<string, unknown>);
      return validator.validate(context);
    }
  };
  const service = createSubmissionService({
    store: new InMemorySubmissionStore(),
    validator: spied,
    ...(rowsCap !== undefined ? { rowsCap } : {})
  });
  await service.register(FORM);
  return { service, contexts };
}

const reported = (
  errors: ReadonlyArray<{ code: string; componentId?: string | undefined; parameters?: unknown }>
): unknown[] => errors.map((error) => [error.componentId, error.code, error.parameters]);

describe("SubmissionService: the host's row cap", () => {
  it("hands the cap to every run, and nothing when the host names none", async () => {
    const capped = await make(3);
    await capped.service.validate({ document: envelope({}) });
    expect(capped.contexts.at(-1)?.["rowsCap"]).toBe(3);
    const open = await make();
    await open.service.validate({ document: envelope({}) });
    expect("rowsCap" in (open.contexts.at(-1) ?? {})).toBe(false);
  });

  it("refuses a section and a grid over the cap alike, on a check and on a delivery", async () => {
    const { service } = await make(3);
    const over = envelope({ people: rows(4, "name"), lines: rows(4, "sku") });
    const verdict = await service.validate({ document: over });
    expect(verdict.accepted).toBe(false);
    expect(reported(verdict.errors)).toEqual([
      ["people", "rows.max", { max: 3, count: 4 }],
      ["lines", "rows.max", { max: 3, count: 4 }]
    ]);
    const received = await service.receive({ submissionKey: crypto.randomUUID(), document: over });
    expect(received.record.status).toBe("rejected");
    expect(received.errors.map((error) => error.code)).toEqual(["rows.max", "rows.max"]);

    const at = envelope({ people: rows(3, "name"), lines: rows(3, "sku") });
    expect((await service.validate({ document: at })).accepted).toBe(true);
    expect((await service.receive({ submissionKey: crypto.randomUUID(), document: at })).record.status).toBe(
      "accepted"
    );
  });

  it("leaves a grid's own maxRows in force below the cap", async () => {
    const { service } = await make(3);
    const verdict = await service.validate({ document: envelope({ pair: rows(3, "code") }) });
    expect(reported(verdict.errors)).toEqual([["pair", "rows.max", { max: 2, count: 3 }]]);
  });

  it("holds a section and a grid to 500 when the host names no cap", async () => {
    const { service } = await make();
    const verdict = await service.validate({
      document: envelope({ people: rows(501, "name"), lines: rows(501, "sku") })
    });
    expect(reported(verdict.errors)).toEqual([
      ["people", "rows.max", { max: 500, count: 501 }],
      ["lines", "rows.max", { max: 500, count: 501 }]
    ]);
    expect(
      (await service.validate({ document: envelope({ people: rows(500, "name"), lines: rows(500, "sku") }) })).accepted
    ).toBe(true);
  });

  it("takes a cap above 500 for a section and for a grid with no maxRows", async () => {
    const { service } = await make(600);
    expect(
      (await service.validate({ document: envelope({ people: rows(600, "name"), lines: rows(600, "sku") }) })).accepted
    ).toBe(true);
    const verdict = await service.validate({ document: envelope({ people: rows(601, "name") }) });
    expect(reported(verdict.errors)).toEqual([["people", "rows.max", { max: 600, count: 601 }]]);
  });

  it("refuses a cap that is not a positive safe integer when the service is created", () => {
    for (const bad of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "3", null, {}]) {
      const create = (): unknown =>
        createSubmissionService({
          store: new InMemorySubmissionStore(),
          validator: createKernelValidator(),
          rowsCap: bad as never
        });
      expect(create).toThrow(RowsCapError);
      expect(create).toThrow(RangeError);
      expect(create).toThrow("rowsCap must be a positive safe integer");
    }
  });

  it("is held by the sandbox program as by the in-process kernel", async () => {
    const quickjs = await createQuickJsValidator({ worker: false });
    try {
      const verdicts: unknown[][] = [];
      for (const validator of [quickjs, createKernelValidator()]) {
        const { service } = await make(3, validator);
        const over = await service.validate({
          document: envelope({ people: rows(4, "name"), lines: rows(4, "sku") })
        });
        const at = await service.validate({ document: envelope({ people: rows(3, "name"), lines: rows(3, "sku") }) });
        verdicts.push([reported(over.errors), at.accepted]);
      }
      expect(verdicts[0]).toEqual([
        [
          ["people", "rows.max", { max: 3, count: 4 }],
          ["lines", "rows.max", { max: 3, count: 4 }]
        ],
        true
      ]);
      expect(verdicts[1]).toEqual(verdicts[0]);
    } finally {
      await quickjs.dispose();
    }
  }, 60_000);
});
