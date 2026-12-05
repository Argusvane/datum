/**
 * Turning a component's value into what a PDF prints.
 *
 * The read-only rendition's `displayValue` is not enough here: it stringifies a select's stored
 * value rather than showing its option label, and JSON-encodes anything that is not a string.
 * A PDF is read by someone with no form to look at, so it needs the label the person chose,
 * the checkboxes they ticked, and the names of the files they attached.
 */
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import type { LocalizedText } from "../../core/schema/contracts.js";
import { formatFileSize, readFileAttachments } from "../../core/schema/file-upload.js";
import { buildRowKeys, collectionPathOf } from "../../core/tree/data-scope.js";
import type { RenderComponentModel } from "../core/component-model.js";
import { scalarText } from "../core/scalar-text.js";
import { isRecord } from "../../core/util/values.js";

export interface PdfChoiceItem {
  value: string;
  label: string;
  checked: boolean;
  /** The option's hint (`InlineOption.description`), for a rendition with room for a second line. */
  description?: string;
}

export interface PdfFormattedValue {
  /** The value as text: option labels, joined lists, file names. Empty for no value. */
  text: string;
  /** For a choice component, every option with the picked ones marked. */
  items?: PdfChoiceItem[];
  /** For a single checkbox, whether it is ticked. */
  checked?: boolean;
  /** True when direction controls typed into the answer were removed ({@link stripAnswerBidi}); absent otherwise. */
  bidiStripped?: true;
  /** True when there is nothing to print. */
  empty: boolean;
}

export interface PdfValueTexts {
  yes: string;
  no: string;
}

/** Component types whose value is a yes or a no: the checkbox, and the `boolean` field a host registers. */
const YES_NO_TYPES = new Set(["checkbox", "boolean"]);

function isLocalizedObject(value: unknown): value is LocalizedText & object {
  return isRecord(value) && typeof value.default === "string";
}

const DEFAULT_TEXTS: PdfValueTexts = { yes: "Yes", no: "No" };

const CHOICE_TYPES = new Set(["select", "radio", "checkboxes", "multiselect"]);

/**
 * No answer given, as validation reads one (`isEmptyValue`) and print words it: text of spaces
 * alone and a number that is not finite are no answer, so the theme's empty word stands in their
 * place rather than blank space or `NaN`.
 */
function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (typeof value === "number" && !Number.isFinite(value)) ||
    (Array.isArray(value) && value.length === 0)
  );
}

function labelFor(model: RenderComponentModel, raw: unknown): string {
  const key = scalarText(raw);
  const item = model.optionState.items.find((candidate) => candidate.value === key);
  return item ? item.label : key;
}

/** The option values a choice component's value picks: one, several, or the ticked keys of a checkboxes object. */
function pickedValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry) => entry !== undefined && entry !== null).map(scalarText);
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, picked]) => picked === true)
      .map(([key]) => key);
  }
  return isEmptyValue(value) ? [] : [scalarText(value)];
}

/**
 * Every invisible direction character: the embeddings and overrides (U+202A to U+202E), the
 * isolates (U+2066 to U+2069), and the marks (U+200E, U+200F and the Arabic letter mark U+061C);
 * and every C0 and C1 control but the tab, the line feed and the carriage return. The information
 * separators U+001C to U+001E are paragraph separators to the bidirectional algorithm (class B)
 * and U+001F a segment separator (class S): either would end an answer's isolate early and let
 * its direction run on over the author's text. No control prints anything an answer needs.
 */
const ANSWER_BIDI_CONTROLS =
  // eslint-disable-next-line no-control-regex -- the controls are what this removes
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/**
 * An answer's text without the invisible direction characters and the stray controls ({@link ANSWER_BIDI_CONTROLS}):
 * an answer's direction comes from the letters a reader can see. A mark or an isolate, balanced
 * or not, would make the page show the answer's own digits in another order than the data holds,
 * and an open one would run on over the author's text after it. The kernel lays every answer out
 * as an isolate besides (`PdfTextRun.isolate`), so even a visible right-to-left letter cannot
 * reorder the author's words. Author text is never passed through here.
 */
export function stripAnswerBidi(text: string): string {
  return text.replace(ANSWER_BIDI_CONTROLS, "");
}

/** What follows an answer cut to `limits.answerChars`: the reader sees that the rest was left out. */
export const PDF_CUT_MARKER = " […]";

/**
 * An answer's text cut to `limit` characters, followed by {@link PDF_CUT_MARKER} when anything
 * was left out: no lone high surrogate at the cut, and stripped of direction controls again (a
 * cut can leave open an isolate the whole text closed). `cut` says whether it was shortened.
 */
