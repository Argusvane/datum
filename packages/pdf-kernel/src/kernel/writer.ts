/**
 * Drawables to pdf-lib calls: pages, text, rules, boxes, images and AcroForm widgets, then
 * the document's metadata — with the structure tree beside them when the document is tagged.
 * Every pdf-lib call the kernel makes for a generated document is in this file, so swapping
 * the library touches one place. Templates fill their fields in `template.ts` and draw their
 * areas through {@link drawDrawables} here.
 */
import {
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFImage,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFString,
  PDFTextField,
  clip,
  defaultTextFieldAppearanceProvider,
  concatTransformationMatrix,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  type AppearanceProviderFor,
  type PDFFont,
  type PDFForm,
  type PDFPage,
  type PDFRef
} from "@cantoo/pdf-lib";
import {
  pdfErrorText,
  type PdfDocument,
  type PdfFormFieldSpec,
  type PdfKernelEnv,
  type PdfWarning
} from "@argusvane/datum-engine/render";
import type { FontSet, LoadedFont } from "./fonts.js";
import type { Drawable, LaidOutPage, Rect } from "./layout.js";
import type { LayoutSettings } from "./settings.js";
import { Tagging } from "./tagging.js";
import { parseColor } from "./util/color.js";
import { sha256Hex } from "./util/sha256.js";

export interface WriteContext {
  document: PDFDocument;
  /** The model being written; its accessibility choice decides whether a structure tree is built. */
  model: PdfDocument;
  fonts: FontSet;
  images: Map<string, PDFImage>;
  colors: PdfDocument["colors"];
  warnings: PdfWarning[];
  /** The font widget appearances are generated with. */
  widgetFont: LoadedFont;
  /** The theme's geometry: widget borders, fills and font size. */
  settings: LayoutSettings;
}

/**
 * What drawing content (no widgets) needs: the embedded images and the fallback colours, and —
 * on a template page shown cropped or turned — the displayed page's height and the matrix from
 * it to the page's own space (see `page-space.ts`), so what is drawn top-down on the displayed
 * page lands there.
 */
export type DrawContext = Pick<WriteContext, "images" | "colors"> & {
  space?: { height: number; matrix: [number, number, number, number, number, number] } | undefined;
};

type FieldHandle = PDFTextField | PDFCheckBox | PDFRadioGroup | PDFDropdown | PDFOptionList | "signature";

interface WidgetPlacement {
  dict: PDFDict;
  ref: PDFRef;
}

/**
 * The most characters of a multi-line text field pdf-lib lays out for its appearance: its layout
 * of more grows faster than the square of the length (about 10 s at 2,000 characters).
 */
export const MULTILINE_APPEARANCE_CHARS = 1000;

/**
 * Runs `work` with every long multi-line field among `names` holding a cut value, then puts the whole value
 * back in `/V` and asks the viewer to redraw (`NeedAppearances`); a `field.overflow` warning says so. When the
 * form is flattened there is no field left to hold the value nor a viewer to redraw it: the page draws the cut
 * text alone (pdf-lib's layout of more is too slow to offer), and the warning says what is not in the output.
 */
export async function withClampedMultiline(
  pdf: PDFDocument,
  form: PDFForm,
  names: readonly string[],
  warnings: PdfWarning[],
  flatten: boolean,
  work: () => void | Promise<void>
): Promise<void> {
  const restore: Array<() => void> = [];
  for (const name of names) {
    const field = form.getFieldMaybe(name);
    if (!(field instanceof PDFTextField) || !field.isMultiline()) {
      continue;
    }
    const full = field.getText() ?? "";
    if (full.length <= MULTILINE_APPEARANCE_CHARS) {
      continue;
    }
    const cut = full.slice(0, MULTILINE_APPEARANCE_CHARS);
    field.setText(/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut);
    if (!flatten) {
      restore.push(() => field.acroField.setValue(PDFHexString.fromText(full)));
    }
    warnings.push({
      code: "field.overflow",
      message: flatten
        ? `Field "${name}" holds ${full.length} characters; the flattened page draws only the first ${MULTILINE_APPEARANCE_CHARS}, the rest is not in the output.`
        : `Field "${name}" holds ${full.length} characters; its appearance shows the first ${MULTILINE_APPEARANCE_CHARS} and the viewer redraws the rest (the value is kept whole).`
    });
  }
  try {
    await work();
  } finally {
    for (const put of restore) {
      try {
        put();
      } catch {
        // The field was flattened away: its value went with it.
      }
    }
    if (restore.length > 0) {
      form.acroForm.dict.set(PDFName.of("NeedAppearances"), pdf.context.obj(true));
    }
  }
}

