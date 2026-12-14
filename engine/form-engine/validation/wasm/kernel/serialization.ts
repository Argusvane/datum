/**
 * Serialization and ordering in the portable kernel: the one canonical key order every ABI
 * payload is written in (code-unit comparison, never locale collation), the byte-stable JSON
 * writer the sandbox serializes its own outcome with, and the SHA-256 digest of a delivered
 * document's canonical text.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_SERIALIZATION_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

/** Recursive code-unit key sort. The one canonical ordering for every ABI payload. */
export function kernelSortKeys(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(kernelSortKeys);
  }
  if (input && typeof input === "object") {
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>)
        .sort(([a], [b]) => {
          if (a < b) {
            return -1;
          }
          return a > b ? 1 : 0;
        })
        .map(([key, value]) => [key, kernelSortKeys(value)])
    );
  }
  return input;
}

/** Byte-stable JSON: the sandbox serializes its own outcome with this, so the output is
 * ABI-canonical no matter which host ran it. One recursive writer: keys sorted by code unit,
 * leaves written by JSON.stringify, no intermediate copy; byte-identical to
 * `JSON.stringify(kernelSortKeys(input))`. */
export function kernelStableStringify(input: unknown): string {
  const text = kernelStableWrite(input);
  return text === undefined ? (undefined as unknown as string) : text;
}

export function kernelIsArrayIndex(key: string): boolean {
  return /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < 4294967295;
}

/**
 * The keys of a record in the canonical order: a plain object lists integer-like keys first,
 * ascending, whatever order they were added in; the bytes keep that order. The rest sorted by code unit.
 */
export function kernelStableKeys(object: Record<string, unknown>): string[] {
  const keys = Object.keys(object).sort();
  const indexes: string[] = [];
  const names: string[] = [];
  for (const key of keys) {
    const lead = key.charCodeAt(0);
    (lead >= 48 && lead <= 57 && kernelIsArrayIndex(key) ? indexes : names).push(key);
  }
  if (indexes.length === 0) {
    return keys;
  }
  indexes.sort((a, b) => Number(a) - Number(b));
  return indexes.concat(names);
}

/**
 * The recursive writer. Past 16 levels the rest of the value goes to {@link
 * kernelStableWriteDeep}, which keeps its own stack: a value nested deeper (a `public` answer's
 * definition with a deep configuration, a deep answer) is written whole and costs the guest's C
 * stack, fixed at 64 KiB on the server hosts, no more than 16 levels of this writer. The
 * shallow levels stay recursive, where nearly every answer ends.
 */
export function kernelStableWrite(input: unknown, depth?: number): string | undefined {
  const level = depth === undefined ? 0 : depth;
  if (level > 16) {
    return kernelStableWriteDeep(input);
  }
  if (Array.isArray(input)) {
    let out = "[";
    for (let at = 0; at < input.length; at += 1) {
      const item = kernelStableWrite(input[at], level + 1);
      out += (at > 0 ? "," : "") + (item === undefined ? "null" : item);
    }
    return out + "]";
  }
  if (input && typeof input === "object") {
    const object = input as Record<string, unknown>;
    const keys = kernelStableKeys(object);
    let out = "{";
    let first = true;
    for (const key of keys) {
      const item = kernelStableWrite(object[key], level + 1);
      if (item !== undefined) {
        out += (first ? "" : ",") + JSON.stringify(key) + ":" + item;
        first = false;
      }
    }
    return out + "}";
  }
  return JSON.stringify(input);
}

/**
 * {@link kernelStableWrite} with an explicit stack, byte for byte the same text: one frame per
 * open list or record. A value that holds itself is refused as `JSON.stringify` refuses one (a
 * `TypeError`), where the walk would otherwise never end.
 */
export function kernelStableWriteDeep(input: unknown): string | undefined {
  const frames: Array<{
    list: unknown[] | undefined;
    object: Record<string, unknown> | undefined;
    keys: string[];
    at: number;
    out: string;
    first: boolean;
  }> = [];
  const open = new Set<unknown>();
  let value: unknown = input;
  for (;;) {
    let written: string | undefined;
    let leaf = false;
    if (open.has(value)) {
      throw new TypeError("Converting circular structure to JSON");
    }
    if (Array.isArray(value)) {
      open.add(value);
      frames.push({ list: value, object: undefined, keys: [], at: 0, out: "[", first: true });
    } else if (value && typeof value === "object") {
      open.add(value);
      const object = value as Record<string, unknown>;
      frames.push({ list: undefined, object, keys: kernelStableKeys(object), at: 0, out: "{", first: true });
    } else {
      written = JSON.stringify(value);
      leaf = true;
    }
    // Hand what was written to the frame it belongs to, closing every frame it completes, until
    // a frame has another member to write.
    for (;;) {
      const top = frames[frames.length - 1];
      if (top === undefined) {
        return written;
      }
      if (leaf) {
        if (top.list !== undefined) {
          top.out += (top.at > 1 ? "," : "") + (written === undefined ? "null" : written);
        } else if (written !== undefined) {
          top.out += (top.first ? "" : ",") + JSON.stringify(top.keys[top.at - 1]) + ":" + written;
          top.first = false;
        }
      }
      if (top.list !== undefined && top.at < top.list.length) {
        value = top.list[top.at];
        top.at += 1;
        break;
      }
      if (top.object !== undefined && top.at < top.keys.length) {
        value = top.object[top.keys[top.at] as string];
        top.at += 1;
        break;
      }
      frames.pop();
      open.delete(top.list !== undefined ? top.list : top.object);
      written = top.out + (top.list !== undefined ? "]" : "}");
      leaf = true;
    }
  }
}

