/**
 * Value and type checks: the field-constraint semantics of `validation/core/field-constraints.ts`
 * (patterns, length limits, file attachments, number and date bounds, row counts) mirrored for
 * the kernel, the readings of a section's rows they walk, and the wording of the texts they
 * carry through the definition's translations. `kernelIsEmptyValue` travels in
 * `ANSWER_KIND_FUNCTIONS` (`core/schema/answer-kinds.ts`).
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_FIELD_CONSTRAINT_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import { kernelIsPlainRecord, kernelRegexTooDeep, kernelRegexRisky } from "../../../core/expressions/compile.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import {
  kernelRecord,
  kernelEntryKeyParts,
  kernelFoldHoldsOwnAnswer,
  kernelOwn,
  kernelJsonValue
} from "../../../core/state/submittable-fold.js";
import type { EffectiveNodeState } from "../../../core/state/effective-state.js";
import type { FormulaErrorPolicy } from "../../../core/expressions/expression.js";
import { kernelKindBase } from "../../../core/schema/component-kinds.js";
import {
  kernelAnswerBounds,
  kernelIsEmptyValue,
  kernelAnswerIsWrongShape,
  kernelAnswerKindCode,
  kernelAnswerBoundCode
} from "../../../core/schema/answer-kinds.js";
import {
  kernelCollectionPathOf,
  kernelDataKeyOf,
  kernelIsDataScopeContainer,
  kernelValuePaths,
  kernelResolveDataGridRowBounds,
  kernelDataGridRowBounds,
  kernelRowsCap,
  kernelRowListPaths,
  kernelConfigurationOf
} from "./data-scope.js";
import { kernelPreparedGet, type KernelPrepared } from "./prepared.js";
import type { KernelLog, KernelValidationError } from "../portable-kernel.js";

/**
 * Where a text lives in a definition's `translations`, as `TextAddress`
 * (core/localization/translations.ts) names it: a kind (`form`, `components`, `chrome`,
 * `journeys`, `pdf`, `texts`), the owner's id (none for `form`), then the property segments, never an index.
 */
export interface KernelTextAddress {
  kind: string;
  owner?: string | undefined;
  path: readonly string[];
}

/**
 * Mirrors `isSafeSegment` (core/localization/translations.ts): a key the
 * translations map may hold, a non-empty string that is not `__proto__`, `constructor` or
 * `prototype`. The kernel carries its own copy, as it carries every reading it shares with the
 * browser: the sandbox program splices the kernel's functions, not the localization modules.
 */
export function kernelIsSafeSegment(segment: unknown): boolean {
  return (
    typeof segment === "string" &&
    segment.length > 0 &&
    segment !== "__proto__" &&
    segment !== "constructor" &&
    segment !== "prototype"
  );
}

/**
 * Mirrors `matchLocaleKey` (core/localization/translations.ts): which of the map's locale keys
 * serves `locale`, the whole tag (`exact`) or its primary subtag (none when the tag is already
 * primary). Tags compare case-insensitively with `_` read as `-`; a key spelled exactly as asked
 * wins over another spelling of the same tag; an unsafe key is never one.
 */
export function kernelTranslationLocaleKey(
  map: Record<string, unknown>,
  locale: string,
  exact: boolean
): string | undefined {
  const normalized = locale.replace(/_/g, "-").toLowerCase();
  let wanted = normalized;
  if (!exact) {
    const primary = normalized.split(/[-_]/)[0];
    wanted = primary !== undefined && primary.length > 0 ? primary : normalized;
    if (wanted === normalized) {
      return undefined;
    }
  }
  if (exact && Object.prototype.hasOwnProperty.call(map, locale) && kernelIsSafeSegment(locale)) {
    return locale;
  }
  const keys = Object.keys(map);
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k] as string;
    if (kernelIsSafeSegment(key) && key.replace(/_/g, "-").toLowerCase() === wanted) {
      return key;
    }
  }
  return undefined;
}

/**
 * Mirrors `mapText` (core/localization/translations.ts): the text of the entry `{ text, source }`
 * at `keys` under the map's locale `key`, read by own properties only (an option valued
 * `toString` is not the method); an empty text is no text.
 */
export function kernelTranslationText(
  map: Record<string, unknown>,
  key: string | undefined,
  keys: readonly string[]
): string | undefined {
  if (key === undefined) {
    return undefined;
  }
  let cursor: unknown = map[key];
  for (let k = 0; k < keys.length; k += 1) {
    if (!kernelIsPlainRecord(cursor) || !Object.prototype.hasOwnProperty.call(cursor, keys[k] as string)) {
      return undefined;
    }
    cursor = cursor[keys[k] as string];
  }
  if (!kernelIsPlainRecord(cursor) || typeof cursor.text !== "string" || typeof cursor.source !== "string") {
    return undefined;
  }
  return cursor.text !== "" ? cursor.text : undefined;
}

/**
 * Mirrors `catalogText` (core/localization/translations.ts): the host catalog's string at `keys`
 * under its locale `key`, read by own properties only. A catalog leaf is a plain string (the map's
 * entries are `{ text, source }`); an empty string is no text.
 */
export function kernelCatalogText(
  catalog: Record<string, unknown>,
  key: string | undefined,
  keys: readonly string[]
): string | undefined {
  if (key === undefined) {
    return undefined;
  }
  let cursor: unknown = catalog[key];
  for (let k = 0; k < keys.length; k += 1) {
    if (!kernelIsPlainRecord(cursor) || !Object.prototype.hasOwnProperty.call(cursor, keys[k] as string)) {
      return undefined;
    }
    cursor = cursor[keys[k] as string];
  }
  return typeof cursor === "string" && cursor !== "" ? cursor : undefined;
}

/**
 * Mirrors `resolveText` (core/localization/translations.ts) over the run
 * context's two sources, in the browser's order: the host `catalog`'s exact locale, the definition's
 * `translations` exact locale, the catalog's primary subtag, the map's primary subtag, then
 * `defaultText`. So `fr` serves `fr-CA`, but the map's own `fr-CA` beats a catalog's `fr`. The
 * catalog is the optional run-context key `catalog`, absent when the host
 * has none: the map alone. A source that is not a record
 * is skipped (its rungs read as no text), an address with an unknown kind, an unsafe owner or
 * segment, or no path, is read as no translation: the default, never a throw.
 */
