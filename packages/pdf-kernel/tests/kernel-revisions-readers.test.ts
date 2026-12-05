/**
 * Later revisions read the way every reader reads them: a cross-reference section a viewer
 * would drop is refused (a viewer that drops one rebuilds the file by scanning it, where the
 * last object written wins), an object no section lists is a change, a signature widget added
 * after a certification may not draw on the page, many copies of one signature dictionary are
 * not digested once each, and an object stream's indirect filters count as part of what it holds.
 */
import { PDFArray, PDFDict, PDFName, PDFRef, type PDFDocument } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, type PdfBlock, type PdfSignatureSpec } from "@argusvane/datum-engine/render";
import { renderDocument } from "../src/kernel/render.js";
import { analyzeLaterRevisions } from "../src/kernel/signature/revisions.js";
import { buildSignedData, normalizeSignatureValue, signedAttributes } from "../src/kernel/signature/cms.js";
import {
  digestOverRanges,
  locatePlaceholder,
  patchByteRange,
  writeContents,
  type ByteRange
} from "../src/kernel/signature/placeholder.js";
import { completeSignature, prepareSignature } from "../src/kernel/signature/sign.js";
import { parseCertificate, signatureAlgorithmFor } from "../src/kernel/signature/x509.js";
import { verifySignatures } from "../src/kernel/signature/verify.js";
import { ENV, document, fonts, paragraph, reload } from "./helpers.js";
import { hostSign, identity, type FixtureName } from "./signing-fixtures.js";

const options = { permissions: "formFilling", fieldName: "Signature1" } as const;

async function signWith(
  name: FixtureName,
  input: Uint8Array,
  spec: Partial<PdfSignatureSpec> = {}
): Promise<Uint8Array> {
  const who = identity(name);
  const prepared = await prepareSignature(input, { certificates: who.certificates, ...spec }, await fonts(), ENV);
  const value = hostSign(who, prepared.signing.toBeSigned);
  const completed = await completeSignature(prepared.bytes, {
    certificates: who.certificates,
    value,
    toBeSignedDigest: prepared.signing.toBeSignedDigest
  });
  return completed.bytes;
}

async function record(): Promise<Uint8Array> {
  const blocks: PdfBlock[] = [paragraph("p1", "An application, as submitted.")];
  return (await renderDocument(document(blocks), await fonts(), ENV)).bytes;
}

async function certified() {
  const bytes = await signWith("rsa2048", await record(), { certify: "formFilling", name: "Forms office" });
  return { bytes, signedEnd: bytes.length, pdf: await reload(bytes) };
}

function latin1(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("latin1");
}

function bytesOf(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "latin1"));
}

function nextNumber(pdf: Uint8Array): number {
  return Math.max(...[...latin1(pdf).matchAll(/\/Size (\d+)/g)].map((match) => Number(match[1])));
}

function pad(value: number, width = 10): string {
  return String(value).padStart(width, "0");
}

/** What a hand-written update's trailer carries over from the file. */
function trailerOf(pdf: Uint8Array) {
  const text = latin1(pdf);
  return {
    text,
    root: [...text.matchAll(/\/Root (\d+ \d+ R)/g)].at(-1)![1]!,
    info: [...text.matchAll(/\/Info (\d+ \d+ R)/g)].at(-1)?.[1],
    size: nextNumber(pdf),
    previous: [...text.matchAll(/startxref\s+(\d+)/g)].at(-1)![1]!,
    id: [...text.matchAll(/\/ID\s*\[[^\]]*\]/g)].at(-1)?.[0] ?? ""
  };
}

interface AppendedObject {
  number: number;
  body: string;
}

/**
 * An update written by hand: `objects` written in order, a table listing those `listed` says
 * (all by default) plus `pointers` at bytes already in the file, laid out by `table`.
 */
