/**
 * Datum masks no answer: a `password` component's answer prints as text, as any other answer
 * does — in a field, a table row, a widget, a placeholder and a template mapping.
 */
import { describe, expect, it } from "vitest";

import type { PdfGeneratedLayout, PdfTemplateLayout } from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { FormState } from "../../form-engine/core/state/form-state.js";
import type { DataSourceResolver } from "../../form-engine/render/core/component-options.js";
import { buildPdfRenderModel } from "../../form-engine/render/pdf/pdf-render-model.js";
import { runsText, walkPdfBlocks, type PdfBlock } from "../../form-engine/render/pdf/pdf-document.js";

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

function printed(blocks: PdfBlock[]): string {
  const out: string[] = [];
  walkPdfBlocks(blocks, (block) => {
    if (block.kind === "labelValue") {
      out.push(runsText(block.value));
    } else if (block.kind === "paragraph" || block.kind === "heading") {
      out.push(runsText(block.runs));
    } else if (block.kind === "widget" && typeof block.field.value === "string") {
      out.push(block.field.value);
    }
  });
  return out.join("\n");
}

const form: ComponentNode = {
  id: "root",
  type: "form",
  configuration: { title: "T" },
  children: {
    content: [
      { id: "secret", type: "password", configuration: { label: "Password" } },
      { id: "name", type: "text", configuration: { label: "Name" } },
      {
        id: "logins",
        type: "dataGrid",
        configuration: { label: "Logins" },
        collection: { collectionPath: "logins" },
        children: {
          content: [
            { id: "user", type: "text", configuration: { label: "User" } },
            { id: "pin", type: "password", configuration: { label: "PIN" } }
          ]
        }
      }
    ]
  }
};

const values = { secret: "hunter2", name: "Ada", "logins[0].user": "ada", "logins[0].pin": "4321" };

describe("a password answer on paper", () => {
  it("prints as text in a field and a table row, and is written into a widget", async () => {
    const model = await buildPdfRenderModel(form, state(values), resolver);
    const text = printed(model.document?.blocks ?? []);
    expect(text).toContain("hunter2");
    expect(text).toContain("4321");
    expect(text).not.toContain("••••");

    const layout: PdfGeneratedLayout = {
      id: "l",
      kind: "generated",
      root: {
        id: "d",
        type: "pdf-document",
        configuration: {},
        children: {
          body: [
            { id: "f", type: "pdf-field", configuration: { componentId: "secret", rendition: "field" } },
            { id: "t", type: "pdf-text", configuration: { text: "{{name}}: {{secret}}" } }
          ]
        }
      }
    };
    const fillable = await buildPdfRenderModel(form, state(values), resolver, {}, { layout });
    const fillableText = printed(fillable.document?.blocks ?? []);
    expect(fillableText).toContain("hunter2");
    expect(fillableText).toContain("Ada: hunter2");
  });

  it("is written into a template field by any source", async () => {
    const layout: PdfTemplateLayout = {
      id: "t",
      kind: "template",
      template: { storage: "base64", name: "t.pdf", type: "application/pdf", size: 5, data: "JVBERi0=" },
      fields: [
        { pdfField: "ByComponent", source: { kind: "component", componentId: "secret" } },
        { pdfField: "ByPath", source: { kind: "path", path: "secret" } },
        { pdfField: "ByExpression", source: { kind: "expression", expression: 'concat(secret, "!")' } }
      ]
    };
    const model = await buildPdfRenderModel(form, state(values), resolver, {}, { layout });
    expect(model.fill!.values).toMatchObject({ ByComponent: "hunter2", ByPath: "hunter2", ByExpression: "hunter2!" });
  });
});
