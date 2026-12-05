/**
 * Reading a PDF theme's settings over the engine's defaults: the value readers, one merge per
 * part of the `pdf` block (typography, colours, controls, choices, fields, headings, tables, boxes,
 * panels, lists, spacing, texts, components), and the component style reader whose dropped fields
 * become `style.invalid` warnings.
 */
import type { LocalizedText } from "../../core/schema/contracts.js";
import { PDF_BLOCK_KINDS, type PdfWarning } from "./pdf-document.js";
import {
  DEFAULT_PDF_BOX,
  DEFAULT_PDF_CHOICE,
  DEFAULT_PDF_COLORS,
  DEFAULT_PDF_COMPONENTS,
  DEFAULT_PDF_CONTROLS,
  DEFAULT_PDF_FIELDS,
  DEFAULT_PDF_HEADINGS,
  DEFAULT_PDF_LIST,
  DEFAULT_PDF_PANEL,
  DEFAULT_PDF_SPACING,
  DEFAULT_PDF_TABLE,
  DEFAULT_PDF_TEXTS,
  DEFAULT_PDF_TYPOGRAPHY
} from "./pdf-theme-defaults.js";
import type {
  OptionalTypeRole,
  PdfBoxSettings,
  PdfChoiceSettings,
  PdfComponentStyle,
  PdfControlSettings,
  PdfFieldSettings,
  PdfFontSpec,
  PdfHeadingSettings,
  PdfListSettings,
  PdfPanelSettings,
  PdfSpacingTable,
  PdfTableSettings,
  PdfThemeColors,
  PdfThemeComponentChoice,
  PdfThemeTexts,
  PdfTypography,
  PdfTypographySettings,
  ResolvedPdfThemeColors
} from "./pdf-theme-types.js";
import { isRecord } from "../../core/util/values.js";

export function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

