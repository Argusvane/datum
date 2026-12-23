/**
 * A table's rows as an assistant may read and write them, cell by cell, as data only.
 * {@link rowView} is the one copy of a row a result may hold: no hidden cell, no file's bytes.
 * {@link settleTables} holds a table about to be written to the cells an assistant may write. Both
 * judge a cell in its own row (`FormRuntime.rowState`): a column shown by `row.kind = "other"` is
 * hidden in the row template, so the template says nothing of a cell. Shared by the renderer
 * catalogue and the builder's Try it tool, which word the refusals themselves.
 */

import { isFileAttachment } from "../../core/schema/file-upload.js";
import { sameAnswer } from "../../core/state/answer-shape.js";
import type { RenderComponentModel } from "../../render/core/component-model.js";
import type { FieldKind } from "../../registry/kinds.js";
import type { FieldColumn } from "./kinds.js";
import { writabilityOfState, type Writability, type WritableState } from "./writability.js";

export type Row = Record<string, unknown>;

/** The refused cells listed of the tables one call wrote; the rest are counted, so the result of a long table fits. */
const REFUSED_CELLS_CAP = 50;

/** Where a cell's state is read: the runtime as it stands, or a trial over other answers (`FormRuntime.trialStates`). */
export interface CellStates {
  effectiveState(id: string): WritableState | undefined;
  rowState(entry: string, id: string): WritableState | undefined;
}

/** The states over a trial set of answers, and what the rules make of those answers (`FormRuntime.trialStates`). */
export interface TrialStates extends CellStates {
  /** The answer at a value path once the calculations and defaults are worked out. */
  valueAt?(path: string): unknown;
  /** Whether a field's state may rest on its own answer; taken to when absent. */
  stateReadsItself?(id: string): boolean;
}

/** A table: where its rows live, the component that owns them, and its columns. */
export interface TableShape {
  collection: string;
  ownerId: string;
  columns: readonly FieldColumn[];
}

/** A cell's own state in its row (`entry`, `items[0]`), hidden while its table is. `undefined` when it cannot be known. */
export function cellStateOf(
  states: CellStates,
  ownerId: string,
  entry: string,
  columnId: string
): WritableState | undefined {
  const cell = states.rowState(entry, columnId) ?? states.effectiveState(columnId);
  return cell !== undefined && states.effectiveState(ownerId)?.visible === false ? { ...cell, visible: false } : cell;
}

// ---- reading --------------------------------------------------------------------------------

/** What a result says of a file: never its bytes, its address or where it is kept. */
function fileInfo(file: Row): Row {
  return { name: file.name ?? "", type: file.type ?? "", size: file.size ?? 0 };
}

/** `value` with every uploaded file in it as its name, type and size. */
function withoutFileData(value: unknown): unknown {
  if (isFileAttachment(value)) {
    return fileInfo(value as unknown as Row);
  }
  if (Array.isArray(value)) {
    return value.map(withoutFileData);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutFileData(item)]));
  }
  return value;
}

/** An answer as a result holds it: `null` for none, a file field's files as a list of `{ name, type, size }`. */
export function answerView(kind: FieldKind, value: unknown): unknown {
  if (kind === "file") {
    return (Array.isArray(value) ? value : [value])
      .filter((item): item is Row => typeof item === "object" && item !== null)
      .map(fileInfo);
  }
  return value === undefined || (typeof value === "number" && !Number.isFinite(value)) ? null : withoutFileData(value);
}

/** Whether an answer holds an uploaded file, a nested table's rows included. */
export function holdsFile(value: unknown): boolean {
  return (
    isFileAttachment(value) || (value !== null && typeof value === "object" && Object.values(value).some(holdsFile))
  );
}

/** A row as a result holds it. */
export interface RowView {
  /** Column key to value, `null` for an empty cell. A hidden cell has no key here. */
  values: Row;
  /** The keys left out because nothing says whether the person sees them: a table inside the row, a stored key no column has. */
  withheld: string[];
}

/** The row at `index` of `table` as a result may hold it, each cell judged by `states`, which must be the ones the row was read under. */
export function rowView(row: Row, index: number, table: TableShape, states: CellStates): RowView {
  const values: Row = {};
  const withheld = new Set<string>();
  for (const column of table.columns) {
    const state = cellStateOf(states, table.ownerId, `${table.collection}[${index}]`, column.id);
    if (state === undefined || column.kind === "collection") {
      withheld.add(column.key);
    } else if (state.visible !== false) {
      values[column.key] = answerView(column.kind, row[column.key]);
    }
  }
  for (const key of Object.keys(row)) {
    if (!blank(row[key]) && !table.columns.some((column) => column.key === key)) {
      withheld.add(key.split("[")[0] as string);
    }
  }
  return { values, withheld: [...withheld] };
}

