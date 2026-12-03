/**
 * The PDF theme's types: what a theme may say (`PdfThemeDefinition` and its `pdf` settings, from
 * typography and colours to the geometry of the paper form and the words a document needs) and
 * the theme a document renders under once every choice is made (`ResolvedPdfTheme`).
 */
import type { LocalizedText, ThemeAssets, ThemeSource } from "../../core/schema/contracts.js";
import type { PdfAClaim, PdfOutputIntentConfiguration, PdfPageSetup } from "../../core/schema/pdf-layout.js";
import type { PdfBlock } from "./pdf-document.js";

export type PdfTextTransform = "none" | "uppercase";

export interface PdfFontSpec {
  family: string;
  /** Points. */
  size: number;
  /** Multiple of `size`. */
  lineHeight?: number;
  /** The shorthand for `weight: 700`; `weight` wins when both are given. */
  bold?: boolean;
  /** CSS weight: 400 regular, 600 semibold, 700 bold. The nearest face the host supplies is used. */
  weight?: number;
  color?: string;
  /**
   * Applied by the kernel before it shapes the text, so measurement and drawing agree. The
   * kernel has no locale-aware casing (QuickJS), so a Turkish dotless i stays as `toUpperCase`
   * leaves it.
   */
  transform?: PdfTextTransform;
}

export interface PdfHeadingTypography {
  family: string;
  /** Point sizes for H1..H6; a missing level takes the last given. */
  sizes: number[];
  /** Line heights per level, multiples of the size; a missing level takes the last given. Default 1.25. */
  lineHeights?: number[];
  color?: string;
  bold?: boolean;
  weight?: number;
}

/**
 * The type roles a document draws with. `body`, `label`, `heading` and `mono` are always
 * resolved; the seven others are optional — a theme that leaves one out gets the kernel's
 * derived look for that role (a hint at body size in the muted colour, an option caption in
 * body type, a legend in label type, and so on), which is the look of a document that
 * sets none of them.
 */
export interface PdfTypography {
  body: PdfFontSpec;
  label: PdfFontSpec;
  heading: PdfHeadingTypography;
  mono?: PdfFontSpec;
  /** A field's hint. */
  hint?: PdfFontSpec;
  /** A choice option's caption. */
  option?: PdfFontSpec;
  /** A choice group's caption. */
  legend?: PdfFontSpec;
  /** The required marker after a label. */
  required?: PdfFontSpec;
  /** The `muted` text variant and the running footer's page numbers. */
  small?: PdfFontSpec;
  /** A field's prefix / suffix. */
  affix?: PdfFontSpec;
  /** The "Step 1 of 3" line above a step heading. */
  stepTag?: PdfFontSpec;
  /**
   * Font family per Unicode script (`Arab`, `Hebr`, `Hani`, …) when the main family lacks the
   * glyphs. The kernel itemizes text by script and picks the fallback per run.
   */
  fallbacks?: Record<string, string>;
}

/** The roles a theme may leave out (the kernel then derives their look) or take away with `null`. */
export type OptionalTypeRole = "hint" | "option" | "legend" | "required" | "small" | "affix" | "stepTag";

/** A settings block as a theme may write it: every field optional, `null` for "the base's value" (or nothing, for an optional field). */
type Nullable<T> = { [K in keyof T]?: T[K] | null };

/**
 * What a theme may say about its typography: any role, any field; `null` on a field leaves
 * it out (a plain theme takes the form look's `transform` off a label that way), `null` on
 * an optional role takes the role away.
 */
export interface PdfTypographySettings {
  body?: Nullable<PdfFontSpec>;
  label?: Nullable<PdfFontSpec>;
  heading?: Nullable<PdfHeadingTypography>;
  mono?: Nullable<PdfFontSpec>;
  hint?: Nullable<PdfFontSpec> | null;
  option?: Nullable<PdfFontSpec> | null;
  legend?: Nullable<PdfFontSpec> | null;
  required?: Nullable<PdfFontSpec> | null;
  small?: Nullable<PdfFontSpec> | null;
  affix?: Nullable<PdfFontSpec> | null;
  stepTag?: Nullable<PdfFontSpec> | null;
  fallbacks?: Record<string, string>;
}