export function kernelResolveText(
  defaultText: string,
  address: KernelTextAddress,
  locale: string,
  translations: unknown,
  catalog?: unknown
): string {
  const map = kernelIsPlainRecord(translations) ? translations : undefined;
  const host = kernelIsPlainRecord(catalog) ? catalog : undefined;
  if (
    (map === undefined && host === undefined) ||
    !kernelIsPlainRecord(address) ||
    !Array.isArray(address.path) ||
    address.path.length === 0
  ) {
    return defaultText;
  }
  const kind = address.kind;
  if (
    kind !== "form" &&
    kind !== "components" &&
    kind !== "chrome" &&
    kind !== "journeys" &&
    kind !== "pdf" &&
    kind !== "texts"
  ) {
    return defaultText;
  }
  if (kind === "form" ? address.owner !== undefined : !kernelIsSafeSegment(address.owner)) {
    return defaultText;
  }
  const keys: string[] = kind === "form" ? ["form"] : [kind, address.owner as string];
  for (let p = 0; p < address.path.length; p += 1) {
    if (!kernelIsSafeSegment(address.path[p])) {
      return defaultText;
    }
    keys.push(address.path[p] as string);
  }
  for (let rung = 0; rung < 2; rung += 1) {
    const exact = rung === 0;
    if (host !== undefined) {
      const text = kernelCatalogText(host, kernelTranslationLocaleKey(host, locale, exact), keys);
      if (text !== undefined) {
        return text;
      }
    }
    if (map !== undefined) {
      const text = kernelTranslationText(map, kernelTranslationLocaleKey(map, locale, exact), keys);
      if (text !== undefined) {
        return text;
      }
    }
  }
  return defaultText;
}

/** Mirrors `compilePattern`: anchored, unicode, `null` for an uncompilable source. The kernel
 * logs such a pattern as a definition problem where it checks the component and, under
 * `formulaErrors: "fail"`, fails the check closed ({@link kernelRunFieldConstraints}), as the
 * browser's stage does under the same word; `check` reports it (`component.pattern.invalid`).
 * A source whose groups nest past the cap (`kernelRegexTooDeep`) is never compiled: it is no
 * pattern here, as `check` refuses it (`component.pattern.tooDeep`). */
export function kernelCompilePattern(source: string): RegExp | null {
  if (kernelRegexTooDeep(source)) {
    return null;
  }
  try {
    // The pattern alone first: inside the anchors a stray `)` and `(` pair up (`)(a+)+(`), so a
    // source that is no pattern would run, unread by the risky check.
    new RegExp(source, "u");
    return new RegExp("^(?:" + source + ")$", "u");
  } catch {
    return null;
  }
}

/** Mirrors `readLengthLimits` (core/schema/length-limits.ts): floored, at least one, and
 * neither when the minimum exceeds the maximum. `null` stands in for "no limit" because the
 * value crosses no ABI and the kernel avoids `undefined` in object shapes. */
export function kernelReadLengthLimits(configuration: Record<string, unknown>): {
  minLength: number | null;
  maxLength: number | null;
} {
  function limit(key: string): number | null {
    const raw = configuration[key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return null;
    }
    const floored = Math.floor(raw);
    return floored >= 1 ? floored : null;
  }
  const minLength = limit("minLength");
  const maxLength = limit("maxLength");
  if (minLength !== null && maxLength !== null && minLength > maxLength) {
    return { minLength: null, maxLength: null };
  }
  return { minLength, maxLength };
}

/** Mirrors `countCharacters`: Unicode code points, untrimmed. */
export function kernelCountCharacters(value: string): number {
  return Array.from(value).length;
}

/** Mirrors `readAcceptTokens` (core/schema/file-upload.ts): lower-cased, de-duplicated,
 * extension or MIME tokens only. */
export function kernelReadAcceptTokens(raw: unknown): string[] {
  let parts: string[] = [];
  if (typeof raw === "string") {
    parts = raw.split(",");
  } else if (Array.isArray(raw)) {
    parts = raw.filter((entry): entry is string => typeof entry === "string");
  }
  const out: string[] = [];
  for (const part of parts) {
    const token = part.trim().toLowerCase();
    if (token.length === 0 || out.indexOf(token) !== -1) {
      continue;
    }
    if (
      /^\.[a-z0-9][a-z0-9.+-]*$/.test(token) ||
      /^[a-z0-9][a-z0-9!#$&^_.+-]*\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$/.test(token)
    ) {
      out.push(token);
    }
  }
  return out;
}

/** Mirrors the limits `readFileUploadConfiguration` reads: the storage (trimmed, else
 * `base64`), `maxFileSizeMb` to bytes (`null` for none, as the length limits do) and the accept tokens. And the count: a
 * single-file field (`multiple` not `true`) holds one file, a multi-file one `maxFiles` (a
 * whole number of 1 or more, floored) else 100, the cap a list is held to when the author
 * set none. */
export function kernelReadFileLimits(configuration: Record<string, unknown>): {
  storage: string;
  maxFileSize: number | null;
  accept: string[];
  maxFiles: number;
} {
  const named = configuration.storage;
  const storage = typeof named === "string" && named.trim().length > 0 ? named.trim() : "base64";
  const megabytes = configuration.maxFileSizeMb;
  const bytes =
    typeof megabytes === "number" && Number.isFinite(megabytes) && megabytes > 0 ? Math.floor(megabytes * 1048576) : 0;
  const declared = configuration.maxFiles;
  let maxFiles = 1;
  if (configuration.multiple === true) {
    maxFiles = typeof declared === "number" && Number.isFinite(declared) && declared >= 1 ? Math.floor(declared) : 100;
  }
  return {
    storage,
    maxFileSize: bytes >= 1 ? bytes : null,
    accept: kernelReadAcceptTokens(configuration.accept),
    maxFiles
  };
}

/** Mirrors `readFileAttachments` / `isFileAttachment`: the attachment envelope every storage
 * kind records, from a single value or a list. */
export function kernelFileAttachments(
  value: unknown
): Array<{ storage: string; name: string; type: string; size: number }> {
  function isAttachment(entry: unknown): entry is { storage: string; name: string; type: string; size: number } {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return false;
    }
    const record = entry as Record<string, unknown>;
    return (
      typeof record.storage === "string" &&
      record.storage.length > 0 &&
      typeof record.name === "string" &&
      typeof record.type === "string" &&
      typeof record.size === "number" &&
      Number.isFinite(record.size)
    );
  }
  if (Array.isArray(value)) {
    return value.filter(isAttachment);
  }
  return isAttachment(value) ? [value] : [];
}

/** Mirrors `matchesAccept`: extension against the name's end, `type/*` against the MIME
 * type's start, a full MIME token exactly; no tokens admits everything. */