/**
 * The UTF-8 bytes of a string as a binary string, one character per byte (each code below 256),
 * as `TextEncoder` writes them: a surrogate pair as one four-byte sequence, a lone surrogate as
 * U+FFFD. The sandbox has no `TextEncoder`; `encodeURIComponent` is the specification's own
 * UTF-8 encoder, native on every engine, and `unescape` turns its `%XX` escapes back into
 * single characters, so a long document encodes at native speed. `encodeURIComponent` refuses a
 * lone surrogate, which a canonical string from `JSON.stringify` never holds (it escapes them):
 * such text has each one replaced with U+FFFD first, as `TextEncoder` does.
 */
export function kernelUtf8Binary(text: string): string {
  try {
    return unescape(encodeURIComponent(text));
  } catch {
    return unescape(
      encodeURIComponent(
        text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
      )
    );
  }
}

/**
 * SHA-256 (FIPS 180-4) of a binary string (one byte per character, `charCodeAt(i) & 0xff`), as
 * lowercase hex: the digest a run returns for the document it was sent. Plain 32-bit
 * integer arithmetic, so it reads the same on every engine; `core/crypto/sha256.ts` is the
 * engine's own, kept apart because its round constants are a module constant the sandbox
 * program could not carry. Here they are built inside the function. Whole blocks are read
 * from the input in place and only the padded tail is built; every intermediate stays a 32-bit
 * integer (`| 0`), which QuickJS keeps unboxed. Inside QuickJS it hashes about 1 MB a second,
 * which counts against a run's time budget: a document carrying a large attachment needs a
 * host budget to match.
 */
export function kernelSha256Hex(binary: string): string {
  const k = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
    0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
    0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
    0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2
  ]);
  const h = new Int32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Int32Array(64);
  function compress(source: string, offset: number): void {
    for (let t = 0; t < 16; t += 1) {
      const at = offset + t * 4;
      w[t] =
        ((source.charCodeAt(at) & 0xff) << 24) |
        ((source.charCodeAt(at + 1) & 0xff) << 16) |
        ((source.charCodeAt(at + 2) & 0xff) << 8) |
        (source.charCodeAt(at + 3) & 0xff);
    }
    for (let t = 16; t < 64; t += 1) {
      const w15 = w[t - 15] as number;
      const w2 = w[t - 2] as number;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[t] = ((((w[t - 16] as number) + s0) | 0) + (((w[t - 7] as number) + s1) | 0)) | 0;
    }
    let a = h[0] as number;
    let b = h[1] as number;
    let c = h[2] as number;
    let d = h[3] as number;
    let e = h[4] as number;
    let f = h[5] as number;
    let g = h[6] as number;
    let hh = h[7] as number;
    for (let t = 0; t < 64; t += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (((((hh + s1) | 0) + ch) | 0) + (((k[t] as number) + (w[t] as number)) | 0)) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + ((s0 + maj) | 0)) | 0;
    }
    h[0] = ((h[0] as number) + a) | 0;
    h[1] = ((h[1] as number) + b) | 0;
    h[2] = ((h[2] as number) + c) | 0;
    h[3] = ((h[3] as number) + d) | 0;
    h[4] = ((h[4] as number) + e) | 0;
    h[5] = ((h[5] as number) + f) | 0;
    h[6] = ((h[6] as number) + g) | 0;
    h[7] = ((h[7] as number) + hh) | 0;
  }
  const length = binary.length;
  const whole = length - (length % 64);
  for (let offset = 0; offset < whole; offset += 64) {
    compress(binary, offset);
  }
  // The tail: what is left, a 0x80 byte, zeros to 56 mod 64, the bit length as 64 bits big-endian.
  const high = (length - (length % 0x20000000)) / 0x20000000;
  const low = (length * 8) % 0x100000000;
  let tail = binary.slice(whole) + String.fromCharCode(0x80);
  while (tail.length % 64 !== 56) {
    tail += String.fromCharCode(0);
  }
  tail += String.fromCharCode((high >>> 24) & 0xff, (high >>> 16) & 0xff, (high >>> 8) & 0xff, high & 0xff);
  tail += String.fromCharCode((low >>> 24) & 0xff, (low >>> 16) & 0xff, (low >>> 8) & 0xff, low & 0xff);
  for (let offset = 0; offset < tail.length; offset += 64) {
    compress(tail, offset);
  }
  let hex = "";
  for (let index = 0; index < 8; index += 1) {
    const word = (h[index] as number) >>> 0;
    hex += ("0000000" + word.toString(16)).slice(-8);
  }
  return hex;
}

/**
 * What a run says of the document a host received: its canonical text, every key
 * sorted by code unit ({@link kernelStableStringify}), and the SHA-256 hex of that text's UTF-8
 * bytes. The host stores both and never serializes the document itself, so every host and the
 * browser name one record by one digest.
 */
export function kernelDocumentDigest(document: unknown): { canonical: string; digest: string } {
  const canonical = kernelStableStringify(document);
  return { canonical, digest: kernelSha256Hex(kernelUtf8Binary(canonical)) };
}

/** The serialization functions, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_SERIALIZATION_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelSortKeys,
  kernelStableStringify,
  kernelStableKeys,
  kernelStableWrite,
  kernelStableWriteDeep,
  kernelIsArrayIndex,
  kernelUtf8Binary,
  kernelSha256Hex,
  kernelDocumentDigest
];
