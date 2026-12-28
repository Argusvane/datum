/**
 * A PDF layout's nodes as the document's blocks, one function for each kind of node: text, a
 * section, a table, a repeat, a box, a signature, an image. A node that binds a form component
 * goes back to the renderer (`pdf-layout-renderer.ts`), which draws it through its rendition.
 */
import type { Expression } from "../../core/expressions/expression.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormState } from "../../core/state/form-state.js";
import {
  PDF_BOX_COMPONENT_TYPE,
  PDF_DOCUMENT_COMPONENT_TYPE,
  PDF_FIELD_COMPONENT_TYPE,
  PDF_IMAGE_COMPONENT_TYPE,
  PDF_PAGE_BREAK_COMPONENT_TYPE,
  PDF_REPEAT_COMPONENT_TYPE,
  PDF_RULE_COMPONENT_TYPE,
  PDF_SECTION_COMPONENT_TYPE,
  PDF_SIGNATURE_COMPONENT_TYPE,
  PDF_SPACER_COMPONENT_TYPE,
  PDF_TABLE_COMPONENT_TYPE,
  PDF_TEXT_COMPONENT_TYPE,
  pdfTableRowSlotIds,
  readPdfBoxAnchor,
  readPdfTableSpec,
  resolvePdfPageSetup,
  type ResolvedPdfPageSetup
} from "../../core/schema/pdf-layout.js";
import type { RuleEvaluationContext } from "../../core/rules/evaluator/evaluator.js";
import type { RenderComponentModel } from "../core/component-model.js";
import { readLegendMark } from "../../core/schema/legend-mark.js";
import type {
  PdfAnchoredBox,
  PdfBlock,
  PdfBoxBlock,
  PdfImageResource,
  PdfTableCell,
  PdfTableRow,
  PdfTextRun,
  PdfWarning
} from "./pdf-document.js";
import { runsText, pdfBlocksPrint } from "./pdf-document.js";
import type { PdfBindingOptions, PdfRenditionTexts } from "./pdf-renditions.js";
import { pdfStyleWarning, pdfThemeChoiceFor, readPdfComponentStyle, type ResolvedPdfTheme } from "./pdf-theme.js";
import { PdfModelIndex, readCollectionEntries } from "./pdf-values.js";
import { evaluateTemplateExpression } from "./template-text.js";
import { slotChildren } from "../../core/tree/slots.js";
import { isRecord } from "../../core/util/values.js";
import { overPageSetting } from "./pdf-document-settings.js";
import { type RowScope, readConfig, readNumber, readColor, readSpacing } from "./pdf-layout-node.js";

/** What the drawing of a layout node asks of the document being built (`LayoutRenderer`). */
export interface PdfLayoutDrawing {
  readonly state: FormState;
  readonly theme: ResolvedPdfTheme;
  readonly texts: PdfRenditionTexts;
  /** The components by id. */
  readonly modelsById: ReadonlyMap<string, RenderComponentModel>;
  /** The components by id, by value path and, for an entry's field, by its indexed path. */
  readonly modelIndex: PdfModelIndex;
  /** The document's page setup, which a page break's own setup changes field by field. */
  readonly documentPage: ResolvedPdfPageSetup | undefined;
  readonly warnings: PdfWarning[];
  readonly anchored: PdfAnchoredBox[];
  readonly signatureFields: string[];
  readonly sectionHeadingIds: Set<string>;
  nextId: (suffix?: string) => string;
  warn: (code: string, message: string, componentId?: string) => void;
  nodeText: (node: ComponentNode, property: string) => string | undefined;
  templateRuns: (text: string, scope: RowScope | undefined) => PdfTextRun[];
  ruleContext: (scope: RowScope | undefined) => RuleEvaluationContext;
  cutAnswer: (id: string, text: string, limit?: number) => { text: string; bidiStripped: boolean };
  addImage: (resource: PdfImageResource) => string;
  /** A form component drawn through its rendition. */
  renderComponent: (
    model: RenderComponentModel,
    binding: PdfBindingOptions,
    scope: RowScope | undefined,
    headingLevel: number
  ) => PdfBlock[];
}

export function renderSlot(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  slotId: string,
  scope: RowScope | undefined,
  headingLevel: number
): PdfBlock[] {
  return (slotChildren(node, slotId) ?? []).flatMap((child) => renderLayoutNode(layout, child, scope, headingLevel));
}

