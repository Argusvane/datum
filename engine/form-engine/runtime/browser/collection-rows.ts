/**
 * A form's collections as rows: each registered with its entry fields, a data grid opened with its
 * starting rows, the collection runtime's rows kept in step with the state's `collection[i].field`
 * keys, and the answers as sent to a server, every collection's entries posted as one list at its path.
 */
import type { FormDefinition } from "../../core/schema/types.js";
import type { FormStateStore } from "../../core/state/form-state.js";
import { applyHiddenValuePolicy } from "../../core/state/hidden-value-policy.js";
import { parseComponentPath } from "../../core/tree/component-path.js";
import type { ComponentTree } from "../../core/tree/component-tree.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";
import type { CollectionRuntime } from "./collection-runtime.js";
import { dataGridSettingsOf, isDataGrid, rowOperationsOf } from "../../core/schema/data-grid.js";
import { kernelRowFields } from "../../validation/wasm/kernel/field-constraints.js";
import type { RuntimeOrchestrator } from "./runtime-orchestrator.js";
import { type AnswerShapes, entryKeyOf } from "./answer-shapes.js";

/** A list of plain objects: rows posted whole at a collection's path (`items: [{ sku: "A" }, {}]`). */
export function isRowList(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((row) => row !== null && typeof row === "object" && !Array.isArray(row));
}

/** What {@link CollectionRows} reads of the runtime it serves. */
export interface CollectionRowsHost {
  form: FormDefinition;
  tree: ComponentTree;
  collectionRuntime: CollectionRuntime;
  /** The most rows a collection may hold. */
  rowsCapValue: number;
  answerShapes: AnswerShapes;
  stateStore: FormStateStore;
  /** The orchestrator, once the runtime has built it (after the collections are seeded). */
  orchestrator: () => RuntimeOrchestrator;
}

/** The rows of one runtime's collections. */
export class CollectionRows {
  private readonly host: CollectionRowsHost;

  constructor(host: CollectionRowsHost) {
    this.host = host;
  }

  public registerCollections(): void {
    // Each collection's fields within an entry (`sku`, `address.city`), for a binding that lists
    // none: what an empty row holds a key for.
    const rowFields = kernelRowFields(this.host.form.root);
    for (const node of [this.host.form.root, ...this.host.tree.descendantsOf(this.host.form.root.id)]) {
      const binding = node.collection;
      const collectionPath = collectionPathOf(node);
      if (binding && collectionPath !== undefined) {
        // The one reader of row operations: a grid's from its configuration,
        // a repeating section's from its binding, add and remove but not reorder by default.
        const operations = rowOperationsOf(node);
        const listed =
          Array.isArray(binding.itemFields) && binding.itemFields.length > 0 ? binding.itemFields : undefined;
        const itemFields =
          listed ??
          Object.keys(rowFields)
            .map((id) => rowFields[id] as { collection: string; suffix: string })
            .filter((field) => field.collection === collectionPath)
            .map((field) => field.suffix.slice(1));
        this.host.collectionRuntime.register(collectionPath, { componentId: node.id, operations, itemFields });
      }
    }
  }

  /**
   * Opens every data grid with its starting rows (`initialRows`) when the answers
   * hold none of its entries: empty rows, each holding a key per field so the row is drawn,
   * counted toward the grid's most and checked as one (see {@link writeEntryKeys}); it counts
   * toward the grid's least once it holds an answer. Not marked dirty: nobody typed anything.
   */
  public seedInitialRows(): void {
    for (const [collectionPath, entry] of this.host.collectionRuntime.collections) {
      const node = this.host.tree.find(entry.componentId);
      if (!node || !isDataGrid(node) || this.host.collectionRuntime.count(collectionPath) > 0) {
        continue;
      }
      // No more than the collection may hold: a host's cap below the grid's starting rows wins.
      const initial = Math.min(dataGridSettingsOf(node).initialRows, this.host.rowsCapValue);
      for (let index = 0; index < initial; index += 1) {
        this.host.collectionRuntime.addRow(collectionPath, this.host.answerShapes.emptyRow(collectionPath));
      }
      if (initial > 0) {
        this.writeEntryKeys(collectionPath);
      }
    }
  }

