/**
 * Content taller than a page is split across pages between its lines — a table row, an inline
 * label's value — never laid out below the page's bottom; a scratch flow (a table cell) is
 * charged against the page cap; and the ruled arrangement draws a field's prefix and suffix.
 */
import { describe, expect, it } from "vitest";
import { PDFDocument } from "@cantoo/pdf-lib";
import type { PdfBlock, PdfDocument } from "@argusvane/datum-engine/render";
import { PDF_ABI_VERSION } from "@argusvane/datum-engine/render";
import { FontSet } from "../src/kernel/fonts.js";
import { layoutDocument, type LaidOutPage, type LayoutContext } from "../src/kernel/layout.js";
import { resolveLayoutSettings } from "../src/kernel/settings.js";
import { buildFromInputs } from "../src/model/build-document.js";
import { document, fonts, PLAIN_GEOMETRY } from "./helpers.js";

async function lay(
  doc: PdfDocument,
  images = new Map<string, { width: number; height: number }>()
): Promise<{ pages: LaidOutPage[]; warnings: string[] }> {
  const pdf = await PDFDocument.create();
  const ctx: LayoutContext = {
    fonts: new FontSet(pdf, await fonts()),
    typography: doc.typography,
    colors: doc.colors,
    settings: resolveLayoutSettings(doc),
    textDirection: "ltr",
    images,
    warnings: []
  };
  const laid = await layoutDocument(doc, ctx);
  return { pages: laid.pages, warnings: ctx.warnings.map((w) => w.code) };
}

/** Every text piece, with whether its baseline lies inside its page's content box (below the header, above the footer). */
function texts(pages: LaidOutPage[]): Array<{ text: string; inside: boolean }> {
  return pages.flatMap((page) => {
    const bottom = page.height - page.setup.margins.bottom - (page.setup.footer?.height ?? 0);
    const top = page.setup.margins.top + (page.setup.header?.height ?? 0);
    return page.drawables.flatMap((d) =>
      // The running header and footer are drawn in their own bands, outside the content box.
      d.kind === "text" && d.artifact !== true
        ? [{ text: d.piece.text, inside: d.baselineY <= bottom + 0.01 && d.baselineY >= top }]
        : []
    );
  });
}

function words(pages: LaidOutPage[]): number {
  return (
    texts(pages)
      .map((t) => t.text)
      .join(" ")
      .match(/word\d+/g) ?? []
  ).length;
}

// Inside the engine's limits.answerChars (20,000), so the whole answer reaches the page.
const COUNT = 2000;
const answer = Array.from({ length: COUNT }, (_, i) => `word${i}`).join(" ");

