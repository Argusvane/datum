// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../form-engine/builder/controller/builder-controller.js";
import { BuilderPreviewRuntime } from "../form-engine/builder/preview/builder-preview-runtime.js";
import { createTryIt } from "../form-engine/builder/web-component/try-it.js";
import type { ComponentNode } from "../form-engine/core/schema/types.js";

/*
 * Try it's Preview PDF on a page with no PDF mode loads the PDF support the host lends, then
 * renders. A host that takes the support away while it loads gets no provider put back on the
 * canvas's renderer, and no PDF.
 */

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const tree: ComponentNode = {
  id: "root",
  type: "form",
  configuration: {},
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
};

describe("Try it's Preview PDF while the host takes the PDF support away", () => {
  it("renders nothing and leaves the renderer without a provider", async () => {
    const canvas = document.createElement("div");
    const root = canvas.attachShadow({ mode: "open" });
    root.innerHTML = `<div data-try-panel></div>`;
    document.body.append(canvas);
    const controller = new BuilderController({ initialRoot: tree });
    const preview = new BuilderPreviewRuntime(tree, { locale: "en" });
    const renderPdf = vi.fn(async () => ({ bytes: new Uint8Array([1]), fileName: "form.pdf" }));
    const renderer: Record<string, unknown> = {
      notice: undefined,
      focusFirstError: () => undefined,
      revealComponent: () => undefined,
      setNotice: () => undefined,
      renderPdf
    };
    let arrive!: () => void;
    const provider = { id: "fake" };
    let lent: unknown = () => new Promise((resolve) => (arrive = () => resolve({ provider })));
    const tryIt = createTryIt({
      canvas,
      root: () => root,
      controller: () => controller,
      preview: () => preview,
      renderer: () => renderer as never,
      trySettings: () => controller,
      serverChecks: () => undefined,
      pdf: () => lent as never,
      mode: () => "interactive",
      setMode: () => undefined
    });
    tryIt.click([{ dataset: { tryPdf: "" } } as unknown as HTMLElement]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The host takes the support away: the canvas clears the renderer's provider.
    lent = undefined;
    renderer.pdfProvider = undefined;
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(renderer.pdfProvider).toBeUndefined();
    expect(renderPdf).not.toHaveBeenCalled();
  });
});