export function cutPdfAnswer(text: string, limit: number): { text: string; cut: boolean; bidiStripped: boolean } {
  if (text.length <= limit) {
    return { text, cut: false, bidiStripped: false };
  }
  const head = text.slice(0, Math.max(0, limit)).replace(/[\uD800-\uDBFF]$/, "");
  const balanced = stripAnswerBidi(head);
  return { text: balanced + PDF_CUT_MARKER, cut: true, bidiStripped: balanced !== head };
}

/**
 * Formats one component's value for paper. `value` left out is the model's own; a repeating
 * region passes the row's value for the same component instead, and a row with no answer at
 * the field's key passes `undefined`, which is no answer — never the model's own value, which
 * for a row's field is whatever sits at the same bare key outside the collection. The text never
 * carries the direction controls of {@link stripAnswerBidi}; `bidiStripped` says some were removed.
 */
export function formatPdfValue(
  model: RenderComponentModel,
  texts: PdfValueTexts = DEFAULT_TEXTS,
  ...given: [value?: unknown, locale?: string]
): PdfFormattedValue {
  const value = given.length > 0 ? given[0] : model.value;
  const locale = given[1];
  const formatted = formatPdfValueRaw(model, texts, value, locale);
  if (YES_NO_TYPES.has(model.type)) {
    return formatted;
  }
  const text = stripAnswerBidi(formatted.text);
  return text === formatted.text ? formatted : { ...formatted, text, bidiStripped: true };
}

function formatPdfValueRaw(
  model: RenderComponentModel,
  texts: PdfValueTexts,
  value: unknown,
  locale: string | undefined
): PdfFormattedValue {
  if (YES_NO_TYPES.has(model.type)) {
    const checked = value === true || value === "true";
    return { text: checked ? texts.yes : texts.no, checked, empty: false };
  }

  if (CHOICE_TYPES.has(model.type) || model.optionState.items.length > 0) {
    const picked = pickedValues(value);
    const items: PdfChoiceItem[] = model.optionState.items.map((item) => ({
      value: item.value,
      label: item.label,
      checked: picked.includes(item.value),
      ...(item.description ? { description: item.description } : {})
    }));
    const labels = picked.map((entry) => labelFor(model, entry));
    return { text: labels.join(", "), items, empty: picked.length === 0 };
  }

  if (model.type === "file") {
    const attachments = readFileAttachments(value);
    if (attachments.length > 0) {
      return {
        text: attachments.map((attachment) => `${attachment.name} (${formatFileSize(attachment.size)})`).join(", "),
        empty: false
      };
    }
    return { text: "", empty: true };
  }

  if (isEmptyValue(value)) {
    return { text: "", empty: true };
  }
  if (typeof value === "string") {
    return { text: value, empty: false };
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return { text: String(value), empty: false };
  }
  if (Array.isArray(value)) {
    return { text: value.map((entry) => formatPlain(entry)).join(", "), empty: false };
  }
  if (isLocalizedObject(value)) {
    // An answer a host's field stores as `{ default, locales }` is the filler's data, not a text of
    // the definition: the reader gets their language's words, not the object.
    // A locale entry that is not text (a stored draft can hold anything) falls back to the default.
    const resolved = resolveLocalizedText(value, locale ?? "en");
    const text = typeof resolved === "string" ? resolved : value.default;
    return { text, empty: text.trim() === "" };
  }
  return { text: formatPlain(value), empty: false };
}

