import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createFieldConstraintsStage,
  FormRuntime,
  InProcessWasmHostAdapter,
  JsonWasmAbi,
  kernelFoldSubmission,
  stringifyComponentPath,
  SubmissionModeRegistry,
  ValidationPipeline,
  WasmValidationHost,
  type ComponentNode,
  type FormDefinition,
  type WasmValidatorInstance
} from "@argusvane/datum-engine";

import { QuickJsWasmHostAdapter } from "../src/index.js";

/**
 * Rules on a cell of a data grid or a repeating section read per entry: `row.` binds the entry
 * the cell sits in. The browser's runtime and the real QuickJS program (byte for byte with the
 * in-process kernel) show, require and leave out the same cells row by row.
 */

const definitionOf = (kind: "dataGrid" | "repeatingSection"): FormDefinition => ({
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "items",
          type: kind,
          configuration: { label: "Lines" },
          collection: { collectionPath: "items" },
          children: {
            content: [
              { id: "a", type: "checkbox", configuration: { label: "Flag" } },
              {
                id: "b",
                type: "text",
                configuration: { label: "Shown when flagged", required: true },
                rules: { visibleWhen: "row.a" }
              },
              {
                id: "c",
                type: "text",
                configuration: { label: "Required when flagged" },
                rules: { requiredWhen: "row.a" }
              },
              {
                id: "d",
                type: "text",
                configuration: { label: "Locked when flagged" },
                rules: { readonlyWhen: "row.a", enabledWhen: "not(row.a)" }
              }
            ]
          }
        } as unknown as ComponentNode
      ]
    }
  }
});

/** Lines whose cells carry a per-row Validate rule: row-dependent, on a cell hidden by row, by place, server-scoped. */
const checkedDefinitionOf = (kind: "dataGrid" | "repeatingSection"): FormDefinition => ({
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "items",
          type: kind,
          configuration: { label: "Lines" },
          collection: { collectionPath: "items" },
          children: {
            content: [
              {
                id: "qty",
                type: "number",
                configuration: { label: "Quantity" },
                rules: { validWhen: "row.qty <= row.max" }
              },
              { id: "max", type: "number", configuration: { label: "Maximum" } },
              { id: "show", type: "checkbox", configuration: { label: "Has a note" } },
              {
                id: "note",
                type: "text",
                configuration: { label: "Note" },
                rules: { visibleWhen: "row.show", validWhen: 'component != "bad"' }
              },
              {
                id: "tag",
                type: "text",
                configuration: { label: "Tag" },
                rules: { validWhen: 'rowIndex() < rowCount() or component = "last"' }
              },
              {
                id: "code",
                type: "text",
                configuration: { label: "Code" },
                rules: { validWhen: { formula: 'row.code = "ok"', run: "server" } }
              }
            ]
          }
        } as unknown as ComponentNode
      ]
    }
  }
});

