import { describe, expect, it } from "vitest";

import { inspectorClashNotes, inspectorWarnings } from "../../form-engine/builder/property-editor/inspector-model.js";
import { builderText } from "../../form-engine/builder/logic/builder-texts.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { agentBuilder, okOf } from "../fixtures/agent-builder.js";
import { kernelCompileDefinition } from "../../form-engine/core/expressions/compile.js";
import { kernelParseFormula } from "../../form-engine/core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import { RulesSemanticStateResolver } from "../../form-engine/runtime/browser/runtime-orchestrator.js";
import {
  kernelResolveSemanticState,
  kernelTreeIndex,
  kernelValuePaths
} from "../../form-engine/validation/wasm/portable-kernel.js";

/**
 * The notes the inspector draws under a box when two settings clash: a tick a rule decides
 * instead of, a placeholder left as the only prompt on screen, a switch that has nothing to act
 * on. Each is advice worked out from the component as edited; none is a warning about the label,
 * so the assistant's check_form, which reports every one of those, reports none of these.
 */

const DISABLED_NOTE = builderText("inspector.clash.disabledByRule");
const PLACEHOLDER_NOTE = builderText("inspector.clash.placeholderOnly");
const FREE_NOTE = builderText("inspector.clash.freeWithoutSource");

function text(configuration: Record<string, unknown>, rules?: Record<string, unknown>): ComponentNode {
  return { id: "name", type: "text", configuration: { label: "Name", ...configuration }, ...(rules ? { rules } : {}) };
}

const targets = (node: ComponentNode): Array<[string, string]> =>
  inspectorClashNotes(node).map((note) => [note.fieldId, note.message]);

describe("a note when Disabled is ticked and an Enabled when rule is on", () => {
  it("sits under Disabled and under the rule, which decides instead of the tick", () => {
    expect(targets(text({ disabled: true }, { enabledWhen: "agree = true" }))).toEqual([
      ["disabled", DISABLED_NOTE],
      ["rules:enabledWhen", DISABLED_NOTE]
    ]);
    // A rule stored as an expression object is on too.
    expect(
      targets(text({ disabled: true }, { enabledWhen: { kind: "literal", value: true } })).map(([at]) => at)
    ).toEqual(["disabled", "rules:enabledWhen"]);
  });

  it("is on a container as on a field", () => {
    const panel: ComponentNode = {
      id: "box",
      type: "panel",
      configuration: { label: "Box", disabled: true },
      rules: { enabledWhen: "agree = true" },
      children: { content: [] }
    };
    expect(targets(panel).map(([at]) => at)).toEqual(["disabled", "rules:enabledWhen"]);
  });

  it("is not there without the tick, without the rule, or with a rule of blank text", () => {
    expect(targets(text({ disabled: true }))).toEqual([]);
    expect(targets(text({}, { enabledWhen: "agree = true" }))).toEqual([]);
    expect(targets(text({ disabled: false }, { enabledWhen: "agree = true" }))).toEqual([]);
    expect(targets(text({ disabled: true }, { enabledWhen: "  " }))).toEqual([]);
    // Another rule leaves the tick alone.
    expect(targets(text({ disabled: true }, { readonlyWhen: "agree = true" }))).toEqual([]);
  });
});

describe("a note when the label is hidden and a placeholder is the only prompt on screen", () => {
  it("sits under the Placeholder and under Hide label", () => {
    expect(targets(text({ hideLabel: true, placeholder: "Your name" }))).toEqual([
      ["placeholder", PLACEHOLDER_NOTE],
      ["hideLabel", PLACEHOLDER_NOTE]
    ]);
  });

  it("is not there with the label shown, without a placeholder, or with a description on screen", () => {
    expect(targets(text({ placeholder: "Your name" }))).toEqual([]);
    expect(targets(text({ hideLabel: true }))).toEqual([]);
    expect(targets(text({ hideLabel: true, placeholder: "  " }))).toEqual([]);
    expect(targets(text({ hideLabel: true, placeholder: "Your name", description: "As on your passport" }))).toEqual(
      []
    );
  });
});