describe("content taller than a page", () => {
  it("splits a table row across pages, every word drawn inside a page", async () => {
    const table: PdfBlock = {
      id: "t",
      kind: "table",
      role: "Table",
      columns: [{}, {}],
      header: {
        id: "h",
        cells: [
          { id: "h1", blocks: [{ id: "hp", kind: "paragraph", runs: [{ text: "Head" }] }] },
          { id: "h2", blocks: [] }
        ]
      },
      rows: [
        {
          id: "r",
          cells: [
            { id: "c", blocks: [{ id: "p", kind: "paragraph", runs: [{ text: answer, isolate: true }] }] },
            { id: "c2", blocks: [{ id: "p2", kind: "paragraph", runs: [{ text: "beside" }] }] }
          ]
        }
      ],
      repeatHeader: true,
      borders: "all"
    } as never;
    const { pages, warnings } = await lay(document([table]));
    expect(pages.length).toBeGreaterThan(2);
    expect(texts(pages).every((t) => t.inside)).toBe(true);
    expect(words(pages)).toBe(COUNT);
    // The row starts under the header on the first page rather than leaving the header alone there.
    const first = pages[0]!.drawables.flatMap((d) => (d.kind === "text" ? [d.piece.text] : [])).join(" ");
    expect(first).toContain("Head");
    expect(first).toContain("word0");
    // The header repeats above each part of the row.
    const heads = pages.filter((page) => page.drawables.some((d) => d.kind === "text" && d.piece.text === "Head"));
    expect(heads.length).toBe(pages.length);
    // Each part's border closes inside its page.
    for (const page of pages) {
      const bottom = page.height - page.setup.margins.bottom;
      for (const d of page.drawables) {
        if (d.kind === "rect") {
          expect(d.rect.y + d.rect.height).toBeLessThanOrEqual(bottom + 0.01);
        }
      }
    }
    expect(warnings).not.toContain("table.rowOverflow");
  });

  it("splits an inline label's long value across pages", async () => {
    const block: PdfBlock = {
      id: "lv",
      kind: "labelValue",
      componentId: "x",
      label: "Story",
      value: [{ text: answer, isolate: true }],
      arrangement: "inline"
    } as never;
    const { pages } = await lay(
      document([block], { fields: { ...PLAIN_GEOMETRY.fields, inlineLabelWidth: 120 } } as never)
    );
    expect(pages.length).toBeGreaterThan(2);
    expect(texts(pages).every((t) => t.inside)).toBe(true);
    expect(words(pages)).toBe(COUNT);
  });

  it("splits a long textarea answer in a two-column grid, from a form", async () => {
    const form = {
      id: "f",
      type: "form",
      configuration: { title: "T" },
      children: {
        content: [
          {
            id: "grid",
            type: "grid",
            configuration: { columns: 2 },
            children: {
              column_1: [{ id: "story", type: "textarea", configuration: { label: "Story" } }],
              column_2: [{ id: "name", type: "text", configuration: { label: "Name" } }]
            }
          }
        ]
      }
    };
    const request = {
      abi: PDF_ABI_VERSION,
      op: "document",
      form,
      values: { story: answer, name: "Ada" },
      locale: "en",
      fonts: await fonts(),
      env: { createdAt: "2026-09-05T10:11:12.000Z", documentId: "d", producer: "t" }
    };
    const model = (await buildFromInputs(request as never)) as { document: PdfDocument };
    const { pages } = await lay(model.document);
    expect(texts(pages).every((t) => t.inside)).toBe(true);
    expect(words(pages)).toBe(COUNT);
  });

  it("warns table.rowOverflow once per document, not once per process", async () => {
    // A picture taller than a page cannot be split: the row overflows, and each document says so.
    const tall: PdfBlock = {
      id: "t",
      kind: "table",
      role: "Table",
      columns: [{}],
      rows: [
        {
          id: "r",
          cells: [
            {
              id: "c",
              blocks: [
                // (A widget is never taller than a page: its box is capped at the page's content.)
                { id: "w", kind: "image", resourceId: "tall", alt: "x", role: "Figure", width: 100, height: 2000 }
              ]
            }
          ]
        }
      ],
      repeatHeader: false,
      borders: "none"
    } as never;
    const images = new Map([["tall", { width: 100, height: 2000 }]]);
    const first = await lay(document([tall, tall]), images);
    const second = await lay(document([tall]), images);
    expect(first.warnings.filter((code) => code === "table.rowOverflow")).toHaveLength(1);
    expect(second.warnings).toContain("table.rowOverflow");
  });
});

describe("a scratch flow is charged against the page cap", () => {
  it("refuses a table cell's ruled lines past the cap instead of laying out all of them", async () => {
    const doc: PdfDocument = document(
      [
        {
          id: "t",
          kind: "table",
          role: "Div",
          columns: [{}, {}],
          rows: [
            {
              id: "r",
              cells: [
                {
                  id: "c1",
                  blocks: [
                    {
                      id: "lv",
                      kind: "labelValue",
                      componentId: "x",
                      label: "Notes",
                      value: [],
                      arrangement: "ruled",
                      lines: 300_000
                    } as never
                  ]
                },
                { id: "c2", blocks: [] }
              ]
            }
          ],
          repeatHeader: false,
          borders: "none",
          artifact: true
        } as PdfBlock
      ],
      { limits: { pages: 2 } } as never
    );
    const started = Date.now();
    await expect(lay(doc)).rejects.toMatchObject({ code: "render_limit" });
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("the ruled arrangement", () => {
  it("draws the field's prefix and suffix around the answer, as the stacked one does", async () => {
    const block = {
      id: "lv",
      kind: "labelValue",
      componentId: "amount",
      label: "Amount",
      value: [{ text: "100", isolate: true }],
      prefix: "USD",
      suffix: "per day",
      arrangement: "ruled",
      lines: 1
    } as never;
    const { pages } = await lay(document([block]));
    const text = texts(pages)
      .map((t) => t.text)
      .join("");
    expect(text).toContain("USD");
    expect(text).toContain("100");
    expect(text).toContain("per day");
  });
});
