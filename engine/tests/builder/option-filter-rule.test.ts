import { describe, expect, it } from "vitest";

import { buildLogicModel } from "../../form-engine/builder/logic/logic-model.js";
import { NEW_RULE_KINDS } from "../../form-engine/builder/logic/logic-rule-kinds.js";
import { applicableRuleDescriptors } from "../../form-engine/builder/property-editor/rules-model.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { agentBuilder, contactRequestController, contactRequestRoot, okOf } from "../fixtures/agent-builder.js";

/**
 * An option filter (`rules.filter`) has no effect: the builder and its assistant tools offer none,
 * warn of one a form holds in one wording, and keep it until somebody takes it off.
 */

const WORDS =
  "An option filter has no effect: the form still offers every option. Remove it. To make the options depend on another answer, use a data source that reads that answer.";

/** The contact form with an option filter on its Topic field, which reads Full name. */
function filteredRoot(): ComponentNode {
  const root = contactRequestRoot();
  root.children!.content!.find((node) => node.id === "topic")!.rules = { filter: 'full_name != "x"' };
  return root;
}
const filtered = () => agentBuilder({ controller: contactRequestController({ root: filteredRoot() }) });
const filterOf = (builder: ReturnType<typeof filtered>): unknown =>
  builder.controller.snapshot().children!.content!.find((node) => node.id === "topic")!.rules?.filter;

describe("an option filter in the builder", () => {
  it("is offered to no type, by New rule or the Logic tab, and listed where a component holds one", () => {
    expect(NEW_RULE_KINDS).not.toContain("filter");
    const keys = (type: string, holdsFilter?: boolean): string[] =>
      applicableRuleDescriptors(type, holdsFilter === undefined ? {} : { holdsFilter }).map((entry) => entry.key);
    for (const type of ["select", "radio", "checkboxes", "text", "dataGrid"]) {
      expect(keys(type), type).not.toContain("filter");
      expect(keys(type, true), type).toContain("filter");
    }
  });

  it("is warned of once in Logic, naming every rule, and on its component without holding back a Save", () => {
    const { controller } = filtered();
    controller.setRules("email", { filter: "true" });
    const model = buildLogicModel(controller.snapshot());
    expect(model.diagnostics).toEqual([
      {
        code: "filter-no-effect",
        severity: "warning",
        message: WORDS,
        ruleIds: ["form:email:filter", "form:topic:filter"]
      }
    ]);
    expect(model.rules.find((rule) => rule.id === "form:topic:filter")).toMatchObject({
      kind: "filter",
      editable: true
    });
    expect(controller.notesOf("topic")).toEqual([{ target: "rules:filter", severity: "warning", message: WORDS }]);
    expect(controller.problemsOf("topic")).toEqual([]);
    controller.setRules("topic", undefined);
    controller.setRules("email", undefined);
    expect(controller.notesOf("topic")).toEqual([]);
    expect(buildLogicModel(controller.snapshot()).diagnostics).toEqual([]);
  });

  it("stays as written through another change, and follows a rename", () => {
    const { controller } = filtered();
    controller.setProperty("topic", "label", "Subject");
    expect(controller.snapshot().children!.content![2]!.rules).toEqual({ filter: 'full_name != "x"' });
    controller.renameId("full_name", "name");
    expect(controller.snapshot().children!.content![2]!.rules).toEqual({ filter: 'name != "x"' });
  });
});

describe("an option filter and the assistant's tools", () => {
  it("is refused by set_properties in the builder's words, and removed by null", async () => {
    const builder = filtered();
    const edit = (value: unknown, partial?: true) =>
      builder.execute("set_properties", {
        edits: [{ componentId: "topic", propertyPath: "rules.filter", value }],
        ...(partial ? { partial } : {})
      });
    for (const value of ["true", { formula: "true", run: "browser" }, { formula: "  " }]) {
      expect(await edit(value)).toMatchObject({ ok: false, code: "bad-input", message: WORDS });
    }
    expect(okOf(await edit("true", true)).skipped).toEqual([
      {
        componentId: "topic",
        propertyPath: "rules.filter",
        code: "bad-input",
        details: { problems: [{ key: "edits[0].value", expected: WORDS }] }
      }
    ]);
    expect(filterOf(builder)).toBe('full_name != "x"');
    expect(okOf(await edit(null)).written).toHaveLength(1);
    expect(filterOf(builder)).toBeUndefined();
  });

  it("is refused by add_components and replace_form", async () => {
    const builder = agentBuilder();
    for (const filter of ['value = "a"', { formula: "" }]) {
      const components = [{ type: "select", label: "City", options: ["A", "B"], rules: { filter } }];
      for (const tool of ["add_components", "replace_form"]) {
        expect(await builder.execute(tool, { components }), tool).toMatchObject({
          ok: false,
          code: "bad-input",
          message: WORDS,
          details: { problems: [{ key: "components[0].rules.filter", expected: WORDS }] }
        });
      }
    }
  });

  it("is reported by get_component and check_form, and no key a component takes", async () => {
    const builder = filtered();
    builder.controller.setProperty("topic", "data", { sourceId: "countries" });
    const read = okOf(await builder.execute("get_component", { componentId: "topic" }));
    expect(read.ruleKeys).not.toContain("filter");
    expect(read.rules).toMatchObject({ filter: { formula: 'full_name != "x"', parses: true } });
    expect(read.notes).toContainEqual({ target: "rules:filter", severity: "warning", message: WORDS });
    const checked = okOf(await builder.execute("check_form", {}));
    expect(checked.findings).toContainEqual(
      expect.objectContaining({ severity: "warning", propertyPath: "rules.filter", message: WORDS })
    );
    // Every fix takes the filter off, also where the finding is about a name its formula reads.
    builder.controller.setRules("topic", { filter: 'full_nam = "x"' });
    const again = okOf(await builder.execute("check_form", {})).findings as Array<Record<string, unknown>>;
    const about = again.filter((finding) => finding.propertyPath === "rules.filter");
    expect(about.map((finding) => finding.code).sort()).toEqual(["note", "unknownField"]);
    for (const finding of about) {
      expect(finding.fix).toBe('set_properties { componentId: "topic", propertyPath: "rules.filter", value: null }');
    }
    // A misspelt key is told the keys that do something.
    const wrong = await builder.execute("set_properties", {
      edits: [{ componentId: "topic", propertyPath: "rules.filters", value: "true" }]
    });
    expect(JSON.stringify(wrong)).not.toMatch(/filter,/);
  });
});
