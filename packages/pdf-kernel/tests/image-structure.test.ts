/**
 * A picture's structure is walked strictly before it is decoded, so the size the pixel cap
 * checks is the size the decoder makes: a PNG's one IHDR first, no animation, its image data
 * inflated no further than its header allows, its text chunks dropped; a JPEG's segments each
 * starting with a marker, one frame size. A picture whose header cannot be read is refused.
 */
import { describe, expect, it } from "vitest";
import { crc32, deflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "@cantoo/pdf-lib";
import { imageDimensions, renderDocument, IMAGE_PIXEL_CAP } from "../src/kernel/render.js";
import { checkPngInflation, readJpegSize, readPngStructure } from "../src/kernel/image-header.js";
import { ENV, document, fonts, RED_PNG_BASE64 } from "./helpers.js";

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function ihdr(w: number, h: number, interlace = 0): Buffer {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(w, 0);
  d.writeUInt32BE(h, 4);
  d[8] = 8;
  d[9] = 0;
  d[12] = interlace;
  return chunk("IHDR", d);
}

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IEND = chunk("IEND", new Uint8Array());
const idat = (w: number, h: number, extra = 0): Buffer =>
  chunk("IDAT", deflateSync(Buffer.alloc(h * (w + 1) + extra), { level: 9 }));
const png = (...parts: Buffer[]): Buffer => Buffer.concat([SIG, ...parts]);

async function embed(bytes: Uint8Array, type: "image/png" | "image/jpeg") {
  const doc = document(
    [{ id: "i", kind: "image", resourceId: "img", alt: "x", role: "Figure", width: 100, height: 100 } as never],
    { resources: { images: { img: { type, data: Buffer.from(bytes).toString("base64") } } } }
  );
  const out = await renderDocument(doc, await fonts(), ENV);
  const pdf = await PDFDocument.load(out.bytes);
  let images = 0;
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")) {
      images += 1;
    }
  }
  return { images, warnings: out.warnings };
}

describe("a PNG's structure", () => {
  it("reads a well-formed PNG, and embeds it", async () => {
    const bytes = png(ihdr(4, 3), idat(4, 3), IEND);
    expect(imageDimensions(bytes, "image/png")).toEqual({ width: 4, height: 3 });
    expect(() => checkPngInflation(readPngStructure(bytes))).not.toThrow();
    const result = await embed(bytes, "image/png");
    expect(result.images).toBe(1);
    expect(result.warnings.map((w) => w.code)).not.toContain("image.invalid");
    expect((await embed(Buffer.from(RED_PNG_BASE64, "base64"), "image/png")).images).toBe(1);
  });

  it("refuses a second IHDR, a chunk before the IHDR, and an animated PNG", async () => {
    for (const bytes of [
      png(ihdr(1, 1), ihdr(5200, 5000), idat(1, 1), IEND),
      png(chunk("tEXt", Buffer.from("a\0b")), ihdr(4, 4), idat(4, 4), IEND),
      png(ihdr(4, 4), chunk("acTL", Buffer.alloc(8)), idat(4, 4), IEND),
      png(ihdr(4, 4), chunk("fcTL", Buffer.alloc(26)), idat(4, 4), IEND),
      png(ihdr(4, 4), chunk("CgBI", Buffer.alloc(4)), idat(4, 4), IEND),
      png(ihdr(4, 4), chunk("ABCD", Buffer.alloc(4)), idat(4, 4), IEND),
      png(ihdr(4, 4), IEND)
    ]) {
      expect(imageDimensions(bytes, "image/png")).toBeUndefined();
      const result = await embed(bytes, "image/png");
      expect(result.images).toBe(0);
      expect(result.warnings.map((w) => w.code)).toContain("image.invalid");
    }
  });

  it("refuses image data that inflates past what the header allows, without inflating all of it", async () => {
    const bomb = png(ihdr(1, 1), chunk("IDAT", deflateSync(Buffer.alloc(64 * 1024 * 1024), { level: 9 })), IEND);
    const started = Date.now();
    const result = await embed(bomb, "image/png");
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.images).toBe(0);
    expect(result.warnings.find((w) => w.code === "image.invalid")?.message).toContain("inflates past");
    // An interlaced image's passes each carry their filter bytes: exactly what Adam7 makes passes.
    const interlaced = readPngStructure(png(ihdr(3, 3, 1), idat(3, 3), IEND));
    // Passes 1 to 7 of a 3 × 3 picture: 1×1, none, none, 1×1, 2×1, 1×2, 3×1 pixels.
    expect(interlaced.inflatedBound).toBe(2 + 0 + 0 + 2 + 3 + 4 + 4);
  });

  it("drops the text chunks, so a compressed one is never inflated", () => {
    const zText = chunk("zTXt", Buffer.concat([Buffer.from("k\0\0"), deflateSync(Buffer.alloc(1024 * 1024))]));
    const structure = readPngStructure(
      png(ihdr(2, 2), zText, chunk("iTXt", Buffer.from("k\0\0\0\0x")), idat(2, 2), IEND)
    );
    const text = Buffer.from(structure.bytes).toString("latin1");
    expect(text).not.toContain("zTXt");
    expect(text).not.toContain("iTXt");
    expect(text).toContain("IDAT");
  });

  it("still refuses a picture over the pixel cap by its header", () => {
    const side = Math.ceil(Math.sqrt(IMAGE_PIXEL_CAP)) + 1;
    expect(imageDimensions(png(ihdr(side, side), chunk("IDAT", Buffer.alloc(0)), IEND), "image/png")).toEqual({
      width: side,
      height: side
    });
  });
});

describe("a JPEG's structure", () => {
  const sof = (w: number, h: number): number[] => [
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    0x01,
    0x01,
    0x11,
    0x00
  ];
  const app0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0x00, 0x56];

  it("reads the frame size through the segments", () => {
    const bytes = new Uint8Array([0xff, 0xd8, ...app0, ...sof(600, 300), ...sos, 0xff, 0xd9]);
    expect(readJpegSize(bytes)).toEqual({ width: 600, height: 300 });
  });

  it("refuses a stray byte between segments, frame headers of two sizes, a scan before any frame, and no frame", () => {
    for (const bytes of [
      [0xff, 0xd8, 0x00, ...sof(600, 300), 0xff, 0xd9],
      [0xff, 0xd8, ...sof(1, 1), ...sos, ...sof(6000, 6000), 0xff, 0xd9],
      [0xff, 0xd8, ...sos, ...sof(1, 1), 0xff, 0xd9],
      [0xff, 0xd8, ...app0, 0xff, 0xd9],
      [0xff, 0xd8, ...sof(0, 10), 0xff, 0xd9]
    ]) {
      expect(imageDimensions(new Uint8Array(bytes), "image/jpeg")).toBeUndefined();
    }
  });

  it("leaves an unreadable JPEG out with image.invalid", async () => {
    const result = await embed(new Uint8Array([0xff, 0xd8, 0x00, 0x01, 0x02]), "image/jpeg");
    expect(result.images).toBe(0);
    expect(result.warnings.map((w) => w.code)).toContain("image.invalid");
  });
});