export interface PdfThemeColors {
  text: string;
  muted: string;
  border: string;
  accent: string;
  /** Fill behind a table header row and a box that asks for the theme's fill. */
  surface: string;
  /** The control box's border; absent: `border`. */
  controlBorder?: string;
  /** The control box's fill; absent: white. */
  controlFill?: string;
  /** A checked radio's dot; absent: `text`. */
  choiceMark?: string;
  /** A link in authored content; absent: `accent`. */
  link?: string;
  /** Heading text on an `accent` band; absent: white. */
  onAccent?: string;
}

export type ResolvedPdfThemeColors = Required<PdfThemeColors>;

/** The box a value is drawn in (the `text` rendition under a theme that frames) and a widget takes its geometry from. */
export interface PdfControlSettings {
  borderWidth: number;
  radius: number;
  padding: number;
  minHeight: number;
  /** A textarea's rows (its frame and multiline widget); absent: the kernel's 56pt widget, a one-row frame. */
  textareaRows?: number;
  /** The widget appearance's font size; absent: the viewer's automatic size. */
  fontSize?: number;
  /** The widest a frame or widget grows, in points; absent: the column. */
  maxWidth?: number;
  /** Whether the `text` rendition draws the box around the answer. */
  valueFrame: "none" | "box";
  /** A select's mark inside its frame. */
  selectMark: "none" | "chevron";
}

/** The drawn check box / radio and the AcroForm choice widgets. */
export interface PdfChoiceSettings {
  /** The drawn box's side. */
  size: number;
  /** The AcroForm check box / radio widget's side. */
  widgetSize: number;
  borderWidth: number;
  /** The check box's corner radius; a radio is always a circle. */
  radius: number;
  /** The tick's stroke width. */
  markStroke: number;
  /** The radio dot's diameter; absent: 45% of the box. */
  dotSize?: number;
  /** Box → caption. */
  labelGap: number;
  /** Between options. */
  optionGap: number;
  /** A choice group's caption → its first option. */
  legendGap: number;
  /** Options laid out in this many equal columns, row by row. */
  columns: number;
}

/** The rhythm inside one field. */
export interface PdfFieldSettings {
  /** Label → a value drawn as text. */
  labelToValue: number;
  /** Label → a widget. */
  labelToControl: number;
  labelToHint: number;
  hintToControl: number;
  hints: "hidden" | "shown";
  hintPosition: "afterLabel" | "afterControl";
  /** A label column for the `inline` arrangement and a widget's `before` label: points, or a fraction of the column. */
  inlineLabelWidth?: number | { fraction: number };
}

export interface PdfHeadingSettings {
  /** Section headings count "1", "2", nested "1.1". */
  numbered: boolean;
  /** A filled strip behind section headings: the surface with the heading colour, or the accent with `onAccent`. */
  band: "none" | "surface" | "accent";
  bandPadding: number;
  /** A rule under a level-1 heading (the document title). */
  titleRule: boolean;
  titleRuleWidth: number;
}

export interface PdfTableSettings {
  cellPadding: number;
  borderWidth: number;
  rowMinHeight: number;
  /** Behind the header row; absent: `surface`. */
  headerFill?: string;
  headerWeight: number;
  /** Behind every second body row; absent: none. */
  stripeFill?: string;
}

/** What a `pdf-box` draws when the node says nothing. */
export interface PdfBoxSettings {
  borderWidth: number;
  padding: number;
  radius: number;
  fill?: string;
}

/** The `panel` rendition: a titled box. */
export interface PdfPanelSettings {
  borderWidth: number;
  /** Absent: `border`. */
  borderColor?: string;
  radius: number;
  padding: number;
  fill?: string;
  /** Behind the title band; absent: `surface`. */
  headerFill?: string;
  headerPadding: number;
}

/** Lists from authored content. */
export interface PdfListSettings {
  /** The hanging indent the text takes. */
  indent: number;
  /** Between items. */
  gap: number;
  bullet: string;
}

/** Points of space before and after a block kind; a kind left out keeps the kernel's own. */
export type PdfSpacingTable = Partial<Record<PdfBlock["kind"], [number, number]>>;

/** How a rendition of one component type is drawn under this theme. */
export interface PdfComponentStyle {
  spacingBefore?: number;
  spacingAfter?: number;
  /** For label + value renditions. */
  labelArrangement?: "stacked" | "inline";
  /** Rules to draw for the `ruled` rendition. */
  ruledLines?: number;
  /** Widget height in points for the `field` rendition. */
  widgetHeight?: number;
  /** Frame / widget width in points, for a short field (a date, a postal code). */
  width?: number;
  color?: string;
  size?: number;
}

