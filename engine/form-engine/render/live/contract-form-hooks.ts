/**
 * The binding contract's form-level hooks: the state a binding's own drawing of a journey page,
 * a Check answers list, the error summary, the receipt, the status line, the required note, the
 * language switcher and the chrome parts is handed. Types only (`contract.ts` re-exports them).
 */
import type { ReviewAction, ReviewRowStatus } from "../core/journey-review.js";
import type { FormNoticeKind } from "../../core/submission/form-notice.js";
import type { View } from "./contract-binding.js";
import type { FormBusy, Words } from "./contract-state.js";
import type { TemplateResult } from "./lit.js";

// ── Form-level hooks ───────────────────────────────────────────────────────────────────────

/** A journey page as the renderer resolved it for a binding to draw. */
export interface PageState {
  journeyId: string;
  pageId: string;
  /** Empty for a page that draws no heading. */
  title: string;
  description?: string;
  progress?: string;
  /** The id the heading must carry: focus goes to it after a page change. */
  headingId: string;
  /** The level the page's heading takes: the form's own (the host's `headingLevel`, 1 unless said), the page standing for the form. */
  headingLevel: number;
  back?: () => void;
  /** Continue, or Submit on the last page; absent on an exit page. */
  next?: () => void;
  backLabel: string;
  nextLabel: string;
  final: boolean;
  /** A Continue is being worked out: draw `aria-disabled`, never `disabled`. */
  busy: boolean;
  /** The words of the checking line while a server check is out. */
  checking?: string;
  /**
   * The page drawn is where the person was put after the page they asked for was refused: say so
   * politely (a status line with the `pageRedirected` words) under the heading, until the next move.
   */
  redirected?: boolean;
  words: Words;
}

/**
 * A link of a journey's Check answers page (`kind: "review"`): a row's Change, the card's Change,
 * or the "Enter {{label}}" that takes the place of a required answer not given. Draw an `<a>` with
 * `href`, showing `text`, then `hidden` in the design system's visually hidden span (when not
 * empty); when `reordered`, `text` is `aria-hidden` and `hidden` is the whole name. On a press,
 * `preventDefault()` then `go()`: the renderer opens the step (direction `"change"`).
 */
export interface ReviewLinkState extends ReviewAction {
  /** `#` and the heading id of the step it opens. */
  href: string;
  /** On a row (or card) in error: its `errorId`, for the link's `aria-describedby` (the summary focuses the link). */
  describedBy?: string;
  go(): void;
}

/** One answer of a Check answers page. Put `id` on the row's element: the error summary links to it, and focus comes back to it. */
export interface ReviewRowState {
  id: string;
  /** The answer's value path; unique within the list. */
  key: string;
  componentId: string;
  /** The step the answer is given on. */
  pageId: string;
  /** The row's wording (the page's `review.labels`, else the field's label). */
  label: string;
  /** The answer as text, lines split by `\n`; "Not provided" for a blank optional answer; empty when `missing`. */
  value: string;
  status: ReviewRowStatus;
  /** Its blocking errors, worded; drawn in the value cell, above the value, under `errorId`. */
  errors: readonly string[];
  errorId: string;
  /** Absent when the page says no Change links, on a `missing` row, on a card's row, and in a form that is not interactive. */
  change?: ReviewLinkState;
  /** On a `missing` row of an interactive form: the link drawn in the value's place. */
  enter?: ReviewLinkState;
}

/** One row of a data grid as a card: its title, its one Change, its fields as rows. Put `id` on the card's element. */
export interface ReviewCardState {
  id: string;
  key: string;
  /** The grid. */
  componentId: string;
  index: number;
  pageId: string;
  title: string;
  rows: readonly ReviewRowState[];
  /** The grid's own blocking errors (its row count), on its first card. */
  errors: readonly string[];
  errorId: string;
  change?: ReviewLinkState;
}

export type ReviewItemState = ({ kind: "row" } & ReviewRowState) | ({ kind: "card" } & ReviewCardState);

/** One step on the path: a heading over its answers. */
export interface ReviewSectionState {
  pageId: string;
  title: string;
  headingId: string;
  items: readonly ReviewItemState[];
}

/** A journey's Check answers list (`LiveBinding.review`), between the page's heading and its own content. */
export interface ReviewState {
  journeyId: string;
  pageId: string;
  sections: readonly ReviewSectionState[];
  /** A section heading's level: one under the page's heading (`PageState.headingLevel`). A card's title is one under it. */
  headingLevel: number;
  /** The hidden word read before an error ("Error:"); empty when unworded. */
  errorPrefix: string;
  /** Datum's own drawing of the list: wrap it, or return it for what the design system has no markup for. */
  content: View;
  words: Words;
}

