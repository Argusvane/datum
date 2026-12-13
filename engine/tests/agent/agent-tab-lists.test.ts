import { describe, expect, it } from "vitest";

import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { agentBuilder, contactRequestRoot, okOf, refusalOf } from "../fixtures/agent-builder.js";

/**
 * A tab set's tabs name its slots, so the builder's tools refuse a tab list the structure check
 * would refuse: an id outside the id grammar, a name every object has (`toString` used to be
 * written, then break every read of the tree and report `internal` though the write had landed),
 * or one two tabs share. `set_properties` judges the list a write leaves; `add_components` and
 * `replace_form` the one they are given. Nothing is written.
 */

function withTabs(): ComponentNode {
  const root = contactRequestRoot();
  root.children?.content?.unshift({
    id: "sections",
    type: "tabs",
    configuration: {
      label: "Sections",
      tabs: [
        { id: "tab_1", label: "One" },
        { id: "tab_2", label: "Two" }
      ]
    },
    children: { tab_1: [], tab_2: [] }
  });
  return root;
}

const TABS_EXPECTED = expect.stringMatching(/^a list of tabs, each/);

describe("set_properties on a tab set's tabs", () => {
  it.each([
    ["an id every object has", { propertyPath: "tabs.0.id", value: "toString" }],
    ["constructor", { propertyPath: "tabs.1.id", value: "constructor" }],
    ["an id with a space", { propertyPath: "tabs.0.id", value: "a b" }],
    ["an id another tab has", { propertyPath: "tabs.1.id", value: "tab_1" }],
    ["a whole list with a repeated id", { propertyPath: "tabs", value: [{ id: "x" }, { id: "x" }] }],
    ["a list that is not one", { propertyPath: "tabs", value: "tab_1" }],
    ["an entry with no id", { propertyPath: "tabs", value: [{ id: "tab_1" }, { label: "No id" }] }]
  ])("refuses %s as bad-input and writes nothing", async (_name, edit) => {
    const builder = agentBuilder({ root: withTabs() });
    const before = JSON.stringify(builder.controller.snapshot());
    const refused = refusalOf(
      await builder.execute("set_properties", {
        edits: [
          { componentId: "email", propertyPath: "label", value: "E-mail" },
          { componentId: "sections", ...edit }
        ]
      })
    );
    expect(refused).toMatchObject({
      code: "bad-input",
      details: { problems: [{ key: "edits[1].value", expected: TABS_EXPECTED }] }
    });
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
    expect(builder.controller.canUndo()).toBe(false);
  });

  it("writes a usable list, and a caption", async () => {
    const builder = agentBuilder({ root: withTabs() });
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "sections", propertyPath: "tabs.1.label", value: "Second" }]
      })
    );
    okOf(
      await builder.execute("set_properties", {
        edits: [
          {
            componentId: "sections",
            propertyPath: "tabs",
            value: [
              { id: "tab_1", label: "One" },
              { id: "tab_2", label: "Second" },
              { id: "tab_3", label: "Third" }
            ]
          }
        ]
      })
    );
    const sections = builder.controller.snapshot().children?.content?.[0];
    expect(sections?.configuration).toMatchObject({
      tabs: [{ id: "tab_1" }, { id: "tab_2", label: "Second" }, { id: "tab_3" }]
    });
    okOf(await builder.execute("get_form", {}));
  });
});

describe("add_components and replace_form with a tab set", () => {
  const tabsEntry = (tabs: unknown[]) => ({ type: "tabs", id: "sections", label: "Sections", configuration: { tabs } });

  it.each([
    ["toString", [{ id: "toString", label: "T" }]],
    ["a repeated id", [{ id: "one" }, { id: "one" }]],
    ["an id with a space", [{ id: "a b" }]]
  ])("refuses %s as bad-input on either tool", async (_name, tabs) => {
    const added = agentBuilder();
    const before = JSON.stringify(added.controller.snapshot());
    expect(
      refusalOf(await added.execute("add_components", { parentId: "root", components: [tabsEntry(tabs)] }))
    ).toMatchObject({
      code: "bad-input",
      details: { problems: [{ key: "components[0].configuration.tabs", expected: TABS_EXPECTED }] }
    });
    expect(JSON.stringify(added.controller.snapshot())).toBe(before);
    const replaced = agentBuilder();
    expect(
      refusalOf(await replaced.execute("replace_form", { components: [tabsEntry(tabs)], keep: ["submit"] }))
    ).toMatchObject({
      code: "bad-input",
      details: { problems: [{ key: "components[0].configuration.tabs", expected: TABS_EXPECTED }] }
    });
  });

  it("adds a tab set with usable ids", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("add_components", {
        parentId: "root",
        components: [
          tabsEntry([
            { id: "one", label: "One" },
            { id: "two", label: "Two" }
          ])
        ]
      })
    );
    okOf(await builder.execute("get_form", {}));
  });
});
