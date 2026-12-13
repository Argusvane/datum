/**
 * The engine's half of what a submitter's answers can no longer do in a PDF: carry invisible
 * direction characters, run a template source's answer into the author's words, point an upload at the
 * host's assets, or slip an executable past the attachment gate; and a theme's `__proto__` key
 * is nothing but a key.
 */
import { describe, expect, it } from "vitest";
import type { PdfFieldMapping, PdfTemplateLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { FormState } from "../../form-engine/core/state/form-state.js";
import { ComponentTree } from "../../form-engine/core/tree/component-tree.js";
import { bytesToBase64 } from "../../form-engine/core/schema/file-upload.js";
import type { RenderComponentModel } from "../../form-engine/render/core/component-model.js";
import type { RenderableRuntime } from "../../form-engine/render/core/runtime-render-bridge.js";
import type { PdfRenderRequest } from "../../form-engine/render/pdf/pdf-abi.js";
import { attachmentMimeType, sanitizeAttachmentName } from "../../form-engine/render/pdf/pdf-attachment-names.js";
import { refusedAttachmentType } from "../../form-engine/render/pdf/pdf-attachment-sniff.js";
import { createPdfTemplateResolver, type PdfRenderProvider } from "../../form-engine/render/pdf/pdf-provider.js";
import { renderFormPdf } from "../../form-engine/render/pdf/pdf-service.js";
import { resolveFieldMappings } from "../../form-engine/render/pdf/pdf-template.js";
import { mergeComponents, readPdfComponentStyle } from "../../form-engine/render/pdf/pdf-theme-merge.js";
import { stripAnswerBidi } from "../../form-engine/render/pdf/pdf-values.js";
import { renderTemplateText, templateSegmentsToRuns } from "../../form-engine/render/pdf/template-text.js";

const enc = (text: string): string => bytesToBase64(new TextEncoder().encode(text));

describe("an answer's direction characters", () => {
  it("are all removed: embeddings, overrides, isolates balanced or not, and the three marks", () => {
    expect(stripAnswerBidi("‏1111 ؜2222‎")).toBe("1111 2222");
    expect(stripAnswerBidi("⁧1111 2222⁩")).toBe("1111 2222");
    expect(stripAnswerBidi("a‮exe.txt")).toBe("aexe.txt");
    expect(stripAnswerBidi("שלום 12")).toBe("שלום 12");
  });

  it("a placeholder's value is an isolate run of its own, never merged with the author's words", () => {
    const rendered = renderTemplateText("Ref {{ref}} 100 200", { values: { ref: "A-7" } });
    expect(templateSegmentsToRuns(rendered.segments)).toEqual([
      { text: "Ref " },
      { text: "A-7", isolate: true },
      { text: " 100 200" }
    ]);
    expect(rendered.text).toBe("Ref A-7 100 200");
  });
});

function model(id: string, type: string, value: unknown): RenderComponentModel {
  return {
    id,
    type,
    valuePath: id,
    node: { id, type, configuration: {} },
    label: id,
    value,
    visible: true,
    errors: [],
    optionState: { componentId: id, status: "not-applicable", items: [] },
    classNames: []
  } as unknown as RenderComponentModel;
}

const templateLayout = (fields: Array<[string, unknown]>): PdfTemplateLayout => ({
  id: "tpl",
  kind: "template",
  template: { storage: "base64", name: "t.pdf", type: "application/pdf", size: 4, data: "JVBERg==" },
  fields: fields.map(([pdfField, source]) => ({ pdfField, source }) as PdfFieldMapping)
});

describe("a template source's answers keep to themselves", () => {
  it("wraps each answer of a template source in FSI…PDI; the other sources write the answer as it is", () => {
    const context = {
      modelsById: new Map([
        ["pin", model("pin", "password", "hunter2")],
        ["name", model("name", "text", "Ada")]
      ]),
      values: { pin: "hunter2", name: "Ada" },
      locale: "en",
      texts: { yes: "Yes", no: "No" }
    };
    const { values } = resolveFieldMappings(
      templateLayout([
        ["ByComponent", { kind: "component", componentId: "pin" }],
        ["ByPath", { kind: "path", path: "pin" }],
        ["ByTemplate", { kind: "template", text: "Ref {{name}} / {{pin}}" }],
        ["ByExpression", { kind: "expression", expression: 'concat(pin, "!")' }]
      ]),
      context
    );
    expect(values).toEqual({
      ByComponent: "hunter2",
      ByPath: "hunter2",
      ByTemplate: "Ref \u2068Ada\u2069 / \u2068hunter2\u2069",
      ByExpression: "hunter2!"
    });
  });

  it("looks a template source's value map up by the text without the marks", () => {
    const context = {
      modelsById: new Map([["name", model("name", "text", "Ada")]]),
      values: { name: "Ada" },
      locale: "en",
      texts: { yes: "Yes", no: "No" }
    };
    const layout: PdfTemplateLayout = {
      ...templateLayout([]),
      fields: [
        { pdfField: "Mapped", source: { kind: "template", text: "{{name}}" }, values: { Ada: "A" } },
        { pdfField: "Unmapped", source: { kind: "template", text: "Hi {{name}}" }, values: { Ada: "A" } }
      ] as PdfFieldMapping[]
    };
    const { values, warnings } = resolveFieldMappings(layout, context);
    expect(values.Mapped).toBe("A");
    expect(values.Unmapped).toBe("Hi \u2068Ada\u2069");
    expect(warnings.map((w) => w.code)).toEqual(["mapping.unmappedValue"]);
  });
});

describe("an upload is fetched only from the storage its field names", () => {
  const environment = { now: () => "2026-09-05T10:11:12.345Z", newDocumentId: () => "doc-1" };
  const formFor = (storage: string): ComponentNode => ({
    id: "claim",
    type: "form",
    configuration: { title: "Claim" },
    children: {
      content: [{ id: "evidence", type: "file", configuration: { label: "Evidence", storage, pdf: { attach: true } } }]
    }
  });
  function runtimeWith(form: ComponentNode, values: Record<string, unknown>): RenderableRuntime {
    const state: FormState = {
      values,
      touched: new Set(),
      dirty: new Set(),
      validation: { valid: true },
      submission: { status: "idle", attempts: 0 },
      navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
      locale: "en"
    };
    return {
      formRoot: () => form,
      state: () => state,
      errors: () => [],
      effectiveStatesMap: () => new Map(),
      requiredMap: () => new Map(),
      componentTree: () => new ComponentTree(form),
      resolveDataSource: async () => undefined
    };
  }
  async function render(form: ComponentNode, file: Record<string, unknown>, bytes = "FILE-BYTES") {
    const asked: Array<{ source: unknown; context: unknown }> = [];
    const templates = createPdfTemplateResolver({
      url: async (source, context) => {
        asked.push({ source, context });
        return new TextEncoder().encode(bytes);
      }
    });
    const requests: PdfRenderRequest[] = [];
    const provider: PdfRenderProvider = {
      id: "fake",
      abiVersion: "1.0.0",
      render: async (request) => {
        requests.push(request);
        return { bytes: new Uint8Array([0x25]), pageCount: 1, pages: [], warnings: [], providerId: "fake" };
      }
    };
    const result = await renderFormPdf(runtimeWith(form, { evidence: [file] }), { provider, templates, environment });
    return { asked, attachments: requests[0]!.document.attachments ?? [], warnings: result.warnings };
  }

  it("never asks the resolver for an envelope an inline field did not offer", async () => {
    const forged = { storage: "url", ref: "/templates/other.pdf", name: "e.pdf", type: "application/pdf", size: 10 };
    const { asked, attachments, warnings } = await render(formFor("base64"), forged);
    expect(asked).toEqual([]);
    expect(attachments).toEqual([]);
    expect(warnings.map((w) => w.code)).toContain("attachment.unresolved");
  });

  it("resolves an upload kept where its field keeps them, and tells the resolver it is one", async () => {
    const stored = { storage: "url", ref: "/uploads/1", name: "e.pdf", type: "application/pdf", size: 10 };
    const { asked, attachments } = await render(formFor("url"), stored);
    expect(asked).toEqual([
      { source: expect.objectContaining({ ref: "/uploads/1" }), context: { kind: "upload", componentId: "evidence" } }
    ]);
    expect(attachments).toHaveLength(1);
  });

  it("names only the declared size when a stored file's bytes disagree with it", async () => {
    const stored = { storage: "url", ref: "/uploads/1", name: "e.pdf", type: "application/pdf", size: 10 };
    const { warnings } = await render(formFor("url"), stored, "X".repeat(5000));
    const mismatch = warnings.find((w) => w.code === "file.sizeMismatch");
    expect(mismatch?.message).toContain("10 B");
    expect(mismatch?.message).not.toMatch(/4\.9 KB|5000|4\.88/);
  });
});

describe("the attachment gate", () => {
  it("reads a claimed type padded with invisible characters as the type it names", () => {
    const html = enc("Dear reviewer,\n<script>alert(1)</script>");
    for (const claim of ["text/html ", "﻿text/html", " application/javascript", "text/html　"]) {
      expect(refusedAttachmentType(claim, html, "statement"), JSON.stringify(claim)).toBeDefined();
      expect(attachmentMimeType(claim)).toMatch(/^(text\/html|application\/javascript)$/);
    }
  });

  it("refuses the names a desktop opens as a program, a shortcut, a macro document or a disk image", () => {
    for (const name of [
      "help.chm",
      "link.url",
      "launcher.desktop",
      "run.command",
      "explorer.scf",
      "app.appref-ms",
      "app.application",
      "console.msc",
      "addin.xll",
      "macro.docm",
      "sheet.xlsm",
      "tool.py",
      "page.shtm",
      "archive.webarchive",
      "disk.iso",
      "disk.vhdx",
      "x.settingcontent-ms",
      "invoice.ex­e",
      "invoice.exeㅤ"
    ]) {
      expect(refusedAttachmentType("application/octet-stream", enc("x"), name), name).toBeDefined();
    }
    expect(refusedAttachmentType("application/pdf", enc("%PDF-1.7"), "statement.pdf")).toBeUndefined();
  });

  it("strips invisible padding and direction marks from a name", () => {
    expect(sanitizeAttachmentName("re­portㅤ.pdf")).toBe("report.pdf");
    expect(sanitizeAttachmentName("doc 1‏ 2.pdf")).toBe("doc 1 2.pdf");
  });

  it("recognises a Windows executable whose PE header overlaps the DOS header", () => {
    const tiny = new Uint8Array(512);
    tiny[0] = 0x4d;
    tiny[1] = 0x5a;
    tiny[0x3c] = 0x04;
    tiny.set([0x50, 0x45, 0, 0], 4);
    expect(refusedAttachmentType("application/octet-stream", bytesToBase64(tiny), "photo.png")).toBeDefined();
    // "MZ" text that points at no PE header is not an executable.
    const text = new TextEncoder().encode("MZ is a postcode prefix".padEnd(128, " "));
    expect(refusedAttachmentType("text/plain", bytesToBase64(text), "notes.txt")).toBeUndefined();
  });
});

describe("a theme's prototype keys", () => {
  it("are never read as a style or a component type", () => {
    const style = readPdfComponentStyle(JSON.parse('{"__proto__":{"size":-40},"size":12}'));
    expect(Object.getPrototypeOf(style)).toBe(Object.prototype);
    expect(style.size).toBe(12);
    const components = mergeComponents(JSON.parse('{"__proto__":{"rendition":"x"},"text":{"rendition":"field"}}'));
    expect(Object.getPrototypeOf(components)).toBe(Object.prototype);
    expect(components.text?.rendition).toBe("field");
  });
});