/** {@link rowView} over a table's rows; `withheld` is the keys left out of any of them. */
export function rowsView(
  rows: readonly Row[],
  table: TableShape,
  states: CellStates
): { rows: Row[]; withheld: string[] } {
  const views = rows.map((row, index) => rowView(row, index, table, states));
  return { rows: views.map((view) => view.values), withheld: [...new Set(views.flatMap((view) => view.withheld))] };
}

// ---- writing --------------------------------------------------------------------------------

/** Rows an assistant gave for a table, not yet written. */
export interface TableWrite {
  table: TableShape;
  /** The drawn models by component id, for a column's row template: what its cells are, never whether they are shown. */
  models: ReadonlyMap<string, RenderComponentModel>;
  /** The rows the table holds now. */
  before: readonly Row[];
  /** The index the first of `rows` takes: 0 for a table written whole, the row count for rows added. */
  from: number;
  /** The rows given, each cell read into its stored shape. */
  rows: readonly Row[];
  /** The columns whose cells are never written, whatever their state. */
  closed?: ReadonlySet<string>;
}

export interface RefusedCell {
  path: string;
  /** Why not; no `why` for a column of `closed`. */
  writability: Writability;
}

export interface SettledTable {
  /** The table's rows to write, whole. */
  rows: Row[];
  /** The paths of the answers that stay another writer's: cells carried over as they were, a calculation's aside. */
  kept: string[];
  /** Those of `kept` that hold what the column's default comes to in their row: nobody's, unless someone is known to have given it. */
  defaults: ReadonlySet<string>;
  /** Nothing to write: the rows are the ones the table holds, and a value given for a cell was refused. */
  refusedWhole: boolean;
}

export interface SettledTables {
  /** By collection path. */
  tables: Map<string, SettledTable>;
  /** The cells given a value that is not written, at most {@link REFUSED_CELLS_CAP} of them, and how many more there are. */
  refused: RefusedCell[];
  moreRefused: number;
}

export interface TablesWrite {
  /** The answers as stored now, by value path. */
  stored: Readonly<Row>;
  /** The call's accepted answers in the order they are written, each table's place included. */
  batch: ReadonlyMap<string, unknown>;
  tables: readonly TableWrite[];
  /** The states over a full set of answers, nothing written (`FormRuntime.trialStates`). */
  trial(values: Row): TrialStates;
}