/**
 * `field.addToPage`, which draws the new widget's appearance at once: a multi-line field's from a
 * cut copy of a long value (see {@link MULTILINE_APPEARANCE_CHARS}), the whole value put back after.
 */
export function addTextWidget(
  field: PDFTextField,
  page: PDFPage,
  options: Parameters<PDFTextField["addToPage"]>[1]
): void {
  const full = field.isMultiline() ? field.getText() : undefined;
  if (full === undefined || full.length <= MULTILINE_APPEARANCE_CHARS) {
    field.addToPage(page, options);
    return;
  }
  const cut = full.slice(0, MULTILINE_APPEARANCE_CHARS);
  field.setText(/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut);
  try {
    field.addToPage(page, options);
  } finally {
    field.acroField.setValue(PDFHexString.fromText(full));
  }
}

/**
 * Past this many characters, a generated layout's multi-line widget is not laid out by pdf-lib
 * (whose multi-line layout grows faster than the square of the length): the kernel wraps the value
 * itself, in linear time and only as far as the widget shows, and pdf-lib draws those lines.
 */
const LINEAR_APPEARANCE_CHARS = 500;

/**
 * A multi-line value broken into lines `width` wide at `size`, word by word (each word measured
 * once), stopping after `maxLines`: what the widget shows of it, in time linear in what it shows.
 */
function prewrap(text: string, font: PDFFont, size: number, width: number, maxLines: number): string {
  const out: string[] = [];
  const space = font.widthOfTextAtSize(" ", size);
  // As pdf-lib reads a value: tabs and the separators as spaces, its own line breaks.
  const paragraphs = text
    .replace(/\t|\u0085|\u2028|\u2029/g, "    ")
    .replace(/[\b\v]/g, "")
    // eslint-disable-next-line no-control-regex -- the line breaks pdf-lib splits on
    .split(/[\n\f\r\u000B]/);
  for (const paragraph of paragraphs) {
    let line: string | undefined;
    let lineWidth = 0;
    for (const word of paragraph.split(" ")) {
      const wordWidth = font.widthOfTextAtSize(word, size);
      if (line === undefined) {
        line = word;
        lineWidth = wordWidth;
      } else if (lineWidth + space + wordWidth < width) {
        line += ` ${word}`;
        lineWidth += space + wordWidth;
      } else {
        out.push(line);
        if (out.length >= maxLines) {
          return out.join("\n");
        }
        line = word;
        lineWidth = wordWidth;
      }
    }
    out.push(line ?? "");
    if (out.length >= maxLines) {
      break;
    }
  }
  return out.join("\n");
}

/** pdf-lib's text field appearance, drawn from the lines {@link prewrap} breaks the value into. */
function prewrappedAppearance(size: number): AppearanceProviderFor<PDFTextField> {
  return (field, widget, font) => {
    const full = field.getText() ?? "";
    const rect = widget.getRectangle();
    const inset = 2 * ((widget.getBorderStyle()?.getWidth() ?? 0) + 1);
    const lineHeight = font.heightAtSize(size) * 1.2;
    const maxLines = Math.max(1, Math.ceil((rect.height - inset) / lineHeight) + 1);
    // A little narrower than the widget: pdf-lib measures each whole line, which kerning may widen.
    const wrapped = prewrap(full, font, size, Math.max(1, (rect.width - inset) * 0.97), maxLines);
    field.acroField.setValue(PDFHexString.fromText(wrapped));
    try {
      return defaultTextFieldAppearanceProvider(field, widget, font);
    } finally {
      field.acroField.setValue(PDFHexString.fromText(full));
    }
  };
}

