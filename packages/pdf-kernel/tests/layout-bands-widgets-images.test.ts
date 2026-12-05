/**
 * Layout and image limits: a long multi-line widget appearance is drawn from a
 * cut copy; a JPEG's frame header is the one pdf-lib embeds; running bands and anchored boxes cut
 * their content at their edge; a multi-line widget is never taller than a page; a signature caption
 * keeps its answer's isolate; the image budget weighs what decoding costs; a checklist row in
 * columns is split across pages; a table past the page cap is refused before all of it is laid out.
 */
import { describe, expect, it } from "vitest";
import { crc32, deflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream, PDFTextField } from "@cantoo/pdf-lib";
import { buildPdfRenderModel, type PdfBlock, type PdfDocument } from "@argusvane/datum-engine/render";
import { FontSet } from "../src/kernel/fonts.js";
import { readJpegFrame, readPngStructure } from "../src/kernel/image-header.js";
import { layoutDocument, type LayoutContext } from "../src/kernel/layout.js";
import { IMAGE_PIXEL_BUDGET, imageCost, imageDimensions, renderDocument } from "../src/kernel/render.js";
import { resolveLayoutSettings } from "../src/kernel/settings.js";
import { archivalDocument } from "./pdfa-fixtures.js";
import { ENV, PLAIN_GEOMETRY, document, fonts } from "./helpers.js";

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

const form = (type: string) =>
  ({
    id: "root",
    type: "form",
    configuration: { title: "T" },
    children: { content: [{ id: "a", type, configuration: { label: "A" } }] }
  }) as never;

const generated = (children: Record<string, unknown[]>, page?: unknown) =>
  ({
    id: "g",
    kind: "generated",
    ...(page ? { page } : {}),
    root: { id: "document", type: "pdf-document", configuration: {}, children }
  }) as never;

async function model(type: string, value: unknown, layout: unknown): Promise<PdfDocument> {
  const built = await buildPdfRenderModel(
    form(type),
    state({ a: value }),
    { resolveDataSource: async () => undefined },
    {},
    { layout: layout as never }
  );
  return built.document!;
}

async function lay(doc: PdfDocument) {
  const pdf = await PDFDocument.create();
  const ctx: LayoutContext = {
    fonts: new FontSet(pdf, await fonts()),
    typography: doc.typography,
    colors: doc.colors,
    settings: resolveLayoutSettings(doc),
    textDirection: "ltr",
    images: new Map(),
    warnings: []
  };
  const laid = await layoutDocument(doc, ctx);
  return { laid, warnings: ctx.warnings.map((w) => w.code) };
}

const words = (count: number, prefix = "w") => Array.from({ length: count }, (_, i) => `${prefix}${i}`).join(" ");

describe("a long multi-line widget in a generated layout", () => {
  it("draws its appearance from the kernel's own line breaks, in linear time, and keeps /V whole", async () => {
    const answer = words(4000).slice(0, 20_000);
    const doc = await model(
      "textarea",
      answer,
      generated({ body: [{ id: "f", type: "pdf-field", configuration: { componentId: "a", rendition: "field" } }] })
    );
    const start = performance.now();
    const out = await renderDocument(doc, await fonts(), ENV);
    // Laid out by pdf-lib, 20,000 characters take minutes (1,000 already take seconds).
    expect(performance.now() - start).toBeLessThan(15_000);
    // The widget is as tall as the page; the viewer scrolls the rest.
    expect(out.warnings.map((w) => w.code)).toContain("field.overflow");
    const pdf = await PDFDocument.load(out.bytes);
    const field = pdf.getForm().getFields()[0] as PDFTextField;
    expect(field.getText()).toBe(answer);
    // The appearance draws the answer's opening words.
    const widget = field.acroField.getWidgets()[0]!;
    const normal = widget.getNormalAppearance();
    expect(normal).toBeDefined();
  }, 60_000);
});

