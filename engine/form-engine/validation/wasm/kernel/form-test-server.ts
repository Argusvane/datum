/**
 * The kernel driver's server half: how a form's tests read the definition and hold a scenario's
 * answers and place on its journey with nothing but the kernel, as the browser runtime would
 * (answers and rows written, row actions refused, pages moved through, a page's errors kept on
 * show), and why a snapshot's verdict could not be replayed on the server. The host side,
 * `createFormTestKernelDriver` (`../../../runtime/form-tests/form-test-kernel-driver.ts`), runs it in-process; the
 * sandbox's `test` op (`form-test-op.ts`) runs it inside the program.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link FORM_TEST_KERNEL_DRIVER_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types
 * may come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import type { ComponentNode } from "../../../core/schema/types.js";
import {
  kernelRecord,
  kernelOwn,
  kernelCompiledRule,
  kernelRuleSkipped
} from "../../../core/state/submittable-fold.js";
import type {
  FormTestValue,
  FormTestStartError,
  FormTestSkipReason,
  FormTestSnapshotError
} from "../../../core/form-tests/form-test-types.js";
import type { JourneyTrace, JourneyOwnership } from "../../../core/journey/journey-types.js";
import type { Journey } from "../../../core/schema/journey.js";
import { journeyReachable } from "../../../core/journey/journey-path.js";
import type { EffectiveNodeState } from "../../../core/state/effective-state.js";
import type { Expression } from "../../../core/expressions/expression.js";
import {
  kernelExprReadsHost,
  kernelExprReadsClock,
  kernelExprReadPaths
} from "../../../core/rules/evaluator/evaluator.js";
import { kernelRuleRun } from "../../../core/expressions/compile.js";
import { kernelOptionChoiceOf } from "../portable-options.js";
import type { WasmValidationError, WasmUnknownFieldsMode, WasmSubmissionOutcome } from "../wasm-validation-host.js";
import {
  kernelTreeIndex,
  kernelRowListPaths,
  kernelCollectionPathOf,
  kernelComponentIdsByPath,
  kernelValuePaths,
  kernelKeyShape,
  kernelDataGridRowsCap,
  kernelRowsCap,
  kernelDataGridRowBounds,
  kernelConfigurationOf,
  kernelResolveDataGridRowBounds,
  kernelFlattenRows,
  kernelPartitionValues
} from "./data-scope.js";
import { kernelRowFields, kernelRowKeyParts } from "./field-constraints.js";
import { kernelErrorPassesFold, kernelIsJourney, kernelPageComponentIds, type KernelSubmissionFold } from "./fold.js";
import type { KernelPrepared } from "./prepared.js";
import type { KernelEvaluation, KernelValidationError } from "../portable-kernel.js";

// --- Form tests: the server's reading ---------------------
//
// The kernel-shaped half of the form-test kernel driver (`form-test-kernel-driver.ts`), moved
// here so the sandbox's `test` op can run it: a module the kernel imports cannot import the
// kernel back, since the splice list below is built while this module loads.

/** The definition read once per driver: the compiled tree and the indexes every helper looks things up in. */
export interface FormTestServerIndex {
  order: string[];
  nodeById: Record<string, ComponentNode>;
  parentOf: Record<string, string>;
  /** Collection path -> `true`, for every repeating section (a data grid among them). */
  lists: Record<string, true>;
  /** Collection path -> the section's id. */
  collections: Record<string, string>;
  /** A row field's key shape (`items[].qty`) -> its id. */
  rowShapes: Record<string, string>;
  /** Value path -> the ids whose answer is stored there. */
  idsByPath: Record<string, string[]>;
  /** The ids of the row fields (the values of `rowShapes`), so a bare row key can be told from a field of the form. */
  entryFields: Record<string, true>;
}

/** The answers the driver holds: flat value-path keys, and each section's rows as row objects keyed within the row. */
export interface FormTestServerAnswers {
  flat: Record<string, unknown>;
  rows: Record<string, Array<Record<string, unknown>>>;
}

/** Where the scenario stands on its journey, as the runtime's journey state keeps it. */
export interface FormTestServerNavigation {
  page: string | undefined;
  completed: string[];
  /** The Check answers page a Change link left (`JourneyState.returnTo`), until it is reached or the person moves another way. */
  returnTo?: string | undefined;
}

/** The kernel's reading of the tree, built once: the compiled root's index, the row fields and the collections. */
export function kernelFormTestServerIndex(root: ComponentNode): FormTestServerIndex {
  const tree = kernelTreeIndex(root);
  const lists = kernelRowListPaths(root);
  const collections = kernelRecord() as Record<string, string>;
  for (const id of tree.order) {
    const node = kernelOwn(tree.nodeById, id);
    if (node === undefined || id === root.id) {
      continue;
    }
    const collection = kernelCollectionPathOf(node);
    if (
      collection !== undefined &&
      kernelOwn(lists, collection) === true &&
      kernelOwn(collections, collection) === undefined
    ) {
      collections[collection] = id;
    }
  }
  const rowShapes = kernelRecord() as Record<string, string>;
  const entryFields = kernelRecord() as Record<string, true>;
  const rowFields = kernelRowFields(root);
  for (const id of Object.keys(rowFields)) {
    entryFields[id] = true;
    const field = rowFields[id] as { collection: string; suffix: string };
    const shape = field.collection + "[]" + field.suffix;
    if (kernelOwn(rowShapes, shape) === undefined) {
      rowShapes[shape] = id;
    }
  }
  return {
    order: tree.order,
    nodeById: tree.nodeById,
    parentOf: tree.parentOf,
    lists,
    collections,
    rowShapes,
    idsByPath: kernelComponentIdsByPath(root, kernelValuePaths(root)),
    entryFields
  };
}

/**
 * The component that owns a value path, as the kernel keys answers to components: a row
 * field's key by its shape (`items[0].qty` is `items[].qty`, the entry index taken out as
 * `kernelKeyShape` takes it), a collection path by its section, any other path by the first
 * component whose answer is stored there.
 */
export function kernelFormTestServerComponentIdOf(index: FormTestServerIndex, path: string): string | undefined {
  const shape = kernelKeyShape(path);
  if (shape !== undefined && shape !== path) {
    return kernelOwn(index.rowShapes, shape);
  }
  const section = kernelOwn(index.collections, path);
  if (section !== undefined) {
    return section;
  }
  const owners = kernelOwn(index.idsByPath, path);
  return owners !== undefined && owners.length > 0 ? owners[0] : undefined;
}

export function kernelFormTestServerAnswers(): FormTestServerAnswers {
  return {
    flat: kernelRecord() as Record<string, unknown>,
    rows: kernelRecord() as Record<string, Array<Record<string, unknown>>>
  };
}

/** A key written as an own data property, so a key spelled `__proto__` stays a key. */
export function kernelFormTestServerPut(record: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(record, key, { value, writable: true, enumerable: true, configurable: true });
}

/**
 * A `given host.<name> = value` written into the host context the runs are given: a dotted name
 * nests (`host.org.unit` is `{ org: { unit } }`), a part that holds no record yet is made one,
 * as the browser's driver builds its runtime's context.
 */