function color(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** A required field: the theme's valid value, else the base's. */
function pick<T>(parsed: T | undefined, base: T): T {
  return parsed !== undefined ? parsed : base;
}

/**
 * An optional field: `null` takes it away, a valid value sets it, anything else keeps the
 * base's. Spread the result so an absent field stays absent.
 */
function optional<K extends string, T>(
  key: K,
  given: unknown,
  parsed: T | undefined,
  base: T | undefined
): { [P in K]?: T } {
  if (given === null) {
    return {};
  }
  const value = parsed !== undefined ? parsed : base;
  return value !== undefined ? ({ [key]: value } as { [P in K]?: T }) : {};
}

function mergeFontSpec(base: PdfFontSpec, over: unknown): PdfFontSpec {
  if (!isRecord(over)) {
    return { ...base };
  }
  return {
    family: typeof over.family === "string" && over.family !== "" ? over.family : base.family,
    size: pick(positive(over.size), base.size),
    ...optional("lineHeight", over.lineHeight, positive(over.lineHeight), base.lineHeight),
    ...optional("bold", over.bold, typeof over.bold === "boolean" ? over.bold : undefined, base.bold),
    ...optional("weight", over.weight, positive(over.weight), base.weight),
    ...optional("color", over.color, color(over.color), base.color),
    ...optional("transform", over.transform, oneOf(over.transform, ["none", "uppercase"] as const), base.transform)
  };
}

/** An optional role: `null` takes it away; a partial merges over the base, whose family follows the theme's own. */
function mergeOptionalFontSpec(base: PdfFontSpec, family: string, over: unknown): PdfFontSpec | undefined {
  if (over === null) {
    return undefined;
  }
  return mergeFontSpec({ ...base, family }, over);
}

export function mergeTypography(over: PdfTypographySettings | undefined): PdfTypography {
  const base = DEFAULT_PDF_TYPOGRAPHY;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  const heading: Record<string, unknown> = isRecord(given.heading) ? given.heading : {};
  const levels = (value: unknown, fallback: number[]): number[] =>
    Array.isArray(value) && value.length > 0 && value.every((entry: unknown) => positive(entry) !== undefined)
      ? [...(value as number[])]
      : [...fallback];
  const body = mergeFontSpec(base.body, given.body);
  const label = mergeFontSpec(base.label, given.label);
  const typography: PdfTypography = {
    body,
    label,
    heading: {
      family: typeof heading.family === "string" && heading.family !== "" ? heading.family : base.heading.family,
      sizes: levels(heading.sizes, base.heading.sizes),
      ...optional(
        "lineHeights",
        heading.lineHeights,
        Array.isArray(heading.lineHeights)
          ? levels(heading.lineHeights, base.heading.lineHeights ?? [1.25])
          : undefined,
        base.heading.lineHeights
      ),
      ...optional(
        "bold",
        heading.bold,
        typeof heading.bold === "boolean" ? heading.bold : undefined,
        base.heading.bold
      ),
      ...optional("weight", heading.weight, positive(heading.weight), base.heading.weight),
      ...optional("color", heading.color, color(heading.color), base.heading.color)
    },
    mono: mergeFontSpec(base.mono!, given.mono)
  };
  // The optional roles: absent takes the form look's spec in the theme's own body (or label)
  // family, a partial merges over it, `null` leaves the role to the kernel's derived look.
  const roles: Array<[OptionalTypeRole, string]> = [
    ["hint", body.family],
    ["option", body.family],
    ["legend", label.family],
    ["required", label.family],
    ["small", body.family],
    ["affix", body.family],
    ["stepTag", body.family]
  ];
  for (const [role, family] of roles) {
    const spec = mergeOptionalFontSpec(base[role] as PdfFontSpec, family, given[role]);
    if (spec) {
      typography[role] = spec;
    }
  }
  if (isRecord(given.fallbacks)) {
    const fallbacks = Object.fromEntries(
      Object.entries(given.fallbacks).filter((entry): entry is [string, string] => typeof entry[1] === "string")
    );
    if (Object.keys(fallbacks).length > 0) {
      typography.fallbacks = fallbacks;
    }
  }
  return typography;
}

export function mergeColors(over: unknown): ResolvedPdfThemeColors {
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  const five: PdfThemeColors = { ...DEFAULT_PDF_COLORS };
  for (const key of ["text", "muted", "border", "accent", "surface"] as const) {
    const value = color(given[key]);
    if (value !== undefined) {
      five[key] = value;
    }
  }
  return {
    ...five,
    controlBorder: color(given.controlBorder) ?? five.border,
    controlFill: color(given.controlFill) ?? "#ffffff",
    choiceMark: color(given.choiceMark) ?? five.text,
    link: color(given.link) ?? five.accent,
    onAccent: color(given.onAccent) ?? "#ffffff"
  };
}

export function mergeControls(over: unknown): PdfControlSettings {
  const base = DEFAULT_PDF_CONTROLS;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    borderWidth: pick(nonNegative(given.borderWidth), base.borderWidth),
    radius: pick(nonNegative(given.radius), base.radius),
    padding: pick(nonNegative(given.padding), base.padding),
    minHeight: pick(positive(given.minHeight), base.minHeight),
    ...optional("textareaRows", given.textareaRows, positiveInteger(given.textareaRows), base.textareaRows),
    ...optional("fontSize", given.fontSize, positive(given.fontSize), base.fontSize),
    ...optional("maxWidth", given.maxWidth, positive(given.maxWidth), base.maxWidth),
    valueFrame: pick(oneOf(given.valueFrame, ["none", "box"] as const), base.valueFrame),
    selectMark: pick(oneOf(given.selectMark, ["none", "chevron"] as const), base.selectMark)
  };
}

export function mergeChoice(over: unknown): PdfChoiceSettings {
  const base = DEFAULT_PDF_CHOICE;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    size: pick(positive(given.size), base.size),
    widgetSize: pick(positive(given.widgetSize), base.widgetSize),
    borderWidth: pick(nonNegative(given.borderWidth), base.borderWidth),
    radius: pick(nonNegative(given.radius), base.radius),
    markStroke: pick(positive(given.markStroke), base.markStroke),
    ...optional("dotSize", given.dotSize, positive(given.dotSize), base.dotSize),
    labelGap: pick(nonNegative(given.labelGap), base.labelGap),
    optionGap: pick(nonNegative(given.optionGap), base.optionGap),
    legendGap: pick(nonNegative(given.legendGap), base.legendGap),
    columns: pick(positiveInteger(given.columns), base.columns)
  };
}

