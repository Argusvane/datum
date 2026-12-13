// The readings a browser and a server share, each written once:
// - what makes a key an entry's answer (`kernelEntryKeyParts`), which every reader of entry keys
//   goes through, so none can take a key another refuses;
// - a component's state at an answer's key (`kernelFoldStateAt`, `kernelFoldJudgedAt`);
// - what a calculation reads and whether that names a withheld key
//   (`kernelRecordCalculationReads`, `kernelCalculationReadsKey`);
// - the loop that settles the calculations with the fold (`kernelSettleWithheld`,
//   `kernelPutBackWithheld`);
// - a host context read once, with what was left out by kind (`readHostContext`).
import { describe, expect, it } from "vitest";

import type { EffectiveNodeState } from "../../form-engine/core/state/effective-state.js";
import { plainHostContext, readHostContext } from "../../form-engine/core/state/host-context.js";
import {
  kernelEntryKeyParts,
  kernelFoldJudgedAt,
  kernelFoldRowEntries,
  kernelFoldRowFieldOf,
  kernelFoldRowShape,
  kernelFoldStateAt,
  kernelPutBackWithheld,
  kernelSectionEntries,
  kernelSettleWithheld
} from "../../form-engine/core/state/submittable-fold.js";
import type { Expression } from "../../form-engine/core/expressions/expression.js";
import { kernelParseFormula } from "../../form-engine/core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { collectionEntryCount } from "../../form-engine/render/core/component-model.js";
import { extractDependencies } from "../../form-engine/core/rules/dependencies/dependency-extractor.js";
import { kernelExprReadPaths } from "../../form-engine/core/rules/evaluator/evaluator.js";
import {
  kernelCalculationReadsKey,
  kernelKeyShape,
  kernelRecordCalculationReads,
  kernelRowIndexes,
  kernelRowKeyParts
} from "../../form-engine/validation/wasm/portable-kernel.js";
import { kernelOptionKeyShape } from "../../form-engine/validation/wasm/portable-options.js";

const NOT_ENTRY_KEYS = [
  "items",
  "items[0]",
  "items[0].",
  "items[00].qty",
  "items[01].qty",
  "items[-1].qty",
  "items[1e2].qty",
  "items[ 1].qty",
  "items[].qty",
  "items[x].qty",
  "items[0]qty",
  "[0].qty",
  "items.qty"
];

describe("an entry's answer key", () => {
  it("is collection[n].rest, n digits with no leading zero", () => {
    expect(kernelEntryKeyParts("items[12].address.city")).toEqual({
      collection: "items",
      digits: "12",
      index: 12,
      rest: "address.city",
      entry: "items[12]"
    });
    expect(kernelEntryKeyParts("order.items[0].qty")?.collection).toBe("order.items");
    for (const key of NOT_ENTRY_KEYS) {
      expect(kernelEntryKeyParts(key), key).toBeUndefined();
    }
  });

  it("is read the same way by every reader of entry keys", () => {
    const collections = { items: true as const };
    const values: Record<string, unknown> = { "items[2].qty": 1 };
    for (const key of NOT_ENTRY_KEYS) {
      values[key] = 1;
    }
    expect(kernelRowIndexes(values, collections)).toEqual({ items: [2] });
    expect(kernelFoldRowEntries(values, collections).indexes).toEqual({ items: [2] });
    expect(kernelSectionEntries(values, { items: "section" })["section"]).toEqual([{ qty: 1 }]);
    expect(collectionEntryCount(values, "items")).toBe(3);
    for (const key of NOT_ENTRY_KEYS) {
      expect(kernelRowKeyParts(key, collections), key).toBeUndefined();
      expect(kernelFoldRowShape(key), key).toBeUndefined();
      expect(kernelFoldRowFieldOf({ "items[].qty": "qty" }, key), key).toBeUndefined();
    }
    expect(kernelFoldRowShape("items[2].qty")).toBe("items[].qty");
    expect(kernelFoldRowFieldOf({ "items[].qty": "qty" }, "items[2].qty")).toBe("qty");
  });

  it("has one shape for the allowlist and the option check", () => {
    for (const key of ["a", "items[3].qty", "items[01].qty", "items[1234567890].qty", "a[0][1].b", "a]"]) {
      expect(kernelKeyShape(key)).toBe(kernelOptionKeyShape(key));
    }
    expect(kernelKeyShape("items[3].qty")).toBe("items[].qty");
    expect(kernelKeyShape("items[1234567890].qty")).toBeUndefined();
  });
});

