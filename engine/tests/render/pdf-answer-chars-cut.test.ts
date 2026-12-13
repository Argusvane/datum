/**
 * `limits.answerChars` reaches every answer a PDF draws: a stored choice answer no option lists
 * (drawn as a chosen item labelled by its value), a `pdf-text` expression's result, and a
 * template layout's `template` and `expression` sources. Each is cut with ` […]` and
 * `render.truncated` warns only when something was left out.
 */
import { describe, expect, it } from "vitest";
import type {
  PdfFieldMapping,
  PdfGeneratedLayout,
  PdfTemplateLayout
} from "../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";
import type { RenderComponentModel } from "../../form-engine/render/core/component-model.js";
import { walkPdfBlocks, type PdfBlock } from "../../form-engine/render/pdf/pdf-document.js";
import { buildPdfRenderModel } from "../../form-engine/render/pdf/pdf-render-model.js";
import { resolveFieldMappings } from "../../form-engine/render/pdf/pdf-template.js";
import { cutPdfAnswer } from "../../form-engine/render/pdf/pdf-values.js";

const state = (values: Record<string, unknown>) =>
  ({
    values,
    touched: new Set(),
    dirty: new Set(),
    validation: { valid: true },
    submission: { status: "idle", attempts: 0 },
    navigation: { mode: "normal", visitedSteps: new Set(), completedSteps: new Set() },
    locale: "en"
  }) as never;

const resolver = { resolveDataSource: async () => undefined };

const petsForm = (type: string): ComponentNode => ({
  id: "root",
  type: "form",
  configuration: { title: "T" },
  children: {
    content: [{ id: "pets", type, configuration: { label: "Pets", options: [{ value: "cat", label: "Cat" }] } }]
  }
});

function blocksOf(blocks: readonly PdfBlock[]): PdfBlock[] {
  const out: PdfBlock[] = [];
  walkPdfBlocks(blocks, (block) => out.push(block));
  return out;
}

function checklistLabels(blocks: readonly PdfBlock[]): string[] {
  const list = blocksOf(blocks).find((b) => b.kind === "checklist") as Extract<PdfBlock, { kind: "checklist" }>;
  return list.items.map((item) => item.label);
}

const generated = (answerChars: number, body: ComponentNode[]): PdfGeneratedLayout => ({
  id: "g",
  kind: "generated",
  root: {
    id: "document",
    type: "pdf-document",
    configuration: { limits: { answerChars } },
    children: { body }
  }
});

describe("an unlisted choice answer", () => {
  it("is cut to limits.answerChars, and the truncation it reports is what the checklist draws", async () => {
    const huge = "x".repeat(150_000);
    const model = await buildPdfRenderModel(petsForm("checkboxes"), state({ pets: [huge, `${huge}y`] }), resolver);
    const labels = checklistLabels(model.document!.blocks);
    expect(labels[0]).toBe("Cat");
    expect(labels[1]).toBe(`${"x".repeat(20_000)} […]`);
    expect(labels[2]).toBe("[…]");
    expect(model.warnings.filter((w) => w.code === "render.truncated")).toHaveLength(1);
  });

  it("shares the budget with the other chosen answers, as the answer's text does", async () => {
    const pets = ["cat", "a".repeat(30), "b".repeat(30)];
    const model = await buildPdfRenderModel(
      petsForm("checkboxes"),
      state({ pets }),
      resolver,
      {},
      {
        layout: generated(50, [{ id: "f", type: "pdf-field", configuration: { componentId: "pets" } }])
      }
    );
    // "Cat, " + 30 a's + ", " leaves 13 characters for the b's.
    expect(checklistLabels(model.document!.blocks)).toEqual(["Cat", "a".repeat(30), `${"b".repeat(13)} […]`]);
    expect(model.warnings.map((w) => w.code)).toContain("render.truncated");
  });

  it("is drawn whole, with no warning, within the limit", async () => {
    const model = await buildPdfRenderModel(petsForm("checkboxes"), state({ pets: ["dog", "cat"] }), resolver);
    expect(checklistLabels(model.document!.blocks)).toEqual(["Cat", "dog"]);
    expect(model.warnings.map((w) => w.code)).not.toContain("render.truncated");
  });

  it("is cut where a dropdown widget draws it: as text after the field, never as an option", async () => {
    const model = await buildPdfRenderModel(
      petsForm("select"),
      state({ pets: "z".repeat(100) }),
      resolver,
      {},
      {
        layout: generated(40, [
          { id: "f", type: "pdf-field", configuration: { componentId: "pets", rendition: "field" } }
        ])
      }
    );
    const all = blocksOf(model.document!.blocks);
    const widget = all.find((b) => b.kind === "widget") as Extract<PdfBlock, { kind: "widget" }>;
    expect(widget.field.options?.map((option) => option.label)).toEqual(["Cat"]);
    const text = all.find((b) => b.kind === "paragraph" && b.componentId === "pets") as Extract<
      PdfBlock,
      { kind: "paragraph" }
    >;
    expect(text.runs.map((run) => run.text).join("")).toBe(`${"z".repeat(40)} […]`);
    expect(model.warnings.map((w) => w.code)).toContain("render.truncated");
  });
});

