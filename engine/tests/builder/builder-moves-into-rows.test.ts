import { describe, expect, it } from "vitest";

import type { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { buildLogicModel } from "../../form-engine/builder/logic/logic-model.js";
import { UnownedReadError } from "../../form-engine/runtime/browser/runtime-errors.js";
import { runtimeFor } from "../both-sides-harness.js";
import { agentBuilder } from "../fixtures/agent-builder.js";
import { definitionOf, field, grid, group, rowBuilder, rulesOf } from "../fixtures/row-forms.js";

/**
 * A field that goes into a data grid is stored once per row, and the grid's rules read it by its
 * key in their own row: those that read it by its id follow it there, in the move's own step. A
 * calculation that stays outside cannot follow (it names no one row), so the form does not open
 * with it and the builder says so.
 */

const into = (controller: BuilderController, id: string, parentId: string): boolean =>
  controller.move(id, { parentId, slotId: "content", index: 0 });

const order = (...outside: ReturnType<typeof field>[]): BuilderController =>
  rowBuilder(
    field("rate"),
    ...outside,
    grid("items", [
      field("qty"),
      field("line", { value: "row.qty * rate" }),
      field("note", { visibleWhen: { formula: "rate > 1", run: "browser" } }, {}, "text")
    ])
  );

const FOLLOWED = {
  line: { value: "row.qty * row.rate" },
  note: { visibleWhen: { formula: "row.rate > 1", run: "browser" } }
};

describe("a field moved into a data grid", () => {
  it("is read by its key in the rules of that grid, which work it out per row, in one step of Undo", () => {
    const controller = order();
    const before = JSON.stringify(controller.snapshot());
    expect(into(controller, "rate", "items")).toBe(true);
    expect(rulesOf(controller)).toEqual(FOLLOWED);
    const runtime = runtimeFor(definitionOf(controller));
    runtime.addRow("items");
    runtime.setValue("items[0].qty", 3);
    runtime.setValue("items[0].rate", 5);
    expect(runtime.state().values["items[0].line"]).toBe(15);
    controller.undo();
    expect(JSON.stringify(controller.snapshot())).toBe(before);
    expect(controller.canUndo()).toBe(false);
    controller.redo();
    expect(rulesOf(controller)).toEqual(FOLLOWED);
  });

  it("is followed however it is moved: dropped, by Move to…, or by an assistant", async () => {
    const dropped = order();
    const payload = JSON.stringify(dropped.dragPayloadForComponent("rate"));
    dropped.applyDrop({ getData: () => payload, setData: () => undefined }, "items", "content", 1);
    expect(rulesOf(dropped)).toEqual(FOLLOWED);

    const chosen = order();
    expect(chosen.requestMoveTo("rate", "items", 0)).toBe(true);
    expect(rulesOf(chosen)).toEqual(FOLLOWED);

    const assisted = order();
    const builder = agentBuilder({ controller: assisted });
    expect((await builder.execute("move_component", { componentId: "rate", parentId: "items" })).ok).toBe(true);
    expect(rulesOf(assisted)).toEqual(FOLLOWED);
  });

  it("is read by its data key where it has one, and a part of its answer with it", () => {
    const controller = rowBuilder(
      field("unit_rate", { validWhen: "unit_rate > 0" }, { dataKey: "rate" }),
      grid("items", [field("line", { value: "unit_rate * 2", visibleWhen: "unit_rate.x = 1" })])
    );
    into(controller, "unit_rate", "items");
    expect(rulesOf(controller)).toEqual({
      unit_rate: { validWhen: "row.rate > 0" },
      line: { value: "row.rate * 2", visibleWhen: "row.rate.x = 1" }
    });
  });

  it("follows every field of a group moved in at once, the ones the group's own rules read too", () => {
    for (const [type, prefix] of [
      ["container", "row.box."],
      ["fieldset", "row."]
    ] as const) {
      const controller = rowBuilder(
        field("tax"),
        group(type, "box", [field("price"), field("gross", { value: "price * tax" })]),
        grid("items", [field("line", { value: "price + gross" })])
      );
      into(controller, "box", "items");
      // `tax` stays on the form, and is still read there by its id.
      expect(rulesOf(controller), type).toEqual({
        gross: { value: `${prefix}price * tax` },
        line: { value: `${prefix}price + ${prefix}gross` }
      });
      expect(() => runtimeFor(definitionOf(controller)), type).not.toThrow();
    }
  });

  it("is followed in the rules of that row alone where one grid sits in another", () => {
    const nested = (): BuilderController =>
      rowBuilder(
        field("rate"),
        grid("items", [
          field("line", { value: "rate" }),
          grid("parts", [field("cost", { value: "rate" })], { visibleWhen: "rate > 1" })
        ])
      );
    const outer = nested();
    into(outer, "rate", "items");
    // The inner grid's own rule reads no row, and its cells read their own, where the field is not.
    expect(rulesOf(outer)).toEqual({
      line: { value: "row.rate" },
      parts: { visibleWhen: "rate > 1" },
      cost: { value: "rate" }
    });
    const inner = nested();
    into(inner, "rate", "parts");
    expect(rulesOf(inner)).toEqual({
      line: { value: "rate" },
      parts: { visibleWhen: "rate > 1" },
      cost: { value: "row.rate" }
    });
  });

  it("leaves the rules of a grid in that row as written, its row bounds too, which read no row", () => {
    const controller = rowBuilder(
      field("rate"),
      grid("items", [
        grid("parts", [field("cost")], { visibleWhen: "rate > 1", minRows: "rate", maxRows: { formula: "rate + 1" } })
      ])
    );
    into(controller, "rate", "items");
    expect(rulesOf(controller)).toEqual({
      parts: { visibleWhen: "rate > 1", minRows: "rate", maxRows: { formula: "rate + 1" } }
    });
  });

  it("is followed in an unsaved draft, which Undo puts back as it was", () => {
    const controller = order();
    controller.select("qty");
    controller.setDraftRules("qty", { validWhen: "rate > 2" });
    controller.move("rate", { parentId: "items", slotId: "content", index: 0 });
    // The move waits on no one here: it is the controller's own, not a person's click.
    expect(controller.draftRules("qty")).toEqual({ validWhen: "row.rate > 2" });
    controller.undo();
    expect(controller.draftRules("qty")).toEqual({ validWhen: "rate > 2" });
  });

  it("leaves every other rule as it was written", () => {
    const controller = rowBuilder(
      field("rate"),
      field("rated", { visibleWhen: "rate > 1" }),
      grid("items", [field("line", { value: "rate * 2" })]),
      grid("others", [field("cost", { visibleWhen: "rate > 1" }), field("own", { value: 'len("rate") + row.rate' })])
    );
    into(controller, "rate", "items");
    expect(rulesOf(controller)).toEqual({
      rated: { visibleWhen: "rate > 1" },
      line: { value: "row.rate * 2" },
      cost: { visibleWhen: "rate > 1" },
      own: { value: 'len("rate") + row.rate' }
    });
  });
});

const READS_ROWS =
  'OUT\'s calculation reads RATE, but every row of ITEMS has its own RATE, so the form cannot open. Read them all with pluck(items, "rate"), for example inside sum(), or move RATE out of ITEMS.';

describe("a calculation outside the grid a field went into", () => {
  const moved = (): BuilderController => {
    const controller = order(field("out", { value: "rate * 2" }));
    into(controller, "rate", "items");
    return controller;
  };

  it("is left as written, and named in Logic and on its component with what to write instead", () => {
    const controller = moved();
    expect(rulesOf(controller).out).toEqual({ value: "rate * 2" });
    expect(() => runtimeFor(definitionOf(controller))).toThrow(UnownedReadError);
    expect(buildLogicModel(controller.snapshot()).diagnostics).toEqual([
      { code: "calculation-reads-unowned", severity: "error", message: READS_ROWS, ruleIds: ["form:out:value"] }
    ]);
    expect(controller.notesOf("out")).toEqual([{ target: "rules:value", severity: "error", message: READS_ROWS }]);
    expect(controller.notesOf("line")).toEqual([]);
    // The formula the message gives opens the form.
    controller.setRules("out", { value: 'sum(pluck(items, "rate"))' });
    expect(controller.notesOf("out")).toEqual([]);
    expect(() => runtimeFor(definitionOf(controller))).not.toThrow();
  });

  it("holds back no Save of the component's other settings, and its note follows the draft", () => {
    const controller = moved();
    expect(controller.problemsOf("out")).toEqual([]);
    controller.select("out");
    controller.setDraftRules("out", { value: 'max(pluck(items, "rate"))' });
    expect(controller.notesOf("out")).toEqual([]);
    controller.setDraftRules("out", { value: "rate + 1" });
    expect(controller.notesOf("out").map((note) => note.message)).toEqual([READS_ROWS]);
    controller.discardDraft("out");
    controller.setDraftProperty("out", "label", "Total");
    controller.commitDraft("out");
    expect(controller.getProperty("out", "label")).toBe("Total");
  });

  it("is said on the canvas as the field lands, until it is mended, undone or something else is selected", () => {
    const controller = order(field("out", { value: "rate * 2" }), field("start", { defaultValue: "rate" }));
    const said: Array<string | undefined> = [];
    controller.on("change", () => said.push(controller.dropError));
    expect(into(controller, "rate", "items")).toBe(true);
    expect(said).toEqual([`${READS_ROWS} 1 more rule has the same problem.`]);
    controller.setRules("out", { value: 'sum(pluck(items, "rate"))' });
    expect(controller.dropError).toBe(
      READS_ROWS.replace("OUT's calculation", "START's default value").replaceAll("OUT's", "START's")
    );
    controller.setRules("start", undefined);
    expect(controller.dropError).toBeUndefined();

    const undone = moved();
    expect(undone.dropError).toBe(READS_ROWS);
    undone.undo();
    expect(undone.dropError).toBeUndefined();

    const left = moved();
    left.select("out");
    expect(left.dropError).toBeUndefined();
  });

  it("says nothing on the canvas of a read the form had before the move, nor of a move that breaks none", () => {
    const controller = order(field("out", { value: "campaign" }));
    into(controller, "rate", "items");
    expect(controller.dropError).toBeUndefined();
    // Still named where the rule is.
    expect(controller.notesOf("out").map((note) => note.message)).toEqual([
      "OUT's calculation reads campaign, which no field in the form stores, so the form cannot open. Read it from the host (host.) or add a field for it."
    ]);
  });

  it("is an error of the assistant's check, whose fix writes the rule", async () => {
    const controller = moved();
    const builder = agentBuilder({ controller });
    const errors = async (): Promise<unknown[]> => {
      const checked = (await builder.execute("check_form", {})) as unknown as {
        clean: boolean;
        findings: Array<{ severity: string }>;
      };
      const found = checked.findings.filter((finding) => finding.severity === "error");
      expect(checked.clean).toBe(found.length === 0);
      return found;
    };
    expect(await errors()).toEqual([
      expect.objectContaining({
        componentId: "out",
        propertyPath: "rules.value",
        message: READS_ROWS,
        fix: 'set_properties { componentId: "out", propertyPath: "rules.value" }'
      })
    ]);
    const value = 'sum(pluck(items, "rate"))';
    const written = await builder.execute("set_properties", {
      edits: [{ componentId: "out", propertyPath: "rules.value", value }]
    });
    expect(written.ok).toBe(true);
    expect(rulesOf(controller).out).toEqual({ value });
    expect(await errors()).toEqual([]);
    expect(() => runtimeFor(definitionOf(controller))).not.toThrow();
  });
});

describe("a calculation that reads a field of its own row by its id", () => {
  it("is told to read it by its key there", () => {
    const controller = rowBuilder(
      grid("items", [field("qty", {}, { dataKey: "n" }), field("line", { value: "qty * 2" })])
    );
    const message =
      "LINE's calculation reads QTY, which is in the same row, by its id, so the form cannot open. Write row.n instead.";
    expect(controller.notesOf("line").map((note) => note.message)).toEqual([message]);
    expect(buildLogicModel(controller.snapshot()).diagnostics.map((entry) => entry.message)).toEqual([message]);
    controller.setRules("line", { value: "row.n * 2" });
    expect(controller.notesOf("line")).toEqual([]);
    expect(() => runtimeFor(definitionOf(controller))).not.toThrow();
  });
});
