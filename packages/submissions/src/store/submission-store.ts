import type {
  CatalogKey,
  FormCatalogEntry,
  Page,
  RecordFilter,
  RecordListOptions,
  StoredKeyMaterial,
  SubmissionRecord
} from "../types.js";

/**
 * Where the server keeps things. One interface, several homes: a `Map` for tests,
 * IndexedDB in the browser, a database behind a Node host later. Every method is async and
 * takes and returns plain data; a store never validates, never signs, never renders.
 */
export interface SubmissionStore {
  putCatalogEntry(entry: FormCatalogEntry): Promise<void>;
  getCatalogEntry(key: CatalogKey): Promise<FormCatalogEntry | undefined>;
  /** Every entry, newest registration first. */
  listCatalog(): Promise<FormCatalogEntry[]>;
  /** Removes the entry; with `cascade`, its records and their blobs too. */
  deleteCatalogEntry(key: CatalogKey, options?: { cascade?: boolean }): Promise<void>;

  putRecord(record: SubmissionRecord): Promise<void>;
  getRecord(id: string): Promise<SubmissionRecord | undefined>;
  listRecords(options?: RecordListOptions): Promise<Page<SubmissionRecord>>;
  countRecords(filter?: RecordFilter): Promise<number>;
  /** Removes the record and the blobs it references. */
  deleteRecord(id: string): Promise<void>;

  putBlob(ref: string, bytes: Uint8Array, meta: { mimeType: string }): Promise<void>;
  getBlob(ref: string): Promise<{ bytes: Uint8Array; mimeType: string } | undefined>;
  deleteBlob(ref: string): Promise<void>;

  getKeyMaterial(): Promise<StoredKeyMaterial | undefined>;
  putKeyMaterial(material: StoredKeyMaterial): Promise<void>;

  /** Forgets everything: catalog, records, blobs and keys. */
  clear(): Promise<void>;
}

export const DEFAULT_PAGE_SIZE = 50;

/** Whether a record matches a filter — shared by the stores that filter in memory. */
export function recordMatches(record: SubmissionRecord, filter: RecordFilter | undefined): boolean {
  if (!filter) {
    return true;
  }
  if (filter.formKey !== undefined && `${record.formId}@${record.formVersion}` !== filter.formKey) {
    return false;
  }
  if (filter.status !== undefined && record.status !== filter.status) {
    return false;
  }
  if (filter.locale !== undefined && record.locale !== filter.locale) {
    return false;
  }
  if (filter.source !== undefined && record.source !== filter.source) {
    return false;
  }
  if (filter.digest !== undefined && record.digest !== filter.digest) {
    return false;
  }
  if (filter.from !== undefined && record.receivedAt < filter.from) {
    return false;
  }
  if (filter.to !== undefined && record.receivedAt >= filter.to) {
    return false;
  }
  return true;
}

/** What a record is ordered by. */
export type RecordPosition = Pick<SubmissionRecord, "receivedAt" | "id">;

/**
 * The cursor a page ends on: the last item's time and id. A position in the order and no reference
 * to the record, so the next page starts after it whatever was added or deleted meanwhile.
 */
export function cursorOf(record: RecordPosition): string {
  return `${record.receivedAt}|${record.id}`;
}

/**
 * The position a cursor names, split at the first `|` (an id may hold one); `undefined` for one
 * {@link cursorOf} never writes: no `|`, or nothing on one side of it.
 */
export function positionOfCursor(cursor: string): RecordPosition | undefined {
  const bar = cursor.indexOf("|");
  return bar > 0 && bar < cursor.length - 1
    ? { receivedAt: cursor.slice(0, bar), id: cursor.slice(bar + 1) }
    : undefined;
}

/** Newest first by default; the id breaks ties so the order is total. */
export function compareRecords(a: RecordPosition, b: RecordPosition, order: "desc" | "asc"): number {
  const byTime = ascendingByTime(a, b);
  return order === "asc" ? byTime : -byTime;
}

function ascendingByTime(a: RecordPosition, b: RecordPosition): number {
  if (a.receivedAt < b.receivedAt) {
    return -1;
  }
  if (a.receivedAt > b.receivedAt) {
    return 1;
  }
  if (a.id < b.id) {
    return -1;
  }
  return a.id > b.id ? 1 : 0;
}

/** Where the page after `cursor` starts in the ordered list; past its end when nothing comes after it, or when it is no cursor. */
function startAfter(ordered: readonly SubmissionRecord[], cursor: string, order: "desc" | "asc"): number {
  const position = positionOfCursor(cursor);
  const next = position ? ordered.findIndex((record) => compareRecords(record, position, order) > 0) : -1;
  return next < 0 ? ordered.length : next;
}

/** Filters, orders and pages a whole list in memory — what the `Map` store does, and what the IndexedDB store does after its index narrowed the set. */
export function pageRecords(all: readonly SubmissionRecord[], options: RecordListOptions = {}): Page<SubmissionRecord> {
  const order = options.order ?? "desc";
  const matching = all
    .filter((record) => recordMatches(record, options.filter))
    .sort((a, b) => compareRecords(a, b, order));
  const start = options.cursor ? startAfter(matching, options.cursor, order) : 0;
  const limit = Math.max(1, options.limit ?? DEFAULT_PAGE_SIZE);
  const items = matching.slice(start, start + limit);
  const last = items[items.length - 1];
  const more = start + limit < matching.length && last !== undefined;
  return { items, total: matching.length, ...(more ? { cursor: cursorOf(last) } : {}) };
}