describe("a pdf-text expression's result", () => {
  it("is cut to limits.answerChars with the marker and warns", async () => {
    const form: ComponentNode = {
      id: "root",
      type: "form",
      configuration: { title: "T" },
      children: { content: [{ id: "name", type: "text", configuration: { label: "Name" } }] }
    };
    const model = await buildPdfRenderModel(
      form,
      state({ name: "n".repeat(500) }),
      resolver,
      {},
      {
        layout: generated(60, [
          {
            id: "t",
            type: "pdf-text",
            configuration: {
              expression: {
                kind: "call",
                name: "concat",
                args: [
                  { kind: "path", path: "name" },
                  { kind: "path", path: "name" }
                ]
              }
            }
          }
        ])
      }
    );
    const paragraph = blocksOf(model.document!.blocks).find((b) => b.kind === "paragraph") as Extract<
      PdfBlock,
      { kind: "paragraph" }
    >;
    expect(paragraph.runs).toEqual([{ text: `${"n".repeat(60)} […]`, isolate: true }]);
    expect(model.warnings).toContainEqual(expect.objectContaining({ code: "render.truncated", componentId: "t" }));
  });
});

describe("a template layout's sources", () => {
  const model = (id: string, value: unknown) =>
    ({
      id,
      type: "text",
      value,
      valuePath: id,
      label: id,
      optionState: { items: [] },
      node: { id, type: "text" }
    }) as unknown as RenderComponentModel;
  const layout = (fields: Array<[string, unknown]>): PdfTemplateLayout => ({
    id: "tpl",
    kind: "template",
    template: { storage: "base64", name: "t.pdf", type: "application/pdf", size: 4, data: "JVBERg==" },
    fields: fields.map(([pdfField, source]) => ({ pdfField, source }) as PdfFieldMapping)
  });
  const context = (answerChars?: number) => ({
    modelsById: new Map([["name", model("name", "y".repeat(100))]]),
    values: { name: "y".repeat(100) },
    locale: "en",
    texts: { yes: "Yes", no: "No" },
    ...(answerChars !== undefined ? { answerChars } : {})
  });

  it("cut a template source inside the answer's isolate, and an expression's result, with the marker", () => {
    const { values, warnings } = resolveFieldMappings(
      layout([
        ["ByTemplate", { kind: "template", text: "Ref {{name}} end" }],
        ["ByExpression", { kind: "expression", expression: "concat(name, name)" }],
        ["Short", { kind: "template", text: "Hi" }]
      ]),
      context(20)
    );
    expect(values.ByTemplate).toBe(`Ref ⁨${"y".repeat(16)}⁩ […]`);
    expect(values.ByExpression).toBe(`${"y".repeat(20)} […]`);
    expect(values.Short).toBe("Hi");
    expect(warnings.map((w) => w.code)).toEqual(["render.truncated", "render.truncated"]);
  });

  it("default to the 20,000-character limit", () => {
    const big = "q".repeat(30_000);
    const { values, warnings } = resolveFieldMappings(layout([["E", { kind: "expression", expression: "big" }]]), {
      ...context(),
      values: { big }
    });
    expect(values.E).toBe(`${"q".repeat(20_000)} […]`);
    expect(warnings.map((w) => w.code)).toEqual(["render.truncated"]);
  });
});

describe("cutPdfAnswer", () => {
  it("never leaves half a surrogate pair at the cut", () => {
    expect(cutPdfAnswer("ab😀cd", 3)).toEqual({ text: "ab […]", cut: true, bidiStripped: false });
    expect(cutPdfAnswer("abc", 3)).toEqual({ text: "abc", cut: false, bidiStripped: false });
  });
});
