import { describe, expect, it } from "vitest";

import { agentBuilder, okOf, refusalOf } from "../fixtures/agent-builder.js";

/**
 * `add_components` took any object as a component's `collection`, so a `collectionPath` that is
 * no text (`42`) was written, and the structure check then refused the form at Save
 * (`component.collection.invalid`). Such a binding is now `bad-input` before anything is built.
 */

const section = (collection: unknown) => ({
  type: "fieldset",
  id: "rows",
  label: "Rows",
  collection,
  children: [{ type: "text", id: "name", label: "Name" }]
});

describe("add_components and replace_form with a collection binding", () => {
  it.each([42, true, { path: "x" }, ["x"]])("refuse a collectionPath of %j as bad-input", async (collectionPath) => {
    const builder = agentBuilder();
    const before = JSON.stringify(builder.controller.snapshot());
    expect(
      refusalOf(
        await builder.execute("add_components", { parentId: "root", components: [section({ collectionPath })] })
      )
    ).toMatchObject({
      code: "bad-input",
      details: {
        problems: [
          { key: "components[0].collection", expected: "a JSON object whose collectionPath, when given, is a text" }
        ]
      }
    });
    expect(JSON.stringify(builder.controller.snapshot())).toBe(before);
    expect(
      refusalOf(
        await agentBuilder().execute("replace_form", { components: [section({ collectionPath })], keep: ["submit"] })
      ).code
    ).toBe("bad-input");
  });

  it.each([{ collectionPath: "people" }, { collectionPath: "" }, {}])("take %j", async (collection) => {
    const builder = agentBuilder();
    okOf(await builder.execute("add_components", { parentId: "root", components: [section(collection)] }));
  });
});