export function mergeFields(over: unknown): PdfFieldSettings {
  const base = DEFAULT_PDF_FIELDS;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  const width = given.inlineLabelWidth;
  const inlineLabelWidth =
    positive(width) ??
    (isRecord(width) && positive(width.fraction) !== undefined && (width.fraction as number) < 1
      ? { fraction: width.fraction as number }
      : undefined);
  return {
    labelToValue: pick(nonNegative(given.labelToValue), base.labelToValue),
    labelToControl: pick(nonNegative(given.labelToControl), base.labelToControl),
    labelToHint: pick(nonNegative(given.labelToHint), base.labelToHint),
    hintToControl: pick(nonNegative(given.hintToControl), base.hintToControl),
    hints: pick(oneOf(given.hints, ["hidden", "shown"] as const), base.hints),
    hintPosition: pick(oneOf(given.hintPosition, ["afterLabel", "afterControl"] as const), base.hintPosition),
    ...optional("inlineLabelWidth", width, inlineLabelWidth, base.inlineLabelWidth)
  };
}

export function mergeHeadings(over: unknown): PdfHeadingSettings {
  const base = DEFAULT_PDF_HEADINGS;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    numbered: pick(typeof given.numbered === "boolean" ? given.numbered : undefined, base.numbered),
    band: pick(oneOf(given.band, ["none", "surface", "accent"] as const), base.band),
    bandPadding: pick(nonNegative(given.bandPadding), base.bandPadding),
    titleRule: pick(typeof given.titleRule === "boolean" ? given.titleRule : undefined, base.titleRule),
    titleRuleWidth: pick(positive(given.titleRuleWidth), base.titleRuleWidth)
  };
}

export function mergeTable(over: unknown): PdfTableSettings {
  const base = DEFAULT_PDF_TABLE;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    cellPadding: pick(nonNegative(given.cellPadding), base.cellPadding),
    borderWidth: pick(nonNegative(given.borderWidth), base.borderWidth),
    rowMinHeight: pick(nonNegative(given.rowMinHeight), base.rowMinHeight),
    ...optional("headerFill", given.headerFill, color(given.headerFill), base.headerFill),
    headerWeight: pick(positive(given.headerWeight), base.headerWeight),
    ...optional("stripeFill", given.stripeFill, color(given.stripeFill), base.stripeFill)
  };
}

export function mergeBox(over: unknown): PdfBoxSettings {
  const base = DEFAULT_PDF_BOX;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    borderWidth: pick(nonNegative(given.borderWidth), base.borderWidth),
    padding: pick(nonNegative(given.padding), base.padding),
    radius: pick(nonNegative(given.radius), base.radius),
    ...optional("fill", given.fill, color(given.fill), base.fill)
  };
}

export function mergePanel(over: unknown): PdfPanelSettings {
  const base = DEFAULT_PDF_PANEL;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    borderWidth: pick(nonNegative(given.borderWidth), base.borderWidth),
    ...optional("borderColor", given.borderColor, color(given.borderColor), base.borderColor),
    radius: pick(nonNegative(given.radius), base.radius),
    padding: pick(nonNegative(given.padding), base.padding),
    ...optional("fill", given.fill, color(given.fill), base.fill),
    ...optional("headerFill", given.headerFill, color(given.headerFill), base.headerFill),
    headerPadding: pick(nonNegative(given.headerPadding), base.headerPadding)
  };
}

export function mergeList(over: unknown): PdfListSettings {
  const base = DEFAULT_PDF_LIST;
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  return {
    indent: pick(nonNegative(given.indent), base.indent),
    gap: pick(nonNegative(given.gap), base.gap),
    bullet: pick(typeof given.bullet === "string" && given.bullet !== "" ? given.bullet : undefined, base.bullet)
  };
}

function isSpacingPair(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) && value.length === 2 && value.every((entry: unknown) => nonNegative(entry) !== undefined)
  );
}

/** The form look's table with the theme's pairs over it; a kind set to `null` is left to the kernel. */
export function mergeSpacing(over: unknown): PdfSpacingTable {
  const table: PdfSpacingTable = { ...DEFAULT_PDF_SPACING };
  const given: Record<string, unknown> = isRecord(over) ? over : {};
  for (const kind of PDF_BLOCK_KINDS) {
    const pair = given[kind];
    if (pair === null) {
      delete table[kind];
    } else if (isSpacingPair(pair)) {
      table[kind] = [pair[0], pair[1]];
    }
  }
  return table;
}