function appendUpdate(
  pdf: Uint8Array,
  objects: AppendedObject[],
  extra: {
    listed?: (object: AppendedObject) => boolean;
    pointers?: Array<{ number: number; offset: number }>;
    table?: (rows: Array<{ number: number; line: string }>) => string;
  } = {}
): Uint8Array {
  const { text, root, info, size, previous, id } = trailerOf(pdf);
  let body = `${text}\n`;
  const rows: Array<{ number: number; line: string }> = [];
  for (const object of objects) {
    if (extra.listed?.(object) ?? true) {
      rows.push({ number: object.number, line: `${pad(body.length)} 00000 n ` });
    }
    body += `${object.number} 0 obj\n${object.body}\nendobj\n`;
  }
  for (const pointer of extra.pointers ?? []) {
    rows.push({ number: pointer.number, line: `${pad(pointer.offset)} 00000 n ` });
  }
  const xref = body.length;
  rows.sort((a, b) => a.number - b.number);
  body +=
    extra.table?.(rows) ??
    `xref\n0 1\n0000000000 65535 f \n${rows.map((row) => `${row.number} 1\n${row.line}\n`).join("")}`;
  const newSize = Math.max(size, ...rows.map((row) => row.number + 1));
  body += `trailer\n<< /Size ${newSize} /Root ${root}${info ? ` /Info ${info}` : ""} /Prev ${previous} ${id} >>\nstartxref\n${xref}\n%%EOF\n`;
  return bytesOf(body);
}

