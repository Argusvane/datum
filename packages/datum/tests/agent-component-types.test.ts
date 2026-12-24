import { describe, expect, it } from "vitest";

import { BuilderController } from "@argusvane/datum-engine";
import { agentBuilder, okOf } from "@argusvane/datum-engine/tests/fixtures/agent-builder";
import { standardComponentDefinitions, standardComponentTypes } from "../src/standard-components.js";

/** What the builder's assistant tools say of the component types this package ships. */

describe("list_component_types over the shipped components", () => {
  const shipped = (): BuilderController =>
    new BuilderController({
      initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
      componentTypes: standardComponentTypes(),
      componentDefinitions: standardComponentDefinitions()
    });

  it("every type id the tools' descriptions name exists", async () => {
    const builder = agentBuilder({ controller: shipped() });
    const listed = okOf(await builder.execute("list_component_types", {}));
    const known = new Set((listed.types as Array<{ type: string }>).map((type) => type.type));
    const add = JSON.stringify(builder.registrar.tools().find((tool) => tool.name === "add_components")?.inputSchema);
    const named = [
      ...(/from list_component_types \(([^…]+), …\)/u.exec(add)?.[1] ?? "").split(", "),
      ...[...add.matchAll(/"([\w-]+) only\."/gu)]
        .map((match) => match[1] as string)
        .filter((word) => word !== "Fields"),
      ...[...(listed.rules as { slots: string }).slots.matchAll(/(?:^|[.;] )([\w-]+)(?::| only| takes)/gu)].map(
        (match) => match[1] as string
      )
    ];
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((id) => !known.has(id))).toEqual([]);
  });

  it("detail 'full' comes in pages under the result limit, every type once", async () => {
    const builder = agentBuilder({ controller: shipped() });
    const all = okOf(await builder.execute("list_component_types", {})).types as Array<{ type: string }>;
    const seen: string[] = [];
    let offset: number | undefined = 0;
    let pages = 0;
    while (offset !== undefined) {
      const page = okOf(await builder.execute("list_component_types", { detail: "full", offset }));
      const types = page.types as Array<{ type: string; properties: unknown[] }>;
      expect(types.length).toBe(page.count);
      expect(types.every((type) => type.properties.length > 0)).toBe(true);
      seen.push(...types.map((type) => type.type));
      expect(page.truncated).toBe(page.nextOffset === undefined ? undefined : true);
      offset = page.nextOffset as number | undefined;
      pages += 1;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(all.map((type) => type.type));
    // A limit is still a limit.
    expect(okOf(await builder.execute("list_component_types", { detail: "full", limit: 1 })).nextOffset).toBe(1);
  });
});