export function kernelMatchesAccept(file: { name: string; type: string }, accept: string[]): boolean {
  if (accept.length === 0) {
    return true;
  }
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  for (const token of accept) {
    if (token.charAt(0) === ".") {
      if (name.endsWith(token)) {
        return true;
      }
    } else if (token.endsWith("/*")) {
      if (type.startsWith(token.slice(0, -1))) {
        return true;
      }
    } else if (type === token) {
      return true;
    }
  }
  return false;
}

/**
 * The byte length base64 text decodes to, counted over the payload characters only: whitespace
 * (line wraps, CRLF) and `=` padding are not bytes, and a `data:...,` prefix is not payload
 * (wrapped base64 from an honest client is not a size lie).
 */
export function kernelBase64DecodedLength(data: string): number {
  let start = 0;
  if (data.length > 5 && data.charCodeAt(0) === 100 && data.slice(0, 5).toLowerCase() === "data:") {
    const comma = data.indexOf(",");
    start = comma < 0 ? 0 : comma + 1;
  }
  let payload = 0;
  for (let i = start; i < data.length; i += 1) {
    const code = data.charCodeAt(i);
    if (code === 61 || code <= 32) {
      continue;
    }
    if (code >= 0x80 && /\s/.test(data.charAt(i))) {
      continue;
    }
    payload += 1;
  }
  return Math.floor((payload * 3) / 4);
}

/** The most errors one run reports; past it the list is cut and ends with `errors.truncated`. */
export function kernelErrorCap(): number {
  return 10000;
}

/** Mirrors `formatFileSize`: `512 B`, `12 KB`, `1.5 MB` — arithmetic only, no locale. */
export function kernelFormatFileSize(bytes: number): string {
  const size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  function trim(value: number): string {
    return String(value >= 10 ? Math.round(value) : Math.round(value * 10) / 10);
  }
  if (size < 1024) {
    return Math.round(size) + " B";
  }
  if (size < 1048576) {
    return trim(size / 1024) + " KB";
  }
  if (size < 1073741824) {
    return trim(size / 1048576) + " MB";
  }
  return trim(size / 1073741824) + " GB";
}

/**
 * The fields inside a repeating section: component id -> `collection`, the
 * section's collection path as written, and `suffix`, where the field's answer sits within an
 * entry (`.name`, `.address.city` under a data-scoping container inside the entry), so row `n`
 * keeps it at `collection[n]` + `suffix`. Walked as {@link kernelKnownKeyShapes} walks the
 * allowlist: a section nested in another keeps its own collection path and starts its own
 * suffixes, a section whose path is written with brackets defines nothing, and only a node
 * holding an answer of its own is listed ({@link kernelFoldHoldsOwnAnswer}), with its `type` as
 * written. No prototype.
 */
export function kernelRowFields(
  root: ComponentNode
): Record<string, { collection: string; suffix: string; type: string }> {
  const fields = kernelRecord() as Record<string, { collection: string; suffix: string; type: string }>;
  function walk(node: ComponentNode, collection: string | undefined, prefix: string): void {
    const own = kernelCollectionPathOf(node);
    let inside = collection;
    let childPrefix = prefix;
    if (own !== undefined) {
      if (own.indexOf("[") >= 0 || own.indexOf("]") >= 0) {
        return;
      }
      inside = own;
      childPrefix = "";
    } else if (collection !== undefined) {
      const path = prefix.length > 0 ? prefix + "." + kernelDataKeyOf(node) : kernelDataKeyOf(node);
      if (kernelFoldHoldsOwnAnswer(node)) {
        fields[node.id] = { collection, suffix: "." + path, type: node.type };
      }
      childPrefix = kernelIsDataScopeContainer(node) ? path : prefix;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child, inside, childPrefix);
      }
    }
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      walk(child, undefined, "");
    }
  }
  return fields;
}

/**
 * The engine type of every cell that holds an answer in a section's rows, by row shape
 * (`items[].sku`), from every section's row fields ({@link kernelRowFields}): the cell's own type,
 * or its base in the definition's `kinds` map. What says whether a row's value is an answer
 * (`kernelIsEmptyValue` reads a lone checkbox and a checkbox group by their type), for the
 * least rows a grid must hold (`rows.min`); the browser's stage reads the same record. Two cells
 * written at one key are read as the one `fields` lists last (its key order). No prototype.
 */
export function kernelRowCellTypes(
  fields: Record<string, { collection: string; suffix: string; type: string }>,
  kinds?: unknown
): Record<string, string> {
  const types = kernelRecord() as Record<string, string>;
  for (const id of Object.keys(fields)) {
    const field = fields[id] as { collection: string; suffix: string; type: string };
    types[field.collection + "[]" + field.suffix] = kernelKindBase(field.type, kinds);
  }
  return types;
}

/**
 * A key as an entry's answer ({@link kernelEntryKeyParts}: `collection[n].rest`) for a collection
 * in `collections` (a record keyed by collection path). The parts, else `undefined` for any other
 * key: no listed collection, another bracket before the index, no field after it.
 */
export function kernelRowKeyParts(
  key: string,
  collections: Record<string, true>
): { collection: string; digits: string; rest: string } | undefined {
  const parts = kernelEntryKeyParts(key);
  return parts !== undefined && kernelOwn(collections, parts.collection) === true ? parts : undefined;
}

/**
 * The entries each repeating section holds in `values`: collection path -> the
 * entry indexes some key carries ({@link kernelRowKeyParts}), ascending and each once. An
 * entry exists as soon as one of its fields is submitted. One pass over the keys. No prototype.
 */
export function kernelRowIndexes(
  values: Record<string, unknown>,
  collections: Record<string, true>
): Record<string, number[]> {
  const seen = kernelRecord() as Record<string, Record<string, true>>;
  const lists = kernelRecord() as Record<string, number[]>;
  for (const key of Object.keys(values)) {
    const parts = kernelRowKeyParts(key, collections);
    if (parts === undefined) {
      continue;
    }
    let marks = seen[parts.collection];
    if (marks === undefined) {
      marks = kernelRecord() as Record<string, true>;
      seen[parts.collection] = marks;
      lists[parts.collection] = [];
    }
    if (marks[parts.digits] !== true) {
      marks[parts.digits] = true;
      (lists[parts.collection] as number[]).push(Number(parts.digits));
    }
  }
  for (const name of Object.keys(lists)) {
    (lists[name] as number[]).sort(function (a: number, b: number): number {
      return a - b;
    });
  }
  return lists;
}