function formatPlain(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * A value that is not attached to any component (a template path, an expression result), as text.
 * Uploaded files read as their names and sizes, as a file field's answer does: never the
 * envelope, whose bytes would print.
 */
export function formatPdfPlainValue(value: unknown): string {
  const files = readFileAttachments(value);
  if (files.length > 0 && (!Array.isArray(value) || files.length === value.length)) {
    return stripAnswerBidi(files.map((file) => `${file.name} (${formatFileSize(file.size)})`).join(", "));
  }
  if (Array.isArray(value)) {
    return stripAnswerBidi(value.map((entry) => formatPlain(entry)).join(", "));
  }
  return stripAnswerBidi(formatPlain(value));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The most characters of an answer, a file name or an error a PDF warning or report quotes. */
export const PDF_MESSAGE_ECHO_CHARS = 200;

/**
 * A text a warning or a report quotes — an answer, a file name, an error's own message — cut to
 * `limit` characters (default {@link PDF_MESSAGE_ECHO_CHARS}) with ` […]`, never between the two
 * halves of a surrogate pair: an answer of any length makes a warning of bounded length.
 */
export function pdfMessageText(text: string, limit: number = PDF_MESSAGE_ECHO_CHARS): string {
  if (text.length <= limit) {
    return text;
  }
  const last = text.charCodeAt(limit - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit;
  return `${text.slice(0, end)}${PDF_CUT_MARKER}`;
}

/** An error, thrown by whatever the PDF ran, as a warning quotes it: its message, cut ({@link pdfMessageText}). */
export function pdfErrorText(error: unknown): string {
  return pdfMessageText(error instanceof Error ? error.message : String(error));
}

/**
 * The rows of a collection as the form state stores them — flat `collectionPath[i].field` keys
 * (see `FormStateStore.replaceCollectionValues`) — rebuilt as one object per row, in index
 * order with no gaps. A value stored whole as an array of objects under the path is accepted
 * too, which is how a submission hands rows back.
 */
export function readCollectionRows(
  values: Record<string, unknown>,
  collectionPath: string
): Array<Record<string, unknown>> {
  return readCollectionEntries(values, collectionPath).map((entry) => entry.row);
}

/**
 * {@link readCollectionRows} with each row's entry index: the `i` its keys are stored under
 * (`items[2]` for a row after a gap), its position for a value stored whole as an array. What
 * a row's per-entry state is keyed by (`FormRuntime.rowState`, the fold's `rows`).
 */
export function readCollectionEntries(
  values: Record<string, unknown>,
  collectionPath: string
): Array<{ index: number; row: Record<string, unknown> }> {
  const whole = values[collectionPath];
  if (Array.isArray(whole) && whole.every((row) => isRecord(row))) {
    return whole.map((row, index) => ({ index, row: { ...(row as Record<string, unknown>) } }));
  }
  const pattern = new RegExp(`^${escapeRegExp(collectionPath)}\\[(\\d+)\\]\\.(.+)$`);
  const byIndex = new Map<number, Record<string, unknown>>();
  for (const [key, value] of Object.entries(values)) {
    const match = pattern.exec(key);
    if (!match) {
      continue;
    }
    const index = Number(match[1]);
    const field = match[2]!;
    const row = byIndex.get(index) ?? {};
    row[field] = value;
    byIndex.set(index, row);
  }
  return [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([index, row]) => ({ index, row }));
}

/**
 * The components a placeholder or a mapping names by path. A path is a component's id, its value
 * path outside any collection (`applicant.email`), or an entry's field at
 * `<collection path>[<index>].<key within the entry>` (`items[0].note`): the field of the
 * collection's entries the key names, whose answer the caller reads at that path. The first
 * component at a path keeps it, so a keyed field cannot shadow another by accident.
 */
export class PdfModelIndex {
  private readonly byId = new Map<string, RenderComponentModel>();
  private readonly byPath = new Map<string, RenderComponentModel>();
  /** Collection path -> the fields of its entries by key within an entry, built on first use. */
  private readonly byCollection = new Map<string, Map<string, RenderComponentModel>>();

  public constructor(models: Iterable<RenderComponentModel>) {
    for (const model of models) {
      if (!this.byId.has(model.id)) {
        this.byId.set(model.id, model);
      }
      // A field inside a repeating section is not stored at its value path (its entries are).
      if (model.rowKey === undefined && !this.byPath.has(model.valuePath)) {
        this.byPath.set(model.valuePath, model);
      }
    }
  }

  /** The component an id or a value path outside any collection names. */
  public named(path: string): RenderComponentModel | undefined {
    return this.byId.get(path) ?? this.byPath.get(path);
  }

  /** The component a path names: by id, by value path, or an entry's field by its indexed path. */
  public at(path: string): RenderComponentModel | undefined {
    const direct = this.named(path);
    if (direct) {
      return direct;
    }
    const entry = /^(.+?)\[(\d+)\]\.(.+)$/.exec(path);
    return entry ? this.rowField(entry[1]!, entry[3]!) : undefined;
  }

  /** The field of a repeating section's entries that `key` (its key within an entry) names, by the section's collection path. */
  public rowField(collectionPath: string, key: string): RenderComponentModel | undefined {
    let byKey = this.byCollection.get(collectionPath);
    if (!byKey) {
      byKey = new Map();
      for (const model of this.byId.values()) {
        if (collectionPathOf(model.node) !== collectionPath) {
          continue;
        }
        const rowKeys = buildRowKeys({
          id: "__row",
          type: "form",
          configuration: {},
          children: { content: [model.node] }
        });
        for (const [id, rowKey] of rowKeys) {
          const field = this.byId.get(id);
          if (field && !byKey.has(rowKey)) {
            byKey.set(rowKey, field);
          }
        }
      }
      this.byCollection.set(collectionPath, byKey);
    }
    return byKey.get(key);
  }
}