  /**
   * Gives every entry of a collection a key for each of its fields, `undefined` where it holds
   * no answer: an empty row is then a row to everything that reads the answers by
   * key — the renderer's row count, the field constraints' per-entry checks and row count, the
   * per-row calculations — as it is to the kernel, which is sent the row whole
   * ({@link withRowsWhole}). An undefined answer is left out of everything that crosses JSON.
   * From entry `from` on: the entries before it already hold their keys.
   */
  public writeEntryKeys(collectionPath: string, from = 0): void {
    const values = this.host.stateStore.readView().values;
    const fields = this.host.collectionRuntime.collections.get(collectionPath)?.itemFields ?? [];
    const count = this.host.collectionRuntime.count(collectionPath);
    for (let index = from; index < count; index += 1) {
      for (const field of fields) {
        const key = `${collectionPath}[${index}].${field}`;
        if (!Object.prototype.hasOwnProperty.call(values, key)) {
          this.host.stateStore.setComputedValue(parseComponentPath(key), undefined);
        }
      }
    }
  }

  /**
   * Seeds the collection runtime from the entries the answers hold (a draft put back):
   * each collection's rows rebuilt from its `collection[i].field` keys, then a grid with none
   * opened with its starting rows again.
   */
  public reseedCollections(): void {
    const values = this.host.stateStore.readView().values;
    for (const collectionPath of this.host.collectionRuntime.collections.keys()) {
      const rows: Record<string, unknown>[] = [];
      for (const key of Object.keys(values)) {
        const entry = entryKeyOf(key, collectionPath, this.host.rowsCapValue);
        if (entry === undefined) {
          continue;
        }
        while (rows.length <= entry.index) {
          rows.push({});
        }
        (rows[entry.index] as Record<string, unknown>)[entry.field] = values[key];
      }
      this.host.collectionRuntime.setRows(
        collectionPath,
        rows.map((row) => this.host.answerShapes.emptyRow(collectionPath, row)),
        { freshKeys: true }
      );
      this.writeEntryKeys(collectionPath);
    }
    this.seedInitialRows();
  }

  /**
   * A collection's rows as the answers hold them: one object per entry the
   * collection runtime counts, each with a key per field of the entry and every
   * `collection[i].field` answer the state holds for it — the per-row calculations' values
   * included, which the orchestrator writes into the state alone. What `FormRuntime.rows` and the
   * settled change after a row operation report.
   */
  public rowsFromState(collectionPath: string): Record<string, unknown>[] {
    const count = this.host.collectionRuntime.count(collectionPath);
    const rows: Record<string, unknown>[] = [];
    for (let index = 0; index < count; index += 1) {
      rows.push(this.host.answerShapes.emptyRow(collectionPath));
    }
    const values = this.host.stateStore.readView().values;
    for (const key of Object.keys(values)) {
      const entry = entryKeyOf(key, collectionPath, this.host.rowsCapValue);
      if (entry !== undefined && entry.index < count) {
        (rows[entry.index] as Record<string, unknown>)[entry.field] = values[key];
      }
    }
    return rows;
  }

  /**
   * Answers about to be put in wholesale (a draft) with every collection's rows posted whole
   * (`items: [...]`) read as the entries' keys, as `FormRuntime.replaceRows` reads them; a
   * list beside flat keys of its own is dropped, the flat keys winning as in the kernel.
   */
  public withRowListsAsKeys(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
    let out: Record<string, unknown> | undefined;
    for (const collectionPath of this.host.collectionRuntime.collections.keys()) {
      if (!Object.prototype.hasOwnProperty.call(values, collectionPath)) {
        continue;
      }
      const list = values[collectionPath];
      if (!isRowList(list)) {
        continue;
      }
      out ??= { ...values };
      delete out[collectionPath];
      if (Object.keys(values).some((key) => entryKeyOf(key, collectionPath, this.host.rowsCapValue) !== undefined)) {
        continue;
      }
      list.forEach((row, index) => {
        const flat = this.host.answerShapes.flattenRow(collectionPath, row);
        for (const field of Object.keys(flat)) {
          (out as Record<string, unknown>)[`${collectionPath}[${index}].${field}`] = flat[field];
        }
      });
    }
    return out ?? { ...values };
  }

