// A calculation (`rules.value`) or a default (`rules.defaultValue`) that reads a data key no
// component owns is a structure problem on both sides: the browser's calculations read
// every key the answers hold, a host's extra among them, while the validation program reads only
// the keys the schema defines, so `code = concat(campaign)` over a host's `setValue("campaign")`
// sent `code` from the browser and was refused as an unanswered `code` on the server. The browser
// refuses to open such a form, the kernel refuses every submission to it, `check` lists it under
// `structure`, and the builder's Logic view names the rule. One function decides it,
// `kernelUnownedRuleReads`; scoped reads (`host.`, `row.`, `ancestor.`, `component`) and reads of
// the form's own answers or a section's entries are not affected.
import { describe, expect, it } from "vitest";

import { buildLogicModel } from "../../form-engine/builder/logic/logic-model.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { FORMULA_FUNCTION_NAMES } from "../../form-engine/core/expressions/function-table.js";
import type { DefinitionInspectResponse } from "../../form-engine/core/expressions/inspect.js";
import type { ComponentNode, FormDefinition } from "../../form-engine/core/schema/types.js";
import { compileFormDefinition } from "../../form-engine/runtime/browser/compile-form-definition.js";
import { UnownedReadError } from "../../form-engine/runtime/browser/runtime-errors.js";
import { kernelUnownedRuleReads, runInspect } from "../../form-engine/validation/wasm/portable-kernel.js";
import { WASM_ABI_VERSION } from "../../form-engine/validation/wasm/wasm-validation-host.js";
import {
  runRuntimeKernelParity,
  runtimeKernelCases
} from "../../form-engine/validation/parity/runtime-kernel-parity.js";
import { runtimeFor, server } from "../both-sides-harness.js";

const field = (id: string, rules?: Record<string, unknown>, configuration: Record<string, unknown> = {}) =>
  ({ id, type: "text", configuration: { label: id, ...configuration }, ...(rules ? { rules } : {}) }) as ComponentNode;

const formOf = (...content: unknown[]): FormDefinition =>
  ({
    id: "unowned",
    version: "1",
    schemaVersion: "1",
    root: { id: "root", type: "form", configuration: {}, children: { content } }
  }) as unknown as FormDefinition;

const section = (content: ComponentNode[]) => ({
  id: "items",
  type: "repeatingSection",
  configuration: { label: "Items" },
  collection: { itemFields: content.map((cell) => cell.id) },
  children: { content }
});

const grid = (content: ComponentNode[]) => ({
  id: "lines",
  type: "dataGrid",
  configuration: { label: "Lines" },
  children: { content }
});

/** The rules `kernelUnownedRuleReads` names over a definition as the runtime compiles it. */
function unowned(definition: FormDefinition): string[] {
  return kernelUnownedRuleReads(compileFormDefinition(definition).definition.root).map(
    (read) => `${read.componentId}:${read.key}:${read.path}`
  );
}

function check(definition: FormDefinition): Extract<DefinitionInspectResponse, { op: "check" }> {
  const answer = runInspect({ abi: WASM_ABI_VERSION, op: "check", definition }, formulaFunctionSignatures(), [
    ...FORMULA_FUNCTION_NAMES
  ]);
  if (!answer.ok || answer.op !== "check") {
    throw new Error(JSON.stringify(answer));
  }
  return answer;
}

/** The audit's form: a required `code` worked out from a key no component owns. */
const campaign = formOf(field("code", { value: "concat(campaign)" }, { required: true }));