export function mergeTexts(over: PdfThemeTexts | undefined): Required<PdfThemeTexts> {
  const isText = (value: unknown): value is LocalizedText =>
    typeof value === "string" || (isRecord(value) && typeof value.default === "string");
  return {
    yes: isText(over?.yes) ? over.yes : DEFAULT_PDF_TEXTS.yes,
    no: isText(over?.no) ? over.no : DEFAULT_PDF_TEXTS.no,
    empty: isText(over?.empty) ? over.empty : DEFAULT_PDF_TEXTS.empty,
    pageOf: isText(over?.pageOf) ? over.pageOf : DEFAULT_PDF_TEXTS.pageOf,
    required: isText(over?.required) ? over.required : DEFAULT_PDF_TEXTS.required,
    stepOf: isText(over?.stepOf) ? over.stepOf : DEFAULT_PDF_TEXTS.stepOf,
    attachmentDescription: isText(over?.attachmentDescription)
      ? over.attachmentDescription
      : DEFAULT_PDF_TEXTS.attachmentDescription,
    signatureAlt: isText(over?.signatureAlt) ? over.signatureAlt : DEFAULT_PDF_TEXTS.signatureAlt
  };
}

/** The most rules a `ruled` rendition draws for a blank answer: a page's worth, about. */
export const PDF_RULED_LINES_MAX = 50;

/** What each style field a built-in rendition reads must be, and how it is read. */
const STYLE_FIELDS: Record<keyof PdfComponentStyle, { read: (value: unknown) => unknown; expected: string }> = {
  spacingBefore: { read: nonNegative, expected: "a number of points, 0 or more" },
  spacingAfter: { read: nonNegative, expected: "a number of points, 0 or more" },
  labelArrangement: {
    read: (value) => oneOf(value, ["stacked", "inline"] as const),
    expected: '"stacked" or "inline"'
  },
  ruledLines: {
    read: (value) => {
      const lines = positiveInteger(value);
      return lines !== undefined && lines <= PDF_RULED_LINES_MAX ? lines : undefined;
    },
    expected: "a whole number from 1 to 50"
  },
  widgetHeight: { read: positive, expected: "a number of points above 0" },
  width: { read: positive, expected: "a number of points above 0" },
  color: { read: color, expected: "a colour" },
  size: { read: positive, expected: "a number of points above 0" }
};

/**
 * A component style (a theme's `components.<type>.style`, a `pdf-field` binding's `style`) with
 * every field a built-in rendition reads checked: a value of the wrong kind (`"12"`, `-50`,
 * `Infinity`, `"sideways"`) is dropped and `report` is told which, so the rest of the document
 * draws. `null` drops a field without a report. A field no built-in reads is kept as given, for a
 * plugin's rendition to read.
 */
/** Keys that name an object's prototype machinery, never a style field or a component type. */
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export function readPdfComponentStyle(
  value: unknown,
  report?: (key: string, expected: string) => void
): PdfComponentStyle {
  if (!isRecord(value)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, given] of Object.entries(value)) {
    if (PROTOTYPE_KEYS.has(key)) {
      // Never a style field: written to a plain object, it would replace the result's prototype.
      continue;
    }
    const field = Object.prototype.hasOwnProperty.call(STYLE_FIELDS, key)
      ? STYLE_FIELDS[key as keyof PdfComponentStyle]
      : undefined;
    if (!field) {
      out[key] = given;
      continue;
    }
    if (given === null || given === undefined) {
      continue;
    }
    const read = field.read(given);
    if (read === undefined) {
      report?.(key, field.expected);
      continue;
    }
    out[key] = read;
  }
  return out as PdfComponentStyle;
}

/** The `style.invalid` warning for one dropped style field. */
export function pdfStyleWarning(where: string, key: string, expected: string, componentId?: string): PdfWarning {
  return {
    code: "style.invalid",
    message: `The ${where} style's "${key}" is not ${expected}; it was ignored.`,
    ...(componentId !== undefined ? { componentId } : {})
  };
}

export function mergeComponents(
  over: unknown,
  warn?: (warning: PdfWarning) => void
): Record<string, PdfThemeComponentChoice> {
  const components: Record<string, PdfThemeComponentChoice> = { ...DEFAULT_PDF_COMPONENTS };
  if (!isRecord(over)) {
    return components;
  }
  for (const [type, choice] of Object.entries(over)) {
    if (!isRecord(choice) || PROTOTYPE_KEYS.has(type)) {
      continue;
    }
    const entry: PdfThemeComponentChoice = {};
    if (typeof choice.rendition === "string" && choice.rendition !== "") {
      entry.rendition = choice.rendition;
    }
    if (isRecord(choice.style)) {
      entry.style = readPdfComponentStyle(choice.style, (key, expected) =>
        warn?.(pdfStyleWarning(`theme's "${type}"`, key, expected))
      );
    }
    components[type] = entry;
  }
  return components;
}
