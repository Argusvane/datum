/**
 * The print model's types: what a print is made from (`PrintSource`) and the model a print theme
 * draws (`PrintModel`), with every node, answer and page setting in it. Types only, so a module
 * that words an answer (field-answer.ts) can name them without importing the model builder.
 */
import type { FormTextCatalog, FormTextResolver } from "../../core/localization/form-texts.js";
import type { LanguagePack, TextSources } from "../../core/localization/translations.js";
import type { PrintRendition } from "../../core/schema/print.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormNotice } from "../../core/submission/form-notice.js";
import type { JourneyRenderKit } from "../core/journey-render-kit.js";
import type { RenderOutput } from "../core/render-orchestrator.js";
import type { PanelLook } from "../live/look-classes.js";
import type { RenderableRuntime, RuntimeRenderOptions } from "../core/runtime-render-bridge.js";
import type { SafeHtml } from "./safe-html.js";
import type { PrintSlotPiece, PrintSlotScope } from "./slot-text.js";

export type { PrintRendition } from "../../core/schema/print.js";
export type { PrintSlotPiece, PrintSlotScope } from "./slot-text.js";

/** The paper size `@page` asks for; `auto` leaves it to the print dialog (the person's printer). */
export type PrintPageSize = "auto" | "A4" | "letter" | "legal" | "A5";

/** One choice of a radio group, a checkboxes group, a single checkbox or (on a paper form, blank or filled) a select. */
export interface PrintOption {
  label: string;
  hint?: string;
  chosen: boolean;
}

/** An answer, already worded: a theme only draws it. */
export type PrintAnswer =
  /**
   * A text box's answer with its affixes joined ("$1250", "70 kg"), a select's chosen label, a
   * date in the locale's words. `lines`: room to leave on a paper form; `prefix`/`suffix` are
   * kept for a paper box, which draws them beside it. On a filled form `text` is the value alone
   * (a number still in the locale's words), its affixes only in `prefix`/`suffix`.
   */
  | { shape: "text"; text: string; lines: number; multiline: boolean; prefix?: string; suffix?: string }
  /**
   * Every option with the chosen ones marked: paper keeps what was not chosen too. `single`: a
   * lone checkbox, whose one option carries the field's own label.
   */
  | { shape: "choices"; multiple: boolean; single: boolean; options: PrintOption[] }
  /**
   * A date as boxes: its parts in the order the locale writes them, with their words. A filled
   * date's parts carry their `value` (the month as the locale's name when it words dates so, else
   * digits); a blank date's, and a filled date left unanswered or unreadable, carry none. `text` is
   * a filled date as the locale words it on one line ("March 15, 2026"), for a table cell.
   */
  | {
      shape: "date-parts";
      parts: Array<{ part: "day" | "month" | "year"; label: string; size: number; value?: string }>;
      text?: string;
    }
  /** A file field: the attachments by name. */
  | { shape: "files"; names: string[] };

export interface PrintField {
  kind: "field";
  /** The component id. */
  id: string;
  /** The component type as written (a theme that draws one type its own way reads it). */
  type: string;
  /** The engine type it is read as (its base in the definition's `kinds` map). */
  base: string;
  label: string;
  hint?: string;
  required: boolean;
  /** Nothing given (always on a blank form). A filled form draws an empty box for it. */
  empty: boolean;
  answer: PrintAnswer;
  /** The author's note for paper while a rule hides the field (`print.show: "always"`). */
  note?: string;
  /** It starts a new sheet (`print.breakBefore`). */
  breakBefore?: true;
}

