// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BuilderController } from "../../form-engine/builder/controller/builder-controller.js";
import {
  createPdfBuilderMode,
  type PdfBuilderMode,
  type PdfBuilderModeOptions
} from "../../form-engine/builder/pdf-designer/pdf-builder-mode.js";
import {
  confirmRemoteContent,
  resetRemoteImageConfirmations
} from "../../form-engine/builder/web-component/shared/remote-images.js";
import type { PdfConfiguration } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { FormState } from "../../form-engine/core/state/form-state.js";
import { ComponentTree } from "../../form-engine/core/tree/component-tree.js";
import type { RenderableRuntime } from "../../form-engine/render/core/runtime-render-bridge.js";
import type { PdfRenderProvider } from "../../form-engine/render/pdf/pdf-provider.js";
import { createFetchImageResolver } from "../../form-engine/render/pdf/pdf-service.js";

/**
 * The builder's PDF previews (the PDF workspace's Preview PDF, Try it's, an assistant's
 * `preview_pdf`) resolve a definition's pictures outside the page, through the support's image
 * resolver, where no guard on a drawing sees them. A picture from another origin is held there
 * too until the author agrees to load the form's remote content, and an allowed fetch sends no
 * referrer.
 */

const LAYOUT_IMAGE = "https://tracker.example/layout-image.png";
const FORM_IMAGE = "//tracker.example/form-image.png";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const FORM: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "Claim" },
  children: {
    content: [
      { id: "firstName", type: "text", configuration: { label: "First name" } },
      { id: "banner", type: "image", configuration: { src: FORM_IMAGE, alt: "Banner" } }
    ]
  }
};

function layout(...images: Array<{ id: string; src: string }>): PdfConfiguration {
  return {
    layouts: [
      {
        id: "paper",
        kind: "generated",
        name: "Paper",
        root: {
          id: "document",
          type: "pdf-document",
          configuration: {},
          children: {
            body: images.map(({ id, src }) => ({ id, type: "pdf-image", configuration: { src } })),
            header: [],
            footer: []
          }
        }
      }
    ]
  };
}

function runtimeOf(pdf: () => PdfConfiguration | undefined): RenderableRuntime {
  const state: FormState = {
    values: { firstName: "Ada" },
    touched: new Set(),
    dirty: new Set(),
    validation: { valid: true },
    submission: { status: "idle", attempts: 0 },
    navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
    locale: "en"
  };
  return {
    formRoot: () => FORM,
    state: () => state,
    errors: () => [],
    effectiveStatesMap: () => new Map(),
    requiredMap: () => new Map(),
    componentTree: () => new ComponentTree(FORM),
    resolveDataSource: async () => undefined,
    pdfConfiguration: pdf
  };
}

/** A kernel stand-in that keeps what it was asked to render. */
function provider(): PdfRenderProvider & {
  requests: Array<{ document: { resources: { images: Record<string, unknown> } } }>;
} {
  const requests: Array<{ document: { resources: { images: Record<string, unknown> } } }> = [];
  return {
    id: "fake",
    abiVersion: "1.0.0",
    requests,
    render: async (request: unknown) => {
      requests.push(request as (typeof requests)[number]);
      return {
        bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        pageCount: 1,
        pages: [],
        warnings: [],
        providerId: "fake"
      };
    }
  } as unknown as PdfRenderProvider & { requests: typeof requests };
}

let mode: PdfBuilderMode | undefined;

function modeOver(pdf: PdfConfiguration, fetchImpl: typeof fetch, options: Partial<PdfBuilderModeOptions> = {}) {
  const kernel = provider();
  const runtime = runtimeOf(() => mode?.pdfConfiguration);
  mode = createPdfBuilderMode({
    formRoot: () => structuredClone(FORM),
    runtime: () => runtime,
    support: { provider: kernel, images: createFetchImageResolver(fetchImpl) },
    locale: () => "en",
    pdf,
    ...options
  });
  return { mode, runtime, kernel };
}

const pngResponse = (): Response =>
  new Response(
    Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0)),
    { status: 200, headers: { "content-type": "image/png" } }
  );

