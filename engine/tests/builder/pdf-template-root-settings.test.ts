// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import { createPdfBuilderMode } from "../../form-engine/builder/pdf-designer/pdf-builder-mode.js";
import { validatePdfLayout, type PdfTemplateLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { PdfTemplateInfo } from "../../form-engine/render/pdf/pdf-abi.js";
import type { RenderableRuntime } from "../../form-engine/render/core/runtime-render-bridge.js";
import type { PdfRenderProvider } from "../../form-engine/render/pdf/pdf-provider.js";

/** The template root's settings never save a layout the next Open or a render would drop as unreadable. */

afterEach(() => {
  document.body.innerHTML = "";
});

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "Claim" },
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
};

const INSPECTION: PdfTemplateInfo = {
  pageCount: 1,
  pages: [{ index: 1, width: 612, height: 792 }],
  fields: [
    {
      name: "Name",
      kind: "text",
      page: 1,
      rect: { x: 10, y: 600, width: 120, height: 12 },
      readOnly: false,
      required: false
    }
  ],
  hasXfa: false,
  encrypted: false
};

const TEMPLATE = { storage: "base64", name: "paper.pdf", type: "application/pdf", size: 3, data: "AAA=" } as const;

const until = async (check: () => unknown): Promise<void> => {
  for (let tries = 0; tries < 400 && !check(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(check()).toBeTruthy();
};

async function open() {
  const form = new BuilderController({ initialRoot: structuredClone(FORM) });
  const layout: PdfTemplateLayout = {
    id: "paper",
    kind: "template",
    template: TEMPLATE,
    fields: [{ pdfField: "Name", source: { kind: "component", componentId: "name" } }]
  };
  const provider = {
    id: "fake",
    abiVersion: "1.0.0",
    inspect: async () => INSPECTION,
    render: async () => ({})
  } as unknown as PdfRenderProvider;
  const mode = createPdfBuilderMode({
    formRoot: () => structuredClone(form.snapshot()),
    form: () => form,
    runtime: () => ({}) as RenderableRuntime,
    pdf: { layouts: [layout], defaultLayoutId: "paper" },
    support: { provider }
  });
  const host = document.createElement("div");
  document.body.append(host);
  const context = {
    host,
    root: host.attachShadow({ mode: "open" }),
    showCanvasSurface: () => undefined,
    holdForInspector: (run: () => void) => (run(), true)
  };
  await mode.activate!(context);
  await until(
    () => mode.templateDesigner?.inspection !== undefined && mode.controller.snapshot().children?.widgets?.length === 1
  );
  const root = mode.controller.snapshot().id;
  return { mode, root, layout: () => mode.layouts.find((entry) => entry.id === "paper") as PdfTemplateLayout };
}

describe("a template layout's root settings", () => {
  it("holds back an attachment name with a path in it, which would make the layout unreadable", async () => {
    const { mode, root, layout } = await open();
    mode.controller.setDraftProperty(root, "conformance.attachment.name", "export/submission.json");
    expect(mode.controller.problemsOf(root)).toEqual([
      { target: "conformance.attachment.name", message: expect.stringContaining("/") }
    ]);
    expect(mode.controller.commitDraft(root)).toBe(false);
    expect(layout().conformance).toBeUndefined();
    expect(validatePdfLayout(layout())).toEqual([]);

    mode.controller.setDraftProperty(root, "conformance.attachment.name", "submission.json");
    expect(mode.controller.problemsOf(root)).toEqual([]);
    expect(mode.controller.commitDraft(root)).toBe(true);
    expect(layout().conformance).toEqual({ attachment: { name: "submission.json" } });
  });

  it("leaves a blank signature field or attachment name unset rather than save one no reader takes", async () => {
    const { mode, root, layout } = await open();
    mode.controller.setProperty(root, "signature.field", "  ");
    mode.controller.setProperty(root, "signature.required", true);
    mode.controller.setProperty(root, "conformance.attachment.name", " ");
    mode.controller.setProperty(root, "conformance.attachData", true);
    expect(layout().signature).toEqual({ required: true });
    expect(layout().conformance).toEqual({ attachData: true });
    expect(validatePdfLayout(layout())).toEqual([]);
  });
});