  /**
   * The answers as sent to a server, every collection's entries posted as one list at its path:
   * `items: [{ sku: "A" }, {}]` in place of its `items[i].…` keys, an
   * empty row as `{}` and no row as `[]`, so the sandbox kernel reads every row the person saw
   * and counts what the browser drew. `drawn` is the answers as stored with the hidden-value
   * policy applied: the rows the person saw, which `values` (the sandbox's sanitized answers,
   * a transform's) may hold no key for when a row is empty. A collection that does not submit
   * (hidden and excluded, or cleared) is posted only if `values` still holds an answer of it,
   * and then as a list too. Flat entry keys are never posted; a form without a collection gets
   * `values` back as it is.
   */
  public withRowsWhole(
    values: Record<string, unknown>,
    drawn: Readonly<Record<string, unknown>>
  ): Record<string, unknown> {
    let out: Record<string, unknown> | undefined;
    for (const [collectionPath, entry] of this.host.collectionRuntime.collections) {
      const state = this.host.orchestrator().effectiveStates().get(entry.componentId);
      const submits = state === undefined || (state.submitValue && !state.clearValue);
      // Every row the person has, even one whose answers the hidden-value policy all withheld:
      // the browser counts it (`rows.max`, a required cell's rows), so the kernel is sent it as `{}`.
      let count = submits
        ? Math.max(this.drawnEntryCount(drawn, collectionPath), this.host.collectionRuntime.count(collectionPath))
        : 0;
      const found: Array<{ key: string; index: number; field: string }> = [];
      for (const key of Object.keys(values)) {
        const at = entryKeyOf(key, collectionPath, this.host.rowsCapValue);
        if (at === undefined) {
          continue;
        }
        found.push({ key, index: at.index, field: at.field });
        if (values[key] !== undefined && at.index + 1 > count) {
          count = at.index + 1;
        }
      }
      if (found.length === 0 && Object.prototype.hasOwnProperty.call(values, collectionPath)) {
        // Posted whole already (a transform's): left as it is.
        continue;
      }
      if (!submits && count === 0) {
        if (found.length > 0) {
          out ??= { ...values };
          for (const at of found) {
            delete out[at.key];
          }
        }
        continue;
      }
      const rows: Record<string, unknown>[] = [];
      for (let index = 0; index < count; index += 1) {
        rows.push({});
      }
      for (const at of found) {
        if (at.index < count && values[at.key] !== undefined) {
          (rows[at.index] as Record<string, unknown>)[at.field] = values[at.key];
        }
      }
      out ??= { ...values };
      for (const at of found) {
        delete out[at.key];
      }
      out[collectionPath] = rows;
    }
    return out ?? values;
  }

  /**
   * The rows the person saw: the answers as stored, form values only, with
   * the hidden-value policy applied. Read once per submission, for the sandbox's context, a
   * server check and the envelope alike.
   */
  public drawnRowsView(): Record<string, unknown> {
    return applyHiddenValuePolicy(
      this.host.orchestrator().formValues(this.host.stateStore.readView().values),
      this.host.orchestrator().effectiveStates(),
      (path) => this.host.orchestrator().componentIdForPath(path),
      (key) => this.host.orchestrator().collectionOwnerOf(key),
      (key) => this.host.orchestrator().rowFieldOf(key),
      (key) => this.host.orchestrator().rowStateOf(key)
    );
  }

  /** How many entries of a collection the answers hold a key for (an empty row's keys included). */
  private drawnEntryCount(values: Readonly<Record<string, unknown>>, collectionPath: string): number {
    let count = 0;
    for (const key of Object.keys(values)) {
      const entry = entryKeyOf(key, collectionPath, this.host.rowsCapValue);
      if (entry !== undefined && entry.index + 1 > count) {
        count = entry.index + 1;
      }
    }
    return count;
  }
}
