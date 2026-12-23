/**
 * What an answer looks like for the field it is stored under: the field a key names (a single
 * value or one cell of a collection entry), the empty row a collection adds, what a stored answer
 * reads back as, and the refusals for a value of the wrong shape. FormRuntime writes and reads its
 * state through these; they read the definition and the component tree, never the state.
 */
import type { ComponentNode, FormDefinition } from "../../core/schema/types.js";
import { kernelEntryKeyParts } from "../../core/state/submittable-fold.js";
import {
  SCALAR_ANSWER_TYPES,
  checkboxAnswer,
  checkboxesAnswer,
  isScalarAnswer
} from "../../core/state/answer-shape.js";
import type { ComponentTree } from "../../core/tree/component-tree.js";
import { kernelRowFields } from "../../validation/wasm/kernel/field-constraints.js";
import { kernelAnswerIsWrongShape, kernelAnswerKindCode, kernelIsEmptyValue } from "../../core/schema/answer-kinds.js";
import { kernelKindBase } from "../../core/schema/component-kinds.js";
import {
  FILE_COMPONENT_TYPE,
  readFileAttachments,
  readFileUploadConfiguration
} from "../../core/schema/file-upload.js";
import { kernelOptionChoiceOf, kernelOptionPicked } from "../../validation/wasm/portable-options.js";
import { NonScalarAnswerError, WrongShapeAnswerError } from "./runtime-errors.js";
import type { DraftRestoreResult } from "./form-runtime-types.js";

/** Whether the value path `path` is an answer of the collection entry at `entryPath` (`items[1]`, not `items[10]`). */
export function inEntry(path: string, entryPath: string): boolean {
  return path === entryPath || path.startsWith(`${entryPath}.`) || path.startsWith(`${entryPath}[`);
}

/**
 * A key as one field of a collection's entry (`items[2].sku` -> entry 2, field `sku`), as
 * `kernelEntryKeyParts` reads an entry's key and below the most rows a collection may hold
 * (`cap`, the runtime's `rowsCap()`); `undefined` for any other key.
 */
export function entryKeyOf(
  key: string,
  collectionPath: string,
  cap: number
): { index: number; field: string } | undefined {
  // The cheap test first: this is asked of every key for every collection.
  if (key.charCodeAt(collectionPath.length) !== 91 || !key.startsWith(collectionPath)) {
    return undefined;
  }
  const parts = kernelEntryKeyParts(key);
  if (parts === undefined || parts.collection !== collectionPath || parts.index >= cap) {
    return undefined;
  }
  return { index: parts.index, field: parts.rest };
}

/** The answer-shape rules of one compiled form. */
export class AnswerShapes {
  private readonly form: FormDefinition;
  private readonly tree: ComponentTree;
  /** collectionPath -> the fields of one of its entries. */
  private readonly collections: ReadonlyMap<string, { readonly itemFields: readonly string[] }>;
  /** The most rows a collection may hold. */
  private readonly rowsCap: number;
  /** The component a state key belongs to, once the runtime can say. */
  private readonly componentIdForPath: (key: string) => string | undefined;

  constructor(options: {
    form: FormDefinition;
    tree: ComponentTree;
    collections: ReadonlyMap<string, { readonly itemFields: readonly string[] }>;
    rowsCap: number;
    componentIdForPath: (key: string) => string | undefined;
  }) {
    this.form = options.form;
    this.tree = options.tree;
    this.collections = options.collections;
    this.rowsCap = options.rowsCap;
    this.componentIdForPath = options.componentIdForPath;
  }

