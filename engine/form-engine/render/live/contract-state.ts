/**
 * The binding contract's state: the form's words, the form as one draw sees it, what the
 * renderer resolves about each field (common and per engine type), and how a field reports what
 * the person did. Types only (`contract.ts` re-exports them).
 */
import type { FormTextResolver } from "../../core/localization/form-texts.js";
import type { FieldKind } from "../../registry/kinds.js";
import type { RenderComponentModel } from "../core/component-model.js";
import type { PresentationReveal } from "../core/presentation-tree.js";

// ── Words ──────────────────────────────────────────────────────────────────────────────────

/**
 * The form's words for the locale, layered as the engine layers them: the host's texts, the
 * form's `texts` translations, the binding's language pack, then the engine's English. What an
 * adapter calls for a word it draws itself ("(optional)", a date's "Day", a notice's
 * "Warning: "); no word is written into a template.
 */
export type Words = FormTextResolver;

// ── Form state ─────────────────────────────────────────────────────────────────────────────

/** How a whole form is drawn: live; read-only (looks live, takes nothing, no summary); disabled (greyed out). */
export type LiveMode = "interactive" | "readonly" | "disabled";

/** What the form is busy with: the renderer sets `aria-busy` on the form, and button adapters draw `aria-disabled`. */
export type FormBusy = "submitting" | "validating" | "navigating";

/** The form as a whole, as one draw sees it. */
export interface FormDrawState {
  mode: LiveMode;
  locale: string;
  dir: "ltr" | "rtl";
  busy: FormBusy | undefined;
  colorScheme: "light" | "dark";
  /**
   * The form is being printed (`LiveContext.setPrinting`): a container that pages its content
   * (steps, tabs) draws every panel, headed and in order, with no indicator or buttons.
   */
  printing: boolean;
  words: Words;
}

// ── Field state ────────────────────────────────────────────────────────────────────────────

/** A warning or info message on a field: never blocking, never in the summary, never drawn as an error. */
export interface FieldNotice {
  code: string;
  severity: "warning" | "info";
  message: string;
}

/** Where a field drawn in a row of a collection sits. */
export interface FieldRow {
  /** 0-based. */
  index: number;
  /** The row's label ("Row 2", "Child 2"). */
  label: string;
  /** The row's stable identity, when the runtime keeps one. */
  rowKey?: string;
  collectionPath: string;
  /** The collection-bound container's component id. */
  ownerId: string;
}

/** Where a field's choices come from a data source that has not answered, failed, or was cut to the cap. */
export type FieldSource = "loading" | "error" | "truncated";

/**
 * What the renderer has resolved about one field, common to every adapter. Ids are the engine's
 * (`AccessibilitySemantics`); `describedBy` lists only ids this field's drawing carries (an id
 * for a capability the adapter answers `none` is left out).
 */
