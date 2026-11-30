import { describe, expect, it } from "vitest";

import { kernelCompileDefinition, kernelExpressionMaxDepth, kernelRegexNesting, kernelRegexNestingMax, kernelRegexRisky, kernelRegexTooDeep } from "../form-engine/core/expressions/compile.js";
import { kernelStructureCheck } from "../form-engine/core/expressions/definition-structure.js";
import { kernelFormulaClone, kernelFormulaMaxDepth, kernelParseFormula } from "../form-engine/core/expressions/formula.js";
import { formulaFunctionSignatures } from "../form-engine/core/expressions/function-table.js";
import type { Expression } from "../form-engine/core/expressions/expression.js";
import { isValidPattern } from "../form-engine/core/schema/pattern-validity.js";
import type { ComponentNode } from "../form-engine/core/schema/types.js";
import { kernelExprReadKeyed } from "../form-engine/rules/evaluator/evaluator.js";
import { compilePattern } from "../form-engine/validation/core/field-constraints.js";
import { InProcessWasmHostAdapter } from "../form-engine/validation/wasm/in-process-host.js";
import { kernelCompilePattern, kernelSortKeys, kernelStableStringify, runInspect } from "../form-engine/validation/wasm/portable-kernel.js";
import { JsonWasmAbi, WASM_ABI_VERSION } from "../form-engine/validation/wasm/wasm-validation-host.js";

/**
 * The server hosts run the sandbox program on a C stack fixed at 64 KiB, so every recursion the program makes over
 * what an author wrote is either a loop or bounded by a cap the definition check holds: a formula's nesting, a rule
 * tree's depth, a pattern's groups. One level past a cap is refused at the check, under every formula policy, and the
 * deepest definition the check accepts is judged by a run like any other. The same caps hold in the browser.
 */

const signatures = formulaFunctionSignatures();

function rootWith(rules: Record<string, unknown>, configuration: Record<string, unknown> = {}, rootConfiguration: Record<string, unknown> = {}): ComponentNode {
  return {
    id: "form",
    type: "form",
    configuration: rootConfiguration,
    children: { content: [{ id: "a", type: "text", configuration: {} }, { id: "deep", type: "text", configuration, rules }] }
  } as unknown as ComponentNode;
}

function check(root: ComponentNode, extra: Record<string, unknown> = {}): { verdict: string; structure: Array<{ code: string; where: string; limit?: number }>; problems: Array<{ code: string }> } {
  return runInspect({ abi: WASM_ABI_VERSION, op: "check", definition: { id: "f", version: "1", schemaVersion: "1", root, ...extra } }, signatures, [...signatures.map((s) => s.name)]) as never;
}

function run(root: ComponentNode, values: Record<string, unknown> = { a: "x" }): { errors: Array<{ code: string }> } {
  const instance = new InProcessWasmHostAdapter().instantiate([], new JsonWasmAbi());
  return JSON.parse(instance.run(JSON.stringify({ formId: "f", locale: "en", form: root, values })) as string);
}

const calls = (levels: number): string => "abs(".repeat(levels) + "1" + ")".repeat(levels) + " = 1";

/** A rule tree of exactly `levels` JSON levels, each a right operand of an `and`. */
function rightTree(levels: number): unknown {
  let tree: unknown = { kind: "binary", operator: "eq", left: { kind: "path", path: "a" }, right: { kind: "literal", value: "x" } };
  for (let level = 2; level < levels; level += 1) {
    tree = { kind: "logical", operator: "and", left: { kind: "literal", value: true }, right: tree };
  }
  return tree;
}

const groups = (levels: number): string => "(".repeat(levels) + "a" + ")".repeat(levels);

describe("the caps", () => {
  it("are 10 levels of a formula, 40 JSON levels of a rule tree and 16 levels of a pattern's groups", () => {
    expect(kernelFormulaMaxDepth()).toBe(10);
    expect(kernelExpressionMaxDepth()).toBe(40);
    expect(kernelRegexNestingMax()).toBe(16);
  });
});

