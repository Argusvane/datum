import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BUILDER_DRAG_MIME_TYPE } from "../../form-engine/builder/drag-drop/html5-drag-drop.js";
import type { ComponentDefinition } from "../../form-engine/core/schema/contracts.js";

/**
 * A component's starting content is held to its own slots however it is placed: a drop from the
 * palette refuses what Add refuses, in the same words.
 */

const def = (type: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition =>
  ({ type, version: "1.0.0", capabilities: [], ...extra }) as unknown as ComponentDefinition;

const text = (id: string) => ({ id, type: "text", configuration: { label: id } });

/** A `pair` starts with `count` fields in a slot that takes two. */
function controller(count: number): BuilderController {
  return new BuilderController({
    componentTypes: [
      { type: "text", label: "Text" },
      { type: "pair", label: "Pair" }
    ],
    initialRoot: { id: "root", type: "form", configuration: {}, children: { content: [] } },
    componentDefinitions: [
      def("form", { children: { slots: [{ id: "content", multiple: true }] } }),
      def("text"),
      def("pair", {
        children: { slots: [{ id: "content", multiple: true, max: 2 }] },
        createDefault: () => ({
          id: "pair",
          type: "pair",
          configuration: {},
          children: { content: Array.from({ length: count }, (_, index) => text(`part_${index}`)) }
        })
      })
    ]
  });
}

function drop(ctrl: BuilderController): void {
  const payload = JSON.stringify({ kind: "template-component", component: { type: "pair", configuration: {} } });
  ctrl.applyDrop(
    { getData: (key: string) => (key === BUILDER_DRAG_MIME_TYPE ? payload : ""), setData: () => undefined },
    "root",
    "content",
    0
  );
}

const placed = (ctrl: BuilderController): string[] =>
  (ctrl.snapshot().children?.content ?? []).map((node) => node.type);

describe("dropping a component that arrives with children", () => {
  it("refuses one whose own slot does not take them, in the words Add uses", () => {
    const added = controller(3);
    expect(added.add("pair")).toBeUndefined();
    const dropped = controller(3);
    drop(dropped);
    expect(placed(dropped)).toEqual([]);
    expect(dropped.dropError).toMatch(/part_2 cannot go in .*reached max children 2/);
    expect(dropped.dropError).toBe(added.dropError);
    expect(dropped.canUndo()).toBe(false);
  });

  it("places one whose slot takes them", () => {
    const ctrl = controller(2);
    drop(ctrl);
    expect(placed(ctrl)).toEqual(["pair"]);
    expect(ctrl.dropError).toBeUndefined();
  });
});