export interface FieldState {
  /** The instance: the component id, or a row-scoped key inside a row. Instances, wrappers and hooks go by it. */
  key: string;
  componentId: string;
  /** The type written on the component. */
  type: string;
  /** The engine type it is read as (itself for an engine type). */
  base: string;
  /** How its answer reads; absent for a type that holds no answer (a button, static HTML, an image). */
  kind?: FieldKind;
  /** The control's id: what a label's `for` names. */
  id: string;
  /** A name for a control that wants one (a radio group's shared name): unique per instance. */
  name: string;
  /** Where the answer is stored. */
  valuePath: string;
  label: string;
  labelId: string;
  hideLabel: boolean;
  /** Help text: the description (and what the renderer folds in for a capability the adapter answers `degraded`). */
  hint?: string;
  /** The id the hint must carry; present with `hint`. */
  hintId?: string;
  /**
   * On a journey page, the line saying the value is worked out from other answers (the
   * `workedOut` form text): an adapter answering `workedOut` `drawn` draws it as its own
   * element carrying `workedOutId`, which `describedBy` names after the hint. Otherwise the
   * renderer draws it in the field's wrapper after the adapter's drawing (`none`), or folds it into
   * the hint (`degraded`, for a component that words its own description).
   */
  workedOut?: string;
  /** The id the worked-out line carries; present with `workedOut`. */
  workedOutId?: string;
  /** The stored answer as text: `""` for no answer and for an answer that is no scalar. */
  value: string;
  /** The stored answer as it is. */
  answer: unknown;
  required: boolean;
  readOnly: boolean;
  disabled: boolean;
  /** A blocking error is shown on the field: what `aria-invalid` says. Warnings and info never set it. */
  invalid: boolean;
  /** The blocking errors, worded, when the form shows errors on fields; empty otherwise. */
  errors: readonly string[];
  /** `errors` joined, for a component that takes one message. */
  message?: string;
  /** The id the error message must carry; present when `errors` is not empty. */
  errorId?: string;
  /** Warnings and info, worded. */
  notices: readonly FieldNotice[];
  /** The id the notices must carry (`${id}__notice`); present when `notices` is not empty. */
  noticeId?: string;
  /** The ids that describe the control, in the engine's order: description, worked-out line, notices, count, error. */
  describedBy: readonly string[];
  /** An async check covering this field's answer is running. */
  pending: boolean;
  /** The state of a data source the field's choices come from, when it is not plainly answered. */
  source?: FieldSource;
  /** The form is busy (a submit, a whole-form check, a page change): a button draws `aria-disabled`. */
  busy: FormBusy | undefined;
  /** A counted field holds more characters than its limit. */
  overLimit: boolean;
  locale: string;
  dir: "ltr" | "rtl";
  /** The author's classes (`configuration.cssClass`); the renderer puts them on the field's wrapper. */
  classNames: readonly string[];
  /** In a row of a collection: which row. */
  row?: FieldRow;
  /** The tabs and steps that must be open for the field to be seen, outermost first. */
  reveal: readonly PresentationReveal[];
  mode: LiveMode;
  words: Words;
  /**
   * One of the component's own configuration texts (`configuration[property]`, a string in the
   * form's default language) worded for the locale: the form's translation at
   * `components › <id> › <property>`, the host catalog's over it, else the authored string. What a plugin's or a binding's adapter draws for a property of its own type (a
   * card's `title`); `undefined` when the component authors no such text.
   */
  text(property: string): string | undefined;
  /** The engine's model, for what no state member carries (a plugin type's own configuration). */
  model: RenderComponentModel;
}

/** A counted field's figures and the words Datum uses for them. */
export interface CharacterCount {
  max: number;
  count: number;
  /** Negative when over. */
  left: number;
  over: boolean;
  /** "You can enter up to 200 characters": told to assistive technology with the hint. */
  limit: string;
  /** The id the limit sentence carries (`describedBy` holds it). */
  limitId: string;
  /** "180 characters left" / "3 characters over limit": the visible count, and what is announced. */
  status: string;
}

/** A text box. */
export interface TextFieldState extends FieldState {
  placeholder?: string;
  prefix?: string;
  suffix?: string;
  tooltip?: string;
  characterCount?: CharacterCount;
  autocomplete?: string;
  inputMode?: string;
  spellcheck?: boolean;
  /** Hints for the browser; Datum runs the checks. Never written as `maxlength`. */
  minLength?: number;
  maxLength?: number;
  pattern?: string;
}

export interface TextareaFieldState extends TextFieldState {
  /** How many lines the box opens with. */
  rows?: number;
}

export interface NumberFieldState extends TextFieldState {
  min?: number;
  max?: number;
  step?: number;
  /**
   * Whether `text` in a text box drawn for this number already stands for the stored answer
   * (`value` itself, or text the renderer reads with the form's locale as the stored number:
   * "1,000" for 1000, "2,5" in French for 2.5, "0002" for 2). Such a box is left as typed, so the
   * caret keeps its place; any other text is replaced with `value`. The renderer's reading, the
   * one `on.input(text, { typed: "number" })` stores with.
   */
  standsFor(text: string): boolean;
}

/** One choice. `id` is unique per option, for a label's `for` and a hint's id. */
export interface ChoiceOption {
  id: string;
  value: string;
  label: string;
  hint?: string;
  hintId?: string;
  /** Checked (radio, checkbox) or selected (select). */
  checked: boolean;
}

/** A choice of one: radios. */
export interface RadioFieldState extends FieldState {
  options: readonly ChoiceOption[];
}

/** A choice of one from a list that drops down. */
export interface SelectFieldState extends FieldState {
  options: readonly ChoiceOption[];
  /** The empty first option's words. */
  emptyLabel: string;
  placeholder?: string;
}

