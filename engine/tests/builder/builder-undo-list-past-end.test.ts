import { describe, expect, it } from "vitest";

import { agentBuilder, contactRequestController, okOf } from "../fixtures/agent-builder.js";

/**
 * A write at or past the end of a list lengthens it. Undoing the write puts the list back as it
 * was, at its old length, not with a hole where the new entry was (which reads back as `null`).
 */
const OPTIONS = [
  { value: "sales", label: "Sales" },
  { value: "support", label: "Support" },
  { value: "other", label: "Other" }
];

describe("undoing a write one past a list's end", () => {
  it("puts the list back at its length, for a whole entry and for a field of one", () => {
    const ctrl = contactRequestController();
    ctrl.setProperty("topic", "options.3", { value: "billing", label: "Billing" });
    ctrl.setProperty("topic", "options.5.label", "Later");
    expect(ctrl.getProperty("topic", "options")).toHaveLength(6);
    ctrl.undo();
    expect(ctrl.getProperty("topic", "options")).toEqual([...OPTIONS, { value: "billing", label: "Billing" }]);
    ctrl.undo();
    expect(ctrl.getProperty("topic", "options")).toEqual(OPTIONS);
    expect(JSON.parse(JSON.stringify(ctrl.snapshot()))).toEqual(
      JSON.parse(JSON.stringify(contactRequestController().snapshot()))
    );
    ctrl.redo();
    expect(ctrl.getProperty("topic", "options")).toEqual([...OPTIONS, { value: "billing", label: "Billing" }]);
  });

  it("still takes back only the entry's field when the entry was there", () => {
    const ctrl = contactRequestController();
    ctrl.setProperty("topic", "options.1.hint", "We answer in a day");
    ctrl.undo();
    expect(ctrl.getProperty("topic", "options")).toEqual(OPTIONS);
  });

  it("puts the list back through the agent's set_properties", async () => {
    const builder = agentBuilder();
    // A whole entry: the tool judges a write to one option as the list it leaves, and an entry with
    // a label and no value is refused.
    okOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "topic", propertyPath: "options.3", value: { value: "billing", label: "Billing" } }]
      })
    );
    expect(builder.controller.getProperty("topic", "options")).toHaveLength(4);
    okOf(await builder.execute("history", { action: "undo" }));
    expect(builder.controller.getProperty("topic", "options")).toEqual(OPTIONS);
  });
});