/** One line of the error summary: the render output's entry, with where it links and how it focuses. */
export interface SummaryEntry {
  /** `#<control id>`. */
  href: string;
  targetPath: string;
  componentId: string;
  label: string;
  message: string | undefined;
  /** The line as Datum words it (`summaryEntry`). */
  text: string;
  /**
   * `message` is words written for this error by the form or its host (a field's, a container's
   * or the form's `messages`, the page's catalog, a message the error carries, an `error.<code>`
   * text of the form's translations or the page's texts), not a default wording (the engine's
   * own sentence, in English or translated, or a binding's language pack). A design system whose
   * summary lists a specific message alone and a generic one with its field's label (GOV.UK)
   * reads it.
   */
  authored: boolean;
  focus(): void;
}

export interface SummaryState {
  heading: string;
  /** Errors with no field on this page to go to, worded as text. */
  formEntries: ReadonlyArray<{ message: string; text: string }>;
  /** The id the summary's heading carries. */
  headingId: string;
  /** The level of the summary's heading: a level under the form's own (the host's `headingLevel`, 1 by default). */
  headingLevel: number;
  /**
   * The second copy of a summary placed at both ends: a visual echo with no alert role (the top
   * copy is the alert), never the place focus goes to. Its `headingId` is its own.
   */
  echo?: boolean;
  locale: string;
  words: Words;
}

/**
 * The host's receipt after a delivered submission, resolved for a binding to draw: the texts
 * already in the form's language, the kind said once for assistive technology, and whether this
 * copy is the visual echo of a receipt placed at both ends.
 */
export interface FormNoticeState {
  kind: FormNoticeKind;
  title?: string;
  message?: string;
  details: ReadonlyArray<{ label: string; value: string }>;
  /** The second copy of a receipt placed at both ends: aria-hidden, no role, never focused. */
  echo: boolean;
  /** An error receipt on the draw that first shows it: an alert. Every other draw of it is a status. */
  assertive: boolean;
  /** The level of the title: a level under the form's own heading. */
  headingLevel: number;
  /** The kind said once for assistive technology ("Success: "); empty where the form words none. */
  kindWord: string;
  words: Words;
}

/** The line that says a submission is in flight; `echo` is the second copy of one placed at both ends. */
export interface FormStatusState {
  message: string;
  echo: boolean;
  words: Words;
}

/** The sentence above the fields that explains the required marker ("Fields marked with * are required"). */
export interface RequiredNoteState {
  note: string;
  words: Words;
}

export interface LanguageSwitcherState {
  current: string;
  locales: ReadonlyArray<{ code: string; label: string }>;
  /** The control's label, worded for the page ("Language"); the part's own when the author gave one. */
  label: string;
  /** Keep the label for assistive technology only. */
  hideLabel: boolean;
  /** An id unique within the form for the control: what a label's `for` names. */
  controlId: string;
  /**
   * Switches the form to `code` (the runtime decides, and reports `datum-locale-applied` or
   * `datum-locale-rejected`). `false` when the form refused: put a select back to `current`.
   */
  switchTo(code: string): boolean;
  words: Words;
}

/** A picture part: its URL already checked, its text alternative resolved (empty for a decorative picture). */
export interface ChromeImage {
  src: string;
  alt: string;
  href?: string;
  width?: number;
  height?: number;
}

/**
 * A chrome part (header, footer, title, the form's own buttons) as the renderer resolved it: the
 * part's type, what it says, and `content`, the renderer's own drawing of it. An adapter draws
 * the part from the members its type carries, or wraps `content`.
 */
export interface ChromeState {
  /** The part's type: `language-switcher`, `image`, `heading`, `text`, `html`, `form-title`, `form-description`, `group`. */
  part: string;
  region: "header" | "footer";
  locale: string;
  dir: "ltr" | "rtl";
  busy: FormBusy | undefined;
  words: Words;
  /**
   * The form's own heading level, its place in the page's outline (the host's `headingLevel`, 1
   * unless said): the level a part that heads itself takes (a design system's header drawing the
   * form's name), and the one a heading under the form sits below. A `heading` or `form-title`
   * part's own level is `level`.
   */
  headingLevel: number;
  /** The resolved text of a `heading`, `text`, `form-title` or `form-description`. */
  text?: string;
  /** A heading's or the form title's level. */
  level?: 1 | 2 | 3;
  /** A `form-title` over a journey page's own heading: drawn as the caption, never a second heading. */
  caption?: boolean;
  image?: ChromeImage;
  /** An `html` part's markup, through the allowlist (`sanitizeStaticHtml`). */
  html?: string;
  /** A `group`: how it spreads its parts along the row, and lines them up across it. */
  justify?: "start" | "center" | "end" | "space-between";
  verticalAlign?: "start" | "center" | "end";
  /** The part's own content, drawn by the renderer. */
  content: View;
}

export interface ChromeAdapter {
  template(state: ChromeState): TemplateResult;
}
