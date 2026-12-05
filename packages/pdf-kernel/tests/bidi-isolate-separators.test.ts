/**
 * An answer's isolate holds: a paragraph or segment separator inside it (bidi class B or S)
 * cannot end it early, and a template source's answers — wrapped in FSI…PDI by the engine —
 * are drawn as isolate runs in an area, kept in a field's /V and left out of its appearance.
 */
import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFTextField, StandardFonts } from "@cantoo/pdf-lib";
import type { PdfFillArea, PdfTextRun } from "@argusvane/datum-engine/render";
import { FontSet } from "../src/kernel/fonts.js";
import { layoutLines, resolveRuns, type TextStyle } from "../src/kernel/text.js";
import { fillTemplate } from "../src/kernel/template.js";
import { isolateRuns, withoutIsolateMarks } from "../src/kernel/util/fill-value.js";
import { ENV, fonts, PLAN_THEME } from "./helpers.js";
import { FILL_OPTIONS } from "./pdfa-fixtures.js";

const style: TextStyle = { family: "sans-serif", size: 10, lineHeight: 1.2, color: "#000000" };
const HEB = "א";

/** Each line's pieces in drawing order, joined. */
async function drawn(runs: PdfTextRun[], dir: "ltr" | "rtl" = "ltr"): Promise<string> {
  const pdf = await PDFDocument.create();
  const shaped = await resolveRuns(runs, style, new FontSet(pdf, await fonts()));
  return layoutLines(shaped, 10_000, dir, 1.2)
    .map((line) => line.pieces.map((piece) => piece.text).join("|"))
    .join("\n");
}

describe("a separator inside an answer's isolate", () => {
  for (const separator of ["\u001c", "\u001d", "\u001e", "\u001f", "\t", " ", "\u0085"]) {
    const code = separator.charCodeAt(0).toString(16).padStart(4, "0");
    it(`U+${code} does not move the author's text before the answer`, async () => {
      const out = await drawn([{ text: "Ref " }, { text: `x${separator}${HEB}`, isolate: true }, { text: " 12-34" }]);
      expect(out.indexOf(HEB)).toBeLessThan(out.indexOf("12-34"));
    });
  }
});

describe("a template source's isolate marks", () => {
  it("are read as runs: each FSI…PDI span an isolate", () => {
    expect(isolateRuns("Ref ⁨Ada⁩ / ⁨x⁩")).toEqual([
      { text: "Ref " },
      { text: "Ada", isolate: true },
      { text: " / " },
      { text: "x", isolate: true }
    ]);
    expect(isolateRuns("plain")).toEqual([{ text: "plain" }]);
    expect(isolateRuns("a⁩b⁨c")).toEqual([{ text: "abc" }]);
    expect(withoutIsolateMarks("Ref ⁨Ada⁩")).toBe("Ref Ada");
  });

  async function template(): Promise<Uint8Array> {
    const pdf = await PDFDocument.create({ updateMetadata: false });
    const page = pdf.addPage([300, 300]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const form = pdf.getForm();
    form.createTextField("Summary").addToPage(page, { x: 10, y: 250, width: 280, height: 20, font });
    const limited = form.createTextField("Lim");
    limited.setMaxLength(7);
    limited.addToPage(page, { x: 10, y: 200, width: 280, height: 20, font });
    return pdf.save({ useObjectStreams: false });
  }

  it("stay in a field's value and out of its appearance, with no font resource to draw them", async () => {
    const result = await fillTemplate(
      await template(),
      { Summary: "Ref ⁨Ada⁩ 12-34", Lim: "⁨Abcdefg⁩" },
      FILL_OPTIONS,
      [],
      ENV
    );
    expect(result.warnings.map((w) => w.code)).not.toContain("template.appearances");
    const pdf = await PDFDocument.load(result.bytes);
    const form = pdf.getForm();
    expect((form.getField("Summary") as PDFTextField).getText()).toBe("Ref ⁨Ada⁩ 12-34");
    // A /MaxLen counts what was typed: the marks give way before the answer is cut.
    expect((form.getField("Lim") as PDFTextField).getText()).toBe("Abcdefg");
    expect(form.acroForm.dict.get(PDFName.of("NeedAppearances"))).toBeUndefined();
  });

  it("draw an area's answers as isolate runs", async () => {
    const area: PdfFillArea = {
      id: "a",
      page: 1,
      rect: { x: 10, y: 10, width: 280, height: 30 },
      value: "Ref ⁨xب⁩ 12-34 USD",
      draw: { kind: "text", fontSize: 10, align: "start", valign: "top", padding: 2, wrap: true, bold: false }
    };
    const result = await fillTemplate(
      await template(),
      {},
      FILL_OPTIONS,
      await fonts(),
      ENV,
      [area],
      undefined,
      undefined,
      PLAN_THEME
    );
    expect(result.areas.at(0)?.status).toBe("filled");
    // The same runs laid out keep the author's number in its order after the answer.
    const out = await drawn(isolateRuns(String(area.value)));
    expect(out).not.toMatch(/34\|-\|12/);
    expect(out).not.toContain("⁨");
  });
});