describe("a formula nested past the parser's cap", () => {
  it("is read at the cap and refused one level past it as formula.tooDeep, at the rule, with the cap", () => {
    expect(check(rootWith({ visibleWhen: calls(10) })).verdict).toBe("ok");
    const refused = check(rootWith({ visibleWhen: calls(11) }));
    expect(refused.verdict).toBe("fail");
    expect(refused.structure).toEqual([{ code: "formula.tooDeep", where: "rules:deep:visibleWhen", limit: 10, message: "A formula or rule may nest at most 10 levels deep." }]);
    expect(refused.problems.map((problem) => problem.code)).toEqual(["tooDeep"]);
  });

  it("is refused under the warn policy too, where the formula problem alone would only warn", () => {
    const refused = check(rootWith({ visibleWhen: calls(11) }, {}, { formulaErrors: "warn" }));
    expect(refused.verdict).toBe("fail");
    expect(refused.structure.map((problem) => problem.code)).toEqual(["formula.tooDeep"]);
  });

  it("is refused in a journey route and a PDF layout condition, where the problem says", () => {
    const journey = { journeys: [{ id: "j", pages: [{ id: "p", components: ["a"], routes: [{ when: calls(11), to: "$end" }] }] }] };
    const pdf = { layouts: [{ id: "l", kind: "generated", when: calls(11), root: { id: "r", type: "pdf-document", configuration: {}, children: { body: [] } } }] };
    const found = check(rootWith({}), { journey, pdf });
    expect(found.verdict).toBe("fail");
    expect(found.structure.map((problem) => problem.code)).toEqual(["formula.tooDeep", "formula.tooDeep"]);
    expect(found.structure.every((problem) => problem.limit === 10)).toBe(true);
  });

  it("gives a verdict at the cap, in a run of the deepest formula the check accepts", () => {
    expect(run(rootWith({ visibleWhen: calls(10), requiredWhen: calls(10) })).errors.map((error) => error.code)).toEqual(["required"]);
  });

  it("is parsed by the structure pass once: the check's problems are the compile's", () => {
    const root = rootWith({ visibleWhen: calls(11), requiredWhen: "a +" });
    const compiled = kernelCompileDefinition(root, undefined, undefined, kernelParseFormula, signatures);
    expect(check(root).problems.map((problem) => problem.code)).toEqual(compiled.problems.map((problem) => problem.code));
  });
});

describe("a rule tree nested past the tree cap", () => {
  it("is read at 40 JSON levels, gives a verdict, and is refused at 41 as formula.tooDeep", () => {
    expect(check(rootWith({ visibleWhen: rightTree(40) })).verdict).toBe("ok");
    expect(run(rootWith({ visibleWhen: rightTree(40) }), { a: "x" }).errors).toEqual([]);
    const refused = check(rootWith({ visibleWhen: rightTree(41) }));
    expect(refused.structure).toEqual([{ code: "formula.tooDeep", where: "rules:deep:visibleWhen", limit: 40, message: "A formula or rule may nest at most 40 levels deep." }]);
  });
});

describe("a pattern whose groups nest past the cap", () => {
  it("is read at 16 levels and refused at 17 as component.pattern.tooDeep, before anything compiles it", () => {
    expect(check(rootWith({}, { pattern: groups(16) })).structure).toEqual([]);
    expect(check(rootWith({}, { pattern: groups(17) })).structure).toEqual([
      { code: "component.pattern.tooDeep", where: "root > content > deep", limit: 16, message: "A pattern's groups may nest at most 16 levels deep." }
    ]);
  });

  it("is never compiled by the kernel, the browser's stage, the inspector or a matches call, and counts as risky", () => {
    for (const levels of [17, 400]) {
      const source = groups(levels);
      expect(kernelRegexTooDeep(source)).toBe(true);
      expect(kernelCompilePattern(source)).toBeNull();
      expect(compilePattern(source)).toBeUndefined();
      expect(isValidPattern(source)).toBe(false);
      expect(kernelRegexRisky(source)).toBe(true);
    }
    expect(kernelCompilePattern(groups(16))).not.toBeNull();
    expect(compilePattern(groups(16))?.test("a")).toBe(true);
    // A run built pattern under the allow policy is no pattern past the cap: `matches` gives no answer.
    const instance = new InProcessWasmHostAdapter().instantiate([], new JsonWasmAbi());
    const root = rootWith({ value: 'if matches(a, "' + groups(17) + '") then "y" else "n"' });
    const outcome = JSON.parse(instance.run(JSON.stringify({ formId: "f", locale: "en", form: root, values: { a: "a" }, riskyPatterns: "allow" })) as string) as { values?: Record<string, unknown> };
    expect(outcome.values?.["deep"]).not.toBe("y");
  });

  it("is counted over the text: escapes, classes and stray closers do not count", () => {
    expect(kernelRegexNesting("")).toBe(0);
    expect(kernelRegexNesting("(a(b)(c(d)))")).toBe(3);
    expect(kernelRegexNesting("\\(\\(\\(a")).toBe(0);
    expect(kernelRegexNesting("[(((]a")).toBe(0);
    expect(kernelRegexNesting("[\\]((]((a))")).toBe(2);
    expect(kernelRegexNesting("))((a")).toBe(2);
    expect(kernelRegexNesting("(?:(?=(?<n>a)))")).toBe(3);
  });
});

