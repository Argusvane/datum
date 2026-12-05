/**
 * What a submitter's answers can no longer do to the printed record: reorder the author's text
 * or their own digits through direction characters, lose all but the first line on a ruled
 * rendition, cost gigabytes through a tiny picture, or leak a password into the submission
 * attachment. And a signature setting the kernel does not know is refused, not downgraded.
 */
import { deflateSync } from "node:zlib";
import { PDFDocument } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { ComponentNode } from "@argusvane/datum-engine/core";
import {
  PDF_ABI_VERSION,
  base64ToBytes,
  bytesToBase64,
  deriveDefaultPdfLayout,
  pdfSignatureSpec,
  type PdfDocumentRequest
} from "@argusvane/datum-engine/render";
import { createInProcessPdfProvider } from "../src/in-process-provider.js";
import { readEmbeddedFiles } from "../src/kernel/embedded-files.js";
import { buildFromInputs } from "../src/model/build-document.js";
import { FontSet } from "../src/kernel/fonts.js";
import { IMAGE_PIXEL_CAP, imageDimensions } from "../src/kernel/render.js";
import { prepareSignature } from "../src/kernel/signature/sign.js";
import { layoutLines, resolveRuns } from "../src/kernel/text.js";
import { ENV, extractText, fonts } from "./helpers.js";
import { identity } from "./signing-fixtures.js";

const provider = createInProcessPdfProvider();

function formWith(children: unknown[]): ComponentNode {
  return { id: "f", type: "form", configuration: { title: "Audit" }, children: { content: children } } as never;
}

async function docRequest(
  form: ComponentNode,
  values: Record<string, unknown>,
  extra: Partial<PdfDocumentRequest> = {}
): Promise<PdfDocumentRequest> {
  return { abi: PDF_ABI_VERSION, op: "document", form, values, locale: "en", fonts: await fonts(), env: ENV, ...extra };
}

/** One line of runs as the kernel lays it out, its pieces read left to right, with `strip` removed. */
async function visual(runs: Array<{ text: string; isolate?: boolean }>, strip: RegExp): Promise<string> {
  const pack = await fonts();
  const set = new FontSet((await PDFDocument.create()) as never, pack);
  const style = { family: pack[0]!.family, size: 10, lineHeight: 1.2, color: "#000000" };
  const [line] = layoutLines(await resolveRuns(runs, style, set), 500, "ltr", 1.2);
  return line!.pieces
    .slice()
    .sort((a, b) => a.x - b.x)
    .map((piece) => piece.text.replace(strip, ""))
    .join("");
}

/** A layout with one text block of `text`, placeholders and all. */
function textLayout(text: string) {
  return {
    id: "l",
    kind: "generated",
    root: {
      id: "d",
      type: "pdf-document",
      configuration: {},
      children: { header: [], footer: [], body: [{ id: "t", type: "pdf-text", configuration: { text } }] }
    }
  };
}

describe("an answer's direction stays its own", () => {
  it("an answer run is an isolate: a right-to-left letter at its end leaves the author's numbers in order", async () => {
    for (const answer of ["A-7א", "אב 12"]) {
      const runs = [{ text: "Ref " }, { text: answer, isolate: true }, { text: " 100 200 - DENIED" }];
      expect(await visual(runs, /[אב]/g), JSON.stringify(answer)).toContain("100 200 - DENIED");
      // Without the isolate the same letters reorder the author's amounts.
      const leaked = await visual(
        runs.map(({ text }) => ({ text })),
        /[אב]/g
      );
      expect(leaked, JSON.stringify(answer)).toContain("200 100");
    }
  });

  it("an answer's invisible direction characters are removed, and the page shows its digits in order", async () => {
    const form = formWith([{ id: "acct", type: "text", configuration: { label: "Account" } }]);
    for (const answer of ["‏1111 2222 3333", "؜1111 2222 3333", "⁧1111 2222 3333⁩"]) {
      const result = await provider.document!(await docRequest(form, { acct: answer }));
      const [page] = await extractText(result.bytes);
      expect(page, JSON.stringify(answer)).toContain("1111 2222 3333");
      expect(result.warnings.map((w) => w.code)).toContain("text.bidiStripped");
      expect(result.warnings.map((w) => w.code)).not.toContain("text.glyphMissing");
    }
  }, 60_000);

  it("a placeholder's answer cannot swap the author's amounts after it", async () => {
    const form = formWith([{ id: "ref", type: "text", configuration: { label: "Ref" } }]);
    const pdf = { layouts: [textLayout("Ref {{ref}} 100 200 - DENIED")], defaultLayoutId: "l" };
    // The invisible marks are gone from the page. (A visible right-to-left letter is held by the
    // isolate, checked on the laid-out line above: pdf.js runs its own bidi over what it extracts.)
    for (const ref of ["A-7\u200F", "A-7\u061C"]) {
      const result = await provider.document!(await docRequest(form, { ref }, { pdf } as never));
      const [page] = await extractText(result.bytes);
      expect(page, JSON.stringify(ref)).toContain("Ref A-7 100 200 - DENIED");
    }
    // The placeholder's value reaches the kernel as an isolate run of its own.
    const model = await buildFromInputs({ form, values: { ref: "A-7\u05D0" }, locale: "en", pdf } as never);
    expect(JSON.stringify(model.document)).toContain(
      '"runs":[{"text":"Ref "},{"text":"A-7\u05D0","isolate":true},{"text":" 100 200 - DENIED"}]'
    );
  }, 60_000);
});