/** Whether a field's appearance is drawn from {@link prewrap}'s lines rather than laid out by pdf-lib. */
function longMultiline(field: PDFTextField): boolean {
  return field.isMultiline() && (field.getText()?.length ?? 0) > LINEAR_APPEARANCE_CHARS;
}

/** `field.addToPage` with a long multi-line value held back: addToPage draws an appearance at once. */
function addGeneratedTextWidget(
  field: PDFTextField,
  page: PDFPage,
  options: Parameters<PDFTextField["addToPage"]>[1]
): void {
  if (!longMultiline(field)) {
    field.addToPage(page, options);
    return;
  }
  const full = field.getText() ?? "";
  field.acroField.setValue(PDFHexString.fromText(""));
  try {
    field.addToPage(page, options);
  } finally {
    field.acroField.setValue(PDFHexString.fromText(full));
  }
}

/** A top-down layout rectangle in PDF space: the page's own coordinates, y from the bottom. */
export function pdfRect(
  page: PDFPage,
  rect: Rect,
  height = page.getHeight()
): { x: number; y: number; width: number; height: number } {
  return { x: rect.x, y: height - rect.y - rect.height, width: rect.width, height: rect.height };
}

export async function writePages(pages: readonly LaidOutPage[], ctx: WriteContext): Promise<void> {
  const form = ctx.document.getForm();
  const fields = new Map<string, FieldHandle>();
  const tagging = ctx.model.accessibility.tagged ? new Tagging(ctx.document, ctx.model) : undefined;
  pages.forEach((laid, index) => {
    const page = ctx.document.addPage([laid.width, laid.height]);
    // Tab order follows the page's structure (reading order), which is how the widgets were laid out.
    page.node.set(PDFName.of("Tabs"), PDFName.of("S"));
    tagging?.beginPage(page, index);
    for (const drawable of laid.drawables) {
      if (drawable.kind === "widget") {
        tagging?.closeContent(page);
        const placed = drawWidget(drawable, page, form, fields, ctx);
        if (placed && tagging && !drawable.artifact) {
          tagging.attachWidget(page, drawable.blockId, placed.dict, placed.ref);
        }
        continue;
      }
      const decoration = drawable.kind === "rect" || drawable.kind === "line";
      tagging?.markFor(page, drawable.blockId, decoration || drawable.artifact === true);
      drawOne(drawable, page, ctx);
    }
    tagging?.closeContent(page);
  });
  // A long multi-line answer's appearance is drawn from the kernel's own line breaks: pdf-lib's
  // multi-line layout is super-quadratic. `/V` keeps the whole answer.
  const size = ctx.settings.controls.fontSize ?? ctx.model.typography.body.size;
  for (const field of fields.values()) {
    if (field instanceof PDFTextField && longMultiline(field)) {
      if (ctx.settings.controls.fontSize === undefined) {
        field.setFontSize(size);
      }
      field.updateAppearances(ctx.widgetFont.font, prewrappedAppearance(size));
    }
  }
  form.updateFieldAppearances(ctx.widgetFont.font);
  tagging?.finish();
}

/**
 * Content drawables onto a page — one the kernel made or one it loaded. With `clip`, nothing
 * lands outside that rectangle: a value longer than its area stops at the area's edge instead
 * of running over what the page already prints. Widgets are not content; `writePages` places them.
 */
export function drawDrawables(page: PDFPage, drawables: readonly Drawable[], ctx: DrawContext, clipTo?: Rect): void {
  const space = ctx.space;
  if (space) {
    // Drawn on the displayed page: the matrix takes it to where the page keeps it.
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...space.matrix));
  }
  if (clipTo) {
    const rect = pdfRect(page, clipTo, space?.height);
    page.pushOperators(pushGraphicsState(), rectangle(rect.x, rect.y, rect.width, rect.height), clip(), endPath());
  }
  for (const drawable of drawables) {
    if (drawable.kind !== "widget") {
      drawOne(drawable, page, ctx);
    }
  }
  if (clipTo) {
    page.pushOperators(popGraphicsState());
  }
  if (space) {
    page.pushOperators(popGraphicsState());
  }
}