const fetchedUrls = (spy: ReturnType<typeof vi.fn>): string[] => spy.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  resetRemoteImageConfirmations();
});

afterEach(() => {
  mode?.dispose?.();
  mode = undefined;
  resetRemoteImageConfirmations();
  document.body.replaceChildren();
});

describe("the builder's PDF previews hold a definition's remote pictures", () => {
  it("fetches no remote picture for the designer's preview, and says which one it left out", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const { mode, runtime } = modeOver(layout({ id: "img", src: LAYOUT_IMAGE }), fetchSpy as unknown as typeof fetch);

    const result = await mode.renderPdf({ layoutId: "paper", runtime });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "image.unresolved", message: expect.stringContaining(LAYOUT_IMAGE) })
    );
  });

  it("fetches no remote picture for Try it's render by the answers (the form's own image component)", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const { mode, runtime } = modeOver(layout({ id: "img", src: LAYOUT_IMAGE }), fetchSpy as unknown as typeof fetch);

    await mode.renderPdf({ byAnswers: true, runtime });
    // No layout at all: the layout the engine derives from the form, which draws its image component.
    mode.pdfConfiguration = { layouts: [] };
    const derived = await mode.renderPdf({ byAnswers: true, runtime });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(derived.warnings).toContainEqual(
      expect.objectContaining({ code: "image.unresolved", message: expect.stringContaining(FORM_IMAGE) })
    );
  });

  it("draws the pictures on the next render once the author agrees to load the form's remote content", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const form = new BuilderController();
    const { mode, runtime, kernel } = modeOver(
      layout({ id: "img", src: LAYOUT_IMAGE }),
      fetchSpy as unknown as typeof fetch,
      { form: () => form }
    );

    await mode.renderPdf({ layoutId: "paper", runtime });
    expect(fetchSpy).not.toHaveBeenCalled();

    confirmRemoteContent(form.remoteLoadToken());
    const result = await mode.renderPdf({ layoutId: "paper", runtime });

    expect(fetchedUrls(fetchSpy)).toEqual([LAYOUT_IMAGE]);
    // An allowed fetch does not tell the picture's host which page asked.
    expect(fetchSpy).toHaveBeenCalledWith(LAYOUT_IMAGE, expect.objectContaining({ referrerPolicy: "no-referrer" }));
    expect(result.warnings.filter((warning) => warning.code === "image.unresolved")).toEqual([]);
    expect(Object.values(kernel.requests.at(-1)!.document.resources.images)).toContainEqual({
      type: "image/png",
      data: PNG
    });
  });

  it("does not take another load's agreement", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const form = new BuilderController();
    const { mode, runtime } = modeOver(layout({ id: "img", src: LAYOUT_IMAGE }), fetchSpy as unknown as typeof fetch, {
      form: () => form
    });

    confirmRemoteContent(form.remoteLoadToken());
    // Another document loaded into the same controller.
    form.setOptions({ initialRoot: structuredClone(FORM) });
    await mode.renderPdf({ layoutId: "paper", runtime });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not carry the Form side's agreement to layouts assigned after it", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const form = new BuilderController();
    const { mode, runtime } = modeOver(layout({ id: "img", src: LAYOUT_IMAGE }), fetchSpy as unknown as typeof fetch, {
      form: () => form
    });

    confirmRemoteContent(form.remoteLoadToken());
    const other = "https://other-tracker.example/b.png";
    mode.pdfConfiguration = layout({ id: "img", src: other });
    const result = await mode.renderPdf({ layoutId: "paper", runtime });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "image.unresolved", message: expect.stringContaining(other) })
    );
  });

  it("does not carry it to layouts assigned on their own before the mode was made", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const form = new BuilderController();
    confirmRemoteContent(form.remoteLoadToken());
    const { mode, runtime } = modeOver(layout({ id: "img", src: LAYOUT_IMAGE }), fetchSpy as unknown as typeof fetch, {
      form: () => form,
      pdfAssigned: true
    });

    await mode.renderPdf({ layoutId: "paper", runtime });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("takes the Form side's agreement for layouts assigned before it, and for the next form's own layouts", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const form = new BuilderController();
    const { mode, runtime } = modeOver(layout(), fetchSpy as unknown as typeof fetch, { form: () => form });

    mode.pdfConfiguration = layout({ id: "img", src: LAYOUT_IMAGE });
    confirmRemoteContent(form.remoteLoadToken());
    await mode.renderPdf({ layoutId: "paper", runtime });
    expect(fetchedUrls(fetchSpy)).toEqual([LAYOUT_IMAGE]);

    // Another definition: the form loads first, then the mode starts over on its layouts.
    form.setOptions({ initialRoot: structuredClone(FORM) });
    mode.reseed({ pdf: layout({ id: "img", src: LAYOUT_IMAGE }), root: structuredClone(FORM) });
    await mode.renderPdf({ layoutId: "paper", runtime });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    confirmRemoteContent(form.remoteLoadToken());
    await mode.renderPdf({ layoutId: "paper", runtime });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("still draws a data URL picture and fetches a same-origin one, as before", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const sameOrigin = new URL("/logo.png", document.baseURI).href;
    const { mode, runtime, kernel } = modeOver(
      layout({ id: "inline", src: `data:image/png;base64,${PNG}` }, { id: "local", src: "/logo.png" }),
      fetchSpy as unknown as typeof fetch
    );

    const result = await mode.renderPdf({ layoutId: "paper", runtime });

    expect(fetchedUrls(fetchSpy)).toEqual(["/logo.png"]);
    expect(sameOrigin.startsWith(document.location.origin)).toBe(true);
    expect(result.warnings.filter((warning) => warning.code === "image.unresolved")).toEqual([]);
    const images = Object.values(kernel.requests.at(-1)!.document.resources.images);
    expect(images).toHaveLength(2);
    expect(images).toContainEqual({ type: "image/png", data: PNG });
  });
});

