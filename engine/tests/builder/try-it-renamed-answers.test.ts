import { describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../../form-engine/builder/web-component/try-it.js";
import type { BuilderTrySubmitDetail } from "../../form-engine/builder/web-component/try-it-types.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * Try it's answers are the form's: an answer typed under a component the form no longer has (it
 * was renamed, or an Undo took it away) is kept by the preview, so taking the edit back brings
 * it back, but it is no answer of this form and is not in the submission Try it shows and sends.
 */

const form = (emailId: string): ComponentNode =>
  ({
    id: "root",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "full_name", type: "text", configuration: { label: "Full name" } },
        { id: emailId, type: "text", configuration: { label: "Email" } },
        {
          id: "lines",
          type: "dataGrid",
          configuration: { label: "Lines", initialRows: 0 },
          collection: { collectionPath: "lines" },
          children: { content: [{ id: "sku", type: "text", configuration: { label: "SKU" } }] }
        }
      ]
    }
  }) as ComponentNode;

async function submitted(preview: BuilderPreviewRuntime, root: ComponentNode): Promise<Record<string, unknown>> {
  const controller = new BuilderController({ initialRoot: root });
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
  return (seen[0] as BuilderTrySubmitDetail).answers;
}

describe("Try it's answers after a rename or an Undo", () => {
  it("leave out an answer under an id the form no longer has, and bring it back with the id", async () => {
    const preview = new BuilderPreviewRuntime(form("email"), { locale: "en" });
    preview.setValue("full_name", "Ada");
    preview.setValue("email", "ada@example.com");
    preview.addRow("lines");
    preview.setValue("lines[0].sku", "A1");
    preview.setFormRoot(form("contact"));
    const renamed = await submitted(preview, form("contact"));
    expect(renamed).not.toHaveProperty("email");
    expect(renamed).toMatchObject({ full_name: "Ada", lines: [{ sku: "A1" }] });
    // Undo: the id is back, and so is what was typed under it.
    preview.setFormRoot(form("email"));
    expect(await submitted(preview, form("email"))).toMatchObject({ full_name: "Ada", email: "ada@example.com" });
  });
});