function drawOne(drawable: Exclude<Drawable, { kind: "widget" }>, page: PDFPage, ctx: DrawContext): void {
  const height = ctx.space?.height ?? page.getHeight();
  switch (drawable.kind) {
    case "text": {
      const { piece } = drawable;
      page.drawText(piece.text, {
        x: drawable.x,
        y: height - drawable.baselineY,
        size: piece.size,
        font: piece.font.font,
        color: parseColor(piece.color, ctx.colors.text)
      });
      return;
    }
    case "line":
      page.drawLine({
        start: { x: drawable.x1, y: height - drawable.y1 },
        end: { x: drawable.x2, y: height - drawable.y2 },
        thickness: drawable.thickness,
        color: parseColor(drawable.color, ctx.colors.border)
      });
      return;
    case "rect": {
      const rect = pdfRect(page, drawable.rect, height);
      page.drawRectangle({
        ...rect,
        ...(drawable.fill ? { color: parseColor(drawable.fill, ctx.colors.surface) } : {}),
        ...(drawable.stroke
          ? { borderWidth: drawable.stroke.width, borderColor: parseColor(drawable.stroke.color, ctx.colors.border) }
          : { borderWidth: 0 }),
        // Rounded corners (a theme's control radius); with none the operators are the plain rectangle's.
        ...(drawable.radius ? { rx: drawable.radius, ry: drawable.radius } : {})
      });
      return;
    }
    case "image": {
      const image = ctx.images.get(drawable.resourceId);
      if (!image) {
        return;
      }
      page.drawImage(image, pdfRect(page, drawable.rect, height));
      return;
    }
    case "checkmark": {
      const rect = pdfRect(page, drawable.rect, height);
      const color = parseColor(drawable.color, ctx.colors.text);
      const borderWidth = drawable.borderWidth ?? 0.75;
      if (drawable.shape === "circle") {
        // A radio: a circle, and a dot in the mark colour when chosen.
        const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        if (drawable.border !== false) {
          page.drawCircle({ ...centre, size: rect.width / 2, borderWidth, borderColor: color });
        }
        if (drawable.checked) {
          const dot = drawable.dotSize ?? rect.width * 0.45;
          page.drawCircle({
            ...centre,
            size: dot / 2,
            color: parseColor(drawable.markColor ?? drawable.color, ctx.colors.text)
          });
        }
        return;
      }
      if (drawable.border !== false) {
        page.drawRectangle({
          ...rect,
          borderWidth,
          borderColor: color,
          ...(drawable.radius ? { rx: drawable.radius, ry: drawable.radius } : {})
        });
      }
      if (drawable.checked) {
        const thickness = drawable.markStroke ?? 1.2;
        const { x, y, width, height } = rect;
        page.drawLine({
          start: { x: x + width * 0.2, y: y + height * 0.5 },
          end: { x: x + width * 0.42, y: y + height * 0.22 },
          thickness,
          color
        });
        page.drawLine({
          start: { x: x + width * 0.42, y: y + height * 0.22 },
          end: { x: x + width * 0.82, y: y + height * 0.8 },
          thickness,
          color
        });
      }
      return;
    }
  }
}

/** A text-carrying widget's look: the theme's control border and fill (pdf-lib fills white when none is given, so the fallback changes nothing). */
function fieldOptions(rect: { x: number; y: number; width: number; height: number }, ctx: WriteContext) {
  const controls = ctx.settings.controls;
  return {
    ...rect,
    font: ctx.widgetFont.font,
    borderWidth: controls.borderWidth,
    borderColor: parseColor(ctx.colors.controlBorder ?? ctx.colors.border, "#999999"),
    backgroundColor: parseColor(ctx.colors.controlFill ?? "#ffffff", "#ffffff"),
    textColor: parseColor(ctx.colors.text, "#111111")
  };
}

