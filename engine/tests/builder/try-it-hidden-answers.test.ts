import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import type {
  BuilderTrySubmitDetail,
  TryItServerChecks
} from "../../form-engine/builder/web-component/try-it-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * Try it's answers are the ones the form's Submit carries: an answer hidden under the default
 * `exclude-from-submission` is left out of the submission detail and of the server's checks'
 * request, as the form's runtime and the kernel leave it out; a `clear` one goes as empty.
 */

const tree: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: {
    content: [
      { id: "more", type: "checkbox", configuration: { label: "Tell us more" } },
      { id: "detail", type: "text", configuration: { label: "Detail" }, rules: { visibleWhen: "more = true" } },
      {
        id: "note",
        type: "text",
        configuration: { label: "Note", hiddenValueBehavior: "clear" },
        rules: { visibleWhen: "more = true" }
      },
      {
        id: "lines",
        type: "dataGrid",
        configuration: { label: "Lines", initialRows: 0 },
        collection: { collectionPath: "lines" },
        rules: { visibleWhen: "more = true" },
        children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
      }
    ]
  }
} as unknown as ComponentNode;

async function submitted(): Promise<{ detail: BuilderTrySubmitDetail; sent: Record<string, unknown> }> {
  const controller = new BuilderController({ initialRoot: tree });
  const preview = new BuilderPreviewRuntime(tree, { locale: "en" });
  preview.setValue("more", true);
  preview.setValue("detail", "typed while shown");
  preview.setValue("note", "also typed");
  preview.addRow("lines");
  preview.setValue("lines[0].sku", "A1");
  preview.setValue("more", false);
  const canvas = new EventTarget() as unknown as HTMLElement;
  const seen: BuilderTrySubmitDetail[] = [];
  canvas.addEventListener("builder-try-submit", (event) =>
    seen.push((event as CustomEvent<BuilderTrySubmitDetail>).detail)
  );
  const sent: Record<string, unknown>[] = [];
  const checks: TryItServerChecks = {
    run: async (request) => {
      sent.push(request.answers);
      return { valid: true, errors: [] } as never;
    }
  } as TryItServerChecks;
  const panel = {
    hidden: false,
    innerHTML: "",
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    getRootNode: () => ({})
  };
  const tryIt = createTryIt({
    canvas,
    root: () => ({ querySelector: () => panel }) as unknown as ShadowRoot,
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
    serverChecks: () => checks,
    pdf: () => undefined,
    mode: () => "interactive",
    setMode: () => undefined
  });
  tryIt.click([{ dataset: { tryServer: "" }, type: "checkbox", checked: true } as unknown as HTMLElement]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await tryIt.submit();
  return { detail: seen[0] as BuilderTrySubmitDetail, sent: sent[sent.length - 1] ?? {} };
}

describe("Try it's answers leave out what the form's Submit leaves out", () => {
  it("drops an excluded hidden answer and empties a cleared one, in the submission and the server's request", async () => {
    const { detail, sent } = await submitted();
    expect(detail.outcome).toBe("accepted");
    for (const answers of [detail.answers, sent]) {
      expect(answers).toHaveProperty("more", false);
      expect(answers).not.toHaveProperty("detail");
      expect(answers).not.toHaveProperty("lines");
      expect(answers.note).toBeUndefined();
    }
  });
});
