import { describe, expect, it } from "vitest";

import { agentBuilder, okOf, refusalOf } from "./fixtures/agent-builder.js";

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