export function kernelFormTestServerHostValue(into: Record<string, unknown>, name: string, value: FormTestValue): void {
  const parts = name.split(".");
  let cursor = into;
  for (let at = 0; at < parts.length - 1; at += 1) {
    const part = parts[at] as string;
    const next = kernelOwn(cursor, part);
    if (next === null || typeof next !== "object" || Array.isArray(next)) {
      const made = kernelRecord() as Record<string, unknown>;
      kernelFormTestServerPut(cursor, part, made);
      cursor = made;
    } else {
      cursor = next as Record<string, unknown>;
    }
  }
  kernelFormTestServerPut(cursor, parts[parts.length - 1] as string, value);
}

/**
 * An answer as the kernel reads a component of `type`: a list given to a `checkboxes` field is
 * the object of booleans that field stores, one per option as the renderer stores it
 * (`` over the options `a`, `b` is `{ a: true, b: false }`), since the kernel's shape check
 * refuses a list there; a picked value outside `offered` is ticked too. Everything
 * else as written, but for a lone checkbox's `"true"` and `"false"`, which are the booleans, as
 * the runtime's write stores them (`checkboxAnswer`, core/state/answer-shape.ts). `offered` is
 * the field's inline options, or what a `given options for` gave its source; absent, only the
 * picked values are stored.
 */
export function kernelFormTestServerAnswerFor(
  type: string | undefined,
  value: FormTestValue,
  offered?: string[]
): unknown {
  if (type === "checkbox" && (value === "true" || value === "false")) {
    return value === "true";
  }
  if (type === "checkboxes" && Array.isArray(value)) {
    const picked = kernelRecord() as Record<string, unknown>;
    const chosen: string[] = [];
    for (const item of value) {
      if (typeof item === "string" || typeof item === "number") {
        chosen.push(String(item));
      }
    }
    if (offered !== undefined) {
      for (const option of offered) {
        kernelFormTestServerPut(picked, option, chosen.indexOf(option) !== -1);
      }
    }
    for (const option of chosen) {
      kernelFormTestServerPut(picked, option, true);
    }
    // An ordinary object, as an answer arriving through JSON is.
    return Object.assign({}, picked);
  }
  return value;
}

/**
 * Whether a form test's `set` of `value` on a component of `type` is refused as `value.notScalar`:
 * a list written to a built-in type whose control holds one value (a text box, a text area, a
 * number or date control, a select, a radio group, a lone checkbox), which the runtime's write
 * refuses (`SCALAR_ANSWER_TYPES` in core/state/answer-shape.ts). A checkbox group, a file, a
 * plugin's type and an unknown path take the value as written.
 */
export function kernelFormTestServerNotScalar(type: string | undefined, value: FormTestValue): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  switch (type) {
    case "text":
    case "textarea":
    case "number":
    case "date":
    case "select":
    case "radio":
    case "checkbox":
      return true;
    default:
      return false;
  }
}

/**
 * The first cell of the row an `add row … with` would make (row `at` of `collection`) that
 * {@link kernelFormTestServerNotScalar} refuses, as its path (`items[2].sku`); `undefined` when
 * the row takes every cell. The runtime's add refuses such a cell as its write does, so the
 * drivers refuse the add before any row is made, as they refuse the `set`. `typeOf` is the type
 * of the component that owns a path, as each driver resolves it.
 */
export function kernelFormTestServerRowNotScalar(
  collection: string,
  at: number,
  values: Record<string, FormTestValue> | undefined,
  typeOf: (path: string) => string | undefined
): string | undefined {
  if (values === undefined) {
    return undefined;
  }
  const keys = Object.keys(values);
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k] as string;
    const path = collection + "[" + at + "]." + key;
    if (kernelFormTestServerNotScalar(typeOf(path), values[key] as FormTestValue)) {
      return path;
    }
  }
  return undefined;
}

/**
 * The options a `checkboxes` node offers a form test: the inline ones, or the ones a
 * `given options for` gave its source when `optionSnapshot` holds them; `undefined` for any other
 * node or a group with neither, so only the picked values are stored.
 */
export function kernelFormTestServerOffered(
  node: ComponentNode | undefined,
  optionSnapshot: unknown
): string[] | undefined {
  if (node === undefined || node.type !== "checkboxes") {
    return undefined;
  }
  const choice = kernelOptionChoiceOf(node);
  const given =
    choice !== undefined && choice.sourceId !== undefined && optionSnapshot !== undefined && optionSnapshot !== null
      ? kernelOwn(optionSnapshot as Record<string, unknown>, choice.sourceId)
      : undefined;
  if (Array.isArray(given)) {
    const offered: string[] = [];
    for (let e = 0; e < given.length; e += 1) {
      offered.push(String((given[e] as { value?: unknown }).value));
    }
    return offered;
  }
  return choice !== undefined ? choice.options : undefined;
}

/**
 * The cells of the row an `add row … with` would make (row `at` of `collection`), each as the
 * control would store it: `answerFor` turns the cell at its path (`items[2].tags`) and the value
 * as written into the answer a `set` of that cell stores (a list on a checkbox group becomes the
 * group's record). The one place the add and the set agree on a cell, for every driver.
 */
export function kernelFormTestServerRowAnswers(
  collection: string,
  at: number,
  values: Record<string, FormTestValue> | undefined,
  answerFor: (path: string, value: FormTestValue) => unknown
): Record<string, unknown> | undefined {
  if (values === undefined) {
    return undefined;
  }
  const answers = kernelRecord() as Record<string, unknown>;
  const keys = Object.keys(values);
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k] as string;
    const value = values[key] as FormTestValue;
    kernelFormTestServerPut(answers, key, answerFor(collection + "[" + at + "]." + key, value));
  }
  return answers;
}

/** The rows of `collection`, made when it has none. */
export function kernelFormTestServerRowsOf(
  answers: FormTestServerAnswers,
  collection: string
): Array<Record<string, unknown>> {
  const found = kernelOwn(answers.rows, collection);
  if (found !== undefined) {
    return found;
  }
  const made: Array<Record<string, unknown>> = [];
  answers.rows[collection] = made;
  return made;
}

/**
 * Writes an answer: a row field's into its row (rows up to the index made when absent, as the
 * runtime adds rows for a write past the last one), any other at its path. `undefined` clears.
 * False, with nothing written, for a row past those held at or past `limit` (the most rows the
 * collection takes, {@link kernelFormTestServerRowLimit}; absent, the cap every collection is
 * drawn to): a one-line step must not build more rows than a person could add, and never
 * hundreds of thousands. A caller that knows the grid's bound passes it and words the refusal.
 */
export function kernelFormTestServerWrite(
  answers: FormTestServerAnswers,
  lists: Record<string, true>,
  path: string,
  value: unknown,
  limit?: number
): boolean {
  const parts = kernelRowKeyParts(path, lists);
  if (parts === undefined) {
    if (value === undefined) {
      delete answers.flat[path];
    } else {
      kernelFormTestServerPut(answers.flat, path, value);
    }
    return true;
  }
  const held = kernelOwn(answers.rows, parts.collection);
  const count = held === undefined ? 0 : held.length;
  const at = Number(parts.digits);
  if (value === undefined && at >= count) {
    return true;
  }
  if (at >= count && at >= (typeof limit === "number" ? limit : kernelDataGridRowsCap())) {
    return false;
  }
  const rows = kernelFormTestServerRowsOf(answers, parts.collection);
  while (rows.length <= at) {
    rows.push(kernelRecord() as Record<string, unknown>);
  }
  const row = rows[at] as Record<string, unknown>;
  if (value === undefined) {
    delete row[parts.rest];
  } else {
    kernelFormTestServerPut(row, parts.rest, value);
  }
  return true;
}