describe("a component's state at an answer's key", () => {
  const state = (over: Partial<EffectiveNodeState>): EffectiveNodeState =>
    ({ visible: true, runValidation: true, submitValue: true, clearValue: false, ...over }) as EffectiveNodeState;
  const hidden = state({ visible: false, runValidation: false, submitValue: false });
  const kept = state({ visible: false, runValidation: false, submitValue: true });
  const effective = { qty: state({}), note: hidden };
  const rows = { "items[1]": { qty: hidden, note: kept } };

  it("is its state in the key's entry when the fold read it there, else its form-level one", () => {
    expect(kernelFoldStateAt(effective, rows, "items[1].qty", "qty")).toBe(hidden);
    expect(kernelFoldStateAt(effective, rows, "items[0].qty", "qty")).toBe(effective.qty);
    expect(kernelFoldStateAt(effective, undefined, "items[1].qty", "qty")).toBe(effective.qty);
    expect(kernelFoldStateAt(effective, rows, "qty", "qty")).toBe(effective.qty);
    expect(kernelFoldStateAt(effective, rows, "items[1].other", "other")).toBeUndefined();
  });

  it("is judged when validated, or hidden and still stored; a component with no state is judged", () => {
    expect(kernelFoldJudgedAt(effective, rows, "items[0].qty", "qty")).toBe(true);
    expect(kernelFoldJudgedAt(effective, rows, "items[1].qty", "qty")).toBe(false);
    expect(kernelFoldJudgedAt(effective, rows, "items[1].note", "note")).toBe(true);
    expect(kernelFoldJudgedAt(effective, rows, "items[0].note", "note")).toBe(false);
    expect(kernelFoldJudgedAt(effective, rows, "other", "other")).toBe(true);
  });
});

describe("what a calculation reads", () => {
  const expressionOf = (formula: string): Expression => {
    const parsed = kernelParseFormula(formula, formulaFunctionSignatures());
    if (!parsed.ok || parsed.expression === undefined) {
      throw new Error(formula);
    }
    return parsed.expression;
  };

  it("is one walk: the dependency graph's reads are the kernel's", () => {
    const expression = expressionOf('if a > 1 then sum(pluck(items, "x")) + row.qty else host.rate * a');
    expect(kernelExprReadPaths(expression)).toEqual(["a", "items", "row.qty", "host.rate", "a"]);
    expect([...extractDependencies(expression)]).toEqual(["a", "items", "row.qty", "host.rate"]);
  });

  it("names a withheld key by path, owner, section or row shape", () => {
    const reads = Object.create(null) as Record<string, true>;
    kernelRecordCalculationReads(reads, expressionOf("row.qty * rate + address.city"), "items");
    expect(Object.keys(reads).sort()).toEqual(["address", "address.city", "items[]", "items[].qty", "rate", "row.qty"]);
    expect(kernelCalculationReadsKey(reads, "rate", undefined, undefined)).toBe(true);
    expect(kernelCalculationReadsKey(reads, "the.rate", ["rate"], undefined)).toBe(true);
    expect(kernelCalculationReadsKey(reads, "items[3].qty", undefined, "items")).toBe(true);
    // Which rows are entries turns on every answer in them, so every cell of its section is read.
    expect(kernelCalculationReadsKey(reads, "items[3].price", undefined, "items")).toBe(true);
    // The same cell of another section's entries is not this calculation's `row.qty`.
    expect(kernelCalculationReadsKey(reads, "lines[3].qty", undefined, "lines")).toBe(false);
    // A calculation naming the section reads every entry's answers.
    const total = Object.create(null) as Record<string, true>;
    kernelRecordCalculationReads(total, expressionOf('sum(pluck(items, "price"))'), undefined);
    expect(kernelCalculationReadsKey(total, "items[3].price", undefined, "items")).toBe(true);
    expect(kernelCalculationReadsKey(total, "other", ["other"], undefined)).toBe(false);
  });

  it("counts a row calculation as reading every answer of its section's rows, whatever it names", () => {
    for (const formula of ["rowCount() + 1", "if row.qty != null then rowIndex()", "count(row)", "7"]) {
      const reads = Object.create(null) as Record<string, true>;
      kernelRecordCalculationReads(reads, expressionOf(formula), "items");
      expect(reads["items[]"], formula).toBe(true);
      expect(kernelCalculationReadsKey(reads, "items[3].anything", undefined, "items"), formula).toBe(true);
      expect(kernelCalculationReadsKey(reads, "lines[3].anything", undefined, "lines"), formula).toBe(false);
    }
    // Outside a section's entries the same calls read no row.
    const form = Object.create(null) as Record<string, true>;
    kernelRecordCalculationReads(form, expressionOf("rowCount() + 1"), undefined);
    expect(Object.keys(form)).toEqual([]);
  });
});

