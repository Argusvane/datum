import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import { formulaFunctionSignatures } from "../../form-engine/core/expressions/function-table.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import { stringifyComponentPath } from "../../form-engine/core/tree/component-path.js";
import { runKernel } from "../../form-engine/validation/wasm/portable-kernel.js";

/**
 * Try it judges a cell of a repeating section or a data grid row by row, as the live form and
 * the server do: an error on a cell hidden in its row is left out, a cell is held to its
 * `requiredWhen` read for that row, and its `validWhen` read for that row.
 */

const treeOf = (kind: "dataGrid" | "repeatingSection"): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        {
          id: "items",
          type: kind,
          configuration: { label: "Lines" },
          collection: { collectionPath: "items" },
          children: {
            content: [
              { id: "a", type: "checkbox", configuration: { label: "Flag" } },
              {
                id: "b",
                type: "text",
                configuration: { label: "Shown when flagged", required: true },
                rules: { visibleWhen: "row.a" }
              },
              {
                id: "c",
                type: "text",
                configuration: { label: "Required when flagged" },
                rules: { requiredWhen: "row.a" }
              },
              { id: "q", type: "number", configuration: { label: "Quantity" }, rules: { validWhen: "row.q <= 3" } }
            ]
          }
        }
      ]
    }
  }) as unknown as ComponentNode;

function tryItOver(tree: ComponentNode, preview: BuilderPreviewRuntime) {
  const controller = new BuilderController({ initialRoot: tree });
  return createTryIt({
    canvas: new EventTarget() as unknown as HTMLElement,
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
}

for (const kind of ["dataGrid", "repeatingSection"] as const) {
  describe(`Try it judges a row's cells by that row (${kind})`, () => {
    it("hides, requires and checks each row's cell as the server does", async () => {
      const tree = treeOf(kind);
      const preview = new BuilderPreviewRuntime(tree, { locale: "en" });
      const values = {
        "items[0].a": false,
        "items[0].q": 5,
        "items[1].a": true,
        "items[1].q": 2
      };
      for (const [key, value] of Object.entries(values)) {
        preview.setValue(key, value);
      }
      await tryItOver(tree, preview).submit();
      const tried = preview
        .errors()
        .map((error) => `${error.componentId}:${error.code}:${error.path ? stringifyComponentPath(error.path) : ""}`)
        .sort();
      expect(tried).toEqual(["b:required:items[1].b", "c:required:items[1].c", "q:rule:items[0].q"]);
      const server = runKernel(
        { formId: "f", values, locale: "en", form: tree } as never,
        [],
        undefined,
        formulaFunctionSignatures()
      ).errors.map((error) => `${error.componentId}:${error.code}:${error.path ?? ""}`);
      expect(server.sort()).toEqual(tried);
    });
  });
}