export interface PrintGroup {
  kind: "group";
  id: string;
  legend?: string;
  hint?: string;
  /** Nesting depth: 1 for a group directly in the form (the title is level 0). A theme heads it at `h{level + 1}`. */
  level: number;
  /** The author's note for paper while a rule hides the group (`print.show: "always"`). */
  note?: string;
  /**
   * The look the author gave a `panel` (its `panel-plain|outlined|shaded|card` class):
   * paper draws it from its own tokens. Only a panel carries one; none means the theme's own
   * group, which a `plain` look draws too.
   */
  look?: PanelLook;
  /** It starts a new sheet (`print.breakBefore`). */
  breakBefore?: true;
  /** It is not split across sheets where it fits on one (`print.keepTogether`). */
  keepTogether?: true;
  children: PrintNode[];
}

export interface PrintGridColumn {
  id: string;
  label: string;
  required: boolean;
}

export interface PrintGridRow {
  /** The row's name ("Row 2", or the grid's own `rowLabel` with `{{n}}` filled). */
  label: string;
  cells: PrintField[];
}

/** A data grid or a repeating section of fields: a table on paper, its rows from the answers (or, on a blank form, empty rows to fill in). */
export interface PrintGrid {
  kind: "grid";
  id: string;
  legend?: string;
  hint?: string;
  level: number;
  /** The author's note for paper while a rule hides the grid (`print.show: "always"`). */
  note?: string;
  columns: PrintGridColumn[];
  showRowNumbers: boolean;
  rows: PrintGridRow[];
  /** It starts a new sheet (`print.breakBefore`). */
  breakBefore?: true;
  /** It is not split across sheets where it fits on one (`print.keepTogether`). */
  keepTogether?: true;
}

/** A tab's panel, a step or a journey page: a headed run of nodes, in order. */
export interface PrintSection {
  kind: "section";
  id: string;
  /** The heading; empty for an untitled journey page, which a theme draws without one. */
  title: string;
  description?: string;
  from: "tab" | "step" | "page";
  /** The steps container a step section belongs to: the container draws no wrapper, so this is how the builder's sheet finds it. */
  container?: string;
  level: number;
  /** It starts a new sheet: its component's `print.breakBefore`, or a journey page under `journeyPageBreaks`. */
  breakBefore?: true;
  /** It is not split across sheets where it fits on one (`print.keepTogether`). */
  keepTogether?: true;
  children: PrintNode[];
}

/** An `html` component's content: markup the engine sanitized (`sanitizeStaticHtml`). */
export interface PrintContent {
  kind: "content";
  id: string;
  html: SafeHtml;
  /** It starts a new sheet (`print.breakBefore`). */
  breakBefore?: true;
}

/**
 * A group the author left unnamed and asked to keep together (`print.keepTogether`): no heading
 * and no box on paper, its nodes in the run around it. The renderer draws it itself, as a wrapper
 * around its nodes that carries the break classes; a theme draws only the nodes inside.
 */
export interface PrintRun {
  kind: "run";
  id: string;
  /** It starts a new sheet (`print.breakBefore`). */
  breakBefore?: true;
  keepTogether: true;
  children: PrintNode[];
}

export type PrintNode = PrintField | PrintGroup | PrintGrid | PrintSection | PrintContent | PrintRun;

/** The host's receipt, worded for the locale. */
export interface PrintNotice {
  kind: "success" | "info" | "warning" | "error";
  /** What the notice is, in words ("Success: "), for a theme that writes it out. */
  kindWord: string;
  title?: string;
  message?: string;
  details: Array<{ label: string; value: string }>;
}

/** A running band's two slots, resolved: what each margin box draws; an absent slot draws nothing. */
export interface PrintPageSlots {
  start?: PrintSlotPiece[];
  end?: PrintSlotPiece[];
}

/** The paper set-up before the running header and footer are resolved: what a {@link PrintSource} carries. */
export interface PrintPageSetup {
  size: PrintPageSize;
  /** The page box's margin, CSS lengths. */
  margin: string;
  titleOnFirstPage: boolean;
  scale: number;
  /** Each journey page starts a new sheet. */
  journeyPageBreaks: boolean;
}

/** The paper: size and margins are the host's; what the paper carries is the form's (`configuration.print`). */
export interface PrintPage extends PrintPageSetup {
  header: PrintPageSlots;
  footer: PrintPageSlots;
}