/** Adds a row at the end of `collection`, holding `values` keyed within the row. False when `collection` is no section's. */
export function kernelFormTestServerAddRow(
  answers: FormTestServerAnswers,
  lists: Record<string, true>,
  collection: string,
  values: Record<string, unknown> | undefined
): boolean {
  if (kernelOwn(lists, collection) !== true) {
    return false;
  }
  const row = kernelRecord() as Record<string, unknown>;
  if (values !== undefined) {
    for (const key of Object.keys(values)) {
      const value = values[key];
      if (value !== undefined) {
        kernelFormTestServerPut(row, key, value);
      }
    }
  }
  kernelFormTestServerRowsOf(answers, collection).push(row);
  return true;
}

/** Removes row `index` of `collection`, the later rows moving up as the runtime's do. False when there is no such row. */
export function kernelFormTestServerRemoveRow(
  answers: FormTestServerAnswers,
  lists: Record<string, true>,
  collection: string,
  index: number
): boolean {
  if (kernelOwn(lists, collection) !== true) {
    return false;
  }
  const rows = kernelOwn(answers.rows, collection);
  if (rows === undefined || index < 0 || index >= rows.length) {
    return false;
  }
  rows.splice(index, 1);
  return true;
}

/**
 * The rows a data grid opens with, as `dataGridSettingsOf` reads them: `initialRows`
 * (one when absent or unusable) kept within the grid's bounds and within the run's row cap
 * (`rowsCap`, read by `kernelRowsCap`: the host's, else the default). Any other component opens
 * with none. The runtime seeds these before the first run, so a scenario's first row count is theirs.
 */
export function kernelFormTestServerInitialRows(node: ComponentNode, rowsCap?: unknown): number {
  if (node.type !== "dataGrid") {
    return 0;
  }
  const bounds = kernelDataGridRowBounds(node);
  const configured = kernelOwn(kernelConfigurationOf(node), "initialRows");
  let initial = 1;
  if (typeof configured === "number" && isFinite(configured) && configured >= 0) {
    initial = Math.floor(configured);
    if (initial > kernelDataGridRowsCap()) {
      initial = kernelDataGridRowsCap();
    }
  }
  if (initial < bounds.min) {
    initial = bounds.min;
  }
  if (bounds.max !== undefined && initial > bounds.max) {
    initial = bounds.max;
  }
  const cap = kernelRowsCap(rowsCap);
  return initial > cap ? cap : initial;
}

/** Gives every data grid its opening rows, each empty (posted as `{}`, which the kernel reads as a row: one toward the grid's most, none toward its least). */
export function kernelFormTestServerSeedRows(
  answers: FormTestServerAnswers,
  index: FormTestServerIndex,
  rowsCap?: unknown
): void {
  for (const collection of Object.keys(index.collections)) {
    const id = kernelOwn(index.collections, collection);
    const node = id === undefined ? undefined : kernelOwn(index.nodeById, id);
    if (node === undefined || kernelOwn(answers.rows, collection) !== undefined) {
      continue;
    }
    const initial = kernelFormTestServerInitialRows(node, rowsCap);
    if (initial > 0) {
      const rows = kernelFormTestServerRowsOf(answers, collection);
      for (let at = 0; at < initial; at += 1) {
        rows.push(kernelRecord() as Record<string, unknown>);
      }
    }
  }
}

/**
 * The most rows a collection may hold: a data grid's maximum where it is below the run's row cap,
 * else the cap every collection is held to (as `assertRowRoom`): `rowsCap` as `kernelRowsCap`
 * reads it, the host's number or the default. A grid's `rules.maxRows` formula, once evaluated
 * over the current answers (`rowBounds`, the fold's), overrules the fixed bound as `checkRows`
 * has it (`kernelResolveDataGridRowBounds`): the browser's add reads the resolved bound too.
 */
export function kernelFormTestServerRowLimit(
  index: FormTestServerIndex,
  collection: string,
  rowBounds?: Record<string, { min?: unknown; max?: unknown }>,
  rowsCap?: unknown
): number {
  const cap = kernelRowsCap(rowsCap);
  const id = kernelOwn(index.collections, collection);
  const node = id === undefined ? undefined : kernelOwn(index.nodeById, id);
  if (node !== undefined && node.type === "dataGrid") {
    const formula = rowBounds !== undefined && id !== undefined ? kernelOwn(rowBounds, id) : undefined;
    const max = kernelResolveDataGridRowBounds(kernelDataGridRowBounds(node), formula).max;
    if (max !== undefined && max < cap) {
      return max;
    }
  }
  return cap;
}

/** Whether one more row fits in `collection`. A path that is no collection has room: the add itself refuses it. */
export function kernelFormTestServerRowRoom(
  answers: FormTestServerAnswers,
  index: FormTestServerIndex,
  collection: string,
  rowBounds?: Record<string, { min?: unknown; max?: unknown }>,
  rowsCap?: unknown
): boolean {
  if (kernelOwn(index.lists, collection) !== true) {
    return true;
  }
  const held = kernelOwn(answers.rows, collection);
  return (held === undefined ? 0 : held.length) < kernelFormTestServerRowLimit(index, collection, rowBounds, rowsCap);
}

/**
 * Whether the section at `collection` lets a person add (or remove) rows, as the runtime reads
 * its row operations: a data grid's `canAdd` / `canRemove` (on unless `false`), any other
 * repeating section's `collection.operations.add` / `.remove` (on unless `false`).
 */
export function kernelFormTestServerAllows(
  index: FormTestServerIndex,
  collection: string,
  operation: "add" | "remove"
): boolean {
  const id = kernelOwn(index.collections, collection);
  const node = id === undefined ? undefined : kernelOwn(index.nodeById, id);
  if (node === undefined) {
    return true;
  }
  if (node.type === "dataGrid") {
    return kernelOwn(kernelConfigurationOf(node), operation === "add" ? "canAdd" : "canRemove") !== false;
  }
  const binding = node.collection as { operations?: unknown } | null | undefined;
  const operations = binding !== undefined && binding !== null ? binding.operations : undefined;
  return (
    operations === undefined ||
    operations === null ||
    kernelOwn(operations as Record<string, unknown>, operation) !== false
  );
}

/**
 * Why a row action is turned down, as the refusal the runner records (`refused` is the reason,
 * `params` what it is about), or `undefined` when the action may go ahead. The reasons and
 * their order are the runtime's: the path must be a repeating section's collection
 * (`unknownCollection`), then the operation allowed (`operations.add` / `operations.remove`),
 * then, adding, the most rows not passed (`rows.max`), or, removing, the row there
 * (`rowOutOfRange`). `rowIndex` is the row a removal names; `rowsCap` the run's row cap, as
 * {@link kernelFormTestServerRowLimit} takes it.
 */