describe("a ruled answer is drawn whole", () => {
  it("writes every line of a long answer, a rule for each line past the layout's rules", async () => {
    const form = formWith([
      { id: "statement", type: "textarea", configuration: { label: "Statement", pdf: { rendition: "ruled" } } }
    ]);
    const answer =
      "I agree to pay the amount stated.\nEXCEPT: this agreement is void and I owe nothing. Further conditions follow in this long sentence that wraps well past the first rule of the page.";
    const result = await provider.document!(await docRequest(form, { statement: answer }));
    const [page] = await extractText(result.bytes);
    expect(page).toContain("I agree to pay the amount stated.");
    expect(page).toContain("EXCEPT: this agreement is void");
    expect(page).toContain("first rule of the page.");
  }, 60_000);
});

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A 1-bit greyscale PNG of `side` × `side`, all black: a few kilobytes standing for a huge image. */
function blackPng(side: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, side);
  view.setUint32(4, side);
  ihdr[8] = 1;
  const raw = new Uint8Array((1 + Math.ceil(side / 8)) * side);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))),
    chunk("IEND", new Uint8Array())
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe("a picture is measured before it is decoded", () => {
  it("reads a PNG's and a JPEG's size from the header", () => {
    expect(imageDimensions(blackPng(40), "image/png")).toEqual({ width: 40, height: 40 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x02, 0x58, 0x03]);
    expect(imageDimensions(jpeg, "image/jpeg")).toEqual({ width: 600, height: 300 });
    expect(imageDimensions(new Uint8Array([1, 2, 3]), "image/png")).toBeUndefined();
  });

  it("leaves out an upload of more pixels than the cap, quickly and with image.invalid", async () => {
    const side = Math.ceil(Math.sqrt(IMAGE_PIXEL_CAP)) + 1;
    const form = formWith([
      { id: "photo", type: "file", configuration: { label: "Photo", storage: "base64", pdf: { rendition: "image" } } }
    ]);
    const png = blackPng(side);
    const started = performance.now();
    const result = await provider.document!(
      await docRequest(form, {
        photo: [{ storage: "base64", name: "p.png", type: "image/png", size: png.length, data: bytesToBase64(png) }]
      })
    );
    expect(performance.now() - started).toBeLessThan(5000);
    const refusal = result.warnings.find((w) => w.code === "image.invalid");
    expect(refusal?.message).toContain("pixels");
  }, 60_000);

  it("still embeds a picture within the cap", async () => {
    const form = formWith([
      { id: "photo", type: "file", configuration: { label: "Photo", storage: "base64", pdf: { rendition: "image" } } }
    ]);
    const png = blackPng(64);
    const result = await provider.document!(
      await docRequest(form, {
        photo: [{ storage: "base64", name: "p.png", type: "image/png", size: png.length, data: bytesToBase64(png) }]
      })
    );
    expect(result.warnings.map((w) => w.code)).not.toContain("image.invalid");
  }, 60_000);
});

describe("the submission attachment keeps a password masked", () => {
  it("writes a password's answer as the mask in answers.json, the rest as submitted", async () => {
    const form = {
      id: "f",
      type: "form",
      configuration: { title: "Audit" },
      children: {
        content: [
          { id: "name", type: "text", configuration: { label: "Name" } },
          { id: "pin", type: "password", configuration: { label: "PIN" } },
          {
            id: "items",
            type: "repeatingSection",
            collection: { collectionPath: "items" },
            configuration: { label: "Items" },
            children: { content: [{ id: "secret", type: "password", configuration: { label: "Secret" } }] }
          }
        ]
      }
    } as never;
    const layout = { ...deriveDefaultPdfLayout(form, {}), conformance: { pdfa: "3b", attachData: true } };
    const result = await provider.document!(
      await docRequest(form, { name: "Ada", pin: "hunter2", items: [{ secret: "s3cret" }, { secret: "" }] }, {
        layout
      } as never)
    );
    const pdf = await PDFDocument.load(result.bytes, { updateMetadata: false });
    const files = readEmbeddedFiles(pdf, [], { data: true });
    const data = files.find((file) => file.mimeType === "application/json");
    expect(data).toBeDefined();
    const json = new TextDecoder().decode(base64ToBytes((data as { data: string }).data));
    expect(json).not.toContain("hunter2");
    expect(json).not.toContain("s3cret");
    const parsed = JSON.parse(json) as { values: Record<string, unknown> };
    expect(parsed.values.name).toBe("Ada");
    expect(parsed.values.pin).toBe("••••••••");
    expect(parsed.values.items).toEqual([{ secret: "••••••••" }, { secret: "" }]);
  }, 60_000);
});

describe("signature settings", () => {
  it.each([true, "FormFilling", "no-changes", 1])(
    "refuses certify: %j instead of signing without a lock",
    async (certify) => {
      const doc = await PDFDocument.create();
      doc.addPage([300, 300]);
      const who = identity("rsa2048");
      await expect(
        prepareSignature(await doc.save(), { certificates: who.certificates, certify } as never, await fonts(), ENV)
      ).rejects.toThrow(/certify/);
    }
  );

  it("an override key present but undefined keeps the layout's setting", () => {
    const layout = { certify: "noChanges" as const, timestamp: true, required: true, reason: "Approved" };
    const spec = pdfSignatureSpec(
      layout,
      { certificates: ["x"], sign: async () => new Uint8Array() },
      // A host that copies a request field by field hands over undefined keys.
      { certify: undefined, timestamp: undefined, required: undefined, reason: "Seen" } as never
    );
    expect(spec).toMatchObject({ certify: "noChanges", timestamp: true, required: true, reason: "Seen" });
  });
});
