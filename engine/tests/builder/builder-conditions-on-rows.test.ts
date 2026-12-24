import { describe, expect, it } from "vitest";

import type { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { buildLogicModel } from "../../form-engine/builder/logic/logic-model.js";
import type { FormRuntime } from "../../form-engine/runtime/browser/form-runtime.js";
import { runtimeFor } from "../both-sides-harness.js";
import { agentBuilder } from "../fixtures/agent-builder.js";
import { definitionOf, field, grid, group, rowBuilder } from "../fixtures/row-forms.js";

/**
 * A rule that is no calculation and reads a field of a grid's rows by its id: the form opens, but
 * the read never has an answer. The builder warns of it wherever it names the calculation the form
 * would not open with, once. The runtime says which reads those are.
 */

const RULES = {
  visibleWhen: "visibility rule",
  enabledWhen: "enabled rule",
  readonlyWhen: "read-only rule",
  requiredWhen: "required rule",
  validWhen: "check",
  filter: "filter",
  navigationGating: "step gate"
};
const rows = (rule: string, target = "OUT"): string =>
  `${target}'s ${rule} reads RATE, which never has an answer. Every row of ITEMS has its own RATE, and this rule cannot read just one of them; pluck(items, "r") reads them all.`;

const order = (...outside: ReturnType<typeof field>[]): BuilderController =>
  rowBuilder(field("rate", undefined, { dataKey: "r" }), ...outside, grid("items", [field("qty")]));
const intoItems = (controller: BuilderController): boolean =>
  controller.move("rate", { parentId: "items", slotId: "content", index: 0 });
const said = (controller: BuilderController) => buildLogicModel(controller.snapshot()).diagnostics;
/** What a filter is warned of beside its read: it has no effect, whatever it reads. */
const noEffect = (key: string) =>
  key === "filter"
    ? [
        expect.objectContaining({
          severity: "warning",
          message: expect.stringMatching(/^An option filter has no effect/)
        })
      ]
    : [];

describe("a condition outside the grid a field went into", () => {
  it("is named, whichever rule it is, in Logic and on its component, as a warning", () => {
    for (const [key, name] of Object.entries(RULES)) {
      const controller = order(field("out", { [key]: "rate > 1" }));
      expect(controller.notesOf("out"), key).toEqual(noEffect(key));
      intoItems(controller);
      expect(said(controller), key).toEqual([
        {
          code: "condition-reads-unowned",
          severity: "warning",
          message: rows(name),
          ruleIds: [`form:out:${key}`]
        },
        ...noEffect(key)
      ]);
      expect(controller.notesOf("out"), key).toEqual([
        { target: `rules:${key}`, severity: "warning", message: rows(name) },
        ...noEffect(key)
      ]);
      // A note, not a problem: it holds back no Save.
      expect(controller.problemsOf("out"), key).toEqual([]);
    }
  });

  it("opens and never holds, and holds with what the warning says to write", () => {
    const controller = order(field("out", { visibleWhen: "rate > 1" }));
    intoItems(controller);
    const visible = (): boolean | undefined => {
      const runtime = runtimeFor(definitionOf(controller));
      runtime.addRow("items");
      runtime.setValue("items[0].r", 5);
      return runtime.effectiveState("out")?.visible;
    };
    expect(visible()).toBe(false);
    controller.setRules("out", { visibleWhen: 'max(pluck(items, "r")) > 1' });
    expect(visible()).toBe(true);
    expect(controller.notesOf("out")).toEqual([]);
    expect(said(controller)).toEqual([]);
  });

  it("is said on the canvas as the field lands, after a calculation, until it is mended or undone", () => {
    const controller = order(field("out", { visibleWhen: "rate > 1" }));
    intoItems(controller);
    expect(controller.dropError).toBe(rows("visibility rule"));
    expect(controller.dropErrorTone()).toBe("warning");
    controller.setRules("out", { visibleWhen: "count(items) > 0" });
    expect(controller.dropError).toBeUndefined();

    const both = order(field("out", { visibleWhen: "rate > 1" }), field("total", { value: "rate * 2" }));
    intoItems(both);
    expect(both.dropError).toMatch(/^TOTAL's calculation reads RATE, .* the form cannot open.* 1 more rule has/);
    expect(both.dropErrorTone()).toBe("error");
    both.setRules("total", undefined);
    expect(both.dropErrorTone()).toBe("warning");
    expect(both.dropError).toBe(rows("visibility rule"));
    both.undo();
    both.undo();
    expect(both.dropError).toBeUndefined();
  });

  it("follows the draft, and is a warning of the assistant's check, whose fix writes the rule", async () => {
    const controller = order(field("out", { visibleWhen: "rate > 1" }));
    intoItems(controller);
    controller.select("out");
    controller.setDraftRules("out", { visibleWhen: "count(items) > 1" });
    expect(controller.notesOf("out")).toEqual([]);
    controller.discardDraft("out");
    const checked = (await agentBuilder({ controller }).execute("check_form", {})) as unknown as {
      clean: boolean;
      findings: Array<{ componentId?: string; severity: string }>;
    };
    expect(checked.clean).toBe(true);
    expect(checked.findings.filter((finding) => finding.componentId === "out")).toEqual([
      expect.objectContaining({
        severity: "warning",
        propertyPath: "rules.visibleWhen",
        message: rows("visibility rule"),
        fix: 'set_properties { componentId: "out", propertyPath: "rules.visibleWhen" }'
      })
    ]);
  });
});

/** What a rule `formula` of the component `id` comes to over one filled row: its visibility, in the row where it sits in one. */
const holds = (runtime: FormRuntime, id: string): boolean | undefined =>
  id === "out"
    ? runtime.effectiveState(id)?.visible
    : (runtime.rowState(id === "inner" ? "parts[0]" : "items[0]", id)?.visible ?? runtime.effectiveState(id)?.visible);

describe("which reads are warned of", () => {
  const form = (id: string, formula: string): BuilderController => {
    const rule = (at: string): Record<string, unknown> | undefined =>
      at === id ? { visibleWhen: formula } : undefined;
    return rowBuilder(
      field("out", rule("out")),
      field("other", undefined, { dataKey: "twin" }),
      field("free"),
      grid("items", [
        field("rate", undefined, { dataKey: "r" }),
        field("twin"),
        field("cell", rule("cell")),
        group("fieldset", "set", [field("in_set")]),
        group("container", "box", [field("x")]),
        grid("parts", [field("p"), field("inner", rule("inner"))])
      ])
    );
  };
  const judged = (id: string, formula: string): { holds: boolean | undefined; messages: string[] } => {
    const controller = form(id, formula);
    const runtime = runtimeFor(definitionOf(controller));
    runtime.addRow("items");
    runtime.addRow("parts");
    for (const path of ["twin", "free", "items[0].r", "items[0].twin", "items[0].box.x", "parts[0].p"]) {
      runtime.setValue(path, 5);
    }
    return { holds: holds(runtime, id), messages: said(controller).map((entry) => entry.message) };
  };

  it("warns of none that has an answer", () => {
    for (const [id, formula] of [
      ["cell", "row.r > 1"],
      ["cell", "row.box.x > 1"],
      ["cell", "free > 1"],
      ["inner", "row.p > 1"],
      ["out", 'max(pluck(items, "r")) > 1'],
      ["out", "items.0.r > 1"],
      ["out", "`items[0].r` > 1"],
      ["out", "count(items) > 0"],
      ["out", "count(parts) = 1"],
      ["out", "free > 1"],
      // Stored on the form where the row's field of this id would be, so the id is answered there.
      ["out", "twin > 1"]
    ] as const) {
      expect(judged(id, formula), `${id}: ${formula}`).toEqual({ holds: true, messages: [] });
    }
    expect(said(form("out", 'host.rate = "x" or free = 1'))).toEqual([]);
  });

  it("warns once of each that has none, with the read that has one", () => {
    for (const [id, formula, instead] of [
      ["out", "rate > 1", 'pluck(items, "r") reads them all.'],
      ["out", "x > 1", 'pluck(items, "box.x") reads them all.'],
      ["out", "p > 1", 'pluck(parts, "p") reads them all.'],
      ["cell", "rate > 1", "Write row.r instead."],
      ["inner", "rate > 1", 'pluck(items, "r") reads them all.']
    ] as const) {
      const { holds: held, messages } = judged(id, formula);
      expect(held, `${id}: ${formula}`).toBe(false);
      expect(messages, `${id}: ${formula}`).toHaveLength(1);
      expect(messages[0]).toContain(instead);
    }
  });

  it("tells a group in the row to read the row, and a grid in it, which reads no row of the outer one, the column", () => {
    const controller = rowBuilder(
      grid("items", [
        field("rate"),
        { ...group("fieldset", "set", [field("a")]), rules: { visibleWhen: "rate > 1" } as never },
        grid("parts", [field("p")], { visibleWhen: "rate > 1", minRows: "rate" })
      ])
    );
    expect(said(controller).map((entry) => entry.message)).toEqual([
      "SET's visibility rule reads rate, which never has an answer. Write row.rate instead.",
      rows("visibility rule", "PARTS").replace('"r"', '"rate"'),
      rows("minimum rows formula", "PARTS").replace('"r"', '"rate"')
    ]);
  });

  it("says of a rule that also reads what is no field that no field stores it, and nothing else twice", () => {
    const controller = form("out", "rate > 1 or ghost = 1 or rate < 0");
    expect(said(controller).map((entry) => entry.code)).toEqual(["condition-reads-unowned", "reads-missing-field"]);
  });

  it("says nothing of step order where the field is in a grid on a later step, and does of the grid", () => {
    const step = (id: string, ...content: ReturnType<typeof field>[]): ReturnType<typeof field> => ({
      id,
      type: "step",
      configuration: { title: id },
      children: { content }
    });
    const codes = (rules: Record<string, unknown>): string[] => {
      const wizard: ReturnType<typeof field> = {
        id: "wizard",
        type: "steps",
        configuration: {},
        children: {
          content: [step("one", field("out", rules)), step("two", grid("items", [field("rate"), field("qty")]))]
        }
      };
      return said(rowBuilder(wizard)).map((entry) => entry.code);
    };
    expect(codes({ visibleWhen: "rate > 1 and qty > 1" })).toEqual(["condition-reads-unowned"]);
    expect(codes({ value: "rate * 2" })).toEqual(["calculation-reads-unowned"]);
    expect(codes({ visibleWhen: "count(items) > 1" })).toEqual(["reads-later-step"]);
  });
});
