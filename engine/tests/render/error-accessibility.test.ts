import { describe, expect, it } from "vitest";

import { resolveFirstErrorFocusTarget } from "../../form-engine/render/core/error-accessibility.js";
import { ComponentTree } from "../../form-engine/core/tree/component-tree.js";

describe("error accessibility", () => {
  it("resolves first error focus with ancestor activation", () => {
    const tree = new ComponentTree({
      id: "root",
      type: "container",
      configuration: {},
      children: {
        children: [
          {
            id: "step1",
            type: "step",
            configuration: {},
            children: {
              content: [
                {
                  id: "tabA",
                  type: "tab",
                  configuration: {},
                  children: {
                    content: [{ id: "postalCode", type: "text", configuration: {} }]
                  }
                }
              ]
            }
          }
        ]
      }
    });

    const target = resolveFirstErrorFocusTarget(
      [
        {
          id: "e1",
          code: "validation.required",
          componentId: "postalCode",
          stage: "field",
          source: "client"
        }
      ],
      tree
    );

    expect(target?.componentId).toBe("postalCode");
    expect(target?.activateTabIds).toEqual(["tabA"]);
    expect(target?.activateStepIds).toEqual(["step1"]);
  });
});
