/**
 * `render` and `layout`: a `PdfDocument` to bytes, or to its page report alone.
 * Fonts first (measurement needs them), images next (their sizes shape the flow), then the
 * layout, then the writer, then metadata, then the attachments, then — for PDF/A
 * — the conformance pass, then the deterministic save.
 */
import { PDFDocument, type PDFImage } from "@cantoo/pdf-lib";
import type { PdfAConformance } from "@argusvane/datum-engine/core";
import { pdfALevel } from "@argusvane/datum-engine/core";
import type {
  PdfDocument,
  PdfFontResource,
  PdfKernelEnv,
  PdfPageReport,
  PdfRenderOptions,
  PdfWarning
} from "@argusvane/datum-engine/render";
import { base64ToBytes } from "@argusvane/datum-engine/render";
import { embedAttachments } from "./attachments.js";
import { FontSet } from "./fonts.js";
import { resolveLayoutSettings } from "./settings.js";
import { weightOf } from "./text.js";
import { layoutDocument, type LayoutContext } from "./layout.js";
import { applyPdfA } from "./pdfa.js";
import {
  ImageStructureError,
  checkPngInflation,
  readJpegFrame,
  readPngStructure,
  type PngStructure
} from "./image-header.js";
import { writeMetadata, writePages } from "./writer.js";

export interface RenderedDocument {
  bytes: Uint8Array;
  pages: PdfPageReport[];
  warnings: PdfWarning[];
  /** The PDF/A level the file declares, when it does. */
  pdfa?: PdfAConformance;
  /** The embedded files' names as written; absent when none were asked for. */
  attachments?: string[];
}

/** The most pixels one image may have: decoded, pdf-lib holds four bytes a pixel and more. */
export const IMAGE_PIXEL_CAP = 25_000_000;
/**
 * The most pixels all of a document's images may have together, each PNG weighed by what decoding
 * it costs: twice for 16-bit samples, twice again for transparency (see {@link imageCost}).
 */
export const IMAGE_PIXEL_BUDGET = 40_000_000;

/**
 * What an image spends of {@link IMAGE_PIXEL_BUDGET}: its pixels, doubled for a PNG of 16-bit
 * samples and doubled again for one with transparency (an alpha channel or tRNS), which pdf-lib
 * decodes into wider buffers and a soft mask besides.
 */
export function imageCost(width: number, height: number, png?: Pick<PngStructure, "bitDepth" | "alpha">): number {
  return width * height * (png && png.bitDepth > 8 ? 2 : 1) * (png?.alpha ? 2 : 1);
}

/**
 * An image's width and height read from its header, before anything is decoded, its structure
 * walked strictly (see image-header.ts): a PNG's one IHDR, a JPEG's frame header (SOFn).
 * `undefined` when the header cannot be read, which refuses the image.
 */
export function imageDimensions(bytes: Uint8Array, type: string): { width: number; height: number } | undefined {
  try {
    if (type === "image/png") {
      const { width, height } = readPngStructure(bytes);
      return { width, height };
    }
    if (type === "image/jpeg") {
      const { width, height } = readJpegFrame(bytes);
      return { width, height };
    }
  } catch (error) {
    if (!(error instanceof ImageStructureError)) {
      throw error;
    }
  }
  return undefined;
}

async function embedImages(
  pdf: PDFDocument,
  document: PdfDocument,
  warnings: PdfWarning[],
  strict: boolean
): Promise<{ images: Map<string, PDFImage>; sizes: Map<string, { width: number; height: number }> }> {
  const images = new Map<string, PDFImage>();
  const sizes = new Map<string, { width: number; height: number }>();
  let pixels = 0;
  for (const [id, resource] of Object.entries(document.resources.images)) {
    if ("url" in resource) {
      warnings.push({
        code: "image.unresolved",
        message: `Image "${resource.url}" reached the kernel as a URL; the host must resolve images to bytes.`
      });
      continue;
    }
    try {
      // The size is read from the header and checked before anything is decoded: a picture of a
      // few kilobytes can stand for gigabytes of pixels. A header that cannot be read refuses the
      // picture; the walk that reads it is strict, so the decoder reads the same size.
      const bytes = base64ToBytes(resource.data);
      let png: PngStructure | undefined;
      let header: { width: number; height: number; components?: number };
      try {
        if (resource.type === "image/png") {
          png = readPngStructure(bytes);
          header = png;
        } else {
          // The frame the embedder writes into the image XObject is the one the walk read.
          header = readJpegFrame(bytes);
        }
      } catch (error) {
        if (!(error instanceof ImageStructureError)) {
          throw error;
        }
        warnings.push({
          code: "image.invalid",
          message: `Image "${id}" could not be read: ${error.message}; it was left out.`
        });
        continue;
      }
      const area = header.width * header.height;
      const cost = imageCost(header.width, header.height, png);
      if (area > IMAGE_PIXEL_CAP || pixels + cost > IMAGE_PIXEL_BUDGET) {
        warnings.push({
          code: "image.invalid",
          message:
            area > IMAGE_PIXEL_CAP
              ? `Image "${id}" is ${header.width} × ${header.height} pixels, more than the ${IMAGE_PIXEL_CAP} one image may have; it was left out.`
              : `Image "${id}" would take the document's images past their budget of ${IMAGE_PIXEL_BUDGET} pixels (a 16-bit or transparent PNG counts double for each); it was left out.`
        });
        continue;
      }
      // Charged before it is decoded: a picture that then fails still spent its share of the budget.
      pixels += cost;
      if (png) {
        try {
          checkPngInflation(png);
        } catch (error) {
          if (!(error instanceof ImageStructureError)) {
            throw error;
          }
          warnings.push({
            code: "image.invalid",
            message: `Image "${id}" could not be read: ${error.message}; it was left out.`
          });
          continue;
        }
      }
      if (strict && resource.type === "image/jpeg" && header.components === 4) {
        // DeviceCMYK needs a CMYK output intent, which the document does not declare.
        warnings.push({
          code: "pdfa.image",
          message: `Image "${id}" is a CMYK JPEG, which PDF/A does not allow under an RGB output intent; it was left out.`
        });
        continue;
      }
      const image =
        // A PNG is embedded as rebuilt from the chunks kept: no text chunk reaches the decoder.
        png ? await pdf.embedPng(png.bytes) : await pdf.embedJpg(bytes);
      images.set(id, image);
      sizes.set(id, { width: image.width, height: image.height });
    } catch (error) {
      warnings.push({
        code: "image.invalid",
        message: `Image "${id}" could not be embedded: ${error instanceof Error ? error.message : String(error)}`
      });
    }
  }
  return { images, sizes };
}

