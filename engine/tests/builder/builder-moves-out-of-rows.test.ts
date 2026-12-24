import { describe, expect, it } from "vitest";

import type { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentNode, ComponentRules } from "../../form-engine/core/schema/types.js";
import type { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { fill, runtimeFor, type Step } from "../both-sides-harness.js";
import { definitionOf, field, grid, group, rowBuilder, rulesOf } from "../fixtures/row-forms.js";

/**
 * A field that leaves a data grid is stored once for the form, and a rule reads it there by its
 * id, whatever its data key and the containers around it: every rule that read it by its key in the
 * row (`row.<key>`) and can still reach it does so, wherever the rule itself went, in the move's own
 * step. Each form is opened and filled after the move, so a rule that only looks right is caught.
 */

const move = (controller: BuilderController, id: string, parentId: string): boolean =>
  controller.move(id, { parentId, slotId: "content", index: 0 });

const filled = (controller: BuilderController, ...steps: Step[]): FormRuntime => {
  const runtime = runtimeFor(definitionOf(controller));
  fill(runtime, steps);
  return runtime;
};
const set = (path: string, value: number): Step => ({ do: "set", path, value });
const row = (at: string): Step => ({ do: "addRow", at });
/** A row of `items` with an answer of its own: an empty one is worked out only once it has one. */
const answeredRow: Step[] = [row("items"), set("items[0].qty", 1)];

const keyed = (): BuilderController =>
  rowBuilder(
    group("container", "b", []),
    grid("items", [
      field("unit_rate", undefined, { dataKey: "rate" }),
      field("line", { value: "row.rate * 2", visibleWhen: { formula: "row.rate > 1", run: "browser" } }),
      field("qty")
    ])
  );
const BY_ID = { line: { value: "unit_rate * 2", visibleWhen: { formula: "unit_rate > 1", run: "browser" } } };

describe("a field moved out of a data grid", () => {
  it("is read by its id where it has a data key, which gives its rules a value, in one step of Undo", () => {
    const controller = keyed();
    const before = JSON.stringify(controller.snapshot());
    expect(move(controller, "unit_rate", "root")).toBe(true);
    expect(rulesOf(controller)).toEqual(BY_ID);
    const runtime = filled(controller, set("rate", 5), ...answeredRow);
    expect(runtime.state().values["items[0].line"]).toBe(10);
    expect(runtime.rowState("items[0]", "line")?.visible ?? runtime.effectiveState("line")?.visible).toBe(true);
    controller.undo();
    expect(JSON.stringify(controller.snapshot())).toBe(before);
    expect(controller.canUndo()).toBe(false);
    controller.redo();
    expect(rulesOf(controller)).toEqual(BY_ID);
  });

  it("is read by its id from inside a data-scoping container on the form", () => {
    const controller = keyed();
    move(controller, "unit_rate", "b");
    expect(rulesOf(controller)).toEqual(BY_ID);
    expect(filled(controller, set("b.rate", 5), ...answeredRow).state().values["items[0].line"]).toBe(10);
  });

  it("is read by its id out of a container that stays in the row, or that leaves with it", () => {
    const boxed = (): BuilderController =>
      rowBuilder(
        grid("items", [
          group("container", "box", [field("price", undefined, { dataKey: "p" }), field("tax")]),
          field("line", { value: "row.box.p + row.box.tax" }),
          field("qty")
        ])
      );
    const alone = boxed();
    move(alone, "price", "root");
    expect(rulesOf(alone).line).toEqual({ value: "price + row.box.tax" });
    const one = filled(alone, set("p", 5), row("items"), set("items[0].box.tax", 2));
    expect(one.state().values["items[0].line"]).toBe(7);

    const together = boxed();
    move(together, "box", "root");
    expect(rulesOf(together).line).toEqual({ value: "price + tax" });
    const both = filled(together, set("box.p", 5), set("box.tax", 2), ...answeredRow);
    expect(both.state().values["items[0].line"]).toBe(7);
  });

  it("is followed in an unsaved draft, which Undo puts back as it was", () => {
    const controller = keyed();
    controller.select("line");
    controller.setDraftRules("line", { value: "row.rate + 1" });
    controller.move("unit_rate", { parentId: "root", slotId: "content", index: 0 });
    expect(controller.draftRules("line")).toEqual({ value: "unit_rate + 1" });
    controller.undo();
    expect(controller.draftRules("line")).toEqual({ value: "row.rate + 1" });
  });

  it("goes back in with its rules as they were", () => {
    const controller = keyed();
    const before = rulesOf(controller);
    move(controller, "unit_rate", "root");
    move(controller, "unit_rate", "items");
    expect(rulesOf(controller)).toEqual(before);
    const runtime = filled(controller, row("items"), set("items[0].rate", 5));
    expect(runtime.state().values["items[0].line"]).toBe(10);
  });
});

describe("a field and a rule that reads it, moved together", () => {
  const holding = (type: "container" | "fieldset") =>
    group(type, "box", [
      field("price", { validWhen: "row.K > 0" }, { dataKey: "p" }),
      field("gross", { value: "row.K * row.qty" })
    ]);
  /** `holding` with `row.K` spelt as the price is read there. */
  const spelt = (type: "container" | "fieldset", read: string) =>
    JSON.parse(JSON.stringify(holding(type)).replaceAll("row.K", read)) as ReturnType<typeof holding>;

  it("read it by its id once both are out of the grid, and by its key once both are in", () => {
    for (const [type, prefix] of [
      ["fieldset", ""],
      ["container", "box."]
    ] as const) {
      const controller = rowBuilder(field("rest"), grid("items", [spelt(type, `row.${prefix}p`), field("qty")]));
      const before = rulesOf(controller);
      move(controller, "box", "root");
      // `qty` stays in the grid's rows: outside them there is no one `qty` to read.
      expect(rulesOf(controller), type).toEqual({
        price: { validWhen: "price > 0" },
        gross: { value: "price * row.qty" }
      });
      controller.setRules("gross", { value: "price * 3" });
      expect(filled(controller, set(`${prefix}p`, 5)).state().values[`${prefix}gross`], type).toBe(15);
      controller.undo();
      move(controller, "box", "items");
      expect(rulesOf(controller), type).toEqual(before);
      const runtime = filled(controller, row("items"), set(`items[0].${prefix}p`, 5), set("items[0].qty", 4));
      expect(runtime.state().values[`items[0].${prefix}gross`], type).toBe(20);
    }
  });

  it("read it by its key in the row they go to, from one grid into another", () => {
    const controller = rowBuilder(
      grid("items", [spelt("fieldset", "row.p"), field("left", { value: "row.p + 1" })]),
      grid("others", [group("container", "deep", []), field("qty")])
    );
    move(controller, "box", "deep");
    expect(rulesOf(controller)).toEqual({
      // Left in the rows of another grid, which hold no price: there is no one answer to read.
      left: { value: "row.p + 1" },
      price: { validWhen: "row.deep.p > 0" },
      gross: { value: "row.deep.p * row.qty" }
    });
    const runtime = filled(controller, row("others"), set("others[0].deep.p", 5), set("others[0].qty", 4));
    expect(runtime.state().values["others[0].deep.gross"]).toBe(20);
  });

  it("read it by its key into and out of a grid nested in a row", () => {
    const controller = rowBuilder(
      grid("items", [
        grid("parts", [spelt("fieldset", "row.p"), field("qty")], { visibleWhen: "price > 1" }),
        field("line", { visibleWhen: "price > 1" })
      ])
    );
    move(controller, "box", "items");
    const outer = {
      // A nested grid's own rule reads no row of the outer one.
      parts: { visibleWhen: "price > 1" },
      line: { visibleWhen: "row.p > 1" },
      price: { validWhen: "row.p > 0" },
      gross: { value: "row.p * row.qty" }
    };
    expect(rulesOf(controller)).toEqual(outer);
    const runtime = filled(controller, row("items"), set("items[0].p", 5), set("items[0].qty", 1));
    expect(runtime.rowState("items[0]", "line")?.visible).toBe(true);
    // Back into the inner grid, whose rows the outer row's rules cannot read one of.
    move(controller, "box", "parts");
    expect(rulesOf(controller)).toEqual(outer);
    const inner = filled(controller, row("parts"), set("parts[0].p", 5), set("parts[0].qty", 4));
    expect(inner.state().values["parts[0].gross"]).toBe(20);
  });
});

describe("a field moved from one grid into another", () => {
  it("leaves the rules there that read a field of their own by the same key", () => {
    const controller = rowBuilder(
      grid("items", [field("m")]),
      grid("others", [
        group("container", "box", []),
        field("m2", undefined, { dataKey: "m" }),
        field("own", { value: "row.m * 2" })
      ]),
      field("total", { value: 'sum(pluck(others, "m"))' })
    );
    const before = rulesOf(controller);
    move(controller, "m", "box");
    expect(rulesOf(controller)).toEqual(before);
    const runtime = filled(controller, row("others"), set("others[0].m", 5), set("others[0].box.m", 9));
    expect(runtime.state().values).toMatchObject({ "others[0].own": 10, total: 5 });
  });

  it("is read by its key, where it was read by its id, by a rule that moves into its row", () => {
    const controller = rowBuilder(
      field("line", { value: "rate * 2" }),
      grid("others", [field("rate", undefined, { dataKey: "r" })])
    );
    move(controller, "line", "others");
    expect(rulesOf(controller).line).toEqual({ value: "row.r * 2" });
    const runtime = filled(controller, row("others"), set("others[0].r", 5));
    expect(runtime.state().values["others[0].line"]).toBe(10);
  });

  it("is read by its key there in the rules that read it by its id", () => {
    const controller = rowBuilder(
      grid("items", [field("rate")]),
      grid("others", [field("line", { value: "rate * 2" })])
    );
    move(controller, "rate", "others");
    expect(rulesOf(controller).line).toEqual({ value: "row.rate * 2" });
    const runtime = filled(controller, row("others"), set("others[0].rate", 5));
    expect(runtime.state().values["others[0].line"]).toBe(10);
  });
});

describe("a rule on a component that stores no answer", () => {
  /** A note: `field` and the rest of the fixtures store an answer. */
  const note = (id: string, rules?: Record<string, unknown>): ComponentNode => field(id, rules, {}, "html");
  const rate = (): ComponentNode => field("rate", undefined, { dataKey: "r" });

  it("reads a field by its key once a move puts the two in one row, in one step of Undo", () => {
    const forms: Array<[string, ComponentNode]> = [
      ["note", note("note", { visibleWhen: "rate > 1" })],
      ["set", { ...group("fieldset", "set", [note("text")]), rules: { visibleWhen: "rate > 1" } as ComponentRules }]
    ];
    for (const [id, holder] of forms) {
      const controller = rowBuilder(holder, grid("items", [rate(), field("qty")]));
      const before = JSON.stringify(controller.snapshot());
      const moved: unknown[] = [];
      controller.on("change", (event) => moved.push(event.dataMoved));
      expect(move(controller, id, "items"), id).toBe(true);
      expect(rulesOf(controller), id).toEqual({ [id]: { visibleWhen: "row.r > 1" } });
      expect(controller.dropError, id).toBeUndefined();
      const runtime = filled(controller, row("items"), set("items[0].r", 5), row("items"), set("items[1].r", 1));
      expect(runtime.rowState("items[0]", id)?.visible, id).toBe(true);
      expect(runtime.rowState("items[1]", id)?.visible, id).toBe(false);
      controller.undo();
      expect(JSON.stringify(controller.snapshot()), id).toBe(before);
      expect(controller.canUndo(), id).toBe(false);
      controller.redo();
      expect(rulesOf(controller), id).toEqual({ [id]: { visibleWhen: "row.r > 1" } });
      // No answer moved, so none is announced.
      expect(moved, id).toEqual([undefined, undefined, undefined]);
    }
  });

  it("stays as written on a grid that goes into the row, whose own rules read no row it sits in", () => {
    const controller = rowBuilder(
      grid("parts", [field("p")], { visibleWhen: "rate > 1" }),
      grid("items", [rate(), field("qty")])
    );
    move(controller, "parts", "items");
    expect(rulesOf(controller)).toEqual({ parts: { visibleWhen: "rate > 1" } });
    expect(controller.notesOf("parts").map((entry) => entry.message)).toEqual([
      "PARTS's visibility rule reads RATE, which never has an answer. Every row of ITEMS has its own RATE, " +
        'and this rule cannot read just one of them; pluck(items, "r") reads them all.'
    ]);
    const visible = (): boolean | undefined =>
      filled(controller, row("items"), set("items[0].r", 5)).effectiveState("parts")?.visible;
    controller.setRules("parts", { visibleWhen: "row.r > 1" });
    expect(visible()).toBe(false);
    controller.setRules("parts", { visibleWhen: 'max(pluck(items, "r")) > 1' });
    expect(visible()).toBe(true);
  });

  it("is followed in an unsaved draft too", () => {
    const controller = rowBuilder(note("note"), grid("items", [rate()]));
    controller.select("note");
    controller.setDraftRules("note", { visibleWhen: "rate > 2" });
    move(controller, "note", "items");
    expect(controller.draftRules("note")).toEqual({ visibleWhen: "row.r > 2" });
    controller.undo();
    expect(controller.draftRules("note")).toEqual({ visibleWhen: "rate > 2" });
  });
});
