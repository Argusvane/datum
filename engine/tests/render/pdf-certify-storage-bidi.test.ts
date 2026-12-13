/**
 * The engine's half of these PDF checks: a `certify` the kernel does not know is
 * warned and kept so the kernel refuses to sign, never dropped; a picture or an attachment is
 * taken only from the storage its component names; an answer's stray controls are removed; a
 * theme's ruled lines are bounded.
 */
import { describe, expect, it } from "vitest";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { FormState } from "../../form-engine/core/state/form-state.js";
import { validatePdfLayout } from "../../form-engine/core/schema/pdf-layout-read.js";
import { resolvePdfSignatureConfiguration } from "../../form-engine/core/schema/pdf-signature-configuration.js";
import { ComponentRegistry } from "../../form-engine/registry/components/component-registry.js";
import { PdfRenditionRegistry } from "../../form-engine/registry/pdf/pdf-rendition-registry.js";
import type { DataSourceResolver } from "../../form-engine/render/core/component-options.js";
import { buildPdfRenderModel } from "../../form-engine/render/pdf/pdf-render-model.js";
import { createPdfRenditionResolver, type PdfRenditionContext } from "../../form-engine/render/pdf/pdf-renditions.js";
import type { FileAttachment } from "../../form-engine/core/schema/file-upload.js";
import { readPdfComponentStyle } from "../../form-engine/render/pdf/pdf-theme-merge.js";
import { stripAnswerBidi } from "../../form-engine/render/pdf/pdf-values.js";

function state(values: Record<string, unknown>): FormState {
  return {
    values,
    touched: new Set(),
    dirty: new Set(),
    validation: { valid: true },
    submission: { status: "idle", attempts: 0 },
    navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
    locale: "en"
  };
}

const resolver: DataSourceResolver = { resolveDataSource: async () => undefined };
const PNG1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("a layout's certify", () => {
  const form: ComponentNode = { id: "root", type: "form", configuration: {}, children: { content: [] } };
  const layoutWith = (certify: unknown) =>
    ({
      id: "g",
      kind: "generated",
      signature: { certify, reason: "Approve" },
      root: { id: "document", type: "pdf-document", configuration: {}, children: { body: [] } }
    }) as never;

  it.each(["FormFilling", true, "no-changes", 1])(
    "%j is warned and kept for the kernel to refuse, never dropped into an approval signature",
    async (certify) => {
      const model = await buildPdfRenderModel(form, state({}), resolver, {}, { layout: layoutWith(certify) });
      expect(model.warnings.map((w) => w.code)).toContain("signature.certify");
      expect(model.document?.signature?.certify).toBe(certify);
    }
  );

  it('maps the designer\'s "" (Approval signature) to no certification, with no warning', async () => {
    const model = await buildPdfRenderModel(form, state({}), resolver, {}, { layout: layoutWith("") });
    expect(model.warnings.map((w) => w.code)).not.toContain("signature.certify");
    expect(model.document?.signature).toBeDefined();
    expect(model.document?.signature?.certify).toBeUndefined();
    expect(resolvePdfSignatureConfiguration({ certify: "" })).toEqual({});
    expect(resolvePdfSignatureConfiguration({ certify: "noChanges" })).toEqual({ certify: "noChanges" });
  });

  it('validates "" as the approval signature and an unknown value as a problem', () => {
    const problems = (certify: unknown): string[] =>
      validatePdfLayout(layoutWith(certify)).filter((problem) => problem.includes("certify"));
    expect(problems("")).toEqual([]);
    expect(problems("FormFilling").length).toBe(1);
  });
});

describe("an upload's storage", () => {
  it("does not draw an inline picture on a field kept in a host's storage", async () => {
    const form: ComponentNode = {
      id: "root",
      type: "form",
      configuration: {},
      children: {
        content: [
          {
            id: "photo",
            type: "file",
            configuration: { label: "Photo", storage: "s3", pdf: { rendition: "image", attach: true } }
          }
        ]
      }
    };
    const value = [{ storage: "base64", name: "p.png", type: "image/png", size: 70, data: PNG1x1 }];
    const model = await buildPdfRenderModel(form, state({ photo: value }), resolver, {});
    expect(Object.keys(model.document!.resources.images)).toEqual([]);
    expect(model.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(["attachment.unresolved", "image.unavailable"])
    );

    const inline: ComponentNode = {
      ...form,
      children: {
        content: [{ id: "photo", type: "file", configuration: { label: "Photo", pdf: { rendition: "image" } } }]
      }
    };
    const drawn = await buildPdfRenderModel(inline, state({ photo: value }), resolver, {});
    expect(Object.keys(drawn.document!.resources.images)).toHaveLength(1);
  });

  it("attaches a plugin rendition's file only from the storage its component names (base64 by default)", async () => {
    const components = new ComponentRegistry();
    components.register({
      type: "evidence",
      version: "1.0.0",
      createDefault: () => ({ id: "e", type: "evidence", configuration: {} }),
      capabilities: [],
      pdf: {
        defaultRendition: "attach",
        renditions: [
          {
            id: "attach",
            render: (_node, context) => {
              const pdf = context as unknown as PdfRenditionContext;
              for (const file of pdf.model.value as FileAttachment[]) {
                pdf.addAttachment(file);
              }
              return [];
            }
          }
        ]
      }
    });
    const renditions = createPdfRenditionResolver({ components, renditions: new PdfRenditionRegistry() });
    const formWith = (configuration: Record<string, unknown>): ComponentNode => ({
      id: "root",
      type: "form",
      configuration: {},
      children: { content: [{ id: "ev", type: "evidence", configuration }] }
    });
    const files = [
      { storage: "s3", name: "remote.pdf", type: "application/pdf", size: 4, key: "k" },
      { storage: "base64", name: "inline.txt", type: "text/plain", size: 2, data: "aGk=" }
    ];
    const names = async (configuration: Record<string, unknown>) => {
      const model = await buildPdfRenderModel(
        formWith(configuration),
        state({ ev: files }),
        resolver,
        {},
        {
          renditions
        }
      );
      return {
        attached: (model.document?.attachments ?? []).map((file) => file.name),
        warnings: model.warnings.map((w) => w.code)
      };
    };
    const unnamed = await names({});
    expect(unnamed.attached).toEqual(["inline.txt"]);
    expect(unnamed.warnings).toContain("attachment.unresolved");
    expect((await names({ storage: "s3" })).attached).toEqual(["remote.pdf"]);
  });
});

describe("an answer's stray controls", () => {
  it("removes every C0 and C1 control but the tab, line feed and carriage return", () => {
    expect(stripAnswerBidi("a\u001cb\u001dc\u001ed\u001fe")).toBe("abcde");
    expect(stripAnswerBidi("a\u0000b\u0007c\u007fd\u0085e\u009ff")).toBe("abcdef");
    expect(stripAnswerBidi("line\none\ttab\r\n")).toBe("line\none\ttab\r\n");
  });
});

describe("a theme's ruled lines", () => {
  it("are a whole number from 1 to 50; more is dropped as invalid", () => {
    expect(readPdfComponentStyle({ ruledLines: 50 })).toEqual({ ruledLines: 50 });
    const problems: string[] = [];
    expect(
      readPdfComponentStyle({ ruledLines: 300_000 }, (key, expected) => problems.push(`${key}: ${expected}`))
    ).toEqual({});
    expect(problems).toEqual(["ruledLines: a whole number from 1 to 50"]);
  });
});