/** A check box or radio widget's look: the theme's choice border, in the control border colour. */
function choiceOptions(rect: { x: number; y: number; width: number; height: number }, ctx: WriteContext) {
  return {
    ...rect,
    borderWidth: ctx.settings.choice.borderWidth,
    borderColor: parseColor(ctx.colors.controlBorder ?? ctx.colors.border, "#999999")
  };
}

/**
 * The appearance's font size: the theme's, unless a single-line value would not
 * fit the widget at that size — then the viewer's automatic size, which shrinks to fit. A
 * theme that names none leaves the automatic size, as every document did before.
 */
function sizeAppearance(
  field: PDFTextField | PDFDropdown | PDFOptionList,
  spec: PdfFormFieldSpec,
  rect: { width: number },
  ctx: WriteContext
): void {
  const size = ctx.settings.controls.fontSize;
  if (size === undefined) {
    return;
  }
  if (spec.kind === "text" && typeof spec.value === "string" && spec.value.length > 0) {
    const available = rect.width - 2 * (ctx.settings.controls.borderWidth + 1);
    if (ctx.widgetFont.font.widthOfTextAtSize(ctx.fonts.encodable(spec.value, ctx.widgetFont), size) > available) {
      return;
    }
  }
  field.setFontSize(size);
}

/** The tooltip a reader announces for a field (`/TU`); pdf-lib has no setter for it. */
export function setFieldTooltip(field: { acroField: { dict: PDFDict } }, tooltip: string | undefined): void {
  if (tooltip) {
    field.acroField.dict.set(PDFName.of("TU"), PDFHexString.fromText(tooltip));
  }
}

function setTooltip(field: { acroField: { dict: PDFDict } }, spec: PdfFormFieldSpec): void {
  setFieldTooltip(field, spec.tooltip);
}

/** The widget a field most recently gained, for the structure tree. */
function lastWidget(
  field: { acroField: { getWidgets(): Array<{ dict: PDFDict }> } },
  ctx: WriteContext
): WidgetPlacement | undefined {
  const widgets = field.acroField.getWidgets();
  const widget = widgets[widgets.length - 1];
  const ref = widget ? ctx.document.context.getObjectRef(widget.dict) : undefined;
  return widget && ref ? { dict: widget.dict, ref } : undefined;
}

/**
 * A checkbox's on-state name from its export value, as a PDF name: the value's UTF-8 bytes, each
 * escaped where the syntax needs it. `undefined` (the default `/Yes`) for no value, or for one that
 * would name the off state.
 */
