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
import type { FormTestConfiguration } from "../../form-engine/core/form-tests/form-test-types.js";

/**
 * `pluck(items, "amount")` reads a column of a section by its row key: the key follows a rename
 * or a data key edit of the row field, as `row.amount` does, and a removal of the field counts
 * the rule among the field's dependents.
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
