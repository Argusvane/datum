import { describe, expect, it } from "vitest";

import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { buildContainerLayouts } from "../../form-engine/render/core/component-model.js";

/*
 * The container layouts are keyed by component id. A container whose id is `__proto__` (a
 * definition parsed from JSON can hold one) is an entry like any other: it does not replace the
 * result's prototype, so no other id reads its descriptor.
 */

describe("buildContainerLayouts with a container id of __proto__", () => {
  it("keeps the container as an own entry, and the result inherits nothing", () => {
    const root = JSON.parse(
      '{"id":"root","type":"form","configuration":{},"children":{"content":[{"id":"__proto__","type":"fieldset","configuration":{},"children":{"content":[{"id":"x","type":"text","configuration":{}}]}}]}}'
    ) as ComponentNode;
    const layouts = buildContainerLayouts(root);

    expect(Object.prototype.hasOwnProperty.call(layouts, "__proto__")).toBe(true);
    expect(Object.keys(layouts).sort()).toEqual(["__proto__", "root"]);
    expect(layouts["__proto__"]?.slotIds).toEqual(["content"]);
    expect((layouts as Record<string, unknown>)["slotIds"]).toBeUndefined();
    expect((layouts as Record<string, unknown>)["x"]).toBeUndefined();
  });
});
