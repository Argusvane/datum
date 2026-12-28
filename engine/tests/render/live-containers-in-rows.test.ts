// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { createDataGridFeature } from "../../form-engine/render/live/data-grid.js";
import { createTabsFeature } from "../../form-engine/render/live/tabs.js";
import { definitionOf, mounted, quiet, runtimeOf, unmountAll } from "../live-chrome-harness.js";

/*
 * Which adapter drew a container drawn once per row (`LiveForm.adapterOf`, `selfCheck().adapters`):
 * each instance has an entry of its own under its instance key, whatever kind of container it is,
 * and the component's id, which names no single instance there, answers the first one drawn.
 */

afterEach(unmountAll);

const text = (id: string) => ({ id, type: "text", configuration: { label: id } });
const definition = () =>
  definitionOf([
    {
      id: "items",
      type: "dataGrid",
      configuration: { label: "Items", initialRows: 0, layout: "stacked" },
      collection: { collectionPath: "items" },
      children: {
        content: [
          {
            id: "t",
            type: "tabs",
            configuration: { tabs: [{ id: "one", label: "One" }] },
            children: { one: [text("a")] }
          },
          { id: "g", type: "fieldset", configuration: { label: "Group" }, children: { content: [text("b")] } }
        ]
      }
    }
  ]);

async function twoRows() {
  quiet();
  const runtime = runtimeOf(definition());
  runtime.addRows("items", [{}, {}]);
  return mounted(definition(), { runtime, features: [createDataGridFeature(), createTabsFeature()] });
}

describe("the adapter record of a container in a row", () => {
  it("has an entry per row for tabs, as it has for a group and a field", async () => {
    const { form } = await twoRows();
    const keys = form.selfCheck().adapters.map((entry) => entry.key);
    const ending = (id: string) => keys.filter((key) => key.endsWith(id));
    expect(ending("g")).toHaveLength(2);
    expect(ending("a")).toHaveLength(2);
    expect(ending("t")).toHaveLength(2);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of ending("t")) {
      expect(form.adapterOf(key)).toMatchObject({ via: "tabs" });
    }
  });

  it("answers a component's id with its first instance, for each kind of node", async () => {
    const { form } = await twoRows();
    expect(form.adapterOf("t")).toMatchObject({ via: "tabs" });
    expect(form.adapterOf("g")).toMatchObject({ via: "fieldset" });
    expect(form.adapterOf("a")).toMatchObject({ via: "text" });
    expect(form.adapterOf("items")).toBeDefined();
    expect(form.adapterOf("missing")).toBeUndefined();
  });
});
