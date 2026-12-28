import { describe, expect, it } from "vitest";

import { runtimeComponentDefinitions } from "../src/runtime-components.js";
import { mergeComponentDefinitions, standardComponentDefinitions } from "../src/standard-components.js";

const named = (definitions: readonly { type: string; version: string }[]) =>
  definitions.map(({ type, version }) => ({ type, version }));

describe("the runtime's component list", () => {
  it("names the standard catalogue's types and versions, in its order", () => {
    expect(named(runtimeComponentDefinitions())).toEqual(named(standardComponentDefinitions()));
  });

  it("layers plugins and a host's own definitions as the full catalogue does", () => {
    const definition = (type: string, version: string) => ({
      type,
      version,
      createDefault: () => ({ id: type, type, configuration: {} }),
      capabilities: []
    });
    const registered = [definition("text", "2.0.0"), definition("rating", "1.0.0")];
    const extra = [definition("rating", "3.0.0")];
    const merged = runtimeComponentDefinitions(extra, registered);
    expect(named(merged)).toEqual(named(mergeComponentDefinitions(extra, registered)));
    expect(merged.find(({ type }) => type === "rating")).toBe(extra[0]);
  });
});