function blank(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

interface Cell {
  write: TableWrite;
  row: Row;
  entry: string;
  /** Its table's own column object: the cells {@link settleTables} judges together share it. */
  column: FieldColumn;
  /** The row object names the column. */
  given: boolean;
  /** The row was there before. */
  existing: boolean;
  was: unknown;
  next: unknown;
  changes: boolean;
  written: boolean;
  why?: Writability;
}

function pathOf(cell: Cell): string {
  return `${cell.entry}.${cell.column.key}`;
}

function place(cell: Cell, value: unknown): void {
  cell.row[cell.column.key] = value;
}

function writabilityOfCell(cell: Cell, states: CellStates): Writability {
  const { column, write } = cell;
  const template = write.models.get(column.id);
  const state = cellStateOf(states, write.table.ownerId, cell.entry, column.id);
  if (template === undefined || state === undefined) {
    return { writable: false, why: "hidden" };
  }
  // The template with this row's state in place of its own, which no row need share.
  const model = {
    ...template,
    visible: state.visible !== false,
    disabled: state.disabled === true,
    readOnly: state.readonly === true
  };
  const writability = writabilityOfState(model, column.kind, states.effectiveState(write.table.ownerId), state);
  return writability.writable && write.closed?.has(column.key) ? { writable: false } : writability;
}

/** The cells of a write's rows, and those rows as they stand before any of it is applied. */
function cellsOf(write: TableWrite): { rows: Row[]; cells: Cell[] } {
  const cells: Cell[] = [];
  const rows = write.rows.map((wanted, offset) => {
    const at = write.from + offset;
    const before = write.before[at];
    const row: Row = { ...before };
    for (const column of write.table.columns) {
      const given = Object.prototype.hasOwnProperty.call(wanted, column.key);
      const next = given ? wanted[column.key] : undefined;
      const was = before?.[column.key];
      // A file cell given back as a result words it (its name, type and size) changes nothing.
      const same =
        column.kind === "file" && !blank(next)
          ? holdsFile(was) && sameAnswer(answerView("file", next), answerView("file", was))
          : sameAnswer(next ?? undefined, was ?? undefined);
      cells.push({
        write,
        row,
        entry: `${write.table.collection}[${at}]`,
        column,
        given,
        existing: before !== undefined,
        was,
        next,
        changes: !same,
        written: false
      });
    }
    return row;
  });
  return { rows: [...write.before.slice(0, write.from), ...rows], cells };
}

/**
 * The rows to write for each table, with every cell an assistant may not write
 * left as it is: the value its row number holds, or none in a new row. Worked out over trials, so
 * the caller writes once and no wrong value is ever stored.
 *
 * A cell is held to its state in the row as it will stand, so a column the same row shows
 * (`{ kind: "other", other: "x" }`) is written: the cells open now are taken first, then those they
 * open, until none is left to take. A cell the finished row locks is then put back, unless only its
 * own new value locks it (a status that closes its row): asked by a trial without that value, and
 * only of a column whose state rests on its own answer, so the trials do not grow with the columns a
 * status locks. A column a row leaves out is cleared where an assistant may write it, before and
 * after; elsewhere it keeps its value.
 */
export function settleTables(input: TablesWrite): SettledTables {
  const work = new Map(input.tables.map((write) => [write.table.collection, { write, ...cellsOf(write) }]));
  const cells = [...work.values()].flatMap((table) => table.cells);

  const states = (): TrialStates => {
    const values: Row = { ...input.stored };
    for (const [path, value] of input.batch) {
      const table = work.get(path);
      if (table === undefined) {
        values[path] = value;
        continue;
      }
      for (const key of Object.keys(values)) {
        if (key.startsWith(`${path}[`)) {
          delete values[key];
        }
      }
      table.rows.forEach((row, index) => {
        for (const column of table.write.table.columns) {
          values[`${path}[${index}].${column.key}`] = undefined;
        }
        for (const [key, value] of Object.entries(row)) {
          values[`${path}[${index}].${key}`] = value;
        }
      });
    }
    return input.trial(values);
  };

  if (work.size === 0) {
    return { tables: new Map(), refused: [], moreRefused: 0 };
  }
  let now = states();
  let waiting = cells.filter((cell) => cell.changes);
  for (let first = true; waiting.length > 0; first = false) {
    const open = waiting.filter((cell) => {
      cell.why = writabilityOfCell(cell, now);
      return cell.why.writable;
    });
    if (open.length === 0) {
      break;
    }
    for (const cell of open) {
      place(cell, cell.next);
      cell.written = true;
    }
    waiting = waiting.filter((cell) => !cell.written && (cell.given || !first));
    now = states();
  }
  for (;;) {
    const locked = cells.filter((cell) => cell.written && !(cell.why = writabilityOfCell(cell, now)).writable);
    const back = locked.filter((cell) => now.stateReadsItself?.(cell.column.id) === false);
    // The cells their row locks go back first: what is left is asked over the row without them.
    for (const column of new Set(back.length > 0 ? [] : locked.map((cell) => cell.column))) {
      const same = locked.filter((cell) => cell.column === column);
      same.forEach((cell) => place(cell, cell.was));
      const without = states();
      for (const cell of same) {
        const why = writabilityOfCell(cell, without);
        if (!why.writable) {
          cell.why = why;
          back.push(cell);
        }
        place(cell, cell.next);
      }
    }
    if (back.length === 0) {
      break;
    }
    for (const cell of back) {
      place(cell, cell.was);
      cell.written = false;
    }
    now = states();
  }

  const defaults = new Set<string>();
  const mayDefault = cells.filter(
    (cell) => !cell.written && !blank(cell.was) && cell.write.models.get(cell.column.id)?.node.rules?.defaultValue
  );
  if (mayDefault.length > 0) {
    mayDefault.forEach((cell) => place(cell, undefined));
    const filled = states();
    for (const cell of mayDefault) {
      place(cell, cell.was);
      if (sameAnswer(filled.valueAt?.(pathOf(cell)), cell.was)) {
        defaults.add(pathOf(cell));
      }
    }
  }

  const tables = new Map<string, SettledTable>();
  const refused: RefusedCell[] = [];
  for (const [collection, table] of work) {
    const kept: string[] = [];
    const refusedBefore = refused.length;
    const keys = new Set(table.write.table.columns.map((column) => column.key));
    for (const cell of table.cells) {
      if (cell.written) {
        continue;
      }
      const path = pathOf(cell);
      const writability = writabilityOfCell(cell, now);
      const hidden =
        cellStateOf(now, cell.write.table.ownerId, cell.entry, cell.column.id)?.visible === false && cell.existing;
      // A hidden cell given the very value it holds is refused like any other: saying nothing would tell it was right.
      if (cell.given && (cell.changes || hidden)) {
        refused.push({ path, writability: writability.writable ? (cell.why ?? writability) : writability });
      }
      if (writability.why !== "calculated" && (cell.changes || !writability.writable) && !blank(cell.was)) {
        kept.push(path);
      }
    }
    table.rows.forEach((row, index) => {
      for (const key of Object.keys(row)) {
        if (index >= table.write.from && !keys.has(key) && !blank(row[key])) {
          kept.push(`${collection}[${index}].${key}`);
        }
      }
    });
    const changed = table.rows.length !== table.write.before.length || table.cells.some((cell) => cell.written);
    tables.set(collection, {
      rows: table.rows,
      kept,
      defaults,
      refusedWhole: !changed && refused.length > refusedBefore
    });
  }
  return {
    tables,
    refused: refused.slice(0, REFUSED_CELLS_CAP),
    moreRefused: Math.max(0, refused.length - REFUSED_CELLS_CAP)
  };
}