describe("which reads of a calculation or a default no component owns", () => {
  it("names a key the form does not define, a default's as a calculation's, one finding per rule", () => {
    expect(unowned(campaign)).toEqual(["code:value:campaign"]);
    expect(unowned(formOf(field("code", { defaultValue: "campaign" })))).toEqual(["code:defaultValue:campaign"]);
    expect(
      unowned(formOf(field("a"), field("code", { value: "concat(a, campaign, source)", defaultValue: "a" })))
    ).toEqual(["code:value:campaign"]);
  });

  it("leaves the scoped reads alone: the host's context is a namespace no submitted key reaches", () => {
    expect(
      unowned(
        formOf(
          field("code", { value: "concat(host.campaign, component, host.user.name)" }),
          section([field("qty"), field("total", { value: "row.qty * 2" })])
        )
      )
    ).toEqual([]);
  });

  it("leaves reads of the form's own answers alone: by id, into a container, a section's entries and a column", () => {
    const definition = formOf(
      field("name"),
      {
        id: "addr",
        type: "container",
        configuration: {},
        children: { default: [field("city")] }
      },
      field("street", undefined, { dataKey: "st" }),
      section([field("qty"), field("price")]),
      grid([field("n")]),
      field("all", {
        value: 'concat(name, addr, city, street, st, addr.city, string(count(items)), string(sum(pluck(lines, "n"))))'
      }),
      field("first", { value: "items[0].qty" })
    );
    expect(unowned(definition)).toEqual([]);
  });

  it("names a row's cell read outside its row, a button's id and the form's own id: none owns a form key", () => {
    expect(unowned(formOf(section([field("qty")]), field("code", { value: "qty" })))).toEqual(["code:value:qty"]);
    expect(unowned(formOf(section([field("qty"), field("total", { value: "qty * 2" })])))).toEqual(["total:value:qty"]);
    expect(
      unowned(formOf({ id: "go", type: "button", configuration: { label: "Go" } }, field("code", { value: "go" })))
    ).toEqual(["code:value:go"]);
    expect(unowned(formOf(field("code", { value: "root" })))).toEqual(["code:value:root"]);
  });

  it("reads only the rules either side works out: not a rule on a node that holds no data, nor a condition", () => {
    expect(
      unowned(
        formOf(
          { id: "go", type: "button", configuration: { label: "Go" }, rules: { value: "campaign" } },
          field("code", { visibleWhen: "campaign = 1", requiredWhen: "campaign = 2" })
        )
      )
    ).toEqual([]);
  });
});

describe("a form whose calculation reads a key no component owns", () => {
  it("is refused when the browser's runtime is built, under every formula policy", () => {
    expect(() => runtimeFor(campaign)).toThrow(UnownedReadError);
    let thrown: unknown;
    try {
      runtimeFor(campaign);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as UnownedReadError).problems).toEqual([
      expect.objectContaining({ code: "rule.readsUnownedKey", where: "rules:code:value", path: "campaign" })
    ]);
    const warn = formOf(field("code", { value: "concat(campaign)" }, { required: true }));
    (warn.root.configuration as Record<string, unknown>).formulaErrors = "warn";
    expect(() => runtimeFor(warn)).toThrow(/rules:code:value reads "campaign"/);
  });

  it("is refused by the kernel for every submission, under strip, keep and warn, with nothing else judged", () => {
    const sent = { campaign: "SPRING", code: "SPRING" };
    for (const extras of [{}, { unknownFields: "keep" as const }, { formulaErrors: "warn" as const }]) {
      const judged = server(campaign, sent, extras);
      expect(judged.errors, JSON.stringify(extras)).toEqual(["code:rule.readsUnownedKey:"]);
      expect(judged.blocked).toBe(true);
    }
    expect(server(campaign, {}).errors).toEqual(["code:rule.readsUnownedKey:"]);
  });

  it("is a structure problem in `check`, at the rule, so a host refuses it at registration", () => {
    const answer = check(campaign);
    expect(answer.verdict).toBe("fail");
    expect(answer.structure).toEqual([
      expect.objectContaining({ code: "rule.readsUnownedKey", where: "rules:code:value" })
    ]);
    // The message names no text the author wrote.
    expect(answer.structure[0]?.message).not.toContain("campaign");
    const clean = check(formOf(field("code", { value: "concat(host.campaign)" }, { required: true })));
    expect(clean.structure).toEqual([]);
    expect(clean.verdict).toBe("ok");
  });

  it("is named by the builder's Logic view as an error, and not again as a read of a missing field", () => {
    const diagnostics = buildLogicModel(campaign.root).diagnostics;
    expect(diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.ruleIds])).toEqual([
      ["calculation-reads-unowned", "error", ["form:code:value"]]
    ]);
    expect(diagnostics[0]?.message).toContain("campaign");
    // A condition reading the same key is still only a warning: the form opens.
    const condition = buildLogicModel(formOf(field("code", { visibleWhen: "campaign = 1" })).root).diagnostics;
    expect(condition.map((diagnostic) => diagnostic.code)).toEqual(["reads-missing-field"]);
  });

  it("is one of the gate's cases: the browser refuses to open it and the program refuses it too", async () => {
    const [gateCase] = runtimeKernelCases.filter((one) => one.name === "a calculation reading a key no component owns");
    expect(gateCase).toBeDefined();
    expect((await runRuntimeKernelParity(gateCase ? [gateCase] : [])).mismatches).toEqual([]);
    const lenient = await runRuntimeKernelParity(gateCase ? [gateCase] : [], {
      judge: () => ({ errors: [], values: {} })
    });
    expect(lenient.mismatches.map((mismatch) => mismatch.reason)).toEqual([
      "the browser refuses to open the form and the program does not refuse it"
    ]);
  });
});
