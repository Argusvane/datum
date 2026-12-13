import { describe, expect, it } from "vitest";

import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { SubmissionModeRegistry } from "../../form-engine/core/submission/submission-modes.js";
import { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { createFieldConstraintsStage } from "../../form-engine/validation/core/field-constraints.js";
import { ValidationPipeline } from "../../form-engine/validation/core/validation-pipeline.js";
import { createInProcessWasmValidationHost } from "../../form-engine/validation/wasm/in-process-host.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/**
 * A select, radio or checkbox group whose options a host draws from a source it names at a
 * property path of its own (`lookup.source`), so the definition has no options and no
 * `data.sourceId`, is judged alike on both sides:
 *
 * - with no options given, any answer of its shape is taken (a string, for checkboxes a record of
 *   booleans), and a shape no such choice takes is refused (`option.notAllowed`);
 * - with the options given, the answer is held to them: the browser hands its in-page sandbox the
 *   options it drew (`choiceOptions`), a server hands its own.
 *
 * The browser here is the runtime with its field checks and the in-page sandbox; the server is the
 * validation kernel given the same values and, where the browser drew them, the same options.
 */

const ITEMS = {
  provinces: [
    { value: "ON", label: "Ontario" },
    { value: "QC", label: "Quebec" }
  ],
  pets: [
    { value: "cat", label: "Cat" },
    { value: "dog", label: "Dog" }
  ]
};

const root = (): ComponentNode => ({
  id: "form",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "province", type: "select", configuration: { lookup: { source: "provinces" } } },
      { id: "region", type: "radio", configuration: { options: [] } },
      { id: "pets", type: "checkboxes", configuration: { lookup: { source: "pets" } } }
    ]
  }
});

const definition = (): FormDefinition => ({ id: "drawn", version: "1", schemaVersion: "1", root: root() });

const codesOf = (errors: ReadonlyArray<{ code: string; componentId?: string }>): string[] =>
  errors
    .filter((error) => error.code.startsWith("option."))
    .map((error) => `${error.componentId ?? "-"}:${error.code}`)
    .sort();

async function browser(values: Record<string, unknown>, drawn: boolean): Promise<string[]> {
  const modes = new SubmissionModeRegistry();
  modes.register({ id: "normal", validate: true, sign: false, serverValidation: false });
  const runtime = new FormRuntime(definition(), {
    submissionModes: modes,
    validationPipeline: new ValidationPipeline([createFieldConstraintsStage(root())]),
    wasmValidationHost: createInProcessWasmValidationHost([]),
    dataSources: {
      load: async (sourceId: string) => ({ items: (ITEMS as Record<string, typeof ITEMS.pets>)[sourceId] ?? [] })
    },
    dataSourceTimeoutMs: 200
  });
  if (drawn) {
    for (const componentId of ["province", "pets"]) {
      await runtime.resolveDataSource({ componentId, sourcePropertyPath: "lookup.source" });
    }
  }
  for (const [key, value] of Object.entries(values)) {
    runtime.setValue(key, value);
  }
  const result = await runtime.submit("normal", {
    form: { id: "drawn", version: "1" },
    client: { runtimeVersion: "0", rendererVersion: "0", schemaVersion: "1" }
  });
  return codesOf(result.errors);
}

function server(values: Record<string, unknown>, drawn: boolean): string[] {
  return codesOf(
    runKernel(
      {
        formId: "drawn",
        form: root(),
        values,
        ...(drawn ? { choiceOptions: { province: ITEMS.provinces, pets: ITEMS.pets } } : {})
      },
      []
    ).errors
  );
}

const CASES: Array<[string, Record<string, unknown>, boolean, string[]]> = [
  [
    "any text and any ticked box without the options",
    { province: "BC", region: "north", pets: { emu: true } },
    false,
    []
  ],
  ["the drawn options", { province: "QC", region: "north", pets: { cat: true, dog: false } }, true, []],
  [
    "a value outside the drawn options",
    { province: "BC", region: "north", pets: { emu: true } },
    true,
    ["pets:option.notAllowed", "province:option.notAllowed"]
  ],
  ["a number for a select, without the options", { province: 5 }, false, ["province:option.notAllowed"]],
  ["a number for a select, with the options", { province: 5 }, true, ["province:option.notAllowed"]],
  ["a text for a checkbox group", { pets: "cat" }, false, ["pets:option.notAllowed"]],
  ["no answer at all", {}, true, []]
];

describe("a choice with no options in the definition, on both sides", () => {
  it.each(CASES)("%s", async (_name, values, drawn, expected) => {
    expect(server(values, drawn)).toEqual(expected);
    expect(await browser(values, drawn)).toEqual(expected);
  });
});
