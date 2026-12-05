/**
 * An embedded picture read before it is decoded: its size from its own header, and its
 * structure walked strictly, so the size the pixel cap checks is the size the decoder makes.
 *
 * A PNG is walked chunk by chunk: exactly one IHDR, and it comes first; an animated PNG (acTL,
 * fcTL, fdAT) and Apple's CgBI variant are refused, as is any critical chunk the decoder does not
 * know; the text chunks and the other ancillary chunks the decoder does not use are dropped, so a
 * compressed text chunk is never inflated. The image data's inflated size is bounded by what its
 * header says it holds (each row's bytes and its filter byte), checked by inflating it in small
 * steps and stopping past the bound. A JPEG is walked segment by segment from its SOI: every
 * segment starts with 0xFF, a frame header (SOFn) comes before the first scan, and a second frame
 * header of another size is refused; the frame header must be the one pdf-lib's embedder reads
 * (it takes JPG and DAC segments for one). Anything that cannot be read this way is refused.
 */
import { Unzlib } from "fflate";

export interface ImageSize {
  width: number;
  height: number;
}

/** A PNG read: its size, its bytes with only the chunks the decoder uses, and its image data for the inflation check. */
export interface PngStructure extends ImageSize {
  /** The PNG rebuilt from the chunks kept. */
  bytes: Uint8Array;
  /** The IDAT chunks' data, in order. */
  idat: Uint8Array[];
  /** The most bytes the image data may inflate to. */
  inflatedBound: number;
  /** The bits of each sample (1 to 16). */
  bitDepth: number;
  /** Whether the picture has transparency: an alpha channel or a tRNS chunk (pdf-lib makes it a soft mask). */
  alpha: boolean;
}

/** Thrown for a picture the walk refuses; the message says why. */
export class ImageStructureError extends Error {}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The chunks a PNG keeps: the critical ones and the ancillary ones the decoder reads. */
const PNG_KEPT = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "pHYs", "bKGD", "hIST"]);
/** Chunks of an animated PNG or of Apple's variant: refused, whatever else the file holds. */
const PNG_REFUSED = new Set(["acTL", "fcTL", "fdAT", "CgBI"]);
/** Bit depths allowed for each colour type (PNG 11.2.2). */
const PNG_DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16]
};
const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Adam7's passes: start column, start row, column step, row step. */
const ADAM7: Array<[number, number, number, number]> = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2]
];

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