/** The mode on a shell's page and activated, its layout's designer up. */
async function modeOnPage(pdf: PdfConfiguration, fetchImpl: typeof fetch) {
  const made = modeOver(pdf, fetchImpl);
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.append(...(made.mode.overlays ?? []));
  await made.mode.activate!({
    host,
    root,
    showCanvasSurface: () => undefined,
    holdForInspector: (run: () => void) => (run(), true)
  } as never);
  for (let tries = 0; tries < 400 && !made.mode.ready; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(made.mode.ready).toBe(true);
  return { ...made, root };
}

describe("every builder path to a PDF preview holds them", () => {
  it("holds them in the dialog's preview, Try it's and an assistant's (previewReport)", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const { mode, runtime } = await modeOnPage(
      layout({ id: "img", src: LAYOUT_IMAGE }),
      fetchSpy as unknown as typeof fetch
    );

    await mode.previewPdf();
    await mode.tryIt!.pdf!.preview(runtime, { workspace: "form" });
    const report = await mode.previewReport({ layoutId: "paper" });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(report).toMatchObject({
      warnings: expect.arrayContaining([expect.objectContaining({ code: "image.unresolved" })])
    });
  });

  it("draws them once the author agrees on the layout's canvas", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const { mode } = await modeOnPage(layout({ id: "img", src: LAYOUT_IMAGE }), fetchSpy as unknown as typeof fetch);

    // The canvas's guard asks under the controller it draws: the open layout's designer's.
    confirmRemoteContent(mode.controller.remoteLoadToken());
    await mode.previewReport({ layoutId: "paper" });

    expect(fetchedUrls(fetchSpy)).toEqual([LAYOUT_IMAGE]);
  });
});

describe("createFetchImageResolver", () => {
  it("asks for a picture with no referrer", async () => {
    const fetchSpy = vi.fn(async () => pngResponse());
    const resolved = await createFetchImageResolver(fetchSpy as unknown as typeof fetch).resolve(LAYOUT_IMAGE);

    expect(resolved).toEqual({ type: "image/png", data: PNG });
    expect(fetchSpy).toHaveBeenCalledWith(LAYOUT_IMAGE, { referrerPolicy: "no-referrer" });
  });
});
