import { describe, expect, it } from "vitest";

import {
  BuilderController,
  dependentsOf,
  type BuilderChangeEvent
} from "../../form-engine/builder/controller/builder-controller.js";
import { withoutDependents } from "../../form-engine/builder/controller/dependents.js";
import { moveValuePathsInTests, renameInTests } from "../../form-engine/builder/form-tests/tests-rename.js";
import {
  pluckKeyEdits,
  pluckKeyMovesOf,
  renamePluckKeysInRuleSource
} from "../../form-engine/builder/formula/rename.js";
import { standardFieldCapabilities } from "../../form-engine/registry/capabilities/field-capabilities.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { runtimeFor } from "../both-sides-harness.js";
import type { FormTestConfiguration } from "../../form-engine/core/form-tests/form-test-types.js";

/**
 * `pluck(items, "amount")` reads a column of a section by its row key, and `items.0.amount` one
 * entry's: the key follows a rename or a data key edit of the row field, as `row.amount` does, and a
 * removal of the field counts the rule among the field's dependents.
 */

const holder = (type: string, slot = "content"): ComponentDefinition => ({
  type,
  version: "1.0.0",
  createDefault: () => ({ id: type, type, configuration: {}, children: { [slot]: [] } }),
  capabilities: [],
  children: { slots: [{ id: slot, multiple: true }] }
});
const DEFS: ComponentDefinition[] = [
  holder("form"),
  holder("container"),
  holder("dataGrid"),
  {
    type: "text",
    version: "1.0.0",
    createDefault: () => ({ id: "text", type: "text", configuration: {} }),
    capabilities: standardFieldCapabilities()
  },
  {
    type: "number",
    version: "1.0.0",
    createDefault: () => ({ id: "number", type: "number", configuration: {} }),
    capabilities: standardFieldCapabilities()
  }
];

const tree = (): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      {
        id: "items",
        type: "dataGrid",
        configuration: {},
        collection: { collectionPath: "items" },
        children: {
          content: [
            { id: "amount", type: "number", configuration: {} },
            {
              id: "share",
              type: "number",
              configuration: {},
              rules: { value: 'row.amount / sum(pluck(items, "amount"))' } as never
            }
          ]
        }
      },
      {
        id: "total",
        type: "number",
        configuration: {},
        rules: { value: 'sum(pluck(items, "amount"))', visibleWhen: "count(pluck(`items`, 'amount')) > 0" } as never
      },
      {
        id: "other",
        type: "text",
        configuration: {},
        rules: { visibleWhen: 'contains(pluck(items, "amountx"), "amount")' } as never
      }
    ]
  }
});

const make = (): BuilderController => new BuilderController({ componentDefinitions: DEFS, initialRoot: tree() });
const rulesOf = (ctrl: BuilderController, id: string): unknown => {
  const stack = [ctrl.snapshot()];
  while (stack.length > 0) {
    const node = stack.pop() as ComponentNode;
    if (node.id === id) {
      return node.rules;
    }
    stack.push(...Object.values(node.children ?? {}).flat());
  }
  return undefined;
};