export function kernelFormTestServerRowRefusal(
  answers: FormTestServerAnswers,
  index: FormTestServerIndex,
  collection: string,
  operation: "add" | "remove",
  rowIndex: number,
  rowBounds?: Record<string, { min?: unknown; max?: unknown }>,
  rowsCap?: unknown
): { refused: string; params: Record<string, unknown> } | undefined {
  const params = kernelRecord() as Record<string, unknown>;
  params.path = collection;
  if (kernelOwn(index.lists, collection) !== true) {
    return { refused: "unknownCollection", params };
  }
  if (!kernelFormTestServerAllows(index, collection, operation)) {
    return { refused: operation === "add" ? "operations.add" : "operations.remove", params };
  }
  if (operation === "add") {
    if (!kernelFormTestServerRowRoom(answers, index, collection, rowBounds, rowsCap)) {
      params.max = kernelFormTestServerRowLimit(index, collection, rowBounds, rowsCap);
      return { refused: "rows.max", params };
    }
    return undefined;
  }
  const held = kernelOwn(answers.rows, collection);
  const count = held === undefined ? 0 : held.length;
  if (rowIndex < 0 || rowIndex >= count) {
    params.index = rowIndex;
    params.count = count;
    return { refused: "rowOutOfRange", params };
  }
  return undefined;
}

/**
 * The page a refused submit takes the person to (the runtime's `revealErrorPage`): the earliest
 * page on the path that places a component holding an error that blocks, an error placed by its
 * component, else by its value path's. `undefined` when no such page stands on the path (an
 * error on no page, off the path or the form's own moves nothing).
 */
export function kernelFormTestServerRevealPage(
  errors: WasmValidationError[],
  index: FormTestServerIndex,
  pagesOf: Record<string, string[]> | undefined,
  trace: JourneyTrace | undefined
): string | undefined {
  if (pagesOf === undefined || trace === undefined || trace.pages.length === 0) {
    return undefined;
  }
  let earliest = -1;
  for (const error of errors) {
    if (!kernelFormTestServerBlocking(error)) {
      continue;
    }
    let id = error.componentId;
    if (id === undefined && error.path !== undefined) {
      id = kernelFormTestServerComponentIdOf(index, error.path);
    }
    const owners = id === undefined ? undefined : kernelOwn(pagesOf, id);
    if (owners === undefined) {
      continue;
    }
    for (const pageId of owners) {
      const at = trace.pages.indexOf(pageId);
      if (at >= 0 && (earliest < 0 || at < earliest)) {
        earliest = at;
      }
    }
  }
  return earliest >= 0 ? trace.pages[earliest] : undefined;
}

/**
 * Whether the page shown is a review page (`kind: "review"`) the path takes: a send refused there
 * stays there (the runtime's `revealErrorPage`), so the page lists the errors itself.
 */
export function kernelFormTestServerOnReview(
  journey: Journey | undefined,
  pageId: string | undefined,
  trace: JourneyTrace | undefined
): boolean {
  const page = kernelFormTestServerPage(journey, pageId);
  return page !== undefined && page.kind === "review" && trace !== undefined && trace.pages.indexOf(page.id) >= 0;
}

/**
 * The values a run is handed: every flat answer, and each section with rows as its list of row
 * objects at its collection path (each an ordinary object, as JSON builds them). A section with
 * no rows sends nothing, which is no rows.
 */
export function kernelFormTestServerValues(answers: FormTestServerAnswers): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(answers.flat)) {
    kernelFormTestServerPut(values, key, answers.flat[key]);
  }
  for (const collection of Object.keys(answers.rows)) {
    const rows = answers.rows[collection] as Array<Record<string, unknown>>;
    if (rows.length === 0) {
      continue;
    }
    const list: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      const plain: Record<string, unknown> = {};
      for (const key of Object.keys(row)) {
        kernelFormTestServerPut(plain, key, row[key]);
      }
      list.push(plain);
    }
    kernelFormTestServerPut(values, collection, list);
  }
  return values;
}

/** Row counts by collection path, every section of the form listed (none is `0`). */
export function kernelFormTestServerRowCounts(
  answers: FormTestServerAnswers,
  lists: Record<string, true>
): Record<string, number> {
  const counts = kernelRecord() as Record<string, number>;
  for (const collection of Object.keys(lists)) {
    const rows = kernelOwn(answers.rows, collection);
    counts[collection] = rows === undefined ? 0 : rows.length;
  }
  return counts;
}

/** Whether an error stops a move or a submission: one with no severity, or `error`. */
export function kernelFormTestServerBlocking(error: { severity?: string | undefined }): boolean {
  return error.severity === undefined || error.severity === "error";
}

export function kernelFormTestServerAnyBlocking(errors: ReadonlyArray<{ severity?: string | undefined }>): boolean {
  for (const error of errors) {
    if (kernelFormTestServerBlocking(error)) {
      return true;
    }
  }
  return false;
}

/**
 * A page's check, kept to the page: the errors on the components the kernel places
 * on it (`pageComponentIds`), and those on no component bar `journey.exit` (the exit is the
 * path's verdict, not the page's). `undefined` ids (a program that cannot scope) keep every error.
 */
export function kernelFormTestServerPageErrors(
  errors: WasmValidationError[],
  pageComponentIds: string[] | undefined
): WasmValidationError[] {
  if (pageComponentIds === undefined) {
    return errors;
  }
  const scoped: WasmValidationError[] = [];
  for (const error of errors) {
    if (
      error.componentId !== undefined ? pageComponentIds.indexOf(error.componentId) >= 0 : error.code !== "journey.exit"
    ) {
      scoped.push(error);
    }
  }
  return scoped;
}

/**
 * The errors on show once a page's check comes back: those it found replace whatever stood on
 * the page's components and on no component, as the runtime's page validation replaces the
 * errors within the page; the rest stand.
 */
export function kernelFormTestServerKeepShown(
  shown: WasmValidationError[],
  found: WasmValidationError[],
  pageComponentIds: string[] | undefined
): WasmValidationError[] {
  if (pageComponentIds === undefined) {
    return found;
  }
  const kept: WasmValidationError[] = [];
  for (const error of shown) {
    if (error.componentId !== undefined && pageComponentIds.indexOf(error.componentId) < 0) {
      kept.push(error);
    }
  }
  for (const error of found) {
    kept.push(error);
  }
  return kept;
}