  /** A row with every field of the collection's entries present and unanswered. */
  public emptyRow(collectionPath: string, row: Record<string, unknown> = {}): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const field of this.collections.get(collectionPath)?.itemFields ?? []) {
      out[field] = undefined;
    }
    for (const key of Object.keys(row)) {
      out[key] = row[key];
    }
    return out;
  }

  /**
   * One row posted whole, read as the runtime keys an entry: a plain object under a
   * key that leads on to fields of the entry (a data-scoping container, `address: { city }`)
   * is read a level further (`address.city`), anything else is the answer, as the kernel reads
   * rows posted whole (`kernelFlattenRows`).
   */
  public flattenRow(collectionPath: string, row: Record<string, unknown>): Record<string, unknown> {
    const fields = this.collections.get(collectionPath)?.itemFields ?? [];
    const out: Record<string, unknown> = {};
    const walk = (prefix: string, object: Record<string, unknown>, depth: number): void => {
      for (const key of Object.keys(object)) {
        const name = prefix === "" ? key : `${prefix}.${key}`;
        const value = object[key];
        if (
          depth < 16 &&
          value !== null &&
          typeof value === "object" &&
          !Array.isArray(value) &&
          fields.some((field) => field.startsWith(`${name}.`))
        ) {
          walk(name, value as Record<string, unknown>, depth + 1);
        } else {
          out[name] = value;
        }
      }
    };
    walk("", row, 0);
    return out;
  }

  /**
   * Refuses, before anything is written, a row whose cell is not a scalar in a field that holds
   * one value, naming the cell by the index the row will take (`first` for the first of `rows`).
   */
  public assertScalarCells(collectionPath: string, rows: ReadonlyArray<Record<string, unknown>>, first: number): void {
    rows.forEach((row, offset) => {
      const flat = this.flattenRow(collectionPath, row);
      for (const field of Object.keys(flat)) {
        this.assertScalarAnswer(`${collectionPath}[${first + offset}].${field}`, flat[field]);
      }
    });
  }

  /**
   * `rows` (flattened and stored for the check, as {@link storedRows} reads them) held to their
   * fields' kinds ({@link wrongShapeAnswer}), each cell named by the entry key it will take
   * (`first` for the first of `rows`). Without `refused` the first cell of the wrong shape is
   * thrown; with it each one is taken out of its row (the rows edited in place) and handed back.
   * A cell `held` says the answers already hold is not judged again. The rows, as given.
   */
  public rightShapeCells<T extends Record<string, unknown>>(
    collectionPath: string,
    rows: ReadonlyArray<T>,
    first: number,
    refused?: Array<{ path: string; error: unknown }>,
    held?: (path: string, value: unknown) => boolean
  ): ReadonlyArray<T> {
    rows.forEach((row, offset) => {
      const cells =
        refused !== undefined ? row : this.storedCells(collectionPath, this.flattenRow(collectionPath, row));
      for (const field of Object.keys(cells)) {
        const path = `${collectionPath}[${first + offset}].${field}`;
        const wrong = this.wrongShapeAnswer(path, cells[field]);
        if (wrong === undefined || held?.(path, cells[field]) === true) {
          continue;
        }
        if (refused === undefined) {
          throw wrong;
        }
        refused.push({ path, error: wrong });
        delete row[field];
      }
    });
    return rows;
  }

  /**
   * `value` as it is stored at `key`: a lone checkbox's `"true"` / `"false"` as the booleans, a
   * checkbox group's list of the values picked as its record of one boolean per option
   * (`checkboxAnswer`, `checkboxesAnswer`), so every surface reads the one shape. Anything
   * else as written.
   */
  public storedAnswer(key: string, value: unknown): unknown {
    if (value !== "true" && value !== "false" && !Array.isArray(value)) {
      return value;
    }
    const node = this.answerFieldAt(key);
    // The type as the definition's `kinds` map reads it, as the kernel does: a design system's
    // `ds-checks` mapped to `checkboxes` stores the record its base stores.
    const base = node !== undefined ? kernelKindBase(node.type, this.form.kinds) : undefined;
    if (node !== undefined && base === "checkbox") {
      return checkboxAnswer(value);
    }
    if (node !== undefined && base === "checkboxes") {
      return checkboxesAnswer(value, kernelOptionChoiceOf(node)?.options ?? []);
    }
    return value;
  }

  /** Rows written whole, each read as the runtime keys an entry ({@link flattenRow}) and its cells as {@link storedCells} stores them. */
  public storedRows(collectionPath: string, rows: ReadonlyArray<Record<string, unknown>>): Record<string, unknown>[] {
    return rows.map((row) => this.storedCells(collectionPath, this.flattenRow(collectionPath, row)));
  }

  /** A row's cells, each as {@link storedAnswer} stores the answer of that field of the collection's entries. */
  public storedCells(collectionPath: string, row: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = { ...row };
    for (const field of Object.keys(out)) {
      out[field] = this.storedAnswer(`${collectionPath}[0].${field}`, out[field]);
    }
    return out;
  }

  /** Each collection path -> its row fields (`sku`, `address.city`) -> the field's component. */
  private rowFieldNodes: Map<string, Map<string, ComponentNode>> | undefined;

  /**
   * The component of a field that holds one value whose answer is stored at `key` — a field of
   * the form, or a field of a collection's entry (`items[0].sku`) — or `undefined` for any other
   * key (a checkbox group, a file field, a plugin's type, a host's extra).
   */
  public singleValueFieldAt(key: string): ComponentNode | undefined {
    const node = this.answerFieldAt(key);
    return node !== undefined && SCALAR_ANSWER_TYPES.has(node.type) ? node : undefined;
  }

  /** The component whose answer is stored at `key`, a field of the form or of a collection's entry; `undefined` for a host's extra. */
  public answerFieldAt(key: string): ComponentNode | undefined {
    const id = this.componentIdForPath(key);
    let node = id !== undefined ? this.tree.find(id) : undefined;
    if (node === undefined && key.includes("[")) {
      if (this.rowFieldNodes === undefined) {
        const byCollection = new Map<string, Map<string, ComponentNode>>();
        const rowFields = kernelRowFields(this.form.root);
        for (const fieldId of Object.keys(rowFields)) {
          const field = rowFields[fieldId] as { collection: string; suffix: string };
          const fieldNode = this.tree.find(fieldId);
          if (fieldNode !== undefined) {
            const fields = byCollection.get(field.collection) ?? new Map<string, ComponentNode>();
            fields.set(field.suffix.slice(1), fieldNode);
            byCollection.set(field.collection, fields);
          }
        }
        this.rowFieldNodes = byCollection;
      }
      for (const collectionPath of this.collections.keys()) {
        const entry = entryKeyOf(key, collectionPath, this.rowsCap);
        if (entry !== undefined) {
          node = this.rowFieldNodes.get(collectionPath)?.get(entry.field);
          break;
        }
      }
    }
    return node;
  }

  /** The failure a non-scalar answer for a single-valued field is, or `undefined` when `value` may be stored at `key`. */
  public nonScalarAnswer(key: string, value: unknown): NonScalarAnswerError | undefined {
    if (isScalarAnswer(value)) {
      return undefined;
    }
    const node = this.singleValueFieldAt(key);
    return node !== undefined ? new NonScalarAnswerError(this.form.id, key, node.id, node.type) : undefined;
  }

  /**
   * The {@link WrongShapeAnswerError} for an answer, as stored ({@link storedAnswer}), that the
   * field's kind refuses — the field-constraints stage's and the kernel's kind check
   * (`kernelAnswerKindCode`, `kernelAnswerIsWrongShape`), and for a file field an answer that is
   * no attachment or names another storage than the field's — or `undefined` when it holds.
   * No answer (`undefined`, `null`) and an empty one are never refused here.
   */
  public wrongShapeAnswer(key: string, value: unknown): WrongShapeAnswerError | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }
    const node = this.answerFieldAt(key);
    if (node === undefined) {
      return undefined;
    }
    const base = kernelKindBase(node.type, this.form.kinds);
    let kind: string | null = null;
    if (base === FILE_COMPONENT_TYPE) {
      if (!kernelIsEmptyValue(value, base)) {
        const attachments = readFileAttachments(value);
        if (attachments.length !== (Array.isArray(value) ? value.length : 1)) {
          kind = "file";
        } else {
          const storage = readFileUploadConfiguration(node.configuration).storage;
          kind = attachments.some((attachment) => attachment.storage !== storage) ? "file.storage" : null;
        }
      }
    } else if (kernelAnswerIsWrongShape(base, value)) {
      kind = kernelAnswerKindCode(base, value) ?? base;
    } else if (!kernelIsEmptyValue(value, base)) {
      kind = kernelAnswerKindCode(base, value);
    }
    if (kind === null) {
      // A choice's answer of a shape no choice takes (a number for a radio, a record of other than
      // booleans for checkboxes): the kernel's option check refuses it (`option.notAllowed`).
      const choice = kernelOptionChoiceOf(node, (type) => kernelKindBase(type, this.form.kinds));
      if (choice !== undefined && kernelOptionPicked(choice.kind, value) === null) {
        kind = "option.notAllowed";
      }
    }
    return kind !== null ? new WrongShapeAnswerError(this.form.id, key, node.id, node.type, kind) : undefined;
  }

  /**
   * A draft's answers sorted for restoring: each read back as stored ({@link storedAnswer}),
   * one `setValue` would refuse ({@link nonScalarAnswer}) or of a shape its field's kind refuses
   * ({@link wrongShapeAnswer}) dropped, never converted. Text a box keeps as typed is the exception,
   * kept for now in `typed`: whether it stays depends on its field being on screen to correct.
   */
  public draftAnswers(values: Record<string, unknown>): {
    values: Record<string, unknown>;
    dropped: DraftRestoreResult["dropped"];
    typed: Array<{ path: string; error: WrongShapeAnswerError }>;
  } {
    const dropped: DraftRestoreResult["dropped"] = [];
    const typed: Array<{ path: string; error: WrongShapeAnswerError }> = [];
    for (const key of Object.keys(values)) {
      const refused = this.nonScalarAnswer(key, values[key]);
      if (refused !== undefined) {
        dropped.push({ path: key, error: refused });
        delete values[key];
        continue;
      }
      const stored = this.storedAnswer(key, values[key]);
      // Never converted: an answer of the wrong shape (a number field's `"12"`) is left out,
      // unless it is text a box keeps as typed (decided by the caller, once visibility is known).
      const wrong = this.wrongShapeAnswer(key, stored);
      if (wrong !== undefined && !this.typedTextAnswer(key, stored)) {
        dropped.push({ path: key, error: wrong });
        delete values[key];
      } else {
        if (wrong !== undefined) {
          typed.push({ path: key, error: wrong });
        }
        values[key] = stored;
      }
    }
    return { values, dropped, typed };
  }

  /**
   * Whether `value` at `key` is text a person typed into a box drawn for a number or a date that
   * the box keeps as typed when it cannot read it (`typed-answers.ts`): a string in such a field.
   */
  public typedTextAnswer(key: string, value: unknown): boolean {
    if (typeof value !== "string") {
      return false;
    }
    const node = this.answerFieldAt(key);
    const base = node !== undefined ? kernelKindBase(node.type, this.form.kinds) : undefined;
    return base === "number" || base === "date";
  }

  public assertScalarAnswer(key: string, value: unknown): void {
    const refused = this.nonScalarAnswer(key, value);
    if (refused !== undefined) {
      throw refused;
    }
  }
}