/**
 * The rows each collection holds: every row the person had, whether or not it holds an answer.
 * The entries some key carries ({@link kernelRowIndexes}) and the rows posted as `{}`
 * (`emptyRows`, entry prefixes such as `items[2]`), each index once, ascending.
 *
 * A run reads a collection two ways, and they are not the same list:
 * - its **entries**, the rows holding a submitted answer ({@link kernelRowIndexes} over the
 *   answers): what `row.`, `rowIndex()` and `rowCount()` read, what a per-entry rule and an
 *   entry's calculation are worked out for, and what a server stores;
 * - its **rows**, this list: what a grid's `rows.max` counts and where a required cell applies,
 *   since a row left empty is still a row the person was shown. A grid's `rows.min` counts the
 *   entries with an answer `required` would take as one at a cell's key: an empty row, or one
 *   of blank text and unticked boxes, is none.
 */
export function kernelRowsHeld(
  values: Record<string, unknown>,
  emptyRows: readonly string[] | undefined,
  collections: Record<string, true>
): Record<string, number[]> {
  const entries = kernelRowIndexes(values, collections);
  if (emptyRows === undefined || emptyRows.length === 0) {
    return entries;
  }
  const touched = kernelRecord() as Record<string, true>;
  // What each collection holds already, by entry, so a long list of empty rows is one pass.
  const have = kernelRecord() as Record<string, true>;
  for (const name of Object.keys(entries)) {
    for (const index of entries[name] as number[]) {
      have[name + "[" + index + "]"] = true;
    }
  }
  for (let at = 0; at < emptyRows.length; at += 1) {
    const parts = kernelRowKeyParts(String(emptyRows[at]) + ".x", collections);
    if (parts === undefined) {
      continue;
    }
    const mark = parts.collection + "[" + Number(parts.digits) + "]";
    if (have[mark] === true) {
      continue;
    }
    have[mark] = true;
    const list = kernelOwn(entries, parts.collection) ?? [];
    list.push(Number(parts.digits));
    entries[parts.collection] = list;
    touched[parts.collection] = true;
  }
  for (const name of Object.keys(touched)) {
    (entries[name] as number[]).sort(function (a: number, b: number): number {
      return a - b;
    });
  }
  return entries;
}

/**
 * Each entry's answers as a rule's `row.` scope reads them: collection path ->
 * entry index (as text) -> the entry's answers keyed within the entry (`name`,
 * `address.city`), each as the envelope carries it ({@link kernelJsonValue}), an answer
 * holding `undefined` left out. One pass over the keys. No prototype at any level.
 */
export function kernelRowValues(
  values: Record<string, unknown>,
  collections: Record<string, true>
): Record<string, Record<string, Record<string, unknown>>> {
  const out = kernelRecord() as Record<string, Record<string, Record<string, unknown>>>;
  for (const key of Object.keys(values)) {
    const parts = kernelRowKeyParts(key, collections);
    const value = values[key];
    if (parts === undefined || value === undefined) {
      continue;
    }
    let entries = out[parts.collection];
    if (entries === undefined) {
      entries = kernelRecord() as Record<string, Record<string, unknown>>;
      out[parts.collection] = entries;
    }
    let entry = entries[parts.digits];
    if (entry === undefined) {
      entry = kernelRecord() as Record<string, unknown>;
      entries[parts.digits] = entry;
    }
    entry[parts.rest] = kernelJsonValue(value);
  }
  return out;
}

/**
 * Whether the fold read a node's state entry by entry in some entry (`rows`, the fold's
 * per-entry states): such a field is checked at each entry where it shows, even when its
 * form-level state (an entry with no answer) is hidden.
 */
