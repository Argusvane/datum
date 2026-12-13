import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { SLOW_FACTOR } from "../slow-machine.js";

/**
 * Where a component may move is worked out in about one walk of the form, not one per place:
 * the move dialog, the keyboard move mode, the agent's reads and every Move to ask for it, and
 * a form of a couple of thousand components with a hundred containers took seconds per ask
 * when each place tried the move on a copy of the whole form.
 */

/** `groups` containers of `per` text fields each: every fifth a data-scoping container, the rest panels. */
function wide(groups: number, per: number): ComponentNode {
  const content: ComponentNode[] = [];
  for (let g = 0; g < groups; g += 1) {
    const scoped = g % 5 === 0;
    content.push({
      id: `g${g}`,
      type: scoped ? "container" : "panel",
      configuration: { label: `Group ${g}` },
      children: {
        content: Array.from({ length: per }, (_, f) => ({
          id: `f${g}_${f}`,
          type: "text",
          configuration: { label: `Field ${g}.${f}`, ...(f === 0 ? { dataKey: "shared" } : {}) }
        }))
      }
    });
  }
  return { id: "root", type: "form", configuration: {}, children: { content } };
}

describe("moving a component in a large form", () => {
  it("lists every place, and moves to one, in well under the seconds it took", () => {
    // 100 containers of 20 fields: 2,100 components.
    const controller = new BuilderController({ initialRoot: wide(100, 20) });
    let started = performance.now();
    const targets = controller.moveTargets("f1_1");
    const listed = performance.now() - started;
    // Every group takes the field. `f1_0`, keyed `shared`, already shares `shared` with the panels'
    // first fields, so another panel or the top is no new clash; a data-scoping container's own
    // `shared` is.
    expect(targets).toHaveLength(101);
    const keyed = controller.moveTargets("f1_0").map((target) => target.parentId);
    expect(keyed).toContain("g2");
    expect(keyed).toContain("root");
    expect(keyed).not.toContain("g0");
    expect(keyed).not.toContain("g5");
    expect(keyed).toHaveLength(81);
    started = performance.now();
    expect(controller.moveTo("f1_1", "g99", 0)).toBe(true);
    const moved = performance.now() - started;
    // Before the fix: about 11 s for the list alone on 2,100 components.
    expect(listed).toBeLessThan(1000 * SLOW_FACTOR);
    expect(moved).toBeLessThan(1000 * SLOW_FACTOR);
  });
});