export interface PdfThemeComponentChoice {
  rendition?: string;
  style?: PdfComponentStyle;
}

/**
 * The words a PDF needs that no field supplies: a checkbox's yes/no, an empty value's dash,
 * the required marker (`""` draws none, as the HTML engine reads empty wording), the step
 * tag (`""` draws none).
 */
export interface PdfThemeTexts {
  yes?: LocalizedText;
  no?: LocalizedText;
  empty?: LocalizedText;
  pageOf?: LocalizedText;
  required?: LocalizedText;
  stepOf?: LocalizedText;
  /** The attached submission data's description in the reader's attachment pane, when the layout words none. */
  attachmentDescription?: LocalizedText;
  /** The alt text of an unlabelled signature image in the tagged PDF. */
  signatureAlt?: LocalizedText;
}

export interface PdfThemeSettings {
  /**
   * Multiplies every point size and gap the theme states — type sizes, geometry, spacing, the
   * per-type styles — at resolve time. Page margins, line-height ratios, row and column counts
   * and fractions are not scaled. A host prints a screen-scale theme smaller with `scale: 0.8`.
   */
  scale?: number;
  page?: Partial<PdfPageSetup>;
  typography?: PdfTypographySettings;
  colors?: Partial<PdfThemeColors>;
  /** Keyed by component type; `"*"` is the wildcard rung of the rendition ladder. */
  components?: Record<string, PdfThemeComponentChoice>;
  texts?: PdfThemeTexts;
  controls?: Nullable<PdfControlSettings>;
  choice?: Nullable<PdfChoiceSettings>;
  fields?: Nullable<PdfFieldSettings>;
  headings?: Nullable<PdfHeadingSettings>;
  table?: Nullable<PdfTableSettings>;
  box?: Nullable<PdfBoxSettings>;
  panel?: Nullable<PdfPanelSettings>;
  list?: Nullable<PdfListSettings>;
  /** Overrides per block kind; `null` for a kind keeps the kernel's own pair. */
  spacing?: { [K in PdfBlock["kind"]]?: [number, number] | null };
  /** Whether documents under this theme are tagged unless the layout says otherwise. */
  tagged?: boolean;
  /** The PDF/A level documents under this theme declare unless the layout says otherwise. */
  pdfa?: PdfAClaim;
  /** The output condition PDF/A documents under this theme declare unless the layout names one. */
  outputIntent?: PdfOutputIntentConfiguration;
}

/**
 * A theme for the generated PDF: what it says about the paper (`pdf`), the faces it ships
 * (`assets.fonts`) and how a picker names it. It registers in a {@link PdfThemeRegistry} of its
 * own, keyed by id.
 */
export interface PdfThemeDefinition {
  id: string;
  version: string;
  target: "pdf";
  /**
   * The id of a registered PDF theme this one builds on. The registry resolves it at
   * registration (the base must already be registered) and stores the merged definition: each
   * field this theme sets (its whole `pdf` block included) over the base's.
   */
  extends?: string;
  /** How a picker names the theme; the id stands in when absent. */
  label?: LocalizedText;
  /** Never set: paper is not styled with stylesheets. */
  css?: never;
  /** The faces the kernel embeds for the families `pdf.typography` names (`assets.fonts`). */
  assets?: ThemeAssets;
  /** The design system the theme was read from. */
  source?: ThemeSource;
  pdf?: PdfThemeSettings;
}

/** A PDF theme with every choice made. */
export interface ResolvedPdfTheme {
  id: string;
  page: Partial<PdfPageSetup> | undefined;
  typography: PdfTypography;
  colors: ResolvedPdfThemeColors;
  controls: PdfControlSettings;
  choice: PdfChoiceSettings;
  fields: PdfFieldSettings;
  headings: PdfHeadingSettings;
  table: PdfTableSettings;
  box: PdfBoxSettings;
  panel: PdfPanelSettings;
  list: PdfListSettings;
  spacing: PdfSpacingTable;
  components: Record<string, PdfThemeComponentChoice>;
  texts: Required<PdfThemeTexts>;
  tagged: boolean | undefined;
  pdfa: PdfAClaim | undefined;
  outputIntent: PdfOutputIntentConfiguration | undefined;
}