describe("the loop that settles the calculations with the fold", () => {
  const foldOf = (submittable: Record<string, unknown>) => ({ submittable });
  const always = (): boolean => true;

  it("does not run again where no calculation reads a withheld answer", () => {
    let rounds = 0;
    const first = foldOf({ a: 1 });
    const settle = kernelSettleWithheld(
      { a: 1, hidden: 2 },
      first,
      always,
      () => false,
      () => {
        rounds += 1;
        return first;
      }
    );
    expect(settle).toEqual({ fold: first, settled: true });
    expect(rounds).toBe(0);
  });

  it("runs again with the withheld keys until they stop changing", () => {
    const seen: string[][] = [];
    const second = foldOf({ a: 1 });
    const settle = kernelSettleWithheld({ a: 1, b: 2, c: 3 }, foldOf({ a: 1, b: 2 }), always, always, (withheld) => {
      seen.push(Object.keys(withheld));
      return second;
    });
    // First round withholds c; working again withholds b too; the next round changes nothing.
    expect(seen).toEqual([["c"], ["b", "c"]]);
    expect(settle).toEqual({ fold: second, settled: true });
  });

  it("never counts a key the form does not define, or one holding no answer", () => {
    const seen: string[][] = [];
    const fold = foldOf({});
    kernelSettleWithheld(
      { known: 1, unknown: 1, empty: undefined },
      fold,
      (key) => key !== "unknown",
      always,
      (withheld) => {
        seen.push(Object.keys(withheld));
        return fold;
      }
    );
    expect(seen).toEqual([["known"]]);
  });

  it("is not settled by a view that comes back to one already tried", () => {
    const shown = foldOf({ a: 1, b: 2 });
    const hiding = foldOf({ a: 1 });
    let rounds = 0;
    const settle = kernelSettleWithheld({ a: 1, b: 2, c: 3 }, shown, always, always, () => {
      rounds += 1;
      return rounds % 2 === 1 ? hiding : shown;
    });
    expect(settle.settled).toBe(false);
    expect(rounds).toBe(2);
  });

  it("is not settled past five rounds", () => {
    const answers: Record<string, unknown> = { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1, h: 1 };
    const keys = Object.keys(answers);
    let rounds = 0;
    // Each round one more answer is withheld: a view never seen before.
    const withholding = (count: number) => foldOf(Object.fromEntries(keys.slice(count).map((key) => [key, 1])));
    const settle = kernelSettleWithheld(answers, withholding(1), always, always, () => {
      rounds += 1;
      return withholding(rounds + 1);
    });
    expect(settle.settled).toBe(false);
    expect(rounds).toBe(5);
  });

  it("puts a withheld answer back for the fold, but never over a calculation's own result", () => {
    const answers = { a: 1, hidden: 2, total: 99, kept: 4 };
    const worked = { a: 1, kept: 5, added: 6 };
    const back = kernelPutBackWithheld(answers, worked, { hidden: true, total: true }, (key) => key === "total");
    expect(back).toEqual({ a: 1, hidden: 2, kept: 5, added: 6 });
    expect(Object.keys(back)).toEqual(["a", "hidden", "kept", "added"]);
  });
});

describe("a host context read once", () => {
  class Session {
    role = "admin";
  }

  it("names what was left out by kind, and plainHostContext words the same list", () => {
    let deep: Record<string, unknown> = {};
    for (let level = 0; level < 70; level += 1) {
      deep = { inner: deep };
    }
    const value = { ok: 1, fn: () => 1, sym: Symbol("s"), big: 1n, nan: Number.NaN, user: new Session(), deep };
    const read = readHostContext(value);
    expect(read.issues.map((issue) => `${issue.kind}:${issue.path.slice(0, 5)}`)).toEqual([
      "function:fn",
      "symbol:sym",
      "bigint:big",
      "non-finite:nan",
      "not-plain:user",
      "too-deep:deep."
    ]);
    expect(Object.keys(read.context ?? {})).toEqual(["ok", "deep"]);
    expect(plainHostContext(value)).toEqual({
      context: read.context,
      problems: read.issues.map((issue) => issue.message)
    });
    expect(readHostContext(["admin"]).issues.map((issue) => issue.kind)).toEqual(["not-a-record"]);
    expect(readHostContext(undefined)).toEqual({ context: undefined, issues: [] });
  });
});