export function kernelFieldReadPerEntry(
  rows: Record<string, Record<string, EffectiveNodeState>> | undefined,
  id: string
): boolean {
  if (rows === undefined) {
    return false;
  }
  for (const entry of Object.keys(rows)) {
    if (kernelOwn(rows[entry] as Record<string, EffectiveNodeState>, id) !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * The schema-declared constraints (`required` / `minLength` / `maxLength` / `pattern`),
 * enforced with the exact semantics of `createFieldConstraintsStage` — one error per field,
 * in that precedence — but reported as the sandbox's own stage (`stage: "field-constraints"`,
 * `source: "wasm"`). This is why a form with only standard constraints needs no wasm plugin:
 * the core kernel already validates it.
 *
 * A `number` or `date` component's non-empty answer that is not one raises `number` / `date`, before its length and pattern, through the browser's own predicate
 * (`kernelAnswerKindCode`). What only the browser's controls know — a date typed in part, a
 * number box the browser could not read — never reaches here: those answers arrive empty.
 * Beside them: a `text` or `textarea` answer that is not a string —
 * a number, a boolean, a list (an empty one included), an object — raises `text`, so a length
 * limit or a pattern cannot be dodged by another JSON type; a valid number or date answer
 * outside the component's declared `min` / `max` raises `number.min` / `number.max` /
 * `date.min` / `date.max` (bounds inclusive, `parameters.min` or `parameters.max` the bound),
 * before its length and pattern; and a `file` answer is held to its shape and count.
 *
 * A file answer holds attachments, each an object with a non-empty `storage`, a `name`, a
 * `type` and a finite `size`. One that is not (a bare string, an object missing a
 * key or with one of the wrong type, a list with such an item) raises `file`, and the limits
 * are not applied to it. More attachments than the field takes raises `fileCount`
 * (`parameters.count` and `parameters.maxFiles`): one for a field that is not `multiple`, else
 * `maxFiles`, else 100 ({@link kernelReadFileLimits}). Only then the size and type of each.
 *
 * The fields of a repeating section are held per entry: each entry the
 * values carry (`items[0].sku`, {@link kernelRowIndexes}) is checked at its own key, which the
 * error's `path` names, with the component's id. A `required` field is reported only for the
 * entries missing it, and a section with no entry reports nothing. At each entry the field is
 * held by its state in that entry where the fold read it per entry (`options.rowStates`: hidden
 * there, it is not checked or only held to its shape) and by its requiredness there
 * (`options.rowRequiredBy`, its `requiredWhen` read for that entry); elsewhere by the
 * component's state in `effective` and its requiredness in `requiredBy`. Its `validWhen` is
 * read per entry too: `options.rowInvalidBy` names the entries whose check does not hold.
 *
 * With `effective` (the fold's states), a required component where requiredness does not
 * apply is not reported empty, and a component whose state skips validation is held only to
 * the shape of an answer it still submits — length, pattern, file size and type, never
 * `required`: what the browser's `errorPassesHiddenPolicy` filter leaves of the same
 * stage's errors. A cleared or excluded answer is not in `values`, so it has no shape to check.
 * A node `effective` does not know is checked as usual.
 *
 * With `requiredBy` (the fold's `required`), a component is required when the record
 * says so (its `configuration.required` tick, or its `requiredWhen` held over the settled view,
 * which the fold has already joined; a component the fold set aside is not) — gated by
 * `requiredApplies` alike. A component the record lacks, or no record at all, keeps the flag
 * alone: what a caller holding no fold gets, as the browser's stage without `requiredComponents`.
 *
 * With `options.invalidBy` (the fold's `invalid`), a component it names is
 * refused with `rule` (no parameters) for a non-empty answer that nothing above refused, after
 * every other check of the field, and never for an answer held only to its shape. A field of a
 * section is refused so at each entry `options.rowInvalidBy` (the fold's `rowInvalid`) names it
 * for. Without them, no `rule` is raised, as the browser's stage without `invalidComponents`.
 *
 * Two readings the kernel makes beyond the browser's stage, both on this side only. An
 * attachment whose declared `size` is negative or not an integer is refused (`fileSize`,
 * `parameters.file` and `parameters.size`): no honest client declares one, and the envelope
 * guard alone would make the answer yield nothing, leaving the limits unchecked. A
 * `pattern` that does not compile is an authoring mistake, not the person's: it is written to
 * `options.log` at `warn` once per component checked (`pattern does not compile`, data
 * `componentId` and `pattern`), and the check is skipped as the browser skips it, except under
 * `options.formulaErrors: "fail"`, where a non-empty answer fails it closed (`pattern`, with
 * `parameters.invalid: true`). A pattern of a catastrophic shape (`kernelRegexRisky`: a repeat of a
 * repeat, a repeated back-reference) is that same kind of definition problem (log `pattern is risky`,
 * `parameters.risky: true` as well when failed closed) and is never run, unless `options.riskyPatterns`
 * is `"allow"`. Without `options` the kernel reads as the browser's stage.
 *
 * A failed pattern carries the field's own `patternMessage` as `parameters.message`, worded for
 * `locale` through `options.catalog` and `options.translations` at `components › <id> › patternMessage`
 * (catalog first, as in the browser);
 * a `patternMessage` that is not a string is no message.
 */
export function kernelRunFieldConstraints(
  root: ComponentNode,
  values: Record<string, unknown>,
  locale: string,
  effective?: Record<string, EffectiveNodeState>,
  requiredBy?: Record<string, boolean>,
  options?: {
    log?: KernelLog;
    formulaErrors?: FormulaErrorPolicy;
    riskyPatterns?: string | undefined;
    prepared?: KernelPrepared | undefined;
    invalidBy?: Record<string, boolean> | undefined;
    /**
     * Each entry's state of the nodes the fold read per entry (the fold's `rows`): a field of a
     * section is held, at each entry's key, by its state in that entry where listed.
     */
    rowStates?: Record<string, Record<string, EffectiveNodeState>> | undefined;
    /** Each entry's requiredness of the fields in a section with a `requiredWhen` (the fold's `rowRequired`). */
    rowRequiredBy?: Record<string, Record<string, boolean>> | undefined;
    /** The entries whose cell's `validWhen` does not hold for that entry (the fold's `rowInvalid`). */
    rowInvalidBy?: Record<string, Record<string, boolean>> | undefined;
    /** Rows posted as `{}` ({@link kernelFlattenRows}): present rows with no key. */
    emptyRows?: string[] | undefined;
    /** What each grid's bound formulas came to (the fold's `rowBounds`). */
    rowBoundsBy?: Record<string, { min?: unknown; max?: unknown }> | undefined;
    /** The definition's `translations`, which word a field's `patternMessage` for `locale`. */
    translations?: unknown;
    /** The host's translation catalog: read before the map under the same tag. */
    catalog?: unknown;
    /**
     * The definition's `kinds` map (type -> engine base type, `core/schema/component-kinds.ts`):
     * a component of a type it names is checked as its base. Read tolerantly.
     */
    kinds?: unknown;
    /**
     * The host's cap on the rows a collection may hold, a grid or a repeating section alike
     * ({@link kernelRowsCap}: a positive safe integer, else the default).
     */
    rowsCap?: unknown;
  }
): KernelValidationError[] {
  const errors: KernelValidationError[] = [];
  const prepared = options !== undefined ? options.prepared : undefined;
  const kinds = options !== undefined ? options.kinds : undefined;
  // The components whose `validWhen` does not hold (the fold's `invalid`).
  const invalidBy = options !== undefined ? options.invalidBy : undefined;
  const rowStates = options !== undefined ? options.rowStates : undefined;
  const rowRequiredBy = options !== undefined ? options.rowRequiredBy : undefined;
  const rowInvalidBy = options !== undefined ? options.rowInvalidBy : undefined;
  const paths = kernelPreparedGet(prepared, root, "pathOf", () => kernelValuePaths(root));
  const rowFields = kernelPreparedGet(prepared, root, "rowFields", () => kernelRowFields(root));
  /** The rows each section holds ({@link kernelRowsHeld}), worked out once and only when a row field is met. */
  let rows: Record<string, number[]> | undefined;
  const log = options !== undefined ? options.log : undefined;
  // The most rows a collection may hold in this run: the host's cap, else the default.
  const rowsCap = kernelRowsCap(options !== undefined ? options.rowsCap : undefined);
  const failClosed = options !== undefined && options.formulaErrors === "fail";
  // A pattern of a catastrophic shape is a definition problem like an uncompilable one, unless the host allows it.
  const riskyAllowed = options !== undefined && options.riskyPatterns === "allow";
  // What words a failed pattern's own message in the run's locale.
  const translations = options !== undefined ? options.translations : undefined;
  const catalog = options !== undefined ? options.catalog : undefined;

  /**
   * Each collection's most rows, by collection path, as {@link checkRows} resolves it (the row cap
   * for a repeating section, for a grid with no maximum of its own below it, and for a grid held
   * only to its shape); worked out once, when a row field is met.
   */
  let rowMax: Record<string, number> | undefined;
  /** Each row cell's engine type by row shape ({@link kernelRowCellTypes}), worked out when a grid's least rows are counted. */
  let cellTypes: Record<string, string> | undefined;
  function rowMaxOf(collection: string): number | undefined {
    if (rowMax === undefined) {
      rowMax = kernelRecord() as Record<string, number>;
      const boundsBy = options !== undefined ? options.rowBoundsBy : undefined;
      const stack: ComponentNode[] = [root];
      while (stack.length > 0) {
        const node = stack.pop() as ComponentNode;
        // Only a grid whose row count is checked: a validated one by its bounds, one held to the
        // shape of what it still submits by the row cap alone.
        const state =
          effective !== undefined && Object.prototype.hasOwnProperty.call(effective, node.id)
            ? (effective[node.id] as EffectiveNodeState)
            : undefined;
        const shapeOnly = state !== undefined && !state.runValidation && state.submitValue && !state.clearValue;
        const path = kernelCollectionPathOf(node);
        if (path !== undefined && (state === undefined || state.runValidation || shapeOnly)) {
          const max =
            shapeOnly || node.type !== "dataGrid"
              ? undefined
              : kernelResolveDataGridRowBounds(
                  kernelDataGridRowBounds(node),
                  boundsBy !== undefined ? kernelOwn(boundsBy, node.id) : undefined
                ).max;
          rowMax[path] = max !== undefined && max < rowsCap ? max : rowsCap;
        }
        for (const group of Object.values(node.children ?? {})) {
          for (const child of group) {
            stack.push(child);
          }
        }
      }
    }
    return kernelOwn(rowMax, collection);
  }
  function rowsOf(collection: string): number[] {
    if (rows === undefined) {
      const collections = kernelRecord() as Record<string, true>;
      for (const id of Object.keys(rowFields)) {
        collections[(rowFields[id] as { collection: string }).collection] = true;
      }
      // Every collection's entries, a data grid's among them, whether or not a field of it is
      // checked: a grid's rows are counted.
      const lists = kernelPreparedGet(prepared, root, "rowLists", () => kernelRowListPaths(root));
      for (const path of Object.keys(lists)) {
        collections[path] = true;
      }
      // A row posted as `{}` has no key but is a row all the same: its required cells apply.
      rows = kernelRowsHeld(values, options !== undefined ? options.emptyRows : undefined, collections);
    }
    return kernelOwn(rows, collection) ?? [];
  }

  /**
   * One field's checks at every place its answer sits, reported against `componentId`. A field
   * of a data grid is a field of a repeating section: checked per entry, as
   * {@link kernelRowFields} places it.
   */
  function checkField(
    node: ComponentNode,
    componentId: string,
    state: EffectiveNodeState | undefined,
    columnShapeOnly: boolean,
    columnChecked: boolean
  ): void {
    const columnRequiredApplies = (state === undefined || state.requiredApplies) && !columnShapeOnly;
    const configuration = kernelConfigurationOf(node);
    // Required OR Required when: the rule adds to the flag, never removes it.
    // The fold's record already holds the tick (`kernelFoldRequired`) and is the last word: a
    // component whose visibility this side cannot replay is set aside there.
    // The tick is read from the configuration only when the record has no entry.
    const folded = requiredBy !== undefined ? kernelOwn(requiredBy, node.id) : undefined;
    const columnRequired = folded !== undefined ? folded === true : configuration.required === true;
    const patternSource =
      typeof configuration.pattern === "string" && configuration.pattern.length > 0 ? configuration.pattern : undefined;
    // Compiled once per component checked, so an uncompilable pattern is logged whether or
    // not an answer reaches the check; the same message on every engine (no RegExp error
    // text, which differs between QuickJS and V8).
    let risky = false;
    if (patternSource !== undefined && !riskyAllowed) {
      // The verdict on a source is the same in every run of a prepared definition: asked once
      // (the analysis is not free in the sandbox).
      const verdicts = kernelPreparedGet(
        prepared,
        root,
        "riskyPatterns",
        () => kernelRecord() as Record<string, boolean>
      );
      const known = kernelOwn(verdicts, patternSource);
      risky = known !== undefined ? known : kernelRegexRisky(patternSource);
      if (known === undefined) {
        verdicts[patternSource] = risky;
      }
    }
    const pattern = patternSource !== undefined && !risky ? kernelCompilePattern(patternSource) : null;
    if (patternSource !== undefined && pattern === null && log !== undefined) {
      log.warn((risky ? "pattern is risky: " : "pattern does not compile: ") + componentId, {
        componentId: componentId,
        pattern: patternSource
      });
    }
    const limits = kernelReadLengthLimits(configuration);
    // The engine type the component is read as: its own, or its base in the definition's map.
    const type = kernelKindBase(node.type, kinds);
    const bounds = kernelAnswerBounds(type, configuration);
    // A field of a repeating section is checked at the key of each entry; any other at its path.
    const row = kernelOwn(rowFields, node.id);
    const where: string[] = [];
    if (row !== undefined) {
      // Rows past a grid's maximum are refused as a whole (`rows.max`, below): their cells are
      // not checked one by one, so a body of a thousand rows past the bound costs one error.
      const held = rowsOf(row.collection);
      const max = rowMaxOf(row.collection);
      const checked = max !== undefined && held.length > max ? max : held.length;
      for (let at = 0; at < checked; at += 1) {
        where.push(row.collection + "[" + held[at] + "]" + row.suffix);
      }
    } else if (columnChecked) {
      where.push(kernelOwn(paths, node.id) ?? componentId);
    }
    for (const path of where) {
      // Past the cap the rest is cut anyway: stop looking (a million empty rows would be a million errors).
      if (errors.length > kernelErrorCap()) {
        return;
      }
      // In an entry the fold read the field for on its own, its state and requiredness there.
      let requiredApplies = columnRequiredApplies;
      let required = columnRequired;
      let shapeOnly = columnShapeOnly;
      // In an entry, whether the fold found the cell's check failing there.
      let entryInvalid = false;
      if (row !== undefined) {
        const entry = row.collection + path.slice(row.collection.length, path.indexOf("]") + 1);
        const failing = rowInvalidBy !== undefined ? kernelOwn(rowInvalidBy, entry) : undefined;
        entryInvalid = failing !== undefined && kernelOwn(failing, node.id) === true;
        const inEntry = rowStates !== undefined ? kernelOwn(rowStates, entry) : undefined;
        const entryState = inEntry !== undefined ? kernelOwn(inEntry, node.id) : undefined;
        if (entryState !== undefined) {
          shapeOnly = !entryState.runValidation && entryState.submitValue && !entryState.clearValue;
          if (!entryState.runValidation && !shapeOnly) {
            continue;
          }
          requiredApplies = entryState.requiredApplies && !shapeOnly;
        } else if (!columnChecked) {
          continue;
        }
        const heldBy = rowRequiredBy !== undefined ? kernelOwn(rowRequiredBy, entry) : undefined;
        const entryRequired = heldBy !== undefined ? kernelOwn(heldBy, node.id) : undefined;
        if (entryRequired !== undefined) {
          required = entryRequired;
        }
      }
      const raised = errors.length;
      const value = kernelOwn(values, path);
      // An empty list for a text is no empty answer: it is the wrong shape and is refused.
      const empty = kernelIsEmptyValue(value, type) && !kernelAnswerIsWrongShape(type, value);
      const kind = empty ? null : kernelAnswerKindCode(type, value);
      // A bound is no format: a hidden answer held only to its shape is not held to
      // it, as the browser's hidden policy drops it (a server is never stricter).
      const bound =
        empty || kind !== null || shapeOnly ? null : kernelAnswerBoundCode(type, value, bounds.min, bounds.max);

      if (required && empty) {
        // Empty and required: nothing else applies to an empty answer, so where requiredness
        // does not apply there is nothing to report.
        if (requiredApplies) {
          errors.push({
            code: "required",
            componentId: componentId,
            path,
            stage: "field-constraints",
            source: "wasm"
          });
        }
      } else if (kind !== null) {
        // Not a number, not a real date, not text: a format check, so a
        // hidden answer still submitted is held to it too.
        errors.push({ code: kind, componentId: componentId, path, stage: "field-constraints", source: "wasm" });
      } else if (bound !== null) {
        // A number or a date outside its declared bounds, inclusive.
        errors.push({
          code: bound,
          componentId: componentId,
          path,
          stage: "field-constraints",
          source: "wasm",
          parameters: bound.endsWith(".min") ? { min: bounds.min } : { max: bounds.max }
        });
      } else if (!empty && type === "file") {
        // Shape, then count, then size before type, first offending attachment only — as
        // `firstFileFailure` does.
        const fileLimits = kernelReadFileLimits(configuration);
        const given = Array.isArray(value) ? (value as unknown[]).length : 1;
        const attachments = kernelFileAttachments(value);
        if (attachments.length !== given) {
          // Something in the answer is no attachment: nothing to read the limits against.
          errors.push({ code: "file", componentId: componentId, path, stage: "field-constraints", source: "wasm" });
        } else if (given > fileLimits.maxFiles && !shapeOnly) {
          // The count is no format either: a hidden answer's attachments are each still held
          // to their size and type below, its count is not (the browser drops `fileCount`).
          errors.push({
            code: "fileCount",
            componentId: componentId,
            path,
            stage: "field-constraints",
            source: "wasm",
            parameters: { count: given, maxFiles: fileLimits.maxFiles }
          });
        } else {
          for (const attachment of attachments) {
            // Carried by another storage than the field's: a reference the host would fetch for
            // a file the person never uploaded through this field.
            if (attachment.storage !== fileLimits.storage) {
              errors.push({
                code: "file.storage",
                componentId: componentId,
                path,
                stage: "field-constraints",
                source: "wasm",
                parameters: { file: attachment.name, storage: attachment.storage, expected: fileLimits.storage }
              });
              break;
            }
            // A declared size no file has: refused before the limits are read against it.
            if (!Number.isInteger(attachment.size) || attachment.size < 0) {
              errors.push({
                code: "fileSize",
                componentId: componentId,
                path,
                stage: "field-constraints",
                source: "wasm",
                parameters: { file: attachment.name, size: attachment.size }
              });
              break;
            }
            // The larger of the declared size and the inline bytes' decoded length.
            const inlineData = (attachment as { data?: unknown }).data;
            const decodedSize = typeof inlineData === "string" ? kernelBase64DecodedLength(inlineData) : 0;
            // Inline bytes well past the declared size are a lie, not rounding: refused.
            if (decodedSize > attachment.size * 1.01 + 1024) {
              errors.push({
                code: "file.sizeMismatch",
                componentId: componentId,
                path,
                stage: "field-constraints",
                source: "wasm",
                parameters: { file: attachment.name, size: attachment.size, actual: decodedSize }
              });
              break;
            }
            const heldSize = Math.max(attachment.size, decodedSize);
            if (fileLimits.maxFileSize !== null && heldSize > fileLimits.maxFileSize) {
              errors.push({
                code: "maxFileSize",
                componentId: componentId,
                path,
                stage: "field-constraints",
                source: "wasm",
                parameters: {
                  file: attachment.name,
                  size: heldSize,
                  maxFileSize: fileLimits.maxFileSize,
                  sizeLabel: kernelFormatFileSize(heldSize),
                  maxFileSizeLabel: kernelFormatFileSize(fileLimits.maxFileSize)
                }
              });
              break;
            }
            if (!kernelMatchesAccept(attachment, fileLimits.accept)) {
              errors.push({
                code: "fileType",
                componentId: componentId,
                path,
                stage: "field-constraints",
                source: "wasm",
                parameters: { file: attachment.name, type: attachment.type, accept: fileLimits.accept.join(", ") }
              });
              break;
            }
          }
        }
      } else if (!empty && typeof value === "string") {
        const length = kernelCountCharacters(value);
        if (limits.minLength !== null && length < limits.minLength) {
          errors.push({
            code: "minLength",
            componentId: componentId,
            path,
            stage: "field-constraints",
            source: "wasm",
            parameters: { minLength: limits.minLength, length }
          });
        } else if (limits.maxLength !== null && length > limits.maxLength) {
          errors.push({
            code: "maxLength",
            componentId: componentId,
            path,
            stage: "field-constraints",
            source: "wasm",
            parameters: { maxLength: limits.maxLength, length }
          });
        } else if (patternSource !== undefined) {
          // An uncompilable pattern is skipped (logged above) unless the run fails closed on
          // definition problems; then the answer cannot be shown to match and is refused.
          const unenforceable = pattern === null;
          if ((unenforceable && failClosed) || (pattern !== null && !pattern.test(value))) {
            const authoredMessage = configuration.patternMessage;
            const message =
              typeof authoredMessage === "string"
                ? kernelResolveText(
                    authoredMessage,
                    { kind: "components", owner: componentId, path: ["patternMessage"] },
                    locale,
                    translations,
                    catalog
                  )
                : undefined;
            errors.push({
              code: "pattern",
              componentId: componentId,
              path,
              stage: "field-constraints",
              source: "wasm",
              parameters: {
                pattern: patternSource,
                ...(unenforceable ? { invalid: true } : {}),
                ...(risky ? { risky: true } : {}),
                ...(message !== undefined ? { message } : {})
              }
            });
          }
        }
      }
      // The field's own check across answers, last: a non-empty answer nothing above
      // refused, on a component the fold read the rule for (a row field's for that entry). A
      // hidden answer held only to its shape is not held to it: `rule` is no format check.
      if (
        !empty &&
        !shapeOnly &&
        errors.length === raised &&
        (row !== undefined ? entryInvalid : invalidBy !== undefined && kernelOwn(invalidBy, componentId) === true)
      ) {
        errors.push({ code: "rule", componentId: componentId, path, stage: "field-constraints", source: "wasm" });
      }
    }
  }

  /**
   * A data grid's rows counted against its bounds: `rows.min` (`{ min, count }`) or
   * `rows.max` (`{ max, count }`) against the grid at its collection path; a grid with no
   * maximum, fixed or resolved, below the row cap is held to the cap, as adding a row is in the
   * browser, so a client cannot post more rows than a person could add. A repeating section has
   * no bounds of its own and is held to the cap alone (`capOnly`), with the same error. The most
   * is counted among the rows as {@link rowsOf} reads them, a row posted as `{}` included, so an
   * empty row the browser drew counts here as there; the least among the rows that hold an
   * answer `required` would take as one, so a row of blank text or unticked boxes is not one.
   * A grid whose path defines no key (written with brackets, or inside a section that is) has
   * no entries to count and is passed over.
   */
  function checkRows(node: ComponentNode, capOnly: boolean): void {
    const collection = kernelCollectionPathOf(node);
    if (collection === undefined || errors.length > kernelErrorCap()) {
      return;
    }
    const lists = kernelPreparedGet(prepared, root, "rowLists", () => kernelRowListPaths(root));
    if (kernelOwn(lists, collection) !== true) {
      return;
    }
    if (capOnly) {
      // A repeating section, which has no bounds of its own; or a grid hidden, not validated, its
      // rows still submitted: the author's bounds are not checked (the browser drops the same
      // errors), but no person could add rows past the cap, so a post that has them is refused
      // here as for a grid that is shown.
      const held = rowsOf(collection).length;
      if (held > rowsCap) {
        errors.push({
          code: "rows.max",
          componentId: node.id,
          path: collection,
          stage: "field-constraints",
          source: "wasm",
          parameters: { max: rowsCap, count: held }
        });
      }
      return;
    }
    // The fixed bounds, overruled by a formula that came to a usable number.
    const rowBoundsBy = options !== undefined ? options.rowBoundsBy : undefined;
    const bounds = kernelResolveDataGridRowBounds(
      kernelDataGridRowBounds(node),
      rowBoundsBy !== undefined ? kernelOwn(rowBoundsBy, node.id) : undefined
    );
    const count = rowsOf(collection).length;
    // The grid's own maximum applies below the cap; the cap holds a grid with none, or a higher one.
    const most = bounds.max !== undefined && bounds.max < rowsCap ? bounds.max : rowsCap;
    // The least rows are counted among the rows that hold an answer: a value `required` would
    // take as one (`kernelIsEmptyValue`, by the cell's type) at a key one of the grid's cells
    // defines. A row of blank text and unticked boxes is a row for the most (and the cap) only.
    // Only a row of the grid's own list counts, as the browser's stage counts the rows its grid
    // holds: a row the list holds ({@link rowsOf}, every entry a key or a `{}` names) at an index
    // below the row cap. The browser's grid holds a row for every index up to the highest it was
    // given (it fills the ones between), and none past the cap (writing one throws), so an answer
    // posted at a stray index past the cap fills no row here either.
    let filled = 0;
    if (bounds.min > 0) {
      if (cellTypes === undefined) {
        cellTypes = kernelRowCellTypes(rowFields, kinds);
      }
      const seen = kernelRecord() as Record<string, true>;
      for (const key of Object.keys(values)) {
        const parts = kernelEntryKeyParts(key);
        if (
          parts === undefined ||
          parts.collection !== collection ||
          parts.index >= rowsCap ||
          seen[parts.digits] === true
        ) {
          continue;
        }
        const type = kernelOwn(cellTypes, collection + "[]." + parts.rest);
        if (type !== undefined && !kernelIsEmptyValue(values[key], type)) {
          seen[parts.digits] = true;
          filled += 1;
        }
      }
    }
    if (filled < bounds.min) {
      errors.push({
        code: "rows.min",
        componentId: node.id,
        path: collection,
        stage: "field-constraints",
        source: "wasm",
        parameters: { min: bounds.min, count: filled }
      });
    } else if (count > most) {
      errors.push({
        code: "rows.max",
        componentId: node.id,
        path: collection,
        stage: "field-constraints",
        source: "wasm",
        parameters: { max: most, count }
      });
    }
  }

  function walk(node: ComponentNode): void {
    const state =
      effective !== undefined && Object.prototype.hasOwnProperty.call(effective, node.id)
        ? (effective[node.id] as EffectiveNodeState)
        : undefined;
    // Hidden, not validated, but its answer still submitted: its format still holds.
    const shapeOnly = state !== undefined && !state.runValidation && state.submitValue && !state.clearValue;
    const checked = state === undefined || state.runValidation || shapeOnly;
    // A field read per entry is checked in the entries where it shows, whatever its form-level state.
    if (node.type !== "form" && (checked || kernelFieldReadPerEntry(rowStates, node.id))) {
      checkField(node, node.id, state, shapeOnly, checked);
      // A collection's row count; a repeating section, and a grid held only to the shape of
      // what it still submits, are held to the row cap alone (see checkRows).
      if (kernelCollectionPathOf(node) !== undefined && checked) {
        checkRows(node, shapeOnly || node.type !== "dataGrid");
      }
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child);
      }
    }
  }
  walk(root);
  return errors;
}

/** The field-constraint functions, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_FIELD_CONSTRAINT_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelIsSafeSegment,
  kernelTranslationLocaleKey,
  kernelTranslationText,
  kernelCatalogText,
  kernelResolveText,
  kernelCompilePattern,
  kernelReadLengthLimits,
  kernelCountCharacters,
  kernelReadAcceptTokens,
  kernelReadFileLimits,
  kernelFileAttachments,
  kernelMatchesAccept,
  kernelBase64DecodedLength,
  kernelErrorCap,
  kernelFormatFileSize,
  kernelRowFields,
  kernelRowCellTypes,
  kernelRowKeyParts,
  kernelFieldReadPerEntry,
  kernelRowIndexes,
  kernelRowsHeld,
  kernelRowValues,
  kernelRunFieldConstraints
];
