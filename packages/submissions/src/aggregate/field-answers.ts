import { isRecord, kernelSectionEntries } from "@argusvane/datum-engine";

import { recordValuesOf } from "../record-values.js";
import type { SubmissionRecord } from "../types.js";
import type { FieldDescriptor } from "./field-index.js";

/**
 * A field's answers in one record: the one answer (`undefined` when there is none) of a field
 * that stands on its own, and for a field of a row one entry per row, in row order, `undefined`
 * where that row has no answer to it. The list is empty when no row has one. Every field of the
 * same rows gives a list of the same length, so the first entry of each is the first row.
 */
export type FieldAnswers = (record: SubmissionRecord, field: FieldDescriptor) => unknown[];

/** What stands at a path of an answers object: its own flat key, else the same path through nested objects. */
function valueAt(values: Record<string, unknown>, path: string): unknown {
  if (Object.hasOwn(values, path)) {
    return values[path];
  }
  // Nested answers: `applicant.firstName` may be stored flat or as an object.
  let current: unknown = values;
  for (const part of path.split(".")) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, part)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * The rows kept at a collection path, read as the kernel reads them: `items[0].qty` keys, else
 * the whole list at `items`, which only a document nothing judged still holds.
 */
function rowsAt(values: Record<string, unknown>, collectionPath: string): Array<Record<string, unknown>> {
  const keyed = kernelSectionEntries(values, { [collectionPath]: collectionPath })[collectionPath] ?? [];
  if (keyed.length > 0) {
    return keyed;
  }
  const list = valueAt(values, collectionPath);
  return Array.isArray(list) && list.every(isRecord) ? list : [];
}

/**
 * The lookup the CSV and the statistics share. It splits a record into its rows once, whatever
 * the number of row fields asked for, so make one per export or count and let it go with it: a
 * record changed meanwhile would be read as it was.
 */
export function createFieldAnswers(): FieldAnswers {
  const rowsOf = new WeakMap<SubmissionRecord, Map<string, Array<Record<string, unknown>>>>();
  return (record, field) => {
    const { row } = field;
    if (row === undefined) {
      return [valueAt(recordValuesOf(record), field.valuePath)];
    }
    let collections = rowsOf.get(record);
    if (collections === undefined) {
      collections = new Map();
      rowsOf.set(record, collections);
    }
    let rows = collections.get(row.collectionPath);
    if (rows === undefined) {
      rows = rowsAt(recordValuesOf(record), row.collectionPath);
      collections.set(row.collectionPath, rows);
    }
    const answers = rows.map((entry) => valueAt(entry, row.key));
    return answers.some((answer) => answer !== undefined) ? answers : [];
  };
}