function chunkType(bytes: Uint8Array, at: number): string {
  let type = "";
  for (let i = 0; i < 4; i += 1) {
    const code = bytes[at + i]!;
    const letter = (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
    if (!letter) {
      throw new ImageStructureError("a PNG chunk has a type that is not four letters");
    }
    type += String.fromCharCode(code);
  }
  return type;
}

/** The bytes a pass of `width` × `height` pixels takes, a filter byte leading each row. */
function scanBytes(width: number, height: number, bitsPerPixel: number): number {
  return width === 0 || height === 0 ? 0 : height * (Math.ceil((width * bitsPerPixel) / 8) + 1);
}

/** Walks a PNG's chunks; throws {@link ImageStructureError} for one the decoder could read otherwise than the check does. */
export function readPngStructure(bytes: Uint8Array): PngStructure {
  if (bytes.length < 8 || !PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) {
    throw new ImageStructureError("the PNG signature is missing");
  }
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  const idat: Uint8Array[] = [];
  let size: (ImageSize & { bitsPerPixel: number; interlace: number; bitDepth: number; colour: number }) | undefined;
  let transparent = false;
  let offset = 8;
  let ended = false;
  while (offset < bytes.length && !ended) {
    if (offset + 12 > bytes.length) {
      throw new ImageStructureError("a PNG chunk is cut short");
    }
    const length = u32(bytes, offset);
    const type = chunkType(bytes, offset + 4);
    const end = offset + 12 + length;
    if (length > 0x7fffffff || end > bytes.length) {
      throw new ImageStructureError(`the PNG's ${type} chunk runs past the end of the file`);
    }
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (size === undefined && type !== "IHDR") {
      throw new ImageStructureError("the PNG's first chunk is not its header (IHDR)");
    }
    if (type === "IHDR") {
      if (size !== undefined) {
        throw new ImageStructureError("the PNG has more than one header (IHDR)");
      }
      if (length !== 13) {
        throw new ImageStructureError("the PNG's header (IHDR) is not 13 bytes");
      }
      const width = u32(data, 0);
      const height = u32(data, 4);
      const depth = data[8]!;
      const colour = data[9]!;
      const interlace = data[12]!;
      if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) {
        throw new ImageStructureError("the PNG's header gives no size");
      }
      if (!PNG_DEPTHS[colour]?.includes(depth) || data[10] !== 0 || data[11] !== 0 || interlace > 1) {
        throw new ImageStructureError("the PNG's header names a format the decoder does not read");
      }
      size = { width, height, bitsPerPixel: depth * PNG_CHANNELS[colour]!, interlace, bitDepth: depth, colour };
    } else if (PNG_REFUSED.has(type)) {
      throw new ImageStructureError(
        type === "CgBI" ? "the PNG is Apple's CgBI variant" : "the PNG is animated (APNG), which is not supported"
      );
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "tRNS") {
      transparent = true;
    } else if (type === "IEND") {
      ended = true;
    } else if (!PNG_KEPT.has(type) && (type.charCodeAt(0) & 0x20) === 0) {
      throw new ImageStructureError(`the PNG has a critical chunk (${type}) the decoder does not know`);
    }
    if (PNG_KEPT.has(type)) {
      kept.push(bytes.subarray(offset, end));
    }
    offset = end;
  }
  if (size === undefined) {
    throw new ImageStructureError("the PNG has no header (IHDR)");
  }
  if (idat.length === 0) {
    throw new ImageStructureError("the PNG has no image data (IDAT)");
  }
  if (!ended) {
    kept.push(new Uint8Array([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]));
  }
  const { width, height, bitsPerPixel, interlace, bitDepth, colour } = size;
  const inflatedBound =
    interlace === 0
      ? scanBytes(width, height, bitsPerPixel)
      : ADAM7.reduce(
          (sum, [x0, y0, dx, dy]) =>
            sum +
            scanBytes(Math.ceil(Math.max(0, width - x0) / dx), Math.ceil(Math.max(0, height - y0) / dy), bitsPerPixel),
          0
        );
  const total = kept.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of kept) {
    out.set(part, at);
    at += part.length;
  }
  return {
    width,
    height,
    bytes: out,
    idat,
    inflatedBound,
    bitDepth,
    alpha: transparent || colour === 4 || colour === 6
  };
}

/** The input given the inflater at a time: deflate expands at most about 1032:1, so each step's output stays small. */
const INFLATE_STEP = 1024;

/**
 * Inflates a PNG's image data only as far as its header allows: throws once it would make more
 * bytes than {@link PngStructure.inflatedBound}, without holding what it inflated.
 */
export function checkPngInflation(png: Pick<PngStructure, "idat" | "inflatedBound">): void {
  let produced = 0;
  let failure: unknown;
  const inflater = new Unzlib((chunk) => {
    produced += chunk.length;
    if (produced > png.inflatedBound) {
      throw new ImageStructureError(
        `the PNG's image data inflates past the ${png.inflatedBound} bytes its header allows`
      );
    }
  });
  try {
    for (const part of png.idat) {
      for (let at = 0; at < part.length; at += INFLATE_STEP) {
        inflater.push(part.subarray(at, Math.min(part.length, at + INFLATE_STEP)));
      }
    }
    inflater.push(new Uint8Array(0), true);
  } catch (error) {
    failure = error;
  }
  if (failure instanceof ImageStructureError) {
    throw failure;
  }
  if (failure !== undefined) {
    throw new ImageStructureError(
      `the PNG's image data could not be inflated: ${failure instanceof Error ? failure.message : String(failure)}`
    );
  }
}

/** Whether a JPEG marker is a frame header (SOFn): 0xC0 to 0xCF, less DHT at 0xC4, JPG at 0xC8 and DAC at 0xCC. */
function isFrameMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/** A JPEG's frame as the strict walk read it: its size and its number of components. */
export interface JpegFrame extends ImageSize {
  components: number;
}

/**
 * The frame header pdf-lib's embedder reads, walked as it walks: from offset 2, a marker and a
 * length per segment, no fill bytes, no scan data, and the first of 0xFFC0–0xFFCF less DHT
 * (JPG at 0xC8 and DAC at 0xCC included) taken as the frame header. `undefined` where it would fail.
 */