describe("per-row rules: the browser and the QuickJS program judge each row alike", () => {
  const abi = new JsonWasmAbi();
  let inProcess: WasmValidatorInstance;
  let quickJs: WasmValidatorInstance;

  beforeAll(async () => {
    inProcess = new InProcessWasmHostAdapter().instantiate([], abi);
    quickJs = await new QuickJsWasmHostAdapter().instantiate([], abi);
  });

  afterAll(() => {
    quickJs.dispose?.();
  });

  const judge = async (definition: FormDefinition, values: Record<string, unknown>) => {
    const payload = abi.serializeContext(
      { formId: "f", locale: "en", form: definition.root, values },
      WasmValidationHost.STRICT_POLICY
    );
    const text = await quickJs.run(payload);
    expect(text, JSON.stringify(values)).toBe(await inProcess.run(payload));
    const outcome = abi.deserializeOutcome(text);
    return {
      errors: outcome.errors.map((error) => `${error.componentId}:${error.code}:${error.path ?? ""}`).sort(),
      values: outcome.values
    };
  };

  const browserOf = (definition: FormDefinition): FormRuntime => {
    const modes = new SubmissionModeRegistry();
    modes.register({ id: "submit", validate: true, sign: false, serverValidation: false });
    return new FormRuntime(definition, {
      submissionModes: modes,
      validationPipeline: new ValidationPipeline([createFieldConstraintsStage(definition.root)])
    });
  };

  for (const kind of ["dataGrid", "repeatingSection"] as const) {
    it(`shows, requires and leaves out a cell row by row (${kind})`, async () => {
      const definition = definitionOf(kind);
      const runtime = browserOf(definition);
      runtime.setValues({
        "items[0].a": false,
        "items[0].b": "HIDDEN",
        "items[0].d": "free",
        "items[1].a": true,
        "items[1].d": "locked"
      });

      // Shown and required where the rule holds for the row, and not elsewhere.
      expect(runtime.rowState("items[0]", "b")?.visible).toBe(false);
      expect(runtime.rowState("items[1]", "b")?.visible).toBe(true);
      expect(runtime.rowRequired("items[0]", "c")).toBe(false);
      expect(runtime.rowRequired("items[1]", "c")).toBe(true);

      await runtime.validate();
      const browserErrors = runtime
        .errors()
        .map((error) => `${error.componentId}:${error.code}:${error.path ? stringifyComponentPath(error.path) : ""}`)
        .sort();
      expect(browserErrors).toEqual(["b:required:items[1].b", "c:required:items[1].c"]);

      const sent = runtime.submittableValues();
      expect(sent).not.toHaveProperty("items[0].b");
      const judged = await judge(definition, sent);
      expect(judged.errors).toEqual(browserErrors);

      // A forged answer in the row where the cell is hidden is withheld by the server too.
      const forged = await judge(definition, { ...sent, "items[0].b": "FORGED" });
      expect(forged.errors).toEqual(browserErrors);

      // Answered where asked: both sides accept, and the hidden row's answer stays out.
      runtime.setValues({ "items[1].b": "B", "items[1].c": "C" });
      await runtime.validate();
      expect(runtime.errors()).toEqual([]);
      const accepted = await judge(definition, runtime.submittableValues());
      expect(accepted.errors).toEqual([]);
      expect(accepted.values).not.toHaveProperty("items[0].b");
      expect(accepted.values?.["items[1].b"]).toBe("B");
    });

    it(`reads readonlyWhen and enabledWhen per row as the kernel's fold does (${kind})`, () => {
      const definition = definitionOf(kind);
      const runtime = browserOf(definition);
      const values = { "items[0].a": true, "items[0].d": "x", "items[1].a": false, "items[1].d": "y" };
      runtime.setValues(values);
      // The kernel's fold over the compiled tree the runtime holds (formulas as trees).
      const fold = kernelFoldSubmission(runtime.formRoot(), values, undefined);
      for (const entry of ["items[0]", "items[1]"]) {
        const browser = runtime.rowState(entry, "d");
        const server = fold.rows?.[entry]?.d;
        expect(browser, entry).toBeDefined();
        expect({ readonly: server?.readonly, disabled: server?.disabled }, entry).toEqual({
          readonly: browser?.readonly,
          disabled: browser?.disabled
        });
      }
      expect(runtime.rowState("items[0]", "d")).toMatchObject({ readonly: true, disabled: true });
      expect(runtime.rowState("items[1]", "d")).toMatchObject({ readonly: false, disabled: false });
    });

    it(`checks a cell's validWhen row by row, as the QuickJS program does (${kind})`, async () => {
      const definition = checkedDefinitionOf(kind);
      const runtime = browserOf(definition);
      runtime.setValues({
        "items[0].qty": 5,
        "items[0].max": 3,
        "items[0].show": false,
        "items[0].note": "bad",
        "items[0].tag": "x",
        "items[0].code": "ok",
        "items[1].qty": 2,
        "items[1].max": 3,
        "items[1].show": true,
        "items[1].note": "bad",
        "items[1].tag": "y",
        "items[1].code": "no",
        "items[2].qty": 1,
        "items[2].max": 1,
        "items[2].show": true,
        "items[2].note": "fine",
        "items[2].tag": "z",
        "items[2].code": "ok"
      });
      await runtime.validate();
      const browserErrors = runtime
        .errors()
        .map((error) => `${error.componentId}:${error.code}:${error.path ? stringifyComponentPath(error.path) : ""}`)
        .sort();
      // The hidden row's note is never judged; the server-scoped check is the server's alone.
      expect(browserErrors).toEqual(["note:rule:items[1].note", "qty:rule:items[0].qty", "tag:rule:items[2].tag"]);
      const sent = runtime.submittableValues();
      const judged = await judge(definition, sent);
      expect(judged.errors).toEqual([...browserErrors, "code:rule:items[1].code"].sort());

      // A forged answer where the note is hidden is withheld, not judged.
      const forged = await judge(definition, { ...sent, "items[0].note": "bad" });
      expect(forged.errors).toEqual(judged.errors);

      // Every row fixed: both sides accept.
      runtime.setValues({ "items[0].qty": 3, "items[1].note": "good", "items[2].tag": "last", "items[1].code": "ok" });
      await runtime.validate();
      expect(runtime.errors()).toEqual([]);
      expect((await judge(definition, runtime.submittableValues())).errors).toEqual([]);
    });
  }
});
