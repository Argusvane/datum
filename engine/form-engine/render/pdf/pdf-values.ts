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
import { isMaskedAnswerType } from "../core/answer-mask.js";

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

/**
 * Whether a component's answer is never printed back in clear (a `password`): read by its type,
 * which is its base engine type once the definition's `kinds` map was applied. A rendition and a
 * placeholder alike print the mask in its place.
 */
export function isMaskedPdfAnswer(model: Pick<RenderComponentModel, "type">): boolean {
  return isMaskedAnswerType(model.type);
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
 * An answer's text without the direction controls that reorder what is drawn around it: the explicit embeddings and overrides (U+202A to U+202E) are
 * removed, and so is any isolate (U+2066 to U+2069) that is not closed (or a closer that opens
 * nothing), because an open isolate runs on over the author's text after the answer. A balanced
 * isolate is the proper way to write mixed-direction text and stays. Author text is never passed
 * through here.
 */
export function stripAnswerBidi(text: string): string {
  if (!/[\u202A-\u202E\u2066-\u2069]/.test(text)) {
    return text;
  }
  const kept: string[] = [];
  const open: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code >= 0x202a && code <= 0x202e) {
      continue;
    }
    if (code >= 0x2066 && code <= 0x2068) {
      open.push(kept.length);
    } else if (code === 0x2069) {
      if (open.length === 0) {
        continue;
      }
      open.pop();
    }
    kept.push(char);
  }
  for (const at of open) {
    kept[at] = "";
  }
  return kept.join("");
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
  const whole = values[collectionPath];
  if (Array.isArray(whole) && whole.every((row) => isRecord(row))) {
    return whole.map((row) => ({ ...(row as Record<string, unknown>) }));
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
  return [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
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