/** The level a render declares: the request's override, else the document's own. */
function claimFor(document: PdfDocument, options: PdfRenderOptions): PdfAConformance | undefined {
  if (options.pdfa === false) {
    return undefined;
  }
  return options.pdfa ?? document.conformance?.pdfa;
}

async function prepare(document: PdfDocument, fonts: PdfFontResource[], claim: PdfAConformance | undefined) {
  const warnings: PdfWarning[] = [];
  const strict = claim !== undefined;
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const fontSet = new FontSet(pdf, fonts, document.typography.fallbacks ?? {}, {
    strict,
    noPrivateUse: strict && pdfALevel(claim) === "a"
  });
  const embedded = await embedImages(pdf, document, warnings, strict);
  const context: LayoutContext = {
    fonts: fontSet,
    typography: document.typography,
    colors: document.colors,
    settings: resolveLayoutSettings(document),
    textDirection: document.metadata.textDirection,
    images: embedded.sizes,
    warnings
  };
  const laid = await layoutDocument(document, context);
  return { pdf, fontSet, embedded, warnings, laid };
}

export async function layoutOnly(
  document: PdfDocument,
  fonts: PdfFontResource[],
  options: PdfRenderOptions = {}
): Promise<{ pages: PdfPageReport[]; warnings: PdfWarning[] }> {
  // The report must say what a render would do, strict fonts included.
  const { fontSet, warnings, laid } = await prepare(document, fonts, claimFor(document, options));
  return { pages: laid.report, warnings: [...warnings, ...fontSet.takeWarnings()] };
}

export async function renderDocument(
  document: PdfDocument,
  fonts: PdfFontResource[],
  env: PdfKernelEnv,
  options: PdfRenderOptions = {}
): Promise<RenderedDocument> {
  const asked = claimFor(document, options);
  const { pdf, fontSet, embedded, warnings, laid } = await prepare(document, fonts, asked);
  const widgetFont = await fontSet.get(
    document.typography.body.family,
    weightOf(document.typography.body) ?? 400,
    false
  );
  let tagged = options.tagged ?? document.accessibility.tagged;
  if (asked && pdfALevel(asked) === "a" && !tagged) {
    // Level "a" is the claim that the document is tagged; the layout's switch yields to it.
    warnings.push({
      code: "pdfa.tagged",
      message: `PDF/A-${asked} is a tagged-PDF level; the document was tagged although the layout turned tagging off.`
    });
    tagged = true;
  }
  await writePages(laid.pages, {
    document: pdf,
    model:
      tagged === document.accessibility.tagged
        ? document
        : { ...document, accessibility: { ...document.accessibility, tagged } },
    fonts: fontSet,
    images: embedded.images,
    colors: document.colors,
    warnings,
    widgetFont,
    settings: resolveLayoutSettings(document)
  });
  writeMetadata(pdf, document, env);
  // Before the PDF/A pass: it flushes the fonts, and nothing may be added to the file after that.
  const attachments = embedAttachments(pdf, {
    claim: asked,
    conformance: document.conformance,
    attachments: document.attachments,
    attachmentPolicy: document.attachmentPolicy,
    env,
    warnings
  });
  const pdfa = asked
    ? await applyPdfA(pdf, { claim: asked, conformance: document.conformance ?? {}, env, warnings })
    : undefined;
  const bytes = await pdf.save({
    useObjectStreams: options.compact === true,
    addDefaultPage: false,
    updateFieldAppearances: false,
    objectsPerTick: Infinity
  });
  return {
    bytes,
    pages: laid.report,
    warnings: [...warnings, ...fontSet.takeWarnings()],
    ...(pdfa ? { pdfa } : {}),
    ...(attachments ? { attachments } : {})
  };
}