/** Print's own words, resolved: "Not answered", "Chosen", the row number heading, the required mark, the page number line. */
export interface PrintWords {
  notAnswered: string;
  chosen: string;
  rowNumber: string;
  required: string;
  /** "Page {{$page}} of {{$pages}}", its placeholders left for the page counters. */
  pageNumber: string;
}

/** Everything a theme draws from. Pure data; built once per print (again for the basic theme on a fallback). */
export interface PrintModel {
  rendition: PrintRendition;
  title?: string;
  /** The locale the form prints in. */
  locale: string;
  /** What `<html lang>` says. */
  lang: string;
  dir: "ltr" | "rtl";
  page: PrintPage;
  notice?: PrintNotice;
  nodes: PrintNode[];
  words: PrintWords;
  /**
   * The form's words for a theme's own keys: the page's texts, the form's `texts` translations, the
   * print theme's texts, the binding's language pack, the engine's English.
   */
  text: FormTextResolver;
}

/** The runtime print reads: what the render bridge reads, the definition's `kinds` map, the journey being run. */
export type PrintableRuntime = RenderableRuntime & {
  definition?(): { kinds?: Readonly<Record<string, string>> | undefined } | undefined;
};

export interface PrintSourceOptions {
  /** The rendition to print; absent, the form's `configuration.print.defaultRendition`. */
  rendition?: PrintRendition | undefined;
  /**
   * What the form shows: a read-only form prints what it shows; a live one follows each
   * component's `print.show`. Default `interactive`.
   */
  mode?: "interactive" | "readonly" | undefined;
  /** Print in another locale than the form shows. */
  locale?: string | undefined;
  /** The data sources, the journey kit and the wording the render output is built with. */
  render?: RuntimeRenderOptions | undefined;
  /** The page's form texts (the top layer of wording). */
  texts?: FormTextCatalog | undefined;
  /** The binding's language pack. */
  pack?: LanguagePack | undefined;
  /** The host's paper. */
  page?: { size?: PrintPageSize | undefined; margin?: string | undefined } | undefined;
  /** The host's receipt, printed with the form; its `data` is what `{{$receipt.<path>}}` reads. */
  notice?: FormNotice | undefined;
  /**
   * The day of printing, `YYYY-MM-DD`, that `{{$date}}` prints; absent, the runtime's
   * `today()`, else the calendar day where the code runs.
   */
  today?: string | undefined;
}

/** One journey page of a print. */
export interface PrintSourcePage {
  pageId: string;
  title: string;
  description?: string | undefined;
  members: string[];
  /** Not on the person's path: only its components printed whatever the rules say print, with their notes. */
  offPath?: true;
}

/** What a print is made from: the read-only render output and what was read off the runtime with it. */
export interface PrintSource {
  output: RenderOutput;
  rendition: PrintRendition;
  mode: "interactive" | "readonly";
  locale: string;
  sources: TextSources;
  texts: FormTextCatalog | undefined;
  pack: LanguagePack | undefined;
  kinds: Readonly<Record<string, string>> | undefined;
  journeyKit: JourneyRenderKit;
  root: ComponentNode;
  /**
   * A journey's pages, when the runtime runs one and the kit can pick a page's components: the
   * person's path in order, and (for a live print) each page off it that holds a component
   * printed whatever the rules say, placed by the journey's own order and marked `offPath`.
   */
  pages: PrintSourcePage[] | undefined;
  title: string | undefined;
  page: PrintPageSetup;
  /**
   * The running header's and footer's slot texts, in the print's locale, placeholders not yet
   * read. `footer.end` is `undefined` for the engine's page number line, worded by {@link printModelOf}.
   */
  slots: { header: { start: string; end: string }; footer: { start: string; end: string | undefined } };
  /** What the slots' placeholders read. */
  slotScope: PrintSlotScope;
  notice: FormNotice | undefined;
}
