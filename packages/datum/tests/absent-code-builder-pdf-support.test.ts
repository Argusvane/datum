import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Absent-code resilience and reuse for the PDF executor the builder bundle carries as a chunk
 * (`pdf.ts`, loaded through `builder-pdf-support.ts` when `pdf` names no module by URL): the
 * support, font pack included, is built once and shared by every preview; a chunk that cannot be
 * fetched reaches the page as `pdf.designer-failed` with a `ChunkLoadError` as its cause, and the
 * next use loads again. The chunk is mocked so a test can fail its import and count the builds.
 */
const control = vi.hoisted(() => ({ imports: 0, builds: 0, fail: 0 }));

vi.mock("../src/pdf.ts", () => {
  control.imports += 1;
  if (control.fail > 0) {
    control.fail -= 1;
    throw new Error("executor chunk gone");
  }
  return {
    createPdfSupport: async () => {
      control.builds += 1;
      return {
        provider: {
          id: "fake",
          abiVersion: "1.0.0",
          render: async () => ({
            bytes: new TextEncoder().encode("%PDF-fake"),
            pageCount: 1,
            pages: [],
            warnings: [],
            providerId: "fake"
          })
        }
      };
    }
  };
});

import "../src/builder.js";
import type { DatumFormBuilderElement } from "../src/builder.js";
import type { DatumErrorDetail } from "../src/support.js";

import { sampleDefinition, until } from "./helpers.js";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mount(setup: (element: DatumFormBuilderElement) => void): DatumFormBuilderElement {
  const element = document.createElement("datum-form-builder");
  // No page imagery: only the executor is under test.
  element.setAttribute("pdf-pages", "off");
  setup(element);
  document.body.append(element);
  return element;
}

describe("<datum-form-builder>'s bundled PDF executor", () => {
  // In this order: the module map keeps the executor once it has loaded, and so does the page's
  // support, so the failure is tried first.
  it("reports a chunk that cannot be fetched as pdf.designer-failed with a ChunkLoadError, and loads again on the next use", async () => {
    control.fail = 1;
    const errors: DatumErrorDetail[] = [];
    const element = mount((el) => {
      el.addEventListener("datum-error", (event) => errors.push((event as CustomEvent<DatumErrorDetail>).detail));
      el.definition = sampleDefinition();
    });
    await until(() => element.pdfMode);
    const imports = control.imports;

    await expect(element.pdfMode!.renderPdf()).rejects.toThrow(
      /^The PDF executor \(datum-builder-pdf-\*\.js\) could not be loaded: /
    );
    expect(errors.map((error) => error.code)).toEqual(["pdf.designer-failed"]);
    const cause = errors[0]!.cause as Error;
    expect(cause.name).toBe("ChunkLoadError");
    // The browser's own error is kept as the cause (here under the test runner's own wrapping).
    const chain: string[] = [];
    for (let link: unknown = cause.cause; link instanceof Error; link = link.cause) {
      chain.push(link.message);
    }
    expect(chain.join("\n")).toContain("executor chunk gone");

    // The failure was not kept: what the PDF side's Retry and a changed PDF setting do (assign the
    // side its support again) leads to a fresh load, which succeeds.
    element.pdfTheme = "default";
    const result = await element.pdfMode!.renderPdf();
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    // The failed import and the fresh one.
    expect(control.imports).toBe(imports + 2);
    expect(control.builds).toBe(1);
    expect(errors).toHaveLength(1);
  });

  it("builds the support once for every Try it preview, and for a PDF side given its support again", async () => {
    // No PDF side on the page: Try it's Preview PDF loads the executor itself.
    const alone = mount((el) => {
      el.setAttribute("hidden-workspaces", "pdf");
      el.definition = sampleDefinition();
    });
    await until(() => alone.builder?.tryPdf);
    expect(alone.pdfMode).toBeUndefined();
    const preview = alone.builder!.tryPdf as () => Promise<{ provider: unknown }>;
    const first = await preview();
    const builds = control.builds;
    const second = await preview();
    expect(second.provider).toBe(first.provider);

    const sided = mount((el) => {
      el.definition = sampleDefinition();
    });
    await until(() => sided.pdfMode);
    await sided.pdfMode!.renderPdf();
    sided.pdfTheme = "default";
    await sided.pdfMode!.renderPdf();
    expect(control.builds).toBe(builds);
  });
});
