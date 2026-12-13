// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PdfGeneratedLayout, PdfTemplateLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { RenderableRuntime } from "../../form-engine/render/core/runtime-render-bridge.js";

/**
 * A host that names the layout on the page (`layoutId`) hears when it cannot be opened: a template
 * layout whose designer fails to build is reported through `onError`, as every other failed build
 * is, and leaves no unhandled rejection behind.
 */

const CHUNK = "../../form-engine/builder/pdf-designer/pdf-designer-chunk.js";

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "Intake" },
  children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
};

const GENERATED: PdfGeneratedLayout = {
  id: "a",
  kind: "generated",
  name: "A",
  root: { id: "document", type: "pdf-document", configuration: {}, children: { body: [], header: [], footer: [] } }
};

const TEMPLATE: PdfTemplateLayout = {
  id: "paper",
  kind: "template",
  name: "Paper",
  template: { storage: "base64", name: "paper.pdf", type: "application/pdf", size: 3, data: "AAA=" },
  fields: []
};

const until = async (check: () => unknown): Promise<void> => {
  for (let tries = 0; tries < 400 && !check(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(check()).toBeTruthy();
};

function context() {
  const host = document.createElement("div");
  document.body.append(host);
  return {
    host,
    root: host.attachShadow({ mode: "open" }),
    showCanvasSurface: () => undefined,
    holdForInspector: (run: () => void) => (run(), true)
  };
}

describe("a layout the host names that cannot be opened", () => {
  afterEach(() => {
    vi.doUnmock(CHUNK);
    vi.resetModules();
  });

  async function modeWithBrokenTemplates() {
    vi.resetModules();
    vi.doMock(CHUNK, async (importOriginal) => ({
      ...(await importOriginal<typeof import("../../form-engine/builder/pdf-designer/pdf-designer-chunk.js")>()),
      createPdfTemplateDesigner: () => {
        throw new Error("the template designer cannot start");
      }
    }));
    const fresh = await import("../../form-engine/builder/pdf-designer/pdf-builder-mode.js");
    const errors: string[] = [];
    const m = fresh.createPdfBuilderMode({
      formRoot: () => FORM,
      runtime: () => ({}) as RenderableRuntime,
      pdf: { layouts: [GENERATED, TEMPLATE] },
      locale: () => "en",
      onError: (message) => errors.push(message)
    });
    await m.activate!(context());
    return { m, errors };
  }

  it("is reported through onError when layoutId names it", async () => {
    const { m, errors } = await modeWithBrokenTemplates();
    m.layoutId = "paper";
    await until(() => errors.length > 0);
    expect(errors).toEqual(["The layout could not be opened"]);
  });

  it("is reported through onError when layoutId is cleared and the default is a template", async () => {
    const { m, errors } = await modeWithBrokenTemplates();
    m.setDefaultLayout("paper");
    m.layoutId = undefined;
    await until(() => errors.length > 0);
    expect(errors).toEqual(["The layout could not be opened"]);
  });
});
