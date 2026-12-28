/**
 * Text read out of a posted file never makes the program's reply unreadable: a host reads the
 * reply as strict JSON, which has no half of a surrogate pair. The bundled program runs in a
 * context with no `TextDecoder`, as in the sandbox. The file is the conformance kit's.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { PDF_ABI_VERSION, bytesToBase64, type PdfKernelResponse } from "@argusvane/datum-engine/render";
import { kernelStableStringify } from "@argusvane/datum-engine";
import { parseSignedData } from "../src/kernel/signature/cms.js";
import { parseCertificate } from "../src/kernel/signature/x509.js";
import { handlePdfRequest } from "../src/program/entry.js";
import { installPdfProgramPolyfills } from "../src/program/polyfills.js";

type Verified = Extract<PdfKernelResponse, { op: "verify" }>;

const HALF = /[\ud800-\udfff]/u;
const STAMPED = readFileSync(
  new URL("../../conformance-suite/src/host-check/fixtures/signed-timestamped.pdf", import.meta.url),
  "latin1"
);
const HEX = /(\/Contents\s*<)([0-9a-f]+)>/i.exec(STAMPED)!;
const HEX_AT = HEX.index + HEX[1]!.length;
const CMS = new Uint8Array(Buffer.from(HEX[2]!, "hex"));

const verifyRequest = (text: string): string =>
  kernelStableStringify({
    abi: PDF_ABI_VERSION,
    op: "verify",
    pdf: { data: bytesToBase64(new Uint8Array(Buffer.from(text, "latin1"))) }
  });

/** The file with one bit of its CMS changed. */
function withBit(bit: number): string {
  const at = bit >> 3;
  const changed = (CMS[at]! ^ (1 << (bit & 7))).toString(16).padStart(2, "0");
  return STAMPED.slice(0, HEX_AT + at * 2) + changed + STAMPED.slice(HEX_AT + at * 2 + 2);
}

/** A reply as a host reads it: JSON whose every text is well formed. */
function read(reply: string): PdfKernelResponse {
  let halves = false;
  const parsed = JSON.parse(reply, (key, value: unknown) => {
    halves ||= HALF.test(key) || (typeof value === "string" && HALF.test(value));
    return value;
  }) as PdfKernelResponse;
  expect(halves).toBe(false);
  return parsed;
}

describe("text read out of a file", () => {
  let program: (json: string) => Promise<string>;

  beforeAll(() => {
    const context = vm.createContext({
      console,
      Uint8Array,
      ArrayBuffer,
      DataView,
      Promise,
      Math: Object.assign(Object.create(Math), { random: () => 0 })
    });
    vm.runInContext(readFileSync(join(process.cwd(), "dist", "datum-pdf.program.js"), "utf8"), context);
    program = vm.runInContext("globalThis.__datum_pdf", context) as typeof program;
  });

  it("is told with U+FFFD where a signer's name is no text, the same in the sandbox and in process", async () => {
    // Bit 7 of the "m" of "Datum kit", which an unchecked decoder reads as half a pair; the authority's name too.
    const request = verifyRequest(STAMPED.replace(/6d(?=206b6974)/g, "ed"));
    const answer = await program(request);
    const reply = read(answer) as Verified;
    expect(reply.signatures[0]).toMatchObject({ digestMatches: true, certificateMatches: false });
    expect(reply.signatures[0]!.signer!.subject).toContain("Datu\ufffd kit office");
    expect(reply.signatures[0]!.timestamp!.signer!.subject).toContain("Datu\ufffd kit clock");
    expect(answer).toBe(kernelStableStringify(await handlePdfRequest(JSON.parse(request))));
  });

  it("is told with U+FFFD for half a pair in a UTF-16 name", async () => {
    // "Datum kit office" as a UTF8String, and as many bytes of a BMPString that opens with U+D83D.
    const named = /0c10446174756d206b6974206f6666696365/g;
    const reply = read(
      await program(verifyRequest(STAMPED.replace(named, "1e10d83d0061d83dde00d83d0062dc000063")))
    ) as Verified;
    expect(reply.signatures[0]!.signer!.subject).toContain("\ufffda\u{1f600}\ufffdb\ufffdc");
  });

  it("is told in a reply that reads whichever bit of the signer's names is changed", async () => {
    const certificate = parseCertificate(parseSignedData(CMS).certificates[0]!);
    const bits = new Set<number>();
    for (const name of [certificate.issuerTlv, certificate.subjectTlv]) {
      // The certificate comes first in the CMS, its issuer before its subject.
      const from = Buffer.from(CMS).indexOf(name, bits.size > 0 ? Math.max(...bits) >> 3 : 0);
      expect(from).toBeGreaterThan(0);
      for (let bit = from * 8; bit < (from + name.length) * 8; bit += 1) {
        bits.add(bit);
      }
    }
    // A sample of the rest: the other certificate, the token, both SignerInfos.
    for (let bit = 0; bit < CMS.length * 8; bit += 499) {
      bits.add(bit);
    }
    for (const bit of bits) {
      expect(read(await program(verifyRequest(withBit(bit)))).ok).toBe(true);
    }
  }, 120_000);

  it("is told as well formed in a refusal", async () => {
    const op = "\ud800";
    const refused = await handlePdfRequest({ abi: PDF_ABI_VERSION, op });
    expect(refused).toMatchObject({ ok: false, error: { message: 'Unknown op "\ufffd"' } });
  });
});

describe("the program's own text decoder", () => {
  const scope: Record<string, unknown> = {};
  installPdfProgramPolyfills(scope);
  const Portable = scope.TextDecoder as typeof TextDecoder;
  const platform = new TextDecoder();

  it("reads UTF-8 as the platform's does, ill-formed bytes included", () => {
    const portable = new Portable();
    const edges = [
      0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbb, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec
    ];
    edges.push(0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xff);
    const check = (bytes: number[]): void => {
      const input = new Uint8Array(bytes);
      if (portable.decode(input) !== platform.decode(input)) {
        expect([bytes, portable.decode(input)]).toEqual([bytes, platform.decode(input)]);
      }
    };
    for (const a of edges) {
      check([a]);
      for (const b of edges) {
        check([a, b]);
        for (const c of edges) {
          check([a, b, c]);
          for (const d of edges) {
            check([a, b, c, d]);
          }
        }
      }
    }
    const text = "Montréal, 東京, 😀\u{10ffff}";
    expect(portable.decode(new TextEncoder().encode(text))).toBe(text);
  });
});