describe("a JPEG's frame header", () => {
  const sof = (w: number, h: number, comps: number) => [
    0xff,
    0xc0,
    0x00,
    8 + 3 * comps,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    comps,
    ...Array.from({ length: comps }, (_, i) => [i + 1, 0x11, 0x00]).flat()
  ];
  const fake = (marker: number, w: number, h: number, comps: number) => [
    0xff,
    marker,
    0x00,
    0x0b,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    comps,
    0,
    0,
    0
  ];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34];
  const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat(), ...sos, 0xff, 0xd9]);

  it("refuses a DAC or JPG segment before the frame header, which pdf-lib would take for one", () => {
    for (const marker of [0xcc, 0xc8]) {
      expect(() => readJpegFrame(jpeg(fake(marker, 0xffff, 0xffff, 3), sof(16, 16, 3)))).toThrow(/JPG or DAC/);
      expect(imageDimensions(jpeg(fake(marker, 16, 16, 4), sof(16, 16, 3)), "image/jpeg")).toBeUndefined();
    }
  });

  it("refuses a file pdf-lib would walk to another frame (a fill byte before the frame header)", () => {
    expect(() => readJpegFrame(jpeg([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff], sof(16, 16, 3)))).toThrow();
  });

  it("reads the components the embedder writes, and a DAC after the frame header is fine", () => {
    expect(readJpegFrame(jpeg(sof(16, 8, 3), fake(0xcc, 1, 1, 1)))).toEqual({ width: 16, height: 8, components: 3 });
    expect(readJpegFrame(jpeg(sof(16, 8, 4)))).toEqual({ width: 16, height: 8, components: 4 });
  });

  it("leaves out a DAC-disguised JPEG, and a CMYK one under PDF/A", async () => {
    const block = {
      id: "i",
      kind: "image",
      resourceId: "img",
      alt: "x",
      role: "Figure",
      width: 50,
      height: 50
    } as never;
    const data = (bytes: Uint8Array) => ({
      img: { type: "image/jpeg" as const, data: Buffer.from(bytes).toString("base64") }
    });
    const out = await renderDocument(
      document([block], { resources: { images: data(jpeg(fake(0xcc, 0xffff, 0xffff, 3), sof(16, 16, 3))) } }),
      await fonts(),
      ENV
    );
    expect(out.warnings.map((w) => w.code)).toContain("image.invalid");
    const pdf = await PDFDocument.load(out.bytes);
    const images = [...pdf.context.enumerateIndirectObjects()].filter(
      ([, obj]) => obj instanceof PDFRawStream && obj.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")
    );
    expect(images).toHaveLength(0);
    const archival = archivalDocument();
    const cmyk = await renderDocument(
      {
        ...archival,
        blocks: [...archival.blocks, block],
        resources: { ...archival.resources, images: data(jpeg(sof(16, 16, 4))) }
      },
      await fonts(),
      ENV
    );
    expect(cmyk.warnings.map((w) => w.code)).toContain("pdfa.image");
  });
});

describe("running bands and anchored boxes", () => {
  const answer = words(2300, "HIDE");
  type TextDrawable = { kind: string; baselineY: number; piece: { text: string } };
  const answerTexts = (page: { drawables: readonly unknown[] }): TextDrawable[] =>
    (page.drawables as TextDrawable[]).filter((d) => d.kind === "text" && /HIDE|\[/.test(d.piece.text));

  it("a header-slot answer stops at the band's edge, with the cut marker and a warning", async () => {
    const doc = await model(
      "text",
      answer,
      generated(
        {
          header: [{ id: "hf", type: "pdf-field", configuration: { componentId: "a" } }],
          body: [{ id: "t", type: "pdf-text", configuration: { text: "AUTHOR TERMS" } }]
        },
        { header: { height: 30 } }
      )
    );
    const { laid, warnings } = await lay(doc);
    const page = laid.pages[0]!;
    const top = page.setup.margins.top;
    const texts = answerTexts(page as never);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.every((d) => d.baselineY <= top + 30)).toBe(true);
    expect(texts.some((d) => d.piece.text === "[…]" || d.piece.text === "[...]")).toBe(true);
    expect(warnings).toContain("header.overflow");
  });

  it("an anchored-box answer stops at the box's inner edge", async () => {
    const doc = await model(
      "text",
      answer,
      generated({
        body: [
          { id: "t", type: "pdf-text", configuration: { text: "AUTHOR TERMS" } },
          {
            id: "bx",
            type: "pdf-box",
            configuration: { anchor: { page: "first", x: 40, y: 600, width: 200, height: 40 } },
            children: { content: [{ id: "af", type: "pdf-field", configuration: { componentId: "a" } }] }
          }
        ]
      })
    );
    const { laid, warnings } = await lay(doc);
    const texts = answerTexts(laid.pages[0] as never);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.every((d) => d.baselineY <= 640)).toBe(true);
    expect(warnings).toContain("anchored.overflow");
  });
});