function bindingOptions(layout: PdfLayoutDrawing, node: ComponentNode): PdfBindingOptions {
  const config = readConfig(node);
  const binding: PdfBindingOptions = {};
  if (typeof config.rendition === "string" && config.rendition.trim() !== "") {
    binding.rendition = config.rendition;
  }
  if (config.hideLabel === true) {
    binding.label = false;
  } else {
    const label = layout.nodeText(node, "label");
    if (label !== undefined && label !== "") {
      binding.label = label;
    }
  }
  if (typeof config.widgetName === "string" && config.widgetName.trim() !== "") {
    binding.widgetName = config.widgetName;
  }
  if (typeof config.attach === "boolean") {
    // A boolean either way is the binding's decision; absent, the instance's `pdf.attach` holds.
    binding.attach = config.attach;
  }
  if (isRecord(config.style)) {
    binding.style = readPdfComponentStyle(config.style, (key, expected) =>
      layout.warnings.push(
        pdfStyleWarning(
          `binding "${node.id}"`,
          key,
          expected,
          typeof config.componentId === "string" ? config.componentId : undefined
        )
      )
    );
  }
  return binding;
}

function renderLayoutNode(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  scope: RowScope | undefined,
  headingLevel: number
): PdfBlock[] {
  const config = readConfig(node);
  switch (node.type) {
    case PDF_FIELD_COMPONENT_TYPE: {
      const componentId = typeof config.componentId === "string" ? config.componentId : "";
      const model = layout.modelIndex.named(componentId);
      if (!model) {
        layout.warn(
          "binding.unresolved",
          componentId === ""
            ? `Layout node "${node.id}" binds no form component.`
            : `Layout node "${node.id}" binds "${componentId}", which the form does not have.`
        );
        return [];
      }
      return layout.renderComponent(model, bindingOptions(layout, node), scope, headingLevel);
    }
    case PDF_TEXT_COMPONENT_TYPE:
      return renderText(layout, node, scope);
    case PDF_SECTION_COMPONENT_TYPE:
      return renderSection(layout, node, scope, headingLevel);
    case PDF_TABLE_COMPONENT_TYPE:
      return renderTable(layout, node, scope, headingLevel);
    case PDF_REPEAT_COMPONENT_TYPE:
      return renderRepeat(layout, node, scope, headingLevel);
    case PDF_BOX_COMPONENT_TYPE:
      return renderBox(layout, node, scope, headingLevel);
    case PDF_RULE_COMPONENT_TYPE:
      return [
        {
          id: layout.nextId("rule"),
          kind: "rule",
          artifact: true,
          thickness: readNumber(config.thickness, 0.75, 0.1),
          ...(readColor(config.color) ? { color: readColor(config.color)! } : {})
        }
      ];
    case PDF_SPACER_COMPONENT_TYPE:
      return [
        { id: layout.nextId("spacer"), kind: "spacer", artifact: true, height: readNumber(config.height, 12, 1) }
      ];
    case PDF_IMAGE_COMPONENT_TYPE:
      return renderImage(layout, node);
    case PDF_SIGNATURE_COMPONENT_TYPE:
      return renderSignature(layout, node, scope);
    case PDF_PAGE_BREAK_COMPONENT_TYPE: {
      // A break's own setup changes what it names; the rest (margins, the header and footer
      // bands, the size or orientation it leaves out) stays the document's.
      const page: ResolvedPdfPageSetup | undefined =
        config.changePage === true && isRecord(config.page)
          ? resolvePdfPageSetup(overPageSetting(config.page, layout.documentPage))
          : undefined;
      return [{ id: layout.nextId("break"), kind: "pageBreak", ...(page ? { page } : {}) }];
    }
    case PDF_DOCUMENT_COMPONENT_TYPE:
      layout.warn("layout.nestedDocument", `Layout node "${node.id}" is a document inside a document; skipped.`);
      return [];
    default: {
      // A form component dropped straight into the layout tree binds itself.
      const model = layout.modelsById.get(node.id);
      if (model) {
        return layout.renderComponent(model, {}, scope, headingLevel);
      }
      layout.warn(
        "layout.unknownType",
        `Layout node "${node.id}" has type "${node.type}", which the PDF layout does not know; skipped.`
      );
      return [];
    }
  }
}