describe("a note when answers are made free with no data source", () => {
  const choice = (data: Record<string, unknown>, options = [{ value: "a", label: "A" }]): ComponentNode => ({
    id: "pick",
    type: "select",
    configuration: { label: "Pick", options, data }
  });

  it("sits under the switch: only a data source's answers can be freed", () => {
    expect(targets(choice({ answersFree: true }))).toEqual([["data.answersFree", FREE_NOTE]]);
    expect(targets(choice({ answersFree: true }, []))).toEqual([["data.answersFree", FREE_NOTE]]);
  });

  it("is not there with a data source, or with the switch off", () => {
    expect(targets(choice({ answersFree: true, sourceId: "countries" }))).toEqual([]);
    expect(targets(choice({ answersFree: false }))).toEqual([]);
    expect(targets(choice({}))).toEqual([]);
  });
});

describe("the clash notes and the assistant's checks", () => {
  /** A form holding every clash at once, and nothing else check_form would remark on but its button. */
  function clashing(): ComponentNode {
    return {
      id: "root",
      type: "form",
      configuration: { title: "Clashes" },
      children: {
        content: [
          { id: "agree", type: "checkbox", configuration: { label: "Agree" } },
          {
            id: "name",
            type: "text",
            configuration: { label: "Name", disabled: true, hideLabel: true, placeholder: "Your name" },
            rules: { enabledWhen: "agree = true" }
          },
          {
            id: "pick",
            type: "select",
            configuration: { label: "Pick", options: [{ value: "a", label: "A" }], data: { answersFree: true } }
          },
          { id: "send", type: "button", configuration: { label: "Send", action: "submit" } }
        ]
      }
    };
  }

  it("are not warnings about the label", () => {
    for (const node of clashing().children!.content!) {
      expect(inspectorWarnings(node), node.id).toEqual([]);
    }
  });

  it("are not reported by check_form", async () => {
    const builder = agentBuilder({ root: clashing(), tests: null });
    const result = okOf(await builder.execute("check_form", {}));
    const messages = (result.findings as Array<{ message: string }>).map((finding) => finding.message);
    for (const note of [DISABLED_NOTE, PLACEHOLDER_NOTE, FREE_NOTE]) {
      expect(messages).not.toContain(note);
    }
    // Nor counted: the form is clean as far as the checks go.
    expect(result.clean).toBe(true);
  });
});

describe("what the Disabled note says holds in the form", () => {
  it("lets an Enabled when rule decide instead of the tick, in the browser and on the server alike", () => {
    const root: ComponentNode = {
      id: "form",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "v", type: "checkbox", configuration: { label: "Agree" } },
          { id: "x", type: "text", configuration: { label: "Name", disabled: true }, rules: { enabledWhen: "v" } }
        ]
      }
    };
    const { definition } = kernelCompileDefinition(
      root,
      undefined,
      undefined,
      kernelParseFormula,
      formulaFunctionSignatures()
    );
    const compiled = definition.root as ComponentNode;
    const index = kernelTreeIndex(compiled);
    const pathOf = kernelValuePaths(compiled);
    const node = index.nodeById.x!;
    for (const agreed of [true, false]) {
      const values = { v: agreed };
      const browser = new RulesSemanticStateResolver().resolve(node, {
        values,
        locale: "en",
        hostContext: {},
        valueOf: (id: string) => values[id as "v"],
        ancestorValuesFor: () => ({})
      });
      const server = kernelResolveSemanticState(node, values, values, pathOf, index.parentOf);
      expect(browser.disabled, `browser, agreed ${agreed}`).toBe(!agreed);
      expect(server.disabled, `server, agreed ${agreed}`).toBe(!agreed);
    }
  });
});
