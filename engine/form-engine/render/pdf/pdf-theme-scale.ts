/**
 * A resolved PDF theme at another scale (the theme's `scale`): every point value it states
 * multiplied, ratios, counts and fractions kept.
 */
import { PDF_BLOCK_KINDS } from "./pdf-document.js";
import type {
  PdfFontSpec,
  PdfSpacingTable,
  PdfThemeComponentChoice,
  PdfTypography,
  ResolvedPdfTheme
} from "./pdf-theme-types.js";

// --- Scale --------------------------------------------------------------------------------------

function scaled(value: number, scale: number): number {
  return Math.round(value * scale * 1000) / 1000;
}

function scaleFontSpec(spec: PdfFontSpec, scale: number): PdfFontSpec {
  return { ...spec, size: scaled(spec.size, scale) };
}

function scaleOptionalFontSpec(spec: PdfFontSpec | undefined, scale: number): PdfFontSpec | undefined {
  return spec ? scaleFontSpec(spec, scale) : undefined;
}

/** Every point value the theme states, multiplied; ratios, counts and fractions kept. */
export function scaleTheme(theme: ResolvedPdfTheme, scale: number): ResolvedPdfTheme {
  const s = (value: number): number => scaled(value, scale);
  const opt = <K extends string>(key: K, value: number | undefined): { [P in K]?: number } =>
    value !== undefined ? ({ [key]: s(value) } as { [P in K]?: number }) : {};
  const { typography, controls, choice, fields, headings, table, box, panel, list } = theme;
  const roles = ["hint", "option", "legend", "required", "small", "affix", "stepTag"] as const;
  const scaledTypography: PdfTypography = {
    body: scaleFontSpec(typography.body, scale),
    label: scaleFontSpec(typography.label, scale),
    heading: { ...typography.heading, sizes: typography.heading.sizes.map(s) },
    ...(typography.mono ? { mono: scaleFontSpec(typography.mono, scale) } : {}),
    ...(typography.fallbacks ? { fallbacks: typography.fallbacks } : {})
  };
  for (const role of roles) {
    const spec = scaleOptionalFontSpec(typography[role], scale);
    if (spec) {
      scaledTypography[role] = spec;
    }
  }
  const spacing: PdfSpacingTable = {};
  for (const kind of PDF_BLOCK_KINDS) {
    const pair = theme.spacing[kind];
    if (pair) {
      spacing[kind] = [s(pair[0]), s(pair[1])];
    }
  }
  const components: Record<string, PdfThemeComponentChoice> = {};
  for (const [type, entry] of Object.entries(theme.components)) {
    const style = entry.style;
    components[type] = {
      ...entry,
      ...(style
        ? {
            style: {
              ...style,
              ...opt("spacingBefore", style.spacingBefore),
              ...opt("spacingAfter", style.spacingAfter),
              ...opt("widgetHeight", style.widgetHeight),
              ...opt("width", style.width),
              ...opt("size", style.size)
            }
          }
        : {})
    };
  }
  return {
    ...theme,
    typography: scaledTypography,
    controls: {
      ...controls,
      borderWidth: s(controls.borderWidth),
      radius: s(controls.radius),
      padding: s(controls.padding),
      minHeight: s(controls.minHeight),
      ...opt("fontSize", controls.fontSize),
      ...opt("maxWidth", controls.maxWidth)
    },
    choice: {
      ...choice,
      size: s(choice.size),
      widgetSize: s(choice.widgetSize),
      borderWidth: s(choice.borderWidth),
      radius: s(choice.radius),
      markStroke: s(choice.markStroke),
      ...opt("dotSize", choice.dotSize),
      labelGap: s(choice.labelGap),
      optionGap: s(choice.optionGap),
      legendGap: s(choice.legendGap)
    },
    fields: {
      ...fields,
      labelToValue: s(fields.labelToValue),
      labelToControl: s(fields.labelToControl),
      labelToHint: s(fields.labelToHint),
      hintToControl: s(fields.hintToControl),
      ...(typeof fields.inlineLabelWidth === "number" ? { inlineLabelWidth: s(fields.inlineLabelWidth) } : {})
    },
    headings: { ...headings, bandPadding: s(headings.bandPadding), titleRuleWidth: s(headings.titleRuleWidth) },
    table: {
      ...table,
      cellPadding: s(table.cellPadding),
      borderWidth: s(table.borderWidth),
      rowMinHeight: s(table.rowMinHeight)
    },
    box: { ...box, borderWidth: s(box.borderWidth), padding: s(box.padding), radius: s(box.radius) },
    panel: {
      ...panel,
      borderWidth: s(panel.borderWidth),
      radius: s(panel.radius),
      padding: s(panel.padding),
      headerPadding: s(panel.headerPadding)
    },
    list: { ...list, indent: s(list.indent), gap: s(list.gap) },
    spacing,
    components
  };
}