describe("a pluck key follows the row key it reads", () => {
  it("rewrites the quoted key of a pluck over the named section, in its own quote, and nothing else", () => {
    const moves = [{ sections: ["items"], from: "amount", to: "price" }];
    expect(renamePluckKeysInRuleSource('sum(pluck(items, "amount")) + len("amount")', moves)).toBe(
      'sum(pluck(items, "price")) + len("amount")'
    );
    expect(renamePluckKeysInRuleSource("pluck( `items` , 'amount' )", moves)).toBe("pluck( `items` , 'price' )");
    expect(renamePluckKeysInRuleSource('pluck(other, "amount")', moves)).toBe('pluck(other, "amount")');
    expect(renamePluckKeysInRuleSource('mypluck(items, "amount")', moves)).toBe('mypluck(items, "amount")');
    expect(renamePluckKeysInRuleSource('pluck(items, "amounts")', moves)).toBe('pluck(items, "amounts")');
    // A key under a moved container's key, and a swap that stays a swap.
    expect(
      renamePluckKeysInRuleSource('pluck(items, "address.city")', [
        { sections: ["items"], from: "address", to: "home" }
      ])
    ).toBe('pluck(items, "home.city")');
    const swap = [
      { sections: ["items"], from: "a", to: "b" },
      { sections: ["items"], from: "b", to: "a" }
    ];
    expect(renamePluckKeysInRuleSource('pluck(items, "a") + pluck(items, "b")', swap)).toBe(
      'pluck(items, "b") + pluck(items, "a")'
    );
    // The object form, and a formula that does not parse.
    expect(renamePluckKeysInRuleSource({ formula: 'pluck(items, "amount")', run: "browser" }, moves)).toEqual({
      formula: 'pluck(items, "price")',
      run: "browser"
    });
    expect(pluckKeyEdits('pluck(items, "amount"', moves)).toEqual([]);
  });

  it("names the sections whose entries hold a moved key", () => {
    expect(
      pluckKeyMovesOf(tree(), [
        { from: "items[].amount", to: "items[].price" },
        { from: "total", to: "sum" }
      ])
    ).toEqual([{ sections: ["items"], from: "amount", to: "price" }]);
  });

  it("a rename of the row field: every rule's pluck follows, the change names them, and Undo puts them back", () => {
    const ctrl = make();
    const changes: BuilderChangeEvent[] = [];
    ctrl.on("change", (event) => changes.push(event));
    ctrl.renameId("amount", "price");
    expect(rulesOf(ctrl, "total")).toEqual({
      value: 'sum(pluck(items, "price"))',
      visibleWhen: "count(pluck(`items`, 'price')) > 0"
    });
    expect(rulesOf(ctrl, "share")).toEqual({ value: 'row.price / sum(pluck(items, "price"))' });
    expect(rulesOf(ctrl, "other")).toEqual({ visibleWhen: 'contains(pluck(items, "amountx"), "amount")' });
    expect([...(changes.at(-1)?.renamed?.rules ?? [])].sort()).toEqual(["share", "total"]);
    ctrl.undo();
    expect(rulesOf(ctrl, "total")).toEqual({
      value: 'sum(pluck(items, "amount"))',
      visibleWhen: "count(pluck(`items`, 'amount')) > 0"
    });
  });

  it("a data key given to the row field: the pluck follows the key, and an open draft too", () => {
    const ctrl = make();
    ctrl.setDraftRules("other", { visibleWhen: 'sum(pluck(items, "amount")) > 1' });
    ctrl.setProperty("amount", "dataKey", "cost");
    expect(rulesOf(ctrl, "total")).toEqual({
      value: 'sum(pluck(items, "cost"))',
      visibleWhen: "count(pluck(`items`, 'cost')) > 0"
    });
    expect(ctrl.draftRules("other")).toEqual({ visibleWhen: 'sum(pluck(items, "cost")) > 1' });
  });

  it("follows in the read of one entry by its place, bare or by its stored path, and in nothing like it", () => {
    const moves = [
      { sections: ["items"], from: "amount", to: "price" },
      { sections: ["items"], from: "price", to: "amount" },
      { sections: ["items"], from: "box", to: "crate" },
      { sections: ["items"], from: "box.x", to: "x" }
    ];
    for (const [read, now] of [
      ["items.0.amount", "items.0.price"],
      ["items.12.amount.part + 1", "items.12.price.part + 1"],
      ["`items[0].amount` * 2", "`items[0].price` * 2"],
      // A swap stays a swap, and the most specific key wins.
      ["items.0.price - items.1.amount", "items.0.amount - items.1.price"],
      ["items.0.box.x + items.0.box.y", "items.0.x + items.0.crate.y"],
      ['items.0.amount + sum(pluck(items, "amount"))', 'items.0.price + sum(pluck(items, "price"))'],
      ["items.0.amounts", "items.0.amounts"],
      ["other.0.amount", "other.0.amount"],
      ["items.amount", "items.amount"],
      ['len("items.0.amount")', 'len("items.0.amount")'],
      ["items.0.amount +", "items.0.amount +"]
    ]) {
      expect(renamePluckKeysInRuleSource(read, moves), read).toBe(now);
    }
  });

  it("a rename and a data key of the row field reach a rule and a draft that read one entry, in one step", () => {
    const ctrl = make();
    ctrl.setRules("total", { value: "items.0.amount * 2" });
    ctrl.setDraftRules("other", { visibleWhen: "items.1.amount > 1" });
    const answered = (key: string): unknown => {
      const runtime = runtimeFor({ id: "f", version: "1", schemaVersion: "1", root: ctrl.snapshot() });
      runtime.addRow("items");
      runtime.setValue(`items[0].${key}`, 4);
      return runtime.state().values.total;
    };
    ctrl.renameId("amount", "price");
    expect(rulesOf(ctrl, "total")).toEqual({ value: "items.0.price * 2" });
    expect(ctrl.draftRules("other")).toEqual({ visibleWhen: "items.1.price > 1" });
    expect(answered("price")).toBe(8);
    ctrl.setProperty("price", "dataKey", "cost");
    expect(rulesOf(ctrl, "total")).toEqual({ value: "items.0.cost * 2" });
    expect(answered("cost")).toBe(8);
    ctrl.undo();
    ctrl.undo();
    expect(rulesOf(ctrl, "total")).toEqual({ value: "items.0.amount * 2" });
    expect(ctrl.draftRules("other")).toEqual({ visibleWhen: "items.1.amount > 1" });
    // And a removal of the field counts the rule, as it counts a pluck.
    expect(
      dependentsOf({ root: ctrl.snapshot() }, "amount").map((entry) => entry.kind === "rule" && entry.componentId)
    ).toContain("total");
  });

  it("a removal of the row field counts every rule plucking its key as a dependent", () => {
    const found = dependentsOf({ root: tree() }, "amount").map(
      (entry) => entry.kind === "rule" && `${entry.componentId}:${entry.rule}`
    );
    // `share` reads it as `row.amount` too; `other` plucks another key.
    expect(found).toEqual(["share:value", "total:value", "total:visibleWhen"]);
    const kept = withoutDependents({ root: tree() }, "amount").rules;
    expect(kept.map((entry) => entry.componentId)).toEqual(["share", "total"]);
  });

  it("the scenarios' expect formulas follow a rename and a data key move", () => {
    const tests: FormTestConfiguration = {
      scenarios: [
        {
          id: "s",
          source:
            'test "s"\n  add row to items with amount = 2\n  expect sum(pluck(items, "amount")) = 2\n  expect len("amount") = 6\n'
        }
      ]
    } as FormTestConfiguration;
    const pluckKeys = pluckKeyMovesOf(tree(), [{ from: "items[].amount", to: "items[].price" }]);
    const renamed = renameInTests(tests, "amount", "price", [], { pluckKeys });
    expect(renamed?.scenarios[0]?.source).toBe(
      'test "s"\n  add row to items with price = 2\n  expect sum(pluck(items, "price")) = 2\n  expect len("amount") = 6\n'
    );
    const moved = moveValuePathsInTests(
      tests,
      [{ from: "items[].amount", to: "items[].cost" }],
      [],
      pluckKeyMovesOf(tree(), [{ from: "items[].amount", to: "items[].cost" }])
    );
    expect(moved?.scenarios[0]?.source).toBe(
      'test "s"\n  add row to items with cost = 2\n  expect sum(pluck(items, "cost")) = 2\n  expect len("amount") = 6\n'
    );
  });
});
