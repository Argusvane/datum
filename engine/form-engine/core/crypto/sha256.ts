/**
 * SHA-256 in plain TypeScript, the same on every runtime: the PDF kernel hashes a trailer `/ID`
 * and a signature's `/ByteRange` spans inside a sandbox that has no `crypto`, and a
 * WebAuthn challenge is the hash of the canonical submission. Small and allocation-light.
 */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * The hash fed in pieces: a signature digest covers the bytes before and after the
 * signature value, and neither span needs copying into one buffer.
 */
export class Sha256 {
  private readonly h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  private readonly w = new Uint32Array(64);
  private readonly block = new Uint8Array(64);
  private readonly blockView = new DataView(this.block.buffer);
  private pending = 0;
  private length = 0;
  private finished = false;

  public update(bytes: Uint8Array): this {
    if (this.finished) {
      throw new Error("sha256: update after digest");
    }
    let offset = 0;
    this.length += bytes.length;
    if (this.pending > 0) {
      const take = Math.min(64 - this.pending, bytes.length);
      this.block.set(bytes.subarray(0, take), this.pending);
      this.pending += take;
      offset = take;
      if (this.pending === 64) {
        this.compress(this.blockView, 0);
        this.pending = 0;
      }
    }
    if (bytes.length - offset >= 64) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (; offset + 64 <= bytes.length; offset += 64) {
        this.compress(view, offset);
      }
    }
    if (offset < bytes.length) {
      this.block.set(bytes.subarray(offset), 0);
      this.pending = bytes.length - offset;
    }
    return this;
  }

  public digest(): Uint8Array {
    if (this.finished) {
      throw new Error("sha256: digest twice");
    }
    this.finished = true;
    const bitLength = this.length * 8;
    this.block[this.pending] = 0x80;
    this.block.fill(0, this.pending + 1);
    if (this.pending >= 56) {
      this.compress(this.blockView, 0);
      this.block.fill(0);
    }
    this.blockView.setUint32(60, bitLength >>> 0, false);
    this.blockView.setUint32(56, Math.floor(bitLength / 0x100000000), false);
    this.compress(this.blockView, 0);
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1) {
      outView.setUint32(i * 4, this.h[i]!, false);
    }
    return out;
  }

  private compress(view: DataView, offset: number): void {
    const { h, w } = this;
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!];
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }
}

export function sha256(message: Uint8Array): Uint8Array {
  return new Sha256().update(message).digest();
}

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return [...sha256(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
