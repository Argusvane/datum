import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { DefinitionInspectResponse, DefinitionProblem } from "../../form-engine/core/expressions/inspect.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { readTabDescriptors, tabSlotIds } from "../../form-engine/render/core/tab-slots.js";
import {
  formulaFunctionSignatures,
  FORMULA_FUNCTION_NAMES
} from "../../form-engine/core/expressions/function-table.js";
import { runInspect } from "../../form-engine/validation/wasm/portable-kernel.js";
import { WASM_ABI_VERSION } from "../../form-engine/validation/wasm/wasm-validation-host.js";
import { AGENT_BUILDER_DEFINITIONS, AGENT_BUILDER_PALETTE } from "../fixtures/agent-builder.js";

/**
 * A tab's id is the key of the slot its content lives in. An id a plain object already answers
 * (`constructor`, `toString`, `__proto__`) reads the prototype's member in place of the slot, so a
 * definition carrying one used to open in the builder and throw on its first tree view: anyone
 * who could hand an editor a definition could break the editor's builder. The structure check
 * refuses such ids, a repeated one and one outside the id grammar, and every reader of the tabs
 * list leaves them out.
 */

const signatures = formulaFunctionSignatures();
const builtins = [...FORMULA_FUNCTION_NAMES];

function check(definition: unknown): Extract<DefinitionInspectResponse, { op: "check" }> {
  const answer = runInspect({ abi: WASM_ABI_VERSION, op: "check", definition }, signatures, builtins);
  if (!answer.ok || answer.op !== "check") {
    throw new Error("not a check answer: " + JSON.stringify(answer));
  }
  return answer;
}

const tokens = (list: DefinitionProblem[]): string[] => list.map((problem) => `${problem.code}@${problem.where}`);

function tabsNode(tabs: unknown[], children: Record<string, ComponentNode[]> = {}, type = "tabs"): ComponentNode {
  return { id: "sections", type, configuration: { label: "Sections", tabs }, children } as ComponentNode;
}

function rootWith(node: ComponentNode): ComponentNode {
  return { id: "form", type: "form", configuration: {}, children: { content: [node] } };
}

function definitionWith(node: ComponentNode, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "f", version: "1", schemaVersion: "1", root: rootWith(node), ...extra };
}

const field = (id: string): ComponentNode => ({ id, type: "text", configuration: { label: id } });

describe("the structure check: tab ids", () => {
  it.each([
    ["constructor", [{ id: "constructor" }], "component.tab.id.prototype"],
    ["toString", [{ id: "toString" }], "component.tab.id.prototype"],
    ["hasOwnProperty", [{ id: "hasOwnProperty" }], "component.tab.id.prototype"],
    ["__proto__", JSON.parse('[{ "id": "__proto__" }]') as unknown[], "component.tab.id.prototype"],
    ["a space", [{ id: "a b" }], "component.tab.id.invalid"],
    ["a leading digit", [{ id: "1st" }], "component.tab.id.invalid"],
    ["no id", [{ label: "Untitled" }], "component.tab.id.invalid"],
    ["an id that is not text", [{ id: 5 }], "component.tab.id.invalid"],
    ["an entry that is not a record", ["one"], "component.tab.id.invalid"],
    ["a repeated id", [{ id: "one" }, { id: "one" }], "component.tab.id.duplicate"]
  ])("refuses %s, once for the container", (_name, tabs, code) => {
    const answer = check(definitionWith(tabsNode([...tabs, ...tabs])));
    expect(tokens(answer.structure)).toEqual([`${code}@root > content > sections`]);
    expect(answer.verdict).toBe("fail");
  });

  it("passes ids of the grammar, each once, and reads a type the kinds map draws as tabs", () => {
    expect(
      check(definitionWith(tabsNode([{ id: "one", label: "One" }, { id: "tab_2" }, { id: "Three-3" }]))).structure
    ).toEqual([]);
    const mapped = check(
      definitionWith(tabsNode([{ id: "toString" }], {}, "ds-tabs"), { kinds: { "ds-tabs": "tabs" } })
    );
    expect(tokens(mapped.structure)).toEqual(["component.tab.id.prototype@root > content > sections"]);
    // Any other type's `tabs` is a setting of its own, not slot ids.
    expect(check(definitionWith(tabsNode([{ id: "toString" }], {}, "fieldset"))).structure).toEqual([]);
  });
});

describe("readTabDescriptors: the ids every reader keys slots by", () => {
  it("leaves out an id the check refuses and a second tab with an id already read", () => {
    const node = tabsNode([
      { id: "one", label: "One" },
      { id: "toString", label: "T" },
      { id: "constructor" },
      { id: "a b" },
      { id: "one", label: "Again" },
      { id: "two" }
    ]);
    expect(readTabDescriptors(node)).toEqual([
      { id: "one", label: "One" },
      { id: "two", label: undefined }
    ]);
    expect(tabSlotIds(node)).toEqual(["one", "two"]);
  });
});

describe("a definition with such tab ids, opened in the builder", () => {
  it.each(["constructor", "toString", "hasOwnProperty", "valueOf"])("draws its tree view with a %s tab", (id) => {
    const controller = new BuilderController({
      initialRoot: rootWith(
        tabsNode(
          [
            { id, label: "Odd" },
            { id: "ok", label: "Fine" }
          ],
          { ok: [field("name")] }
        )
      ),
      componentDefinitions: AGENT_BUILDER_DEFINITIONS,
      componentTypes: AGENT_BUILDER_PALETTE
    });
    const view = controller.treeView();
    const sections = view.slots[0]?.children[0];
    expect(sections?.slots.map((slot) => [slot.slotId, slot.children.map((child) => child.id)])).toEqual([
      ["ok", ["name"]]
    ]);
  });
});