/** Whether a blocking error on show stands on one of `componentIds`: what a deferred page's Continue reads. */
export function kernelFormTestServerShownBlocks(
  shown: WasmValidationError[],
  componentIds: string[] | undefined
): boolean {
  if (componentIds === undefined) {
    return false;
  }
  for (const error of shown) {
    if (
      error.componentId !== undefined &&
      componentIds.indexOf(error.componentId) >= 0 &&
      kernelFormTestServerBlocking(error)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The journey a scenario runs, as the runtime selects it (`resolveJourneySelection`): `none`
 * is the whole form; an id names one of the definition's journeys or is refused
 * (`scenario.unknownJourney`); absent, the definition's own choice (`defaultJourneyId`,
 * then the first; `opensAs` is the host's page choice and does not stop a test). The journey is returned as authored: the kernel
 * compiles it.
 */
export function kernelFormTestServerSelectJourney(
  configuration: unknown,
  given: string | undefined
): { journey: Journey | undefined; error?: FormTestStartError } {
  const journeys: Journey[] = [];
  let defaultId: string | undefined;
  if (configuration !== null && typeof configuration === "object" && !Array.isArray(configuration)) {
    const listed: unknown = kernelOwn(configuration as Record<string, unknown>, "journeys");
    if (Array.isArray(listed)) {
      // Only a journey of a usable shape counts, as the runtime's `readJourneys` drops the
      // rest: a malformed first entry is not the default, and a malformed one named is unknown.
      for (const entry of listed) {
        if (kernelIsJourney(entry)) {
          journeys.push(entry);
        }
      }
    }
    const named: unknown = kernelOwn(configuration as Record<string, unknown>, "defaultJourneyId");
    if (typeof named === "string" && named !== "") {
      defaultId = named;
    }
  }
  if (given === "none") {
    return { journey: undefined };
  }
  if (given !== undefined) {
    for (const journey of journeys) {
      if (journey.id === given) {
        return { journey };
      }
    }
    return { journey: undefined, error: "scenario.unknownJourney" };
  }
  // A form that `opensAs` a form still has its default journey for a test: the scenario walks
  // pages, and `given journey = none` is how it asks for the whole form.
  if (journeys.length === 0) {
    return { journey: undefined };
  }
  if (defaultId !== undefined) {
    for (const journey of journeys) {
      if (journey.id === defaultId) {
        return { journey };
      }
    }
  }
  return { journey: journeys[0] };
}

/** The page ids of a journey in its declared order. */
export function kernelFormTestServerPageOrder(journey: Journey | undefined): string[] {
  const order: string[] = [];
  if (journey === undefined || !Array.isArray(journey.pages)) {
    return order;
  }
  const pages: ReadonlyArray<Journey["pages"][number] | null> = journey.pages;
  for (const page of pages) {
    if (page !== null && typeof page === "object" && typeof page.id === "string") {
      order.push(page.id);
    }
  }
  return order;
}

/** A page of the journey by id, as authored. */
export function kernelFormTestServerPage(
  journey: Journey | undefined,
  pageId: string | undefined
): Journey["pages"][number] | undefined {
  if (journey === undefined || pageId === undefined || !Array.isArray(journey.pages)) {
    return undefined;
  }
  const pages: ReadonlyArray<Journey["pages"][number] | null> = journey.pages;
  for (const page of pages) {
    if (page !== null && typeof page === "object" && page.id === pageId) {
      return page;
    }
  }
  return undefined;
}

/** Whether Continue on `page` moves on unchecked (`validation.continue: "defer"`, the page's own over the journey's). */
export function kernelFormTestServerDeferred(
  journey: Journey | undefined,
  page: Journey["pages"][number] | undefined
): boolean {
  const pageValidation =
    page !== undefined ? (page.validation as Journey["pages"][number]["validation"] | null) : undefined;
  const own = pageValidation !== undefined && pageValidation !== null ? pageValidation.continue : undefined;
  if (own === "defer" || own === "page") {
    return own === "defer";
  }
  const journeyValidation = journey !== undefined ? (journey.validation as Journey["validation"] | null) : undefined;
  const settings =
    journeyValidation !== undefined && journeyValidation !== null ? journeyValidation.continue : undefined;
  return settings !== "page";
}

/**
 * After the answers moved: completed pages kept to the path, and a page the path no longer
 * takes giving way to the last page before it (in the journey's order) that it does take,
 * else its first page — the runtime's `reconcile`. A journey with no page on the path keeps
 * where it stands.
 */
export function kernelFormTestServerReconcile(
  navigation: FormTestServerNavigation,
  trace: JourneyTrace | undefined,
  order: string[]
): void {
  if (trace === undefined) {
    return;
  }
  const kept: string[] = [];
  for (const pageId of navigation.completed) {
    if (trace.pages.indexOf(pageId) >= 0) {
      kept.push(pageId);
    }
  }
  navigation.completed = kept;
  // A Change link's return target goes once the path no longer takes the page it names.
  if (navigation.returnTo !== undefined && trace.pages.indexOf(navigation.returnTo) < 0) {
    navigation.returnTo = undefined;
  }
  if (trace.pages.length === 0) {
    return;
  }
  if (navigation.page === undefined) {
    navigation.page = trace.pages[0];
    return;
  }
  if (trace.pages.indexOf(navigation.page) >= 0) {
    return;
  }
  navigation.returnTo = undefined;
  const at = order.indexOf(navigation.page);
  let target = trace.pages[0];
  for (const pageId of trace.pages) {
    if (order.indexOf(pageId) < at) {
      target = pageId;
    }
  }
  navigation.page = target;
}

/** Where Continue goes from `page` when nothing blocks: the next page on the path, else nowhere (the last page submits, an exit page stops). */
export function kernelFormTestServerNextPage(
  trace: JourneyTrace | undefined,
  page: string | undefined
): string | undefined {
  if (trace === undefined || page === undefined) {
    return undefined;
  }
  const at = trace.pages.indexOf(page);
  return at >= 0 && at + 1 < trace.pages.length ? trace.pages[at + 1] : undefined;
}

/** Where Back goes: the page before on the path, else nowhere. */
export function kernelFormTestServerBackPage(
  trace: JourneyTrace | undefined,
  page: string | undefined
): string | undefined {
  if (trace === undefined || page === undefined) {
    return undefined;
  }
  const at = trace.pages.indexOf(page);
  return at > 0 ? trace.pages[at - 1] : undefined;
}

/** Marks a page completed, once. */
export function kernelFormTestServerComplete(navigation: FormTestServerNavigation, page: string): void {
  if (navigation.completed.indexOf(page) < 0) {
    navigation.completed.push(page);
  }
}

/**
 * Where Continue goes from the page a Change link opened, and Back from one completed before the
 * Change (the runtime's `journeyReturning`): the first page on the path not completed (the page
 * shown left out), else the Check answers page. `undefined` when no return holds: none recorded,
 * the page shown is the review page, or the path no longer takes a review page by that id.
 */
export function kernelFormTestServerReturning(
  journey: Journey | undefined,
  trace: JourneyTrace | undefined,
  navigation: FormTestServerNavigation
): string | undefined {
  const returnTo = navigation.returnTo;
  if (
    returnTo === undefined ||
    trace === undefined ||
    navigation.page === undefined ||
    returnTo === navigation.page ||
    trace.pages.indexOf(returnTo) < 0
  ) {
    return undefined;
  }
  const review = kernelFormTestServerPage(journey, returnTo);
  if (review === undefined || review.kind !== "review") {
    return undefined;
  }
  for (const pageId of trace.pages) {
    if (pageId !== navigation.page && navigation.completed.indexOf(pageId) < 0) {
      return pageId;
    }
  }
  return returnTo;
}

/** Shows `target`: the return target of a Change link goes with any move but one that keeps it, and on reaching the review page. */
export function kernelFormTestServerMove(
  navigation: FormTestServerNavigation,
  target: string,
  keepReturn: boolean
): void {
  // No move to the page shown, as the runtime's movePage: a Change link's return survives it
  // (a refused send that reveals the asking step the person is on).
  if (navigation.page === target) {
    return;
  }
  if (navigation.returnTo !== undefined && (!keepReturn || navigation.returnTo === target)) {
    navigation.returnTo = undefined;
  }
  navigation.page = target;
}

/** The earliest page on the path that holds the component (the runtime's `view.pageOf`), else nowhere. */
export function kernelFormTestServerPageOf(
  pagesOf: Record<string, string[]> | undefined,
  trace: JourneyTrace | undefined,
  id: string | undefined
): string | undefined {
  const owners = pagesOf === undefined || id === undefined ? undefined : kernelOwn(pagesOf, id);
  if (owners === undefined || trace === undefined) {
    return undefined;
  }
  for (const pageId of trace.pages) {
    if (owners.indexOf(pageId) >= 0) {
      return pageId;
    }
  }
  return undefined;
}

/**
 * A Change link of the Check answers page the scenario stands on (`change <path>`, with `id` the
 * component the path names): opens the step that asks it and records the return, or answers the
 * coded refusal the runtime driver gives for the same case.
 */
export function kernelFormTestServerChange(
  journey: Journey | undefined,
  navigation: FormTestServerNavigation,
  trace: JourneyTrace | undefined,
  pagesOf: Record<string, string[]> | undefined,
  id: string | undefined,
  path: string
): { refused: string; params?: Record<string, unknown> } | undefined {
  const page = kernelFormTestServerPage(journey, navigation.page);
  if (page === undefined || page.kind !== "review" || trace === undefined || trace.pages.indexOf(page.id) < 0) {
    return { refused: "change.notReview", params: { path } };
  }
  const review = page.review as Journey["pages"][number]["review"] | null;
  if (review !== undefined && review !== null && review.change === false) {
    return { refused: "change.off", params: { path } };
  }
  const target = kernelFormTestServerPageOf(pagesOf, trace, id);
  if (target === undefined) {
    return { refused: "change.notListed", params: { path } };
  }
  if (navigation.completed.indexOf(target) < 0 && !journeyReachable(trace, navigation.completed, target)) {
    return { refused: "change.unreachable", params: { path, page: target } };
  }
  navigation.returnTo = page.id;
  navigation.page = target;
  return undefined;
}

/**
 * The run's answers as the kernel's fold reads them: the allowlist's known keys (or, under
 * `keep`, the rows flattened and everything else kept), as `runKernel` partitions them before
 * it folds.
 */
export function kernelFormTestServerFoldValues(
  prepared: KernelPrepared,
  values: Record<string, unknown>,
  unknownFields: WasmUnknownFieldsMode | undefined
): Record<string, unknown> {
  if (unknownFields === "keep") {
    return kernelFlattenRows(values, prepared.root, prepared).values;
  }
  return kernelPartitionValues(values, prepared.root, prepared).known;
}

/**
 * The evaluation a run builds for its rules (`runKernel`): the day, the host context the
 * scenario's `host.` givens make (absent when it gives none, so a rule reading `host.` is
 * skipped as on a server with no context), the plugins' functions, the shared pattern cache
 * refusing risky patterns.
 */
export function kernelFormTestServerEvaluation(
  prepared: KernelPrepared,
  today: string | undefined,
  functions: Record<string, (args: unknown[]) => unknown> | undefined,
  hostContext?: Record<string, unknown>,
  rowsCap?: number
): KernelEvaluation {
  const evaluation: KernelEvaluation = { regexCache: { refuseRisky: true } };
  if (rowsCap !== undefined) {
    evaluation.rowsCap = rowsCap;
  }
  if (today !== undefined) {
    evaluation.today = today;
  }
  if (hostContext !== undefined) {
    evaluation.hostContext = hostContext;
  }
  if (functions !== undefined) {
    evaluation.functions = functions;
  }
  if (prepared.unparsedCalculations.length > 0) {
    evaluation.unparsedCalculations = prepared.unparsedCalculations;
  }
  return evaluation;
}

/**
 * Each component's requiredness after the hidden-required policy: the fold's `required` (its
 * flag or its `requiredWhen`, relaxed where the server cannot replay a visibility) where a
 * `required` error on it would stand ({@link kernelErrorPassesFold}, the submit's own filter). A
 * hidden component is held to it only when it opts in to both `hiddenRequiredBehavior:
 * "required"` and `hiddenValidationBehavior: "validate"`, as `FormRuntime.requiredMap` says.
 */
export function kernelFormTestServerRequired(
  fold: KernelSubmissionFold,
  effective: Record<string, EffectiveNodeState>
): Record<string, boolean> {
  const required = kernelRecord() as Record<string, boolean>;
  for (const id of Object.keys(fold.required)) {
    required[id] =
      fold.required[id] === true &&
      kernelOwn(effective, id) !== undefined &&
      kernelErrorPassesFold({ componentId: id, code: "required" } as KernelValidationError, effective);
  }
  return required;
}

/**
 * The effective state of every component: the fold's, with the outcome's `effectiveState` laid
 * over it where the outcome lists a component (the run's own word). The outcome lists
 * only the components whose errors the hidden policy can drop, so the rest come from the fold.
 */
export function kernelFormTestServerEffective(
  fold: KernelSubmissionFold,
  reported: Record<string, EffectiveNodeState> | undefined
): Record<string, EffectiveNodeState> {
  const effective = kernelRecord() as Record<string, EffectiveNodeState>;
  for (const id of Object.keys(fold.effective)) {
    effective[id] = fold.effective[id] as EffectiveNodeState;
  }
  if (reported !== undefined) {
    for (const id of Object.keys(reported)) {
      effective[id] = reported[id] as EffectiveNodeState;
    }
  }
  return effective;
}

/**
 * The skip reason a rule this side leaves unevaluated earns: `host.` when it reads the host
 * context (whatever its scope) and the scenario gave no `host.` value (`hostKnown` false),
 * `browser` when it is scoped to the browser, else the clock when no day was given. A rule
 * that is none of those is `host`, the reason nothing else fits.
 */
export function kernelFormTestServerSkipReason(
  source: unknown,
  expression: Expression,
  today: string | undefined,
  hostKnown?: boolean
): FormTestSkipReason {
  if (hostKnown !== true && kernelExprReadsHost(expression)) {
    return "unreplayable.host";
  }
  if (kernelRuleRun(source) === "browser") {
    return "unreplayable.browser";
  }
  return today === undefined && kernelExprReadsClock(expression) ? "unreplayable.clock" : "unreplayable.host";
}

/** `reasons[id] = reason` unless a reason stands there; a secret one always wins. True when the record changed. */
export function kernelFormTestServerMark(
  reasons: Record<string, FormTestSkipReason>,
  id: string,
  reason: FormTestSkipReason
): boolean {
  const standing = kernelOwn(reasons, id);
  if (standing === undefined || (reason === "unreplayable.secret" && standing !== reason)) {
    reasons[id] = reason;
    return true;
  }
  return false;
}

/**
 * The component a rule's read names, for the closure over reads: the read is an id (a scope
 * word, `row.` or `ancestor.`, taken off), else a value path some component stores. A `host.`
 * read is no component.
 */
export function kernelFormTestServerReadId(index: FormTestServerIndex, path: string): string | undefined {
  if (path.indexOf("host.") === 0) {
    return undefined;
  }
  let name = path;
  if (name.indexOf("row.") === 0) {
    name = name.slice(4);
  } else if (name.indexOf("ancestor.") === 0) {
    name = name.slice(9);
  }
  if (kernelOwn(index.nodeById, name) !== undefined) {
    return name;
  }
  return kernelFormTestServerComponentIdOf(index, name);
}

/** Marks every component under `id` with `reason`; true when any mark was new. */
export function kernelFormTestServerMarkUnder(
  index: FormTestServerIndex,
  reasons: Record<string, FormTestSkipReason>,
  id: string,
  reason: FormTestSkipReason
): boolean {
  let changed = false;
  for (const other of index.order) {
    let parent = kernelOwn(index.parentOf, other);
    while (parent !== undefined) {
      if (parent === id) {
        if (kernelFormTestServerMark(reasons, other, reason)) {
          changed = true;
        }
        break;
      }
      parent = kernelOwn(index.parentOf, parent);
    }
  }
  return changed;
}

/**
 * Closes the marks over rule reads: a component whose rule reads a marked component is judged
 * on data this side does not have either, so it earns the same reason (a `visibleWhen` read
 * takes its descendants with it, as an own skipped visibility does). Repeated until nothing new
 * is marked, bounded by the number of components.
 */
export function kernelFormTestServerCloseReads(
  index: FormTestServerIndex,
  reasons: Record<string, FormTestSkipReason>
): void {
  const keys = ["visibleWhen", "enabledWhen", "readonlyWhen", "requiredWhen", "validWhen", "value"];
  for (let pass = 0; pass <= index.order.length; pass += 1) {
    let changed = false;
    for (const id of index.order) {
      const node = kernelOwn(index.nodeById, id);
      if (node === undefined || !node.rules) {
        continue;
      }
      for (const key of keys) {
        const source = kernelOwn(node.rules as Record<string, unknown>, key);
        const expression = source ? kernelCompiledRule(source) : undefined;
        if (expression === undefined) {
          continue;
        }
        let reason: FormTestSkipReason | undefined;
        for (const path of kernelExprReadPaths(expression)) {
          const read = kernelFormTestServerReadId(index, path);
          reason = read === undefined || read === id ? undefined : kernelOwn(reasons, read);
          if (reason !== undefined) {
            break;
          }
        }
        if (reason === undefined) {
          continue;
        }
        if (kernelFormTestServerMark(reasons, id, reason)) {
          changed = true;
        }
        if (key === "visibleWhen" && kernelFormTestServerMarkUnder(index, reasons, id, reason)) {
          changed = true;
        }
      }
    }
    if (!changed) {
      return;
    }
  }
}

/** The reason of the first marked component a rule source reads (a route's `when`), else `undefined`. */
export function kernelFormTestServerReadsReason(
  source: unknown,
  index: FormTestServerIndex,
  reasons: Record<string, FormTestSkipReason>
): FormTestSkipReason | undefined {
  const expression = source === undefined ? undefined : kernelCompiledRule(source);
  if (expression === undefined) {
    return undefined;
  }
  for (const path of kernelExprReadPaths(expression)) {
    const read = kernelFormTestServerReadId(index, path);
    const reason = read === undefined ? undefined : kernelOwn(reasons, read);
    if (reason !== undefined) {
      return reason;
    }
  }
  return undefined;
}

/**
 * Marks what a journey's path decides over a component this side could not replay. A route that
 * reads a marked component decides which page follows, so every later page is marked. Returns the first reason found, which is also the reason the path itself
 * is not this side's (`traceUnreplayable`: the page, the path, what was withheld or submitted),
 * or `undefined` when no journey runs or no condition reads a marked component.
 */
export function kernelFormTestServerMarkTrace(
  journey: Journey | undefined,
  index: FormTestServerIndex,
  ownership: JourneyOwnership | undefined,
  reasons: Record<string, FormTestSkipReason>
): FormTestSkipReason | undefined {
  if (journey === undefined || !Array.isArray(journey.pages)) {
    return undefined;
  }
  let first: FormTestSkipReason | undefined;
  const pages: ReadonlyArray<Journey["pages"][number] | null> = journey.pages;
  for (let at = 0; at < pages.length; at += 1) {
    const page = pages[at];
    if (page === null || typeof page !== "object") {
      continue;
    }
    let routed: FormTestSkipReason | undefined;
    if (Array.isArray(page.routes)) {
      const routes: ReadonlyArray<NonNullable<Journey["pages"][number]["routes"]>[number] | null> = page.routes;
      for (const route of routes) {
        const found =
          route !== null && typeof route === "object"
            ? kernelFormTestServerReadsReason(route.when, index, reasons)
            : undefined;
        if (found !== undefined && routed === undefined) {
          routed = found;
        }
      }
    }
    if (routed !== undefined) {
      first = first === undefined ? routed : first;
      for (let later = at + 1; later < pages.length; later += 1) {
        const next = pages[later];
        if (next !== null && typeof next === "object") {
          kernelFormTestServerMarkPage(ownership, next.id, routed, reasons);
        }
      }
    }
  }
  return first;
}

/** Marks the components a page places with `reason`. */
export function kernelFormTestServerMarkPage(
  ownership: JourneyOwnership | undefined,
  pageId: string,
  reason: FormTestSkipReason,
  reasons: Record<string, FormTestSkipReason>
): void {
  if (ownership === undefined) {
    return;
  }
  for (const id of kernelPageComponentIds(ownership, pageId)) {
    kernelFormTestServerMark(reasons, id, reason);
  }
}

/** Whether a component can decide a verdict: it is required, or has a `requiredWhen` or a `validWhen` that could refuse its answer. */
export function kernelFormTestServerCanRefuse(node: ComponentNode): boolean {
  if (kernelOwn(kernelConfigurationOf(node), "required") === true) {
    return true;
  }
  const given = node.rules as ComponentNode["rules"] | null;
  if (given === undefined || given === null) {
    return false;
  }
  const rules = given as Record<string, unknown>;
  return kernelOwn(rules, "requiredWhen") !== undefined || kernelOwn(rules, "validWhen") !== undefined;
}

/**
 * The components whose rules this side could not replay, with the reason an expectation on
 * them skips. From the outcome: `visibilitySkipped` (an own `visibleWhen` reading `host.`,
 * scoped to the browser, or reading the clock with no day; the components under it inherit
 * the reason, since the kernel relaxes their requiredness with it), `clockDependent` when no
 * day was given, `clientDerived` (a calculation kept as sent, which the server could not
 * reproduce), and `serverRules` for a component whose applied rule is `server-secret`
 * (`unreplayable.secret`: no driver may judge it). The outcome names no
 * component whose `requiredWhen`, `validWhen`, `enabledWhen` or `readonlyWhen` it skipped, so
 * those are read from the compiled definition with the kernel's own `kernelRuleSkipped`.
 * `hostKnown`: the run was given a host context (the scenario's `host.` givens), so a rule
 * reading `host.` was evaluated against it and earns no mark of its own.
 */
export function kernelFormTestServerUnreplayable(
  index: FormTestServerIndex,
  outcome: WasmSubmissionOutcome,
  today: string | undefined,
  hostKnown?: boolean
): Record<string, FormTestSkipReason> {
  const reasons = kernelRecord() as Record<string, FormTestSkipReason>;
  const keys = ["visibleWhen", "enabledWhen", "readonlyWhen", "requiredWhen", "validWhen", "value"];
  const serverRules = outcome.serverRules !== undefined ? outcome.serverRules : [];
  for (const id of index.order) {
    const node = kernelOwn(index.nodeById, id);
    if (node === undefined || !node.rules) {
      continue;
    }
    for (const key of keys) {
      const source = kernelOwn(node.rules as Record<string, unknown>, key);
      const expression = source ? kernelCompiledRule(source) : undefined;
      if (expression === undefined) {
        continue;
      }
      if (kernelRuleRun(source) === "server-secret" && serverRules.indexOf(id) >= 0) {
        kernelFormTestServerMark(reasons, id, "unreplayable.secret");
      } else if (kernelRuleSkipped(source, expression, key, "server", today, hostKnown)) {
        kernelFormTestServerMark(reasons, id, kernelFormTestServerSkipReason(source, expression, today, hostKnown));
      }
    }
  }
  const skipped = outcome.visibilitySkipped !== undefined ? outcome.visibilitySkipped : [];
  for (const id of skipped) {
    const node = kernelOwn(index.nodeById, id);
    const source =
      node !== undefined && node.rules ? kernelOwn(node.rules as Record<string, unknown>, "visibleWhen") : undefined;
    const expression = source ? kernelCompiledRule(source) : undefined;
    kernelFormTestServerMark(
      reasons,
      id,
      expression !== undefined
        ? kernelFormTestServerSkipReason(source, expression, today, hostKnown)
        : "unreplayable.host"
    );
  }
  // The components under a visibility the server could not replay: their requiredness is
  // relaxed with it (`kernelFoldRelaxUnreplayable`), so no expectation on them is this side's.
  if (skipped.length > 0) {
    for (const id of index.order) {
      let parent = kernelOwn(index.parentOf, id);
      while (parent !== undefined) {
        if (skipped.indexOf(parent) >= 0) {
          kernelFormTestServerMark(reasons, id, kernelOwn(reasons, parent) as FormTestSkipReason);
          break;
        }
        parent = kernelOwn(index.parentOf, parent);
      }
    }
  }
  if (today === undefined && outcome.clockDependent !== undefined) {
    for (const id of outcome.clockDependent) {
      if (kernelOwn(index.nodeById, id) !== undefined) {
        kernelFormTestServerMark(reasons, id, "unreplayable.clock");
      }
    }
  }
  if (outcome.clientDerived !== undefined) {
    for (const path of outcome.clientDerived) {
      // Kept as sent, so not reproduced here: a calculation reading `host.` with no host
      // context, or scoped to the browser, or reading an answer the server was not sent (one the
      // clock decides is marked above). The first two keep the reason their rule earns; the last
      // is `clientDerived`.
      const id = kernelFormTestServerComponentIdOf(index, path);
      if (id !== undefined) {
        const node = kernelOwn(index.nodeById, id);
        const source =
          node !== undefined && node.rules ? kernelOwn(node.rules as Record<string, unknown>, "value") : undefined;
        const expression = source ? kernelCompiledRule(source) : undefined;
        let reason: FormTestSkipReason = "unreplayable.clientDerived";
        if (hostKnown !== true && expression !== undefined && kernelExprReadsHost(expression)) {
          reason = "unreplayable.host";
        } else if (source !== undefined && kernelRuleRun(source) === "browser") {
          reason = "unreplayable.browser";
        }
        kernelFormTestServerMark(reasons, id, reason);
      }
    }
  }
  // What reads a marked component is judged on the same missing data.
  kernelFormTestServerCloseReads(index, reasons);
  return reasons;
}

/**
 * The reason the run's verdict is not wholly this side's, when a rule it left unevaluated could
 * have decided it. A verdict is the sum of every field's required and valid checks, and
 * `expect refused` / `expect accepted` / `expect no errors` name no field, so the field skip
 * cannot cover them: any component the marks reach (its own skipped `requiredWhen` or
 * `validWhen`; a skipped visibility, its own or a container's, which the kernel answers by
 * relaxing requiredness; a calculation kept as sent; a rule reading one of those) that can
 * refuse an answer (it is required, or has a `requiredWhen` or `validWhen`) names the reason,
 * the first in document order. A server-secret mark is not one: the kernel applies that rule, and
 * its field is skipped by its `unreplayable.secret` mark alone. Failing that, a journey path this side cannot
 * draw ({@link kernelFormTestServerTraceReason}) decides which pages' fields count.
 */
export function kernelFormTestServerVerdictReason(
  index: FormTestServerIndex,
  reasons: Record<string, FormTestSkipReason>,
  traceReason: FormTestSkipReason | undefined
): FormTestSkipReason | undefined {
  for (const id of index.order) {
    const reason = kernelOwn(reasons, id);
    if (reason === undefined || reason === "unreplayable.secret") {
      continue;
    }
    const node = kernelOwn(index.nodeById, id);
    if (node !== undefined && kernelFormTestServerCanRefuse(node)) {
      return reason;
    }
  }
  return traceReason;
}

/** An outcome error as a snapshot carries it: the field mapping and the code, the message worded by the caller. */
export function kernelFormTestServerSnapshotError(
  error: WasmValidationError,
  message: string | undefined
): FormTestSnapshotError {
  const entry = kernelRecord() as FormTestSnapshotError;
  if (error.componentId !== undefined) {
    entry.componentId = error.componentId;
  }
  if (error.path !== undefined) {
    entry.path = error.path;
  }
  entry.code = error.code;
  entry.stage = error.stage;
  if (message !== undefined) {
    entry.message = message;
  }
  return entry;
}

/** The kernel driver's server half, spliced into the sandbox program for the `test` op. */
export const FORM_TEST_KERNEL_DRIVER_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelFormTestServerIndex,
  kernelFormTestServerComponentIdOf,
  kernelFormTestServerAnswers,
  kernelFormTestServerPut,
  kernelFormTestServerHostValue,
  kernelFormTestServerAnswerFor,
  kernelFormTestServerNotScalar,
  kernelFormTestServerRowNotScalar,
  kernelFormTestServerOffered,
  kernelFormTestServerRowAnswers,
  kernelFormTestServerRowsOf,
  kernelFormTestServerWrite,
  kernelFormTestServerAddRow,
  kernelFormTestServerRemoveRow,
  kernelFormTestServerInitialRows,
  kernelFormTestServerSeedRows,
  kernelFormTestServerRowLimit,
  kernelFormTestServerRowRoom,
  kernelFormTestServerAllows,
  kernelFormTestServerRowRefusal,
  kernelFormTestServerRevealPage,
  kernelFormTestServerOnReview,
  kernelFormTestServerValues,
  kernelFormTestServerRowCounts,
  kernelFormTestServerBlocking,
  kernelFormTestServerAnyBlocking,
  kernelFormTestServerPageErrors,
  kernelFormTestServerKeepShown,
  kernelFormTestServerShownBlocks,
  kernelFormTestServerSelectJourney,
  kernelFormTestServerPageOrder,
  kernelFormTestServerPage,
  kernelFormTestServerDeferred,
  kernelFormTestServerReconcile,
  kernelFormTestServerNextPage,
  kernelFormTestServerBackPage,
  kernelFormTestServerComplete,
  kernelFormTestServerReturning,
  kernelFormTestServerMove,
  kernelFormTestServerPageOf,
  kernelFormTestServerChange,
  kernelFormTestServerFoldValues,
  kernelFormTestServerEvaluation,
  kernelFormTestServerRequired,
  kernelFormTestServerEffective,
  kernelFormTestServerSkipReason,
  kernelFormTestServerMark,
  kernelFormTestServerReadId,
  kernelFormTestServerMarkUnder,
  kernelFormTestServerCloseReads,
  kernelFormTestServerReadsReason,
  kernelFormTestServerMarkTrace,
  kernelFormTestServerMarkPage,
  kernelFormTestServerCanRefuse,
  kernelFormTestServerUnreplayable,
  kernelFormTestServerVerdictReason,
  kernelFormTestServerSnapshotError
];