function pdfLibJpegFrame(bytes: Uint8Array): JpegFrame | undefined {
  let pos = 2;
  while (pos + 2 <= bytes.length) {
    const marker = (bytes[pos]! << 8) | bytes[pos + 1]!;
    pos += 2;
    if (marker >= 0xffc0 && marker <= 0xffcf && marker !== 0xffc4) {
      if (pos + 8 > bytes.length) {
        return undefined;
      }
      return {
        height: (bytes[pos + 3]! << 8) | bytes[pos + 4]!,
        width: (bytes[pos + 5]! << 8) | bytes[pos + 6]!,
        components: bytes[pos + 7]!
      };
    }
    if (pos + 2 > bytes.length) {
      return undefined;
    }
    pos += (bytes[pos]! << 8) | bytes[pos + 1]!;
  }
  return undefined;
}

/**
 * Walks a JPEG's segments and returns its frame size: every segment starts with 0xFF, a frame
 * header comes before the first scan, and every frame header gives the same size. Throws
 * {@link ImageStructureError} otherwise.
 */
export function readJpegSize(bytes: Uint8Array): ImageSize {
  const { width, height } = readJpegFrame(bytes);
  return { width, height };
}

/**
 * {@link readJpegSize}, with the frame's components, checked against the frame header pdf-lib's
 * embedder reads: a JPG (0xC8) or DAC (0xCC) segment before the frame header — which the embedder
 * takes for one — is refused, and so is any file where the embedder would read another size or
 * number of components than the strict walk does (it writes those into the image XObject).
 */
export function readJpegFrame(bytes: Uint8Array): JpegFrame {
  const frame = walkJpeg(bytes);
  const embedded = pdfLibJpegFrame(bytes);
  if (
    !embedded ||
    embedded.width !== frame.width ||
    embedded.height !== frame.height ||
    embedded.components !== frame.components
  ) {
    throw new ImageStructureError("the JPEG's frame header is not where the embedder looks for it");
  }
  return frame;
}

function walkJpeg(bytes: Uint8Array): JpegFrame {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new ImageStructureError("the JPEG start-of-image marker is missing");
  }
  let size: JpegFrame | undefined;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new ImageStructureError("a JPEG segment does not start with a marker");
    }
    // Fill bytes: any number of 0xFF before the marker code.
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      break;
    }
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === 0xd9) {
      break;
    }
    if (marker === 0x00 || marker === 0xd8) {
      throw new ImageStructureError("a JPEG marker is out of place");
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) {
      break;
    }
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2) {
      throw new ImageStructureError("a JPEG segment is shorter than its own length field");
    }
    if (size === undefined && (marker === 0xc8 || marker === 0xcc)) {
      // Not a frame header, but the embedder takes the first of 0xC0–0xCF for one.
      throw new ImageStructureError("the JPEG has a JPG or DAC segment before its frame header");
    }
    if (isFrameMarker(marker)) {
      if (length < 8 || offset + 8 > bytes.length) {
        throw new ImageStructureError("a JPEG frame header is cut short");
      }
      const frame = {
        height: (bytes[offset + 3]! << 8) | bytes[offset + 4]!,
        width: (bytes[offset + 5]! << 8) | bytes[offset + 6]!,
        components: bytes[offset + 7]!
      };
      if (frame.width === 0 || frame.height === 0) {
        throw new ImageStructureError("a JPEG frame header gives no size");
      }
      if (
        size &&
        (size.width !== frame.width || size.height !== frame.height || size.components !== frame.components)
      ) {
        throw new ImageStructureError("the JPEG has frame headers of different sizes");
      }
      size = frame;
    } else if (marker === 0xdc) {
      // DNL: the frame's lines given after the first scan — a size the header did not say.
      throw new ImageStructureError("the JPEG sets its height after its first scan (DNL)");
    }
    offset += length;
    if (marker === 0xda) {
      if (size === undefined) {
        throw new ImageStructureError("the JPEG's first scan comes before any frame header");
      }
      // The entropy-coded data: up to the next marker that is not a stuffed zero or a restart.
      while (offset + 1 < bytes.length) {
        if (bytes[offset] === 0xff) {
          const next = bytes[offset + 1]!;
          if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) {
            break;
          }
        }
        offset += 1;
      }
      if (offset + 1 >= bytes.length) {
        break;
      }
    }
  }
  if (size === undefined) {
    throw new ImageStructureError("the JPEG has no frame header (SOFn)");
  }
  return size;
}
