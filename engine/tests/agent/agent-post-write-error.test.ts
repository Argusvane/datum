import { describe, expect, it, vi } from "vitest";

import { agentBuilder, refusalOf, uiStub } from "../fixtures/agent-builder.js";

/**
 * A write whose change landed and whose result then failed (a read of the tree after the write,
 * the page's announcement) used to answer a bare `internal`, worded as "try once more": a retry
 * of an add made it twice. The refusal now says the change was made, names what it touched and
 * says not to retry; an error before any change stays the plain `internal`.
 */

describe("an error after a builder write landed", () => {
  it("says the change was made, names the components and says not to retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const builder = agentBuilder({ ui: uiStub() });
    const controller = builder.controller;
    const write = controller.setProperties.bind(controller);
    // The edit is made, and then something fails: what a read of the tree after the write did on a tab named toString.
    vi.spyOn(controller, "setProperties").mockImplementation((edits) => {
      write(edits);
      throw new Error("tree view gone");
    });
    const refused = refusalOf(
      await builder.execute("set_properties", {
        edits: [{ componentId: "email", propertyPath: "label", value: "E-mail" }]
      })
    );
    expect(refused).toMatchObject({
      code: "internal",
      retryable: false,
      message: "The change was made, but the builder failed while reporting it: tree view gone",
      hint: "Do not retry: the change is in the builder and Undo takes it back. Call describe_builder to see where things stand.",
      details: { message: "tree view gone", changed: true, componentIds: ["email"] }
    });
    expect(builder.controller.getProperty("email", "label")).toBe("E-mail");
    expect(builder.controller.canUndo()).toBe(true);
  });

  it("stays the plain internal when nothing was changed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const builder = agentBuilder();
    vi.spyOn(builder.controller, "inspectorModel").mockImplementation(() => {
      throw new Error("inspector gone");
    });
    const refused = refusalOf(await builder.execute("get_component", { componentId: "email" }));
    expect(refused).toMatchObject({
      code: "internal",
      message: "inspector gone",
      details: { message: "inspector gone" }
    });
    expect(refused.details).not.toHaveProperty("changed");
  });
});