/**
 * Any number of choices. Datum stores one boolean per option; `selected` is the chosen values,
 * and the adapter reports the list back with `on.input`.
 */
export interface CheckboxesFieldState extends FieldState {
  options: readonly ChoiceOption[];
  selected: readonly string[];
}

/** A single checkbox. */
export interface CheckboxFieldState extends FieldState {
  checked: boolean;
}

/** A date's three parts as typed, each possibly empty. */
export interface DateParts {
  year: string;
  month: string;
  day: string;
}

/**
 * A date. Datum stores a whole `YYYY-MM-DD` or nothing; `parts` is what the boxes show, which
 * for a date typed in part is what was typed, not the empty answer stored.
 */
export interface DateFieldState extends FieldState {
  parts: DateParts;
  /**
   * The parts a date typed in part still lacks, in the order the adapter drawing it puts them
   * (`LiveBinding.dateOrder` of the binding that adapter came from; focus goes to the first).
   */
  missingParts: readonly DatePartName[];
}

/** One part of a date. */
export type DatePartName = keyof DateParts;

/** One stored attachment of a file field. */
export interface FileItem {
  id: string;
  name: string;
  size?: number;
  type?: string;
  /** The bytes are in the answer itself (base64), so the name can be offered as a download (`on.download`). */
  downloadable?: boolean;
}

/** A file field. */
export interface FileFieldState extends FieldState {
  files: readonly FileItem[];
  multiple: boolean;
  accept?: string;
}

/** A button. */
export interface ButtonFieldState extends FieldState {
  action: string | undefined;
  variant?: string;
  size?: string;
}

// ── Field events ───────────────────────────────────────────────────────────────────────────

/** How `on.input` hears a value. */
export interface FieldInputOptions {
  /** Written while the person types: the runtime hears a commit only when the field is left. */
  interim?: boolean;
  /**
   * With an empty value: a native number box holds text the browser could not read, or a native
   * date box holds a date it could not read (typed in part: a day and a month, no year).
   */
  badInput?: boolean;
  /**
   * `"number"`: the value is the text as typed in a text box drawn for a number field (a design
   * system's text input asking for a number keyboard), and the renderer reads it with the form's
   * locale, as Datum's own text-drawn number does: "1,000" and "1 000" are 1000, "2,5" in French
   * is 2.5. Text that reads as a number is stored as that number, an emptied box as the empty
   * string, and anything else as typed, so validation says "number" ("abc"). Pair it with
   * {@link NumberFieldState.standsFor} when the value is written back into the box. A binding
   * never reads the text itself: the reading is the renderer's, the same under every binding.
   * A native `type="number"` box reports its own number and needs none of this.
   */
  typed?: "number";
}

/**
 * How a field reports what the person did. The renderer drops every write (`input`, `parts`,
 * `commit`, `files`, `remove`) while the form is not live or the field is read-only or disabled,
 * and draws the stored answer back.
 */
export interface FieldEvents {
  /**
   * A new value, in the type the field reports (a string; a number for a number box; the chosen
   * values for checkboxes). `interim` while typing. `badInput` with an empty value: the box
   * holds text the browser could not read as a number, or a date it could not read, so
   * validation says "number" or "date" rather than "required". `typed: "number"` with the text as typed in a text box drawn for a
   * number: the renderer reads it (see {@link FieldInputOptions.typed}).
   */
  input(value: unknown, options?: FieldInputOptions): void;
  /**
   * A date's parts as typed: the renderer composes the answer, keeps a date typed in part, and
   * tells validation what is missing. `interim` while a box is being typed in, like `input`.
   */
  parts(parts: DateParts, options?: { interim?: boolean }): void;
  /**
   * The field was left or its value settled. The runtime hears it as a commit only when the
   * field was being typed in (an interim write came before), and the leave-field check
   * (`validatePath`, per the form's `validateOn`) runs either way.
   */
  commit(): void;
  /**
   * Files picked or dropped (a file field). The adapter reads `input.files` into an array, calls
   * this, and clears the input, so picking the same file again is heard.
   */
  files?(files: readonly File[]): void;
  /** An attachment removed (a file field). */
  remove?(id: string): void;
  /** An attachment asked for (a file field); allowed read-only. */
  download?(id: string): void;
}
