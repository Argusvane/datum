import { describe, expect, it } from "vitest";

import { agentBuilder, okOf, refusalOf } from "../fixtures/agent-builder.js";

/**
 * `set_properties` normalises an option list written whole at `options` (a text becomes
 * `{ value, label }`, an entry of any other shape is refused). A write to one entry
 * (`options.2`, `options.0.value`) went around that and stored whatever it was given: a number,
 * a bare text, a value that is no text. The list such a write leaves is now judged as the whole
 * list would be, and must already be the options the runtime reads.
 */

const options = (builder: ReturnType<typeof agentBuilder>): unknown =>
  builder.controller.getProperty("topic", "options");

describe("set_properties on one option", () => {
  it.each([
    ["a bare text entry", "options.0", "Sales team"],
    ["a number entry", "options.1", 5],
    ["a number value", "options.0.value", 7],
    ["an entry with no value", "options.2", { label: "Other" }],
    ["a null entry", "options.0", null]
  ])("refuses %s as bad-input and writes nothing", async (_name, propertyPath, value) => {
    const builder = agentBuilder();
    const before = JSON.stringify(options(builder));
    const refused = refusalOf(
      await builder.execute("set_properties", { edits: [{ componentId: "topic", propertyPath, value }] })
    );
    expect(refused).toMatchObject({
      code: "bad-input",
      details: { problems: [{ key: "edits[0].value", expected: expect.stringMatching(/^an option written as/) }] }
    });
    expect(JSON.stringify(options(builder))).toBe(before);
  });

  it("writes an option where the component has no list as a list of that one option, as the whole list would be", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "full_name", propertyPath: "options.0", value: { value: "a", label: "A" } }]
      })
    );
    expect(builder.controller.getProperty("full_name", "options")).toEqual([{ value: "a", label: "A" }]);
  });

  it("refuses a label written where the component has no list, which would make an option with no value", async () => {
    const builder = agentBuilder();
    expect(
      refusalOf(
        await builder.execute("set_properties", {
          edits: [{ componentId: "full_name", propertyPath: "options.0.label", value: "A" }]
        })
      ).code
    ).toBe("bad-input");
    expect(builder.controller.getProperty("full_name", "options")).toBeUndefined();
  });

  it("writes an entry that is an option, a label and a text value", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("set_properties", {
        edits: [
          { componentId: "topic", propertyPath: "options.1.label", value: "Help" },
          { componentId: "topic", propertyPath: "options.2.value", value: "else" },
          { componentId: "topic", propertyPath: "options.3", value: { value: "billing", label: "Billing" } }
        ]
      })
    );
    expect(options(builder)).toEqual([
      { value: "sales", label: "Sales" },
      { value: "support", label: "Help" },
      { value: "else", label: "Other" },
      { value: "billing", label: "Billing" }
    ]);
  });
});

/**
 * Nothing `set_properties` writes leaves an empty slot in a list: a path steps into a list only
 * at an index up to the list's length as it stands when that edit applies (the next entry, or one
 * already there). The controller's own writes may land a little past the end; the agent's may not,
 * on any list. A list written whole is judged entry by entry, an empty slot included.
 */
describe("set_properties past the end of a list", () => {
  const option = { value: "press", label: "Press" };
  const gapRefusal = (list: string, length: number, index: number): Record<string, unknown> => ({
    code: "bad-input",
    details: {
      problems: [
        {
          key: "edits[0].propertyPath",
          expected: `an index of ${list} no greater than its length (${list} holds ${length} entries; index ${index} would leave empty slots before it): write the next entry at ${list}.${length}, or the whole list at ${list}`
        }
      ]
    }
  });

  it.each([
    ["topic", "options.5", 3, 5],
    ["full_name", "options.2", 0, 2]
  ] as const)("refuses %s's %s, the form left as it was", async (componentId, propertyPath, length, index) => {
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const refused = refusalOf(
      await builder.execute("set_properties", { edits: [{ componentId, propertyPath, value: option }] })
    );
    expect(refused).toMatchObject(gapRefusal("options", length, index));
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
    expect(builder.controller.canUndo()).toBe(false);
  });

  it("appends at the list's length", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "topic", propertyPath: "options.3", value: option }]
      })
    );
    expect((options(builder) as unknown[]).length).toBe(4);
    expect(JSON.stringify(options(builder))).not.toContain("null");
  });

  it("counts the entries an earlier edit of the same call adds", async () => {
    const builder = agentBuilder();
    okOf(
      await builder.execute("set_properties", {
        edits: [
          { componentId: "topic", propertyPath: "options.3", value: option },
          { componentId: "topic", propertyPath: "options.4", value: { value: "media", label: "Media" } }
        ]
      })
    );
    expect((options(builder) as Array<{ value: string }>).map((entry) => entry.value)).toEqual([
      "sales",
      "support",
      "other",
      "press",
      "media"
    ]);
  });

  it("holds every list to it, a header's parts too", async () => {
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const refused = refusalOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "root", propertyPath: "chrome.header.1", value: { id: "a", type: "text", text: "A" } }]
      })
    );
    expect(refused).toMatchObject(gapRefusal("chrome.header", 0, 1));
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "root", propertyPath: "chrome.header.0", value: { id: "a", type: "text", text: "A" } }]
      })
    );
    expect(builder.controller.getProperty("root", "chrome.header")).toEqual([{ id: "a", type: "text", text: "A" }]);
  });

  it.each([
    ["a null entry", [{ value: "a", label: "A" }, null]],
    // eslint-disable-next-line no-sparse-arrays
    ["an empty slot", [{ value: "a", label: "A" }, , { value: "b", label: "B" }]]
  ])("refuses a whole list with %s, keyed at the entry", async (_name, value) => {
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    const refused = refusalOf(
      await builder.execute("set_properties", { edits: [{ componentId: "topic", propertyPath: "options", value }] })
    );
    expect(refused).toMatchObject({
      code: "bad-input",
      details: { problems: [{ key: "edits[0].value[1]" }] }
    });
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
  });
});
