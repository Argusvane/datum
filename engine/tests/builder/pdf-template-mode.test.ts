import { describe, expect, it } from "vitest";

import {
  clampAreaRect,
  normalizeFieldName,
  suggestFieldMappings,
  templateFieldBoxesHtml
} from "../../form-engine/builder/pdf-designer/template-mode.js";
import type { PdfTemplateFieldInfo, PdfTemplateInfo } from "../../form-engine/render/pdf/pdf-abi.js";
import type { PdfBindableComponent } from "../../form-engine/render/pdf/pdf-components.js";
import { escapeHtml } from "../../form-engine/render/core/escape-html.js";

const FIELDS: PdfTemplateFieldInfo[] = [
  {
    name: "topmostSubform[0].Page1[0].Full_Name[0]",
    kind: "text",
    page: 1,
    rect: { x: 50, y: 700, width: 200, height: 20 },
    readOnly: false,
    required: false
  },
  {
    name: "Country",
    kind: "dropdown",
    page: 1,
    rect: { x: 50, y: 660, width: 120, height: 20 },
    options: ["Canada", "France"],
    readOnly: false,
    required: false
  },
  {
    name: "Subscribe",
    kind: "checkbox",
    page: 1,
    rect: { x: 50, y: 620, width: 14, height: 14 },
    exportValues: ["Yes"],
    readOnly: false,
    required: false
  },
  {
    name: "Contact Method",
    kind: "radio",
    page: 2,
    rect: { x: 50, y: 600, width: 14, height: 14 },
    exportValues: ["email", "phone"],
    readOnly: false,
    required: false
  },
  { name: "Print", kind: "button", page: 1, readOnly: false, required: false },
  {
    name: "Office.Received",
    kind: "text",
    page: 2,
    rect: { x: 50, y: 40, width: 100, height: 18 },
    readOnly: true,
    required: false
  }
];

const INSPECTION: PdfTemplateInfo = {
  pageCount: 2,
  pages: [
    { index: 1, width: 612, height: 792 },
    { index: 2, width: 612, height: 792 }
  ],
  fields: FIELDS,
  hasXfa: false,
  encrypted: false
};

const COMPONENTS: PdfBindableComponent[] = [
  { id: "who", label: "Who", type: "panel", container: true },
  { id: "fullName", label: "Full name", type: "text", container: false },
  { id: "country", label: "Country of residence", type: "select", container: false },
  { id: "subscribe", label: "Subscribe to the newsletter", type: "checkbox", container: false },
  { id: "contactMethod", label: "Contact method", type: "radio", container: false },
  { id: "received", label: "Received", type: "date", container: false }
];

describe("template mode", () => {
  it("normalises field names down to their last segment, without indices, case or punctuation", () => {
    expect(normalizeFieldName("topmostSubform[0].Page1[0].Full_Name[0]")).toBe("fullname");
    expect(normalizeFieldName("Contact Method")).toBe("contactmethod");
    expect(normalizeFieldName("Office.Received")).toBe("received");
  });

  it("suggests mappings by id, then by label, with a checkbox's export value; never for buttons or containers", () => {
    const suggested = suggestFieldMappings(FIELDS, COMPONENTS);
    expect(suggested).toEqual([
      { pdfField: "topmostSubform[0].Page1[0].Full_Name[0]", source: { kind: "component", componentId: "fullName" } },
      { pdfField: "Country", source: { kind: "component", componentId: "country" } },
      { pdfField: "Subscribe", source: { kind: "component", componentId: "subscribe" }, checkedValue: "Yes" },
      // A radio group takes the answer as its option: no checked value, which would clear it on any other answer.
      { pdfField: "Contact Method", source: { kind: "component", componentId: "contactMethod" } },
      { pdfField: "Office.Received", source: { kind: "component", componentId: "received" } }
    ]);
  });

  it("draws one flipped box per placed field of the page", () => {
    const html = templateFieldBoxesHtml(INSPECTION, 1, { escape: escapeHtml, mapped: new Set(["Country"]) });
    // y from the top: 792 − 700 − 20 = 72.
    expect(html).toContain(
      'data-field="topmostSubform[0].Page1[0].Full_Name[0]" x="50.00" y="72.00" width="200.00" height="20.00"'
    );
    expect(html).toContain(
      'class="datum-pdf-schematic__field datum-pdf-schematic__field--mapped" data-field="Country"'
    );
    expect(html).not.toContain('data-field="Print"');
    expect(html).toContain("<title>Country (dropdown)</title>");
    const second = templateFieldBoxesHtml(INSPECTION, 2, { escape: escapeHtml });
    expect(second).toContain('data-field="Contact Method"');
    expect(second).toContain('data-field="Office.Received"');
    expect(second).not.toContain('data-field="Country"');
    expect(templateFieldBoxesHtml(INSPECTION, 3, { escape: escapeHtml })).toBe("");
  });

  it("clamps a rectangle onto the page, no smaller than the floor, rounded to a hundredth", () => {
    const page = { width: 612, height: 792 };
    expect(clampAreaRect({ x: 10.004, y: 20.006, width: 100, height: 14 }, page)).toEqual({
      x: 10,
      y: 20.01,
      width: 100,
      height: 14
    });
    expect(clampAreaRect({ x: 600, y: 700, width: 100, height: 200 }, page)).toEqual({
      x: 512,
      y: 592,
      width: 100,
      height: 200
    });
    expect(clampAreaRect({ x: -10, y: -10, width: 1, height: 1 }, page)).toEqual({ x: 0, y: 0, width: 4, height: 4 });
    expect(clampAreaRect({ x: 0, y: 0, width: 1, height: 1 }, page, 0)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(clampAreaRect({ x: 0, y: 0, width: 9999, height: 9999 }, page)).toEqual({
      x: 0,
      y: 0,
      width: 612,
      height: 792
    });
  });
});