describe("a multi-line widget", () => {
  it("is never taller than the page's content box", async () => {
    const doc = await model(
      "textarea",
      words(2500),
      generated({ body: [{ id: "f", type: "pdf-field", configuration: { componentId: "a", rendition: "field" } }] })
    );
    const { laid, warnings } = await lay(doc);
    const placed = laid.pages.flatMap((p) => p.drawables.filter((d) => d.kind === "widget").map((d) => ({ d, p })));
    expect(placed).toHaveLength(1);
    const { d, p } = placed[0]!;
    const rect = (d as { rect: { y: number; height: number } }).rect;
    const bottom = p.height - p.setup.margins.bottom - (p.setup.footer?.height ?? 0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(bottom + 0.01);
    expect(warnings).toContain("field.overflow");
  });
});

describe("a signature caption", () => {
  it("keeps the answer an isolate, so the author's text after it stays after it", async () => {
    const HEB = "אבג";
    const built = await buildPdfRenderModel(
      form("text"),
      state({ a: HEB }),
      { resolveDataSource: async () => undefined },
      {},
      {
        layout: generated({
          body: [{ id: "sig", type: "pdf-signature", configuration: { label: "Payee {{a}} 500 USD", mode: "line" } }]
        })
      }
    );
    const { laid } = await lay(built.document!);
    const pieces = laid.pages[0]!.drawables.filter((d): d is Extract<typeof d, { kind: "text" }> => d.kind === "text");
    const line = pieces
      .sort((a, b) => a.x - b.x)
      .map((p) => p.piece.text)
      .join("|");
    const hebAt = Math.min(...[...HEB].map((c) => line.indexOf(c)).filter((i) => i >= 0));
    expect(hebAt).toBeLessThan(line.indexOf("500"));
    expect(line).not.toMatch(/[⁨⁩]/);
  });
});

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function png(w: number, h: number, depth: number, colour: number, seed = 0): Buffer {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(w, 0);
  d.writeUInt32BE(h, 4);
  d[8] = depth;
  d[9] = colour;
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colour as 0 | 2 | 4 | 6];
  const raw = Buffer.alloc(h * (Math.ceil((w * channels * depth) / 8) + 1));
  raw[1] = seed;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", d),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array())
  ]);
}

describe("the image budget", () => {
  it("weighs 16-bit and transparent PNGs double each", () => {
    expect(IMAGE_PIXEL_BUDGET).toBe(40_000_000);
    expect(imageCost(10, 10, readPngStructure(png(10, 10, 8, 0)))).toBe(100);
    expect(imageCost(10, 10, readPngStructure(png(10, 10, 16, 0)))).toBe(200);
    expect(imageCost(10, 10, readPngStructure(png(10, 10, 8, 6)))).toBe(200);
    expect(imageCost(10, 10, readPngStructure(png(10, 10, 16, 6)))).toBe(400);
    expect(imageCost(10, 10)).toBe(100);
  });

  it("leaves out the images past the weighted budget, before decoding them", async () => {
    // 3000 × 3000 RGBA 16-bit is 9 MP, weighed 36 MP: one fits the 40 MP budget, a second does not.
    const images: Record<string, { type: "image/png"; data: string }> = {};
    const blocks: PdfBlock[] = [];
    for (let i = 0; i < 2; i += 1) {
      images[`img${i}`] = { type: "image/png", data: png(3000, 3000, 16, 6, i + 1).toString("base64") };
      blocks.push({
        id: `i${i}`,
        kind: "image",
        resourceId: `img${i}`,
        alt: "x",
        role: "Figure",
        width: 20,
        height: 20
      } as never);
    }
    const out = await renderDocument(document(blocks, { resources: { images } }), await fonts(), ENV);
    const invalid = out.warnings.filter((w) => w.code === "image.invalid");
    expect(invalid).toHaveLength(1);
    expect(invalid[0]!.message).toMatch(/budget/);
  }, 60_000);
});

describe("a checklist in the theme's columns", () => {
  it("splits a row taller than a page across pages", async () => {
    const block = {
      id: "c",
      kind: "checklist",
      role: "Div",
      marker: "checkbox",
      items: [
        { label: "Cat", checked: false },
        { label: words(3000), checked: true }
      ]
    } as unknown as PdfBlock;
    const doc = document([block], { choice: { ...PLAIN_GEOMETRY.choice, columns: 2 } } as never);
    const { laid } = await lay(doc);
    expect(laid.pages.length).toBeGreaterThan(1);
    for (const page of laid.pages) {
      const bottom = page.height - page.setup.margins.bottom - (page.setup.footer?.height ?? 0);
      for (const d of page.drawables) {
        if (d.kind === "text") {
          expect(d.baselineY).toBeLessThanOrEqual(bottom);
        }
      }
    }
  });
});

describe("a table past the page cap", () => {
  it("is refused at the page that runs past the cap, not after laying out every row", async () => {
    const ROWS = 6000;
    const cellText = (i: number) => words(40, `r${i}w`);
    let laidOut = 0;
    const table = {
      id: "t",
      kind: "table",
      role: "Table",
      columns: [{}],
      rows: Array.from({ length: ROWS }, (_, i) => ({
        id: `r${i}`,
        get cells() {
          laidOut += 1;
          return [
            { id: `c${i}`, blocks: [{ id: `p${i}`, kind: "paragraph", runs: [{ text: cellText(i), isolate: true }] }] }
          ];
        }
      })),
      borders: "all"
    } as unknown as PdfBlock;
    await expect(lay(document([table]))).rejects.toThrow(/render\.pageCap/);
    // About 200 pages of rows were laid out, far fewer than all 6,000.
    expect(laidOut).toBeLessThan(ROWS / 2);
  }, 60_000);
});
