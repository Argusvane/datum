import { describe, expect, it } from "vitest";

import { parseComponentPath, stringifyComponentPath } from "../../form-engine/core/tree/component-path.js";

describe("component path", () => {
  it("parses and stringifies row-scoped paths", () => {
    const path = parseComponentPath("addresses[1].postalCode");
    expect(path.segments).toHaveLength(2);
    expect(stringifyComponentPath(path)).toBe("addresses[1].postalCode");
  });
});