/** The certified page with the attacker's own content stream: what only a scanning reader shows. */
function rejectedPage(pdf: PDFDocument, n: number): AppendedObject[] {
  const page = pdf.getPage(0);
  const clone = page.node.clone();
  clone.set(PDFName.of("Contents"), PDFRef.of(n));
  clone.set(
    PDFName.of("Resources"),
    pdf.context.obj({ Font: { FX: { Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" } } })
  );
  const content = "BT /FX 24 Tf 72 700 Td (Application REJECTED) Tj ET";
  return [
    { number: page.ref.objectNumber, body: clone.toString() },
    { number: n, body: `<< /Length ${content.length} >>\nstream\n${content}\nendstream` }
  ];
}

describe("cross-reference sections a viewer would drop", () => {
  it("refuses a table whose entry runs into the trailer keyword, through verify too", async () => {
    const { bytes, signedEnd, pdf } = await certified();
    // `ftrailer`: pdf.js drops the section and rebuilds by scanning, finding the unlisted page.
    const attacked = appendUpdate(bytes, rejectedPage(pdf, nextNumber(bytes)), {
      listed: () => false,
      table: () => "xref\n0 1\n0000000000 65535 f"
    });
    await expect(analyzeLaterRevisions(attacked, signedEnd, options)).rejects.toThrow(/not a 20-byte entry/);
    const verified = await verifySignatures(attacked);
    const certification = verified.signatures.find((signature) => signature.certification !== null)!;
    expect(certification.laterRevisions).toBeUndefined();
    expect(verified.warnings.map((warning) => warning.code)).toContain("signature.revisions");
  });

  it("refuses entries that are not exactly 20 bytes, bad headers, wrong counts and pdf.js's repairs", async () => {
    const { bytes, signedEnd, pdf } = await certified();
    const info = /(\d+) 0 R/.exec(trailerOf(bytes).info!)![1]!;
    const objects = [{ number: Number(info), body: "<< /Title (Changed) >>" }];
    const at = (rows: Array<{ line: string }>) => rows[0]!.line.slice(0, 10);
    const tables: Array<[(rows: Array<{ number: number; line: string }>) => string, RegExp]> = [
      // One end-of-line byte: 19-byte entries.
      [(rows) => `xref\n0 1\n0000000000 65535 f\n${info} 1\n${at(rows)} 00000 n\n`, /20-byte/],
      // A comment where an entry belongs.
      [(rows) => `xref\n0 1\n0000000000 65535 f \n${info} 1\n%c\n${at(rows)} 00000 n \n`, /20-byte/],
      // A count larger than the entries.
      [(rows) => `xref\n0 1\n0000000000 65535 f \n${info} 2\n${at(rows)} 00000 n \n`, /20-byte/],
      // A count smaller than the entries.
      [
        (rows) => `xref\n0 1\n0000000000 65535 f \n0000000000 65535 f \n${info} 1\n${at(rows)} 00000 n \n`,
        /20-byte|two integers/
      ],
      // A header that is not two integers.
      [(rows) => `xref\n0 1\n0000000000 65535 f \n${info}\n${at(rows)} 00000 n \n`, /two integers|20-byte/],
      // pdf.js renumbers a subsection that starts at 1 with a free entry.
      [(rows) => `xref\n1 2\n0000000000 65535 f \n${at(rows)} 00000 n \n`, /starting at 1/],
      // Object 0 in use.
      [(rows) => `xref\n0 1\n${at(rows)} 00000 n \n`, /object 0/],
      // The keyword runs on.
      [(rows) => `xref0 1\n0000000000 65535 f \n${info} 1\n${at(rows)} 00000 n \n`, /runs on/]
    ];
    for (const [table, message] of tables) {
      await expect(analyzeLaterRevisions(appendUpdate(bytes, objects, { table }), signedEnd, options)).rejects.toThrow(
        message
      );
    }
    // Every legal end of line reads.
    for (const eol of [" \n", " \r", "\r\n"]) {
      const update = appendUpdate(bytes, objects, {
        table: (rows) => `xref\n0 1\n0000000000 65535 f${eol}${info} 1\n${at(rows)} 00000 n${eol}`
      });
      const report = await analyzeLaterRevisions(update, signedEnd, options);
      expect(report.changes).toContainEqual({ ref: `${info} 0 R`, kind: "info" });
    }
    expect(pdf.getPageCount()).toBe(1);
  });

  it("calls an object no later section lists a change, under every permission", async () => {
    const { bytes, signedEnd, pdf } = await certified();
    const n = nextNumber(bytes);
    const objects = rejectedPage(pdf, n);
    const page = objects[0]!.number;
    // A well-formed table that lists nothing: every reader that trusts it sees no change.
    const attacked = appendUpdate(bytes, objects, { listed: () => false });
    const report = await analyzeLaterRevisions(attacked, signedEnd, options);
    const detail = "an object written after the signature that no cross-reference section lists";
    expect(report.changes).toContainEqual({ ref: `${page} 0 R`, kind: "other", detail });
    expect(report.changes).toContainEqual({ ref: `${n} 0 R`, kind: "other", detail });
    expect(report.permitted).toBe(false);
    for (const permissions of ["noChanges", "annotations"] as const) {
      expect((await analyzeLaterRevisions(attacked, signedEnd, { ...options, permissions })).permitted).toBe(false);
    }
  });

  it("calls a section that names an older definition than the last one written a change", async () => {
    const { bytes, signedEnd } = await certified();
    const { text, info } = trailerOf(bytes);
    const number = Number(/(\d+) 0 R/.exec(info!)![1]);
    const original = text.lastIndexOf(`\n${number} 0 obj`) + 1;
    expect(original).toBeGreaterThan(0);
    const changed = appendUpdate(bytes, [{ number, body: "<< /Title (Changed) >>" }]);
    // The newest section points back at the signed definition; a scanning reader takes the later one.
    const reverted = appendUpdate(changed, [], { pointers: [{ number, offset: original }] });
    const report = await analyzeLaterRevisions(reverted, signedEnd, options);
    expect(report.changes).toContainEqual({
      ref: `${number} 0 R`,
      kind: "other",
      detail: "a reader rebuilding the file would read a later definition than the cross-reference names"
    });
    expect(report.permitted).toBe(false);
  });
});

/** Signs a hand-written update the way `complete` does, with the p256 fixture key (any key the attacker holds). */
function handSign(prepared: Uint8Array, from: number): Uint8Array {
  const bytes = new Uint8Array(prepared);
  const located = locatePlaceholder(bytes, from);
  const byteRange: ByteRange = [0, located.contentsStart, located.contentsEnd, bytes.length - located.contentsEnd];
  patchByteRange(bytes, located.byteRangeAt, byteRange);
  const who = identity("p256");
  const chain = who.certificates.map((certificate) => parseCertificate(base64ToBytes(certificate)));
  const leaf = chain[0]!;
  const algorithm = signatureAlgorithmFor(leaf);
  const attributes = signedAttributes({
    digest: digestOverRanges(bytes, byteRange),
    leaf,
    subFilter: "ETSI.CAdES.detached",
    signingTime: ENV.createdAt
  });
  const value = normalizeSignatureValue(base64ToBytes(hostSign(who, bytesToBase64(attributes.toBeSigned))), algorithm);
  writeContents(
    bytes,
    located,
    buildSignedData({
      certificates: chain.map((certificate) => certificate.der),
      leaf,
      signedAttrsImplicit: attributes.implicitSet,
      algorithm,
      signature: value
    })
  );
  return bytes;
}

describe("a signature added after a certification", () => {
  /** A new signature field signed with the attacker's own key, its widget at `rect`, painting the page white. */
  async function overlay(rect: string) {
    const { bytes, signedEnd, pdf } = await certified();
    const page = pdf.getPage(0);
    const formRef = pdf.catalog.get(PDFName.of("AcroForm")) as PDFRef;
    const form = pdf.context.lookup(formRef, PDFDict);
    const n = nextNumber(bytes);
    const pageClone = page.node.clone();
    pageClone.set(
      PDFName.of("Annots"),
      pdf.context.obj([...(page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? []), PDFRef.of(n + 1)])
    );
    const formClone = form.clone();
    formClone.set(
      PDFName.of("Fields"),
      pdf.context.obj([...form.lookup(PDFName.of("Fields"), PDFArray).asArray(), PDFRef.of(n + 1)])
    );
    const paint = "1 g 0 0 612 792 re f 0 g BT /F1 14 Tf 72 700 Td (Application REJECTED) Tj ET";
    const prepared = appendUpdate(bytes, [
      {
        number: n,
        body: `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [0 0000000000 0000000000 0000000000] /Contents <${"0".repeat(16384)}> /M (D:20260905101112Z) >>`
      },
      {
        number: n + 1,
        body: `<< /Type /Annot /Subtype /Widget /FT /Sig /T (Hand) /Rect ${rect} /F 4 /P ${page.ref.toString()} /V ${n} 0 R /AP << /N ${n + 2} 0 R >> >>`
      },
      {
        number: n + 2,
        body: `<< /Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >> /Length ${paint.length} >>\nstream\n${paint}\nendstream`
      },
      { number: page.ref.objectNumber, body: pageClone.toString() },
      { number: formRef.objectNumber, body: formClone.toString() }
    ]);
    return { attacked: handSign(prepared, bytes.length), signedEnd, widget: `${n + 1} 0 R`, signature: `${n} 0 R` };
  }

  it("may not draw on the page (the Sneaky Signature Attack), through verify too", async () => {
    const { attacked, signedEnd, widget } = await overlay("[0 0 612 792]");
    const report = await analyzeLaterRevisions(attacked, signedEnd, options);
    expect(report.changes).toContainEqual({
      ref: widget,
      kind: "other",
      detail: "a new signature widget with a visible appearance rectangle"
    });
    expect(report.permitted).toBe(false);
    const verified = await verifySignatures(attacked);
    const certification = verified.signatures.find((signature) => signature.certification !== null)!;
    expect(certification.laterRevisions?.permitted).toBe(false);
  });

  it("is a permitted signing when its widget is invisible", async () => {
    for (const rect of ["[0 0 0 0]", "[100 100 100 300]"]) {
      const { attacked, signedEnd, signature } = await overlay(rect);
      const report = await analyzeLaterRevisions(attacked, signedEnd, options);
      expect(report.permitted).toBe(true);
      expect(report.reliedOnSignatures.map((entry) => entry.ref)).toEqual([signature]);
    }
  });

  it("is written invisible by the kernel, with a warning, and stays permitted", async () => {
    const { bytes, signedEnd } = await certified();
    const who = identity("p256");
    const prepared = await prepareSignature(
      bytes,
      { certificates: who.certificates, reason: "Countersigned" },
      await fonts(),
      ENV
    );
    expect(prepared.warnings.map((warning) => warning.code)).toContain("signature.appearance");
    const second = await signWith("p256", bytes, { reason: "Countersigned", appearance: false });
    const field = (await reload(second)).getForm().getField("Signature2").acroField.dict;
    const rect = field.lookup(PDFName.of("Rect"), PDFArray).asArray().map(String);
    expect(new Set(rect)).toEqual(new Set(["0"]));
    expect((await analyzeLaterRevisions(second, signedEnd, options)).permitted).toBe(true);
  });
});

describe("many copies of one signature dictionary", () => {
  /** `copies` new signature dictionaries naming one range and one CMS (the certification's), reachable from /Info. */
  async function attackedWith(copies: number) {
    const { bytes, signedEnd } = await certified();
    const { text, root, size, previous } = trailerOf(bytes);
    const original = /\/Contents <([0-9a-fA-F]+)>/.exec(text.slice(text.lastIndexOf("/ByteRange")))![1]!;
    const hex = original.replace(/(00)+$/, "");
    const n = nextNumber(bytes);
    const head = `${n} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [0 `;
    const gapStart = text.length + 1 + head.length + "0000000000 0000000000 0000000000] /Contents ".length;
    const gapEnd = gapStart + hex.length + 2;
    const build = (total: number) => {
      let out = `${text}\n`;
      const offsets: number[] = [];
      for (let i = 0; i < copies; i += 1) {
        offsets.push(out.length);
        out += `${n + i} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [0 ${pad(gapStart)} ${pad(gapEnd)} ${pad(total - gapEnd)}] /Contents <${hex}> >>\nendobj\n`;
      }
      offsets.push(out.length);
      const refs = Array.from({ length: copies }, (_, i) => `${n + i} 0 R`).join(" ");
      out += `${n + copies} 0 obj\n<< /Title (x) /Copies [${refs}] >>\nendobj\n`;
      const xref = out.length;
      out += `xref\n0 1\n0000000000 65535 f \n${n} ${copies + 1}\n${offsets.map((o) => `${pad(o)} 00000 n \n`).join("")}`;
      out += `trailer\n<< /Size ${Math.max(size, n + copies + 1)} /Root ${root} /Info ${n + copies} 0 R /Prev ${previous} >>\nstartxref\n${xref}\n%%EOF\n`;
      return out;
    };
    return { attacked: bytesOf(build(build(0).length)), signedEnd };
  }

  it("are judged up to a cap, and refused past it", async () => {
    const few = await attackedWith(40);
    const report = await analyzeLaterRevisions(few.attacked, few.signedEnd, options);
    expect(report.permitted).toBe(false);
    const many = await attackedWith(80);
    await expect(analyzeLaterRevisions(many.attacked, many.signedEnd, options)).rejects.toThrow(
      /more than 64 new signature dictionaries/
    );
  }, 120_000);
});

/** An incremental update with a cross-reference stream: plain objects, and objects in object stream slots. */
function streamUpdate(
  base: Uint8Array,
  objects: AppendedObject[],
  slots: Array<{ number: number; stream: number; index: number }>,
  info: string
): Uint8Array {
  const { text, root, previous } = trailerOf(base);
  let body = `${text}\n`;
  const rows: Array<[number, number, number, number]> = [];
  for (const object of objects) {
    rows.push([object.number, 1, body.length, 0]);
    body += `${object.number} 0 obj\n${object.body}\nendobj\n`;
  }
  for (const slot of slots) {
    rows.push([slot.number, 2, slot.stream, slot.index]);
  }
  const xrefNumber = Math.max(nextNumber(base), ...rows.map((row) => row[0] + 1));
  const xrefAt = body.length;
  rows.push([xrefNumber, 1, xrefAt, 0]);
  rows.sort((a, b) => a[0] - b[0]);
  const field = (type: number, a: number, b: number) =>
    String.fromCharCode(type, (a >>> 24) & 255, (a >>> 16) & 255, (a >>> 8) & 255, a & 255, (b >>> 8) & 255, b & 255);
  const data = rows.map(([, type, a, b]) => field(type, a, b)).join("");
  const index = rows.map(([number]) => `${number} 1`).join(" ");
  body += `${xrefNumber} 0 obj\n<< /Type /XRef /Size ${xrefNumber + 1} /Root ${root} /Info ${info} /Prev ${previous} /W [1 4 2] /Index [${index}] /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`;
  return bytesOf(body);
}

describe("an object stream's indirect filters", () => {
  it("count as part of every object the stream holds", async () => {
    const base = await record();
    const n = nextNumber(base);
    const [filter, stream, info] = [n, n + 1, n + 2];
    // Object 333 read two ways from the same bytes: raw, it is the number 332030203432; through
    // /ASCIIHexDecode (non-hex bytes skipped) the same bytes are `333 0 42`, so it is 42.
    const slot = 333;
    const data = "333 3   332030203432";
    const signed = streamUpdate(
      base,
      [
        { number: filter, body: "[]" },
        {
          number: stream,
          body: `<< /Type /ObjStm /N 1 /First 6 /Filter ${filter} 0 R /Length ${data.length} >>\nstream\n${data}\nendstream`
        },
        { number: info, body: `<< /Title ${slot} 0 R >>` }
      ],
      [{ number: slot, stream, index: 0 }],
      `${info} 0 R`
    );
    expect((await analyzeLaterRevisions(appendUpdate(signed, []), signed.length, options)).changes).toEqual([]);
    const attacked = appendUpdate(signed, [{ number: filter, body: "[/ASCIIHexDecode]" }]);
    const report = await analyzeLaterRevisions(attacked, signed.length, options);
    expect(report.changes).toEqual([{ ref: `${slot} 0 R`, kind: "info" }]);
    expect(report.permitted).toBe(false);
  });
});