describe("the walks that are loops", () => {
  it("copies a between operand thousands of terms long as a JSON round trip would", () => {
    const chain = kernelParseFormula(Array.from({ length: 20000 }, () => "a").join(" + "), signatures);
    expect(chain.ok).toBe(true);
    const tree = (chain.ok ? chain.expression : undefined) as Expression;
    const copy = kernelFormulaClone(tree);
    expect(copy === tree).toBe(false);
    let left: unknown = copy;
    let length = 0;
    while (left !== null && typeof left === "object" && (left as { kind: string }).kind === "arithmetic") {
      left = (left as { left: unknown }).left;
      length += 1;
    }
    expect(length).toBe(19999);
    const odd = { kind: "literal", value: [1, undefined, Number.NaN, { x: undefined, y: 2, __proto__key: 1 }] } as unknown as Expression;
    expect(kernelFormulaClone(odd)).toEqual(JSON.parse(JSON.stringify(odd)));
    const proto = JSON.parse('{"kind":"literal","value":{"__proto__":{"polluted":true}}}') as Expression;
    const copied = kernelFormulaClone(proto) as unknown as { value: Record<string, unknown> };
    expect(Object.keys(copied.value)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("parses and compiles a between and an in list over a 5,000-term chain", () => {
    const left = Array.from({ length: 5000 }, () => "a").join(" + ");
    for (const text of [left + " between 1 and 2", left + " in (1, 2, 3)", left + " in [1..2]"]) {
      const compiled = kernelCompileDefinition(rootWith({ visibleWhen: text }), undefined, undefined, kernelParseFormula, signatures);
      expect(compiled.problems).toEqual([]);
    }
  });

  it("reads a keyed path through records nested level after level, in a loop", () => {
    let record: Record<string, unknown> = { leaf: 7 };
    for (let level = 0; level < 500; level += 1) {
      record = { "k.x": record };
    }
    const path = Array.from({ length: 500 }, () => "k.x").join(".") + ".leaf";
    expect(kernelExprReadKeyed(record, path)).toBe(7);
    expect(kernelExprReadKeyed({ "a.b": { c: 1 } }, "a.b.c")).toBe(1);
    expect(kernelExprReadKeyed({ a: { b: 1 } }, "a.c")).toBeUndefined();
    expect(kernelExprReadKeyed({ "a.b": 1 }, "a.b")).toBe(1);
  });

  it("writes a value nested past the recursive writer's levels byte for byte as the sorted JSON", () => {
    for (const levels of [15, 16, 17, 40, 3000]) {
      let value: unknown = { z: 1, a: [2, { y: null, b: "t" }] };
      for (let level = 0; level < levels; level += 1) {
        value = { n: value, m: [level] };
      }
      const expected = levels > 1000 ? undefined : JSON.stringify(kernelSortKeys(value));
      const written = kernelStableStringify(value);
      if (expected !== undefined) {
        expect(written).toBe(expected);
      }
      expect(written.startsWith('{"m":[' + String(levels - 1) + '],"n":{')).toBe(true);
    }
  });
});
