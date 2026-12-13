import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import type { BuilderTrySubmitDetail } from "../../form-engine/builder/web-component/try-it-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * A data grid's `rules.minRows` / `rules.maxRows` hold in Try it as they hold in the form: the
 * preview refuses an Add past the rule's maximum, lends the renderer the bounds, and Try it's
 * checks count the rows against the rule's numbers, not only the grid's fixed ones.
 */

const tree: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "people", type: "number", configuration: { label: "People" } },
      {
        id: "guests",
        type: "dataGrid",
        configuration: { label: "Guests", initialRows: 1 },
        collection: { collectionPath: "guests" },
        rules: { minRows: "people", maxRows: "people + 1" },
        children: { content: [{ id: "guestName", type: "text", configuration: { label: "Name" } }] }
      }
    ]
  }
} as unknown as ComponentNode;

describe("Try it holds a data grid to its row rules", () => {
  it("lends the rule's bounds and refuses an Add past the rule's maximum", () => {
    const preview = new BuilderPreviewRuntime(tree, { locale: "en" });
    preview.setValue("people", 2);
    expect(preview.dataGridRowBounds().guests).toEqual({ minRows: 2, maxRows: 3 });
    preview.addRow("guests");
    preview.addRow("guests");
    expect(() => preview.addRow("guests")).toThrow(/most rows/);
  });

  it("ends a Submit invalid with too few rows for the rule's minimum", async () => {
    const controller = new BuilderController({ initialRoot: tree });
    const preview = new BuilderPreviewRuntime(tree, { locale: "en" });
    preview.setValue("people", 2);
    const canvas = new EventTarget() as unknown as HTMLElement;
    const seen: BuilderTrySubmitDetail[] = [];
    canvas.addEventListener("builder-try-submit", (event) =>
      seen.push((event as CustomEvent<BuilderTrySubmitDetail>).detail)
    );
    const tryIt = createTryIt({
      canvas,
      root: () => ({ querySelector: () => null }) as unknown as ShadowRoot,
      controller: () => controller,
      preview: () => preview,
      renderer: () =>
        ({
          notice: undefined,
          focusFirstError: () => undefined,
          focusNotice: () => undefined,
          revealComponent: () => undefined
        }) as never,
      trySettings: () => controller,
      serverChecks: () => undefined,
      pdf: () => undefined,
      mode: () => "interactive",
      setMode: () => undefined
    });
    await tryIt.submit();
    expect(seen.map((detail) => detail.outcome)).toEqual(["invalid"]);
    expect(preview.errors().map((error) => error.code)).toContain("rows.min");
  });
});