function onStateName(exportValue: string | undefined): PDFName | undefined {
  if (exportValue === undefined || exportValue === "" || exportValue === "Off") {
    return undefined;
  }
  const bytes = new TextEncoder().encode(exportValue);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  // `PDFName.of` reads `#xx` as an escape: a literal `#` goes in escaped, and comes out as itself.
  return PDFName.of(binary.replace(/#/g, "#23"));
}

function drawWidget(
  drawable: Extract<Drawable, { kind: "widget" }>,
  page: PDFPage,
  form: PDFForm,
  fields: Map<string, FieldHandle>,
  ctx: WriteContext
): WidgetPlacement | undefined {
  const spec = drawable.field;
  const rect = pdfRect(page, drawable.rect);
  const existing = fields.get(spec.name);
  try {
    switch (spec.kind) {
      case "text":
      case "multiline": {
        let field: PDFTextField;
        if (existing instanceof PDFTextField) {
          field = existing;
        } else {
          field = form.createTextField(spec.name);
          fields.set(spec.name, field);
          if (spec.kind === "multiline") {
            field.enableMultiline();
          }
          const text =
            typeof spec.value === "string" && spec.value.length > 0
              ? ctx.fonts.encodable(spec.value, ctx.widgetFont)
              : undefined;
          if (spec.maxLength !== undefined) {
            // The limit counts UTF-16 units here: a value longer than it widens it, so the value is
            // written whole rather than the field refused.
            field.setMaxLength(Math.max(spec.maxLength, text?.length ?? 0));
          }
          if (spec.required) {
            field.enableRequired();
          }
          if (spec.readOnly) {
            field.enableReadOnly();
          }
          if (text !== undefined) {
            field.setText(text);
          }
          setTooltip(field, spec);
        }
        addGeneratedTextWidget(field, page, fieldOptions(rect, ctx));
        sizeAppearance(field, spec, rect, ctx);
        return lastWidget(field, ctx);
      }
      case "checkbox": {
        let field: PDFCheckBox;
        if (existing instanceof PDFCheckBox) {
          field = existing;
        } else {
          field = form.createCheckBox(spec.name);
          fields.set(spec.name, field);
          if (spec.required) {
            field.enableRequired();
          }
          if (spec.readOnly) {
            field.enableReadOnly();
          }
          setTooltip(field, spec);
        }
        const checked = existing instanceof PDFCheckBox ? field.isChecked() : spec.value === true;
        field.addToPage(page, choiceOptions(rect, ctx));
        const placed = lastWidget(field, ctx);
        // The export value names one of the field's options, or nothing: a value no option lists
        // (a stored answer, of any length) is never an on-state name.
        const listed =
          spec.exportValue !== undefined && (spec.options ?? []).some((option) => option.value === spec.exportValue);
        if (spec.exportValue !== undefined && !listed) {
          ctx.warnings.push({
            code: "field.unlisted",
            message: `Checkbox "${spec.name}" was given an export value no option lists; it exports the default.`
          });
        }
        const onState = onStateName(listed ? spec.exportValue : undefined);
        if (placed && onState !== undefined) {
          // The widget's on state carries the export value in place of the default `/Yes`.
          const widgets = field.acroField.getWidgets();
          const widget = widgets[widgets.length - 1]!;
          (
            field as unknown as { updateWidgetAppearance(widget: unknown, onValue: PDFName): void }
          ).updateWidgetAppearance(widget, onState);
        }
        if (checked) {
          field.check();
        }
        return placed;
      }
      case "radio": {
        let field: PDFRadioGroup;
        if (existing instanceof PDFRadioGroup) {
          field = existing;
        } else {
          field = form.createRadioGroup(spec.name);
          fields.set(spec.name, field);
          if (spec.required) {
            field.enableRequired();
          }
          if (spec.readOnly) {
            field.enableReadOnly();
          }
          setTooltip(field, spec);
        }
        const option = drawable.option ?? "";
        field.addOptionToPage(option, page, choiceOptions(rect, ctx));
        if (typeof spec.value === "string" && spec.value === option) {
          field.select(option);
        }
        return lastWidget(field, ctx);
      }
      case "dropdown":
      case "listbox": {
        const labels = (spec.options ?? []).map((option) => ctx.fonts.encodable(option.label, ctx.widgetFont));
        const labelFor = (value: string): string | undefined => {
          const index = (spec.options ?? []).findIndex((option) => option.value === value);
          return index >= 0 ? labels[index] : undefined;
        };
        // A value no option lists is never made an option of the field, nor chosen: a stored value
        // is not the author's option, and may be any length. The model draws such an answer as
        // text beside the field; a document that hands one over gets the field with nothing chosen.
        const unlisted = (_field: PDFDropdown | PDFOptionList, value: string): string | undefined => {
          if (value !== "") {
            ctx.warnings.push({
              code: "field.unlisted",
              message: `Field "${spec.name}" was given a value no option lists; nothing is chosen for it.`
            });
          }
          return undefined;
        };
        if (spec.kind === "dropdown") {
          let field: PDFDropdown;
          if (existing instanceof PDFDropdown) {
            field = existing;
          } else {
            field = form.createDropdown(spec.name);
            fields.set(spec.name, field);
            field.addOptions(labels);
            const selected =
              typeof spec.value === "string" ? (labelFor(spec.value) ?? unlisted(field, spec.value)) : undefined;
            if (selected !== undefined) {
              field.select(selected);
            }
            if (spec.required) {
              field.enableRequired();
            }
            if (spec.readOnly) {
              field.enableReadOnly();
            }
            setTooltip(field, spec);
          }
          field.addToPage(page, fieldOptions(rect, ctx));
          sizeAppearance(field, spec, rect, ctx);
          return lastWidget(field, ctx);
        }
        let field: PDFOptionList;
        if (existing instanceof PDFOptionList) {
          field = existing;
        } else {
          field = form.createOptionList(spec.name);
          fields.set(spec.name, field);
          field.addOptions(labels);
          field.enableMultiselect();
          let values: string[] = [];
          if (Array.isArray(spec.value)) {
            values = spec.value;
          } else if (typeof spec.value === "string") {
            values = [spec.value];
          }
          const selected = values
            .map((value) => labelFor(value) ?? unlisted(field, value))
            .filter((label): label is string => label !== undefined);
          if (selected.length > 0) {
            field.select(selected);
          }
          if (spec.required) {
            field.enableRequired();
          }
          if (spec.readOnly) {
            field.enableReadOnly();
          }
          setTooltip(field, spec);
        }
        field.addToPage(page, fieldOptions(rect, ctx));
        sizeAppearance(field, spec, rect, ctx);
        return lastWidget(field, ctx);
      }
      case "signature": {
        if (existing === "signature") {
          ctx.warnings.push({
            code: "widget.duplicateSignature",
            message: `Signature field "${spec.name}" appears more than once; only the first is a field.`
          });
          page.drawRectangle({ ...rect, borderWidth: 0.5, borderColor: parseColor(ctx.colors.border, "#999999") });
          return undefined;
        }
        fields.set(spec.name, "signature");
        const context = ctx.document.context;
        const dict = context.obj({
          FT: "Sig",
          T: PDFHexString.fromText(spec.name),
          Type: "Annot",
          Subtype: "Widget",
          Rect: [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height],
          F: 4,
          P: page.ref,
          ...(spec.tooltip ? { TU: PDFHexString.fromText(spec.tooltip) } : {}),
          ...(spec.required ? { Ff: 2 } : {})
        });
        const ref = context.register(dict);
        form.acroForm.addField(ref);
        page.node.addAnnot(ref);
        page.drawRectangle({ ...rect, borderWidth: 0.5, borderColor: parseColor(ctx.colors.border, "#999999") });
        return { dict, ref };
      }
    }
  } catch (error) {
    ctx.warnings.push({
      code: "widget.failed",
      message: `Field "${spec.name}" (${spec.kind}) could not be created: ${pdfErrorText(error)}`
    });
    return undefined;
  }
}

/** `D:YYYYMMDDHHmmSSZ`, the PDF date string, from an ISO instant — no `Date` needed. */
export function pdfDateString(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(iso);
  if (!match) {
    return "D:20000101000000Z";
  }
  return `D:${match[1]}${match[2]}${match[3]}${match[4]}${match[5]}${match[6]}Z`;
}

export function writeMetadata(pdf: PDFDocument, document: PdfDocument, env: PdfKernelEnv): void {
  pdf.setTitle(document.metadata.title, { showInWindowTitleBar: document.accessibility.displayDocTitle });
  pdf.setLanguage(document.metadata.lang);
  pdf.setProducer(env.producer ?? "Datum PDF kernel");
  pdf.setCreator(env.creator ?? "Datum");
  if (document.metadata.subject) {
    pdf.setSubject(document.metadata.subject);
  }
  if (document.metadata.author) {
    pdf.setAuthor(document.metadata.author);
  }
  if (document.metadata.keywords && document.metadata.keywords.length > 0) {
    pdf.setKeywords(document.metadata.keywords);
  }
  const context = pdf.context;
  const infoRef = context.trailerInfo.Info;
  const info = infoRef ? context.lookup(infoRef, PDFDict) : undefined;
  if (info) {
    const stamp = PDFString.of(pdfDateString(env.createdAt));
    info.set(PDFName.of("CreationDate"), stamp);
    info.set(PDFName.of("ModDate"), stamp);
  }
  const id = sha256Hex(env.documentId).slice(0, 32);
  context.trailerInfo.ID = context.obj([PDFHexString.of(id), PDFHexString.of(id)]);
}