function renderText(layout: PdfLayoutDrawing, node: ComponentNode, scope: RowScope | undefined): PdfBlock[] {
  const config = readConfig(node);
  let runs: PdfTextRun[];
  if (isRecord(config.expression) && typeof config.expression.kind === "string") {
    // An expression's result is an answer's worth of text: cut to limits.answerChars as one is.
    const result = evaluateTemplateExpression(config.expression as unknown as Expression, layout.ruleContext(scope));
    runs = [{ text: layout.cutAnswer(node.id, result).text, isolate: true }];
  } else {
    const text = layout.nodeText(node, "text") ?? "";
    runs = layout.templateRuns(text, scope);
  }
  if (runs.every((run) => run.text === "" && !run.token)) {
    return [];
  }
  const align = config.align === "center" || config.align === "end" ? config.align : undefined;
  const variant = typeof config.variant === "string" ? config.variant : "body";
  const headingMatch = /^h([1-6])$/.exec(variant);
  if (headingMatch) {
    const level = Number(headingMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6;
    return [
      {
        id: layout.nextId("text"),
        kind: "heading",
        level,
        runs,
        // The document title's rule: under a level-1 heading when the theme draws one.
        ...(level === 1 && layout.theme.headings.titleRule ? { rule: true } : {}),
        ...(align ? { style: { align } } : {})
      }
    ];
  }
  const style: NonNullable<PdfBlock["style"]> = {};
  if (align) {
    style.align = align;
  }
  readSpacing(config.style, style);
  if (variant === "muted") {
    // The theme's small type when it has one, else the label size in the muted colour.
    const small = layout.theme.typography.small;
    style.color = small?.color ?? layout.theme.colors.muted;
    style.size = small?.size ?? layout.theme.typography.label.size;
    if (small && small.family !== layout.theme.typography.body.family) {
      style.family = small.family;
    }
  } else if (variant === "label") {
    style.size = layout.theme.typography.label.size;
    runs = runs.map((run) => ({ ...run, bold: true }));
  }
  return [
    {
      id: layout.nextId("text"),
      kind: "paragraph",
      runs,
      role: "P",
      ...(Object.keys(style).length > 0 ? { style } : {})
    }
  ];
}

function renderSection(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  scope: RowScope | undefined,
  headingLevel: number
): PdfBlock[] {
  const config = readConfig(node);
  const label = layout.nodeText(node, "label");
  const hasHeading = label !== undefined && label !== "" && config.hideLabel !== true;
  const headingId = hasHeading ? layout.nextId("section-heading") : undefined;
  const sectionId = layout.nextId("section");
  const content = renderSlot(layout, node, "content", scope, headingLevel + (hasHeading ? 1 : 0));
  // Skipped whole, heading included, when nothing in it prints (every field hidden by a rule, say).
  if (config.skipWhenEmpty === true && !pdfBlocksPrint(content)) {
    return [];
  }
  const blocks: PdfBlock[] = [];
  if (hasHeading && headingId !== undefined) {
    layout.sectionHeadingIds.add(headingId);
    // A section that is a wizard's step (`step: { index, total }`) takes the theme's step line above its heading.
    const step = isRecord(config.step) ? config.step : undefined;
    const tag =
      step && layout.texts.stepOf !== "" && typeof step.index === "number" && typeof step.total === "number"
        ? layout.texts.stepOf
            .replace(/\{\{\s*n\s*\}\}/g, String(step.index))
            .replace(/\{\{\s*total\s*\}\}/g, String(step.total))
        : undefined;
    blocks.push({
      id: headingId,
      kind: "heading",
      level: Math.min(6, Math.max(1, headingLevel)) as 1 | 2 | 3 | 4 | 5 | 6,
      // A fieldset's required legend mark follows its words in the theme's required word, as on screen.
      runs: [
        { text: label },
        ...(readLegendMark(config) === "required" && layout.texts.required !== ""
          ? [{ text: ` ${layout.texts.required}`, bold: false }]
          : [])
      ],
      keepWithNext: true,
      ...(tag !== undefined ? { tag } : {})
    });
  }
  blocks.push({
    id: sectionId,
    kind: "group",
    role: "Sect",
    blocks: content,
    keepTogether: config.keepTogether === true
  });
  return blocks;
}

function tableRow(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  row: number,
  scope: RowScope | undefined,
  headingLevel: number,
  header: boolean
): PdfTableRow {
  const cells: PdfTableCell[] = pdfTableRowSlotIds(node.configuration, row).map((slotId) => ({
    id: layout.nextId("cell"),
    blocks: renderSlot(layout, node, slotId, scope, headingLevel),
    ...(header ? { header: true } : {})
  }));
  return { id: layout.nextId("row"), cells, keepTogether: true };
}

function renderTable(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  scope: RowScope | undefined,
  headingLevel: number
): PdfBlock[] {
  const spec = readPdfTableSpec(node.configuration);
  const columns = Array.from({ length: spec.columns }, (_, index) => ({
    width: spec.widths
      ? { fraction: spec.widths[index]! / spec.widths.reduce((a, b) => a + b, 0) }
      : { fraction: 1 / spec.columns }
  }));
  const header = spec.header ? tableRow(layout, node, 1, scope, headingLevel, true) : undefined;
  const firstBodyRow = spec.header ? 2 : 1;
  let rows: PdfTableRow[];
  if (spec.collectionPath) {
    const data = readCollectionEntries(layout.state.values, spec.collectionPath);
    rows = data.map((entry, index) =>
      tableRow(
        layout,
        node,
        firstBodyRow,
        rowScope(spec.collectionPath!, entry.row, index, entry.index, data.length, scope),
        headingLevel,
        false
      )
    );
  } else {
    rows = [];
    for (let row = firstBodyRow; row <= spec.rows; row += 1) {
      rows.push(tableRow(layout, node, row, scope, headingLevel, false));
    }
  }
  // Skipped when no body cell prints — a collection with no entries, or a grid whose fields
  // are all hidden — whatever captions the header row carries.
  if (
    readConfig(node).skipWhenEmpty === true &&
    !rows.some((row) => row.cells.some((cell) => pdfBlocksPrint(cell.blocks)))
  ) {
    return [];
  }
  // A table's own spacing, as a `pdf-text` or `pdf-box` carries it: `style.spacingBefore/After`.
  const config = readConfig(node);
  const style: NonNullable<PdfBlock["style"]> = {};
  readSpacing(config.style, style);
  return [
    {
      id: layout.nextId("table"),
      kind: "table",
      role: spec.borders === "none" && !spec.header ? "Div" : "Table",
      columns,
      ...(header ? { header } : {}),
      rows,
      repeatHeader: !!header,
      borders: spec.borders,
      ...(Object.keys(style).length > 0 ? { style } : {})
    }
  ];
}

function rowScope(
  collectionPath: string,
  rowValues: Record<string, unknown>,
  rowIndex: number,
  entryIndex: number,
  rowCount: number,
  outer: RowScope | undefined
): RowScope {
  return {
    collectionPath,
    rowIndex,
    entryIndex,
    rowCount,
    rowValues,
    ancestorValues: outer ? { ...outer.ancestorValues, [outer.collectionPath]: outer.rowValues } : {}
  };
}

function renderRepeat(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  scope: RowScope | undefined,
  headingLevel: number
): PdfBlock[] {
  const config = readConfig(node);
  const collectionPath = typeof config.collectionPath === "string" ? config.collectionPath.trim() : "";
  if (collectionPath === "") {
    layout.warn("repeat.unbound", `Repeat "${node.id}" names no collection.`);
    return [];
  }
  let rows = readCollectionEntries(layout.state.values, collectionPath);
  const maxRows = typeof config.maxRows === "number" && config.maxRows >= 1 ? Math.floor(config.maxRows) : undefined;
  if (maxRows !== undefined && rows.length > maxRows) {
    rows = rows.slice(0, maxRows);
  }
  if (rows.length === 0) {
    const emptyText = layout.nodeText(node, "emptyText");
    return emptyText
      ? [{ id: layout.nextId("repeat-empty"), kind: "paragraph", role: "P", runs: [{ text: emptyText }] }]
      : [];
  }
  return rows.map((entry, index) => ({
    id: layout.nextId("repeat-row"),
    kind: "group",
    role: "Div",
    blocks: renderSlot(
      layout,
      node,
      "row",
      rowScope(collectionPath, entry.row, index, entry.index, rows.length, scope),
      headingLevel
    ),
    keepTogether: config.keepRowTogether === true
  }));
}

function renderBox(
  layout: PdfLayoutDrawing,
  node: ComponentNode,
  scope: RowScope | undefined,
  headingLevel: number
): PdfBlock[] {
  const config = readConfig(node);
  const boxId = layout.nextId("box");
  const content = renderSlot(layout, node, "content", scope, headingLevel);
  // Skipped, border and fill included, when nothing in it prints; an empty anchored box is not pinned either.
  if (config.skipWhenEmpty === true && !pdfBlocksPrint(content)) {
    return [];
  }
  // The theme's box says what the node leaves unsaid: padding, border, corners, fill.
  const defaults = layout.theme.box;
  const box: PdfBoxBlock = {
    id: boxId,
    kind: "box",
    role: "Div",
    blocks: content,
    padding: readNumber(config.padding, defaults.padding)
  };
  if (config.border !== false) {
    box.border = {
      width: readNumber(config.borderWidth, defaults.borderWidth, 0.1),
      color: readColor(config.borderColor) ?? layout.theme.colors.border
    };
  }
  const radius = readNumber(config.radius, defaults.radius);
  if (radius > 0) {
    box.radius = radius;
  }
  const fill = readColor(config.fill) ?? defaults.fill;
  if (fill) {
    box.fill = fill;
  }
  const anchor = readPdfBoxAnchor(node.configuration);
  if (anchor) {
    layout.anchored.push({ id: layout.nextId("anchored"), anchor, box });
    return [];
  }
  return [box];
}

/**
 * A signature block the layout places on its own: a named signature field the
 * server (or a person) signs into, or a ruled line for a pen. Its caption takes the same
 * `{{path}}` templates `pdf-text` does.
 */
function renderSignature(layout: PdfLayoutDrawing, node: ComponentNode, scope: RowScope | undefined): PdfBlock[] {
  const config = readConfig(node);
  const caption = layout.nodeText(node, "label");
  const runs = caption ? layout.templateRuns(caption, scope) : undefined;
  // Each answer keeps its isolate in the caption string (FSI…PDI, read back by the kernel):
  // a right-to-left answer cannot reorder the author's text around it.
  const label = runs ? runs.map((run) => (run.isolate ? `\u2068${run.text}\u2069` : run.text)).join("") : undefined;
  const tooltip = runs ? runsText(runs) : undefined;
  if (config.mode === "line") {
    return [
      {
        id: layout.nextId("signature-line"),
        kind: "labelValue",
        label: label ?? "",
        value: [],
        arrangement: "ruled",
        lines: 1
      }
    ];
  }
  const fieldName =
    typeof config.fieldName === "string" && config.fieldName.trim() !== "" ? config.fieldName.trim() : node.id;
  if (layout.signatureFields.includes(fieldName)) {
    layout.warn(
      "layout.duplicateWidgetName",
      `Signature block "${node.id}" names the field "${fieldName}", which another block already uses; only the first is a field.`
    );
  }
  layout.signatureFields.push(fieldName);
  const themed = pdfThemeChoiceFor(layout.theme, PDF_SIGNATURE_COMPONENT_TYPE).style;
  const height = readNumber(config.height, themed?.widgetHeight ?? 40, 8);
  const width = typeof config.width === "number" && config.width > 0 ? config.width : undefined;
  return [
    {
      id: layout.nextId("signature"),
      kind: "widget",
      field: { name: fieldName, kind: "signature", ...(tooltip ? { tooltip } : {}) },
      ...(label ? { label, labelPosition: "above" } : {}),
      height,
      ...(width !== undefined ? { width } : {})
    }
  ];
}

function renderImage(layout: PdfLayoutDrawing, node: ComponentNode): PdfBlock[] {
  const config = readConfig(node);
  const src = typeof config.src === "string" ? config.src.trim() : "";
  if (src === "") {
    return [];
  }
  const dataMatch = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/.exec(src);
  if (!dataMatch && !/^(https?:)?\/\//i.test(src) && !src.startsWith("/") && !src.startsWith("./")) {
    layout.warn("image.unsafeUrl", `Image "${node.id}" has a URL the PDF will not fetch.`);
    return [];
  }
  const resourceId = layout.addImage(
    dataMatch
      ? { type: dataMatch[1] as "image/png" | "image/jpeg", data: dataMatch[2]!.replace(/\s+/g, "") }
      : { url: src }
  );
  const alt = layout.nodeText(node, "alt") ?? "";
  return [
    {
      id: layout.nextId("image"),
      kind: "image",
      role: "Figure",
      resourceId,
      alt,
      ...(typeof config.width === "number" && config.width > 0 ? { width: config.width } : {}),
      ...(typeof config.height === "number" && config.height > 0 ? { height: config.height } : {})
    }
  ];
}
