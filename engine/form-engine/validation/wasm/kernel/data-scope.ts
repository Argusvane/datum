/**
 * Where each answer lives in the data, as the kernel reads a definition's tree: the
 * data-scope value paths and data keys (mirrors of `core/tree/data-scope.ts`), repeating
 * sections and the data grids bound as sections with their row bounds, the allowlist of key
 * shapes the form defines and the partition of a submission's keys by it (what
 * `unknownFields` strips, keeps or rejects), the tree and value indexes, and the value paths
 * the `inspect` answer lists.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_DATA_SCOPE_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import type { ComponentNode } from "../../../core/schema/types.js";
import { kernelMaxComponentDepth } from "../../../core/expressions/compile.js";
import { kernelRecord, kernelOwn, kernelFoldHoldsOwnAnswer } from "../../../core/state/submittable-fold.js";
import type { InspectedPath } from "../../../core/expressions/inspect.js";
import { kernelOptionKeyShape, kernelOptionSourceId, kernelOptionSourceFree } from "../portable-options.js";
import { kernelPreparedGet, type KernelPrepared } from "./prepared.js";
import { kernelSortKeys } from "./serialization.js";
import type { KernelIndexRow } from "../portable-kernel.js";

export function kernelConfigurationOf(node: ComponentNode): Record<string, unknown> {
  const configuration = node.configuration;
  return configuration && typeof configuration === "object" && !Array.isArray(configuration)
    ? (configuration as Record<string, unknown>)
    : {};
}

/** Mirrors `isDataScopeContainer` (core/tree/data-scope.ts). */
export function kernelIsDataScopeContainer(node: ComponentNode): boolean {
  if (node.type !== "container") {
    return false;
  }
  return kernelConfigurationOf(node).scopeData !== false;
}

/** Mirrors `isValidDataKey` (core/tree/data-scope.ts): the path-segment grammar, not digits alone. */
export function kernelIsValidDataKey(value: unknown): boolean {
  return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value) && !/^\d+$/.test(value);
}

/** Mirrors `dataKeyOf`: a node's own segment in the data — its valid data key, else its id. */
export function kernelDataKeyOf(node: ComponentNode): string {
  const key = kernelConfigurationOf(node).dataKey;
  return kernelIsValidDataKey(key) ? (key as string) : node.id;
}

/** Mirrors `collectionPathOf`: where a repeating section's entries live, as written; else nothing. */
export function kernelCollectionPathOf(node: ComponentNode): string | undefined {
  const binding = node.collection;
  if (!binding) {
    return undefined;
  }
  const configured = binding.collectionPath;
  return typeof configured === "string" && configured.length > 0 ? configured : node.id;
}

/**
 * A node's own enumerable keys copied onto a new plain object, `skip` left out. Each key is
 * defined, not assigned, so an own `__proto__` key stays a key, as an object spread keeps it.
 */
export function kernelGridCopy(from: Record<string, unknown>, skip: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys = Object.keys(from);
  for (let at = 0; at < keys.length; at += 1) {
    const key = keys[at] as string;
    if (skip.indexOf(key) < 0) {
      Object.defineProperty(out, key, { value: from[key], writable: true, enumerable: true, configurable: true });
    }
  }
  return out;
}

/**
 * Whether a node is a data grid {@link kernelNormalizeDataGrid} binds: one with no collection
 * binding. Mirrors `normalizeDataGrids` (core/schema/data-grid.ts), for a grid whose id is a
 * text: one with any other id (a definition `check` refuses) is left as it is, a group holding
 * no data, since a collection read off a non-text id is no key the run can walk.
 */
export function kernelDataGridNeedsNormal(node: unknown): boolean {
  return (
    node !== null &&
    typeof node === "object" &&
    (node as { type?: unknown }).type === "dataGrid" &&
    typeof (node as { id?: unknown }).id === "string" &&
    (node as ComponentNode).collection === undefined
  );
}

/**
 * The kernel's mirror of the binding `normalizeDataGrids` gives a grid (core/schema/data-grid.ts)
 * for a node {@link kernelDataGridNeedsNormal} names: its rows live at its id. A new
 * object; nothing handed in is changed.
 */
export function kernelNormalizeDataGrid(node: ComponentNode): ComponentNode {
  const bound = kernelGridCopy(node as unknown as Record<string, unknown>, []);
  bound.collection = { collectionPath: node.id };
  return bound as unknown as ComponentNode;
}

/**
 * Whether any data grid in the tree needs {@link kernelNormalizeDataGrid}: one pass with an
 * explicit stack, no deeper than one level past the depth the run accepts (a deeper tree is
 * refused before it is read, and a cycle a host's objects might hold ends there).
 */
export function kernelDataGridsPending(root: unknown): boolean {
  const limit = kernelMaxComponentDepth() + 1;
  const stack: Array<{ node: unknown; level: number }> = [{ node: root, level: 1 }];
  while (stack.length > 0) {
    const top = stack.pop() as { node: unknown; level: number };
    if (kernelDataGridNeedsNormal(top.node)) {
      return true;
    }
    const children: unknown =
      top.node !== null && typeof top.node === "object" ? (top.node as { children?: unknown }).children : undefined;
    if (top.level >= limit || children === null || typeof children !== "object" || Array.isArray(children)) {
      continue;
    }
    const slots = Object.keys(children as object);
    for (let s = 0; s < slots.length; s += 1) {
      const group: unknown = (children as Record<string, unknown>)[slots[s] as string];
      if (!Array.isArray(group)) {
        continue;
      }
      for (let at = 0; at < group.length; at += 1) {
        const child: unknown = group[at];
        if (child !== null && typeof child === "object") {
          stack.push({ node: child, level: top.level + 1 });
        }
      }
    }
  }
  return false;
}

/**
 * The kernel's mirror of `normalizeDataGrids` (core/schema/data-grid.ts): every data
 * grid in the tree bound to a collection. Applied to `context.form` at the top of
 * {@link runKernel}, before anything walks the definition, so the run reads a grid's rows where
 * the browser does, and by the `inspect` op's paths and the `check` op. Returns the root handed in when nothing needed rewriting;
 * otherwise a copy that shares every subtree it did not change, the definition handed in never
 * changed. Walked with an explicit stack (children before their parent), no deeper than one
 * level past the depth the run accepts, so a tree of any depth cannot exhaust the sandbox's stack.
 */
export function kernelNormalizeDataGrids(root: ComponentNode): ComponentNode {
  if (root === null || typeof root !== "object" || !kernelDataGridsPending(root)) {
    return root;
  }
  const limit = kernelMaxComponentDepth() + 1;
  const holder: unknown[] = [root];
  const stack: Array<{
    node: ComponentNode;
    next: ComponentNode;
    level: number;
    into: unknown[];
    at: number;
    open: boolean;
    slots: string[];
    lists: Array<unknown[] | undefined>;
  }> = [{ node: root, next: root, level: 1, into: holder, at: 0, open: false, slots: [], lists: [] }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as (typeof stack)[number];
    if (!frame.open) {
      frame.open = true;
      frame.next = kernelDataGridNeedsNormal(frame.node) ? kernelNormalizeDataGrid(frame.node) : frame.node;
      const children: unknown = frame.next.children;
      if (frame.level < limit && children !== null && typeof children === "object" && !Array.isArray(children)) {
        const slots = Object.keys(children as object);
        for (let s = 0; s < slots.length; s += 1) {
          const slot = slots[s] as string;
          const group: unknown = (children as Record<string, unknown>)[slot];
          frame.slots.push(slot);
          if (!Array.isArray(group)) {
            frame.lists.push(undefined);
            continue;
          }
          const walked = group.slice();
          frame.lists.push(walked);
          for (let at = walked.length - 1; at >= 0; at -= 1) {
            const child: unknown = walked[at];
            if (child !== null && typeof child === "object") {
              stack.push({
                node: child as ComponentNode,
                next: child as ComponentNode,
                level: frame.level + 1,
                into: walked,
                at,
                open: false,
                slots: [],
                lists: []
              });
            }
          }
        }
      }
      continue;
    }
    stack.pop();
    let next = frame.next;
    const children = next.children as Record<string, unknown> | undefined;
    let changed = false;
    for (let s = 0; s < frame.slots.length && !changed; s += 1) {
      const walked = frame.lists[s];
      const group = children !== undefined ? (children[frame.slots[s] as string] as unknown[]) : undefined;
      if (walked !== undefined && group !== undefined) {
        for (let at = 0; at < walked.length; at += 1) {
          if (walked[at] !== group[at]) {
            changed = true;
            break;
          }
        }
      }
    }
    if (changed && children !== undefined) {
      const groups: Record<string, unknown> = {};
      for (let s = 0; s < frame.slots.length; s += 1) {
        const slot = frame.slots[s] as string;
        const walked = frame.lists[s];
        Object.defineProperty(groups, slot, {
          value: walked !== undefined ? walked : children[slot],
          writable: true,
          enumerable: true,
          configurable: true
        });
      }
      const copy =
        next === frame.node
          ? (kernelGridCopy(next as unknown as Record<string, unknown>, []) as unknown as ComponentNode)
          : next;
      (copy as unknown as Record<string, unknown>).children = groups;
      next = copy;
    }
    frame.into[frame.at] = next;
  }
  return holder[0] as ComponentNode;
}

/** The most rows a grid's bounds may name: `DATA_GRID_ROWS_CAP` (core/schema/data-grid.ts), a function the program can splice. */
export function kernelDataGridRowsCap(): number {
  return 500;
}

/**
 * The most rows a collection (a data grid or a repeating section) may hold in a run: the host's
 * `rowsCap` when it is a positive safe integer, else the default ({@link kernelDataGridRowsCap}).
 * One number for grids and sections alike, on both sides: the browser's runtime reads its own
 * through this function too. A grid's own `maxRows` applies below it. What an author may write
 * as a bound is still held to the default (`kernelDataGridRowBounds`), whatever the host's cap.
 */
export function kernelRowsCap(given: unknown): number {
  return typeof given === "number" && Number.isSafeInteger(given) && given > 0 ? given : kernelDataGridRowsCap();
}

/**
 * A data grid's row-count bounds as `dataGridSettingsOf` reads them (core/schema/data-grid.ts):
 * `minRows` a whole number from 0 (a fraction floored, past the cap read as the cap,
 * anything else 0); `maxRows` the same, absent (or unreadable) for no bound, and never below
 * `minRows`.
 */
export function kernelDataGridRowBounds(node: ComponentNode): { min: number; max: number | undefined } {
  const configuration = kernelConfigurationOf(node);
  const cap = kernelDataGridRowsCap();
  function whole(value: unknown, fallback: number): number {
    if (typeof value !== "number" || !isFinite(value) || value < 0) {
      return fallback;
    }
    const floored = Math.floor(value);
    return floored > cap ? cap : floored;
  }
  const min = whole(configuration.minRows, 0);
  const configured = configuration.maxRows === undefined ? undefined : whole(configuration.maxRows, Number.NaN);
  const max = configured === undefined || isNaN(configured) ? undefined : Math.max(configured, min);
  return { min, max };
}

/**
 * A data grid's bounds once its formulas have spoken: `resolveDataGridRowBounds`
 * (core/schema/data-grid.ts) in the kernel's shape, over the fixed bounds
 * {@link kernelDataGridRowBounds} read. A formula's value that is a finite whole number from 0
 * wins (one past the cap read as the cap); anything else leaves the fixed bound in force. A
 * maximum below the resolved minimum reads as the minimum. A test holds the two equal.
 */
export function kernelResolveDataGridRowBounds(
  fixed: { min: number; max: number | undefined },
  formula: { min?: unknown; max?: unknown } | undefined
): { min: number; max: number | undefined } {
  const cap = kernelDataGridRowsCap();
  function read(value: unknown): number | undefined {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      return undefined;
    }
    if (value > cap) {
      return cap;
    }
    return value === 0 ? 0 : value;
  }
  const fromMin = formula !== undefined ? read(formula.min) : undefined;
  const fromMax = formula !== undefined ? read(formula.max) : undefined;
  const min = fromMin !== undefined ? fromMin : fixed.min;
  const max = fromMax !== undefined ? fromMax : fixed.max;
  return { min, max: max === undefined ? undefined : Math.max(max, min) };
}

/**
 * Mirrors `buildValuePaths`: component id -> the path its own control reads and writes, each
 * data-scoping container above it adding its segment (its data key, else its id).
 */
export function kernelValuePaths(root: ComponentNode): Record<string, string> {
  const paths = kernelRecord() as Record<string, string>;
  function walk(node: ComponentNode, prefix: string): void {
    const path = prefix.length > 0 ? prefix + "." + kernelDataKeyOf(node) : kernelDataKeyOf(node);
    paths[node.id] = path;
    const childPrefix = kernelIsDataScopeContainer(node) ? path : prefix;
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child, childPrefix);
      }
    }
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      walk(child, "");
    }
  }
  paths[root.id] = root.id;
  return paths;
}

/**
 * Every key shape the schema defines — the sanitization allowlist — with `[]` where an entry
 * index goes. Mirrors `buildValuePaths` (root excluded: the form root holds no value) for the
 * nodes that claim a place in the data ({@link kernelClaimsData}): a field, a data-scoping
 * container, a repeating section. A node that holds no data — a button, static HTML, an image, a
 * signature, a fieldset or any other plain group — defines no key, so a submitted key spelled
 * like its id is not taken as known.
 * One addition: a repeating section's entries are known where they live — at its collection
 * path as written, whatever container sits above it, as the runtime and the PDF read them
 * — and only there. The section itself is `items` (its entries as one list); a
 * field of an entry is `items[].name`, keyed within the entry as `buildRowKeys` keys it, so a
 * section nested in another is `lines[].qty` at its own collection path, as the runtime keeps
 * it. A row field submitted as `items[0].name` has the shape `items[].name`
 * ({@link kernelKeyShape}).
 *
 * A data grid is a repeating section: its rows are entries at its collection path
 * and its children are the fields of one entry, read here as any section's are. A grid with no
 * binding is bound at its id before anything walks the definition
 * ({@link kernelNormalizeDataGrids}), so no case of its own is needed.
 */
export function kernelKnownKeyShapes(root: ComponentNode): Record<string, true> {
  const known = kernelRecord() as Record<string, true>;
  function walk(node: ComponentNode, prefix: string): void {
    const collection = kernelCollectionPathOf(node);
    let childPrefix: string;
    if (collection !== undefined) {
      // A collection path written with brackets would make forged index shapes known and the
      // runtime's own keys unknown: such a section has no known keys at all.
      if (collection.indexOf("[") >= 0 || collection.indexOf("]") >= 0) {
        return;
      }
      known[collection] = true;
      childPrefix = collection + "[]";
    } else {
      const path = prefix.length > 0 ? prefix + "." + kernelDataKeyOf(node) : kernelDataKeyOf(node);
      // Only a node with a place of its own in the data: the predicate the fold keys by.
      if (kernelClaimsData(node)) {
        known[path] = true;
      }
      childPrefix = kernelIsDataScopeContainer(node) ? path : prefix;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child, childPrefix);
      }
    }
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      walk(child, "");
    }
  }
  return known;
}

/**
 * Every value path the schema defines, entry indexes left out: {@link kernelKnownKeyShapes}
 * with a row field's `items[].name` read as `items.name`. Not the allowlist, which holds
 * where an index goes.
 */
export function kernelKnownValuePaths(root: ComponentNode): Record<string, true> {
  const known = kernelRecord() as Record<string, true>;
  for (const shape of Object.keys(kernelKnownKeyShapes(root))) {
    known[shape.replace(/\[\]/g, "")] = true;
  }
  return known;
}

/**
 * A submitted key's shape as {@link kernelKnownKeyShapes} writes it: each entry index —
 * digits with no leading zero, as the runtime writes them (`[0]`, `[12]`) — as `[]`. At most nine
 * digits: an index a double cannot hold exactly (`[9007199254740993]`) would be read back as
 * another row's, and the checks on its cells would read nothing.
 * `undefined` for a key with any other bracket in it (`[01]`, `[-1]`, `[x]`, `[]`, a stray
 * `[` or `]`), which no schema defines. Where an index may stand is the allowlist's to say, so
 * `province[0]`, `items.name`, `items[0][1].name` and `items[0].name[2]` take shapes it does
 * not hold.
 */
export function kernelKeyShape(key: string): string | undefined {
  // Written once, in the option check's module (which imports nothing): both ask the same shape.
  return kernelOptionKeyShape(key);
}

/**
 * What one run remembers about the keys it is handed, shared by the row flattening, the
 * partition and the fold (all read the same keys): each key's shape ({@link kernelKeyShapeOnce})
 * and whether the schema defines it ({@link kernelDefinesKey}). Both records are prototype-free
 * and belong to the run: a key's answer never depends on anything else.
 */
export interface KernelKeyMemo {
  defined: Record<string, boolean>;
  shapes: Record<string, string | false>;
}

/**
 * {@link kernelKeyShape} asked once per key of a run: `shapes` (prototype-free, one per run)
 * remembers each answer, `false` for a key with no shape. The row flattening and the partition
 * read the same keys, so they share one.
 */
export function kernelKeyShapeOnce(shapes: Record<string, string | false>, key: string): string | undefined {
  const seen = shapes[key];
  if (seen !== undefined) {
    return seen === false ? undefined : seen;
  }
  const shape = kernelKeyShape(key);
  shapes[key] = shape === undefined ? false : shape;
  return shape;
}

/**
 * Whether the schema defines a submitted key: its shape ({@link kernelKeyShape}) is one the
 * allowlist ({@link kernelKnownKeyShapes}) holds. What {@link kernelPartitionValues} keeps, and
 * what the fold's rules, the journey and a PDF layout's `when` may read.
 * `memo` remembers the answer per key; `shapes` the key's shape ({@link kernelKeyShapeOnce}).
 */
export function kernelDefinesKey(
  knownShapes: Record<string, true>,
  key: string,
  memo?: Record<string, boolean>,
  shapes?: Record<string, string | false>
): boolean {
  if (memo !== undefined) {
    const seen = memo[key];
    if (seen !== undefined) {
      return seen;
    }
  }
  const shape = shapes !== undefined ? kernelKeyShapeOnce(shapes, key) : kernelKeyShape(key);
  const defined = shape !== undefined && kernelOwn(knownShapes, shape) === true;
  if (memo !== undefined) {
    memo[key] = defined;
  }
  return defined;
}

/**
 * Collapses collection indexes so `items[2].name` reads as `items.name` — for naming the
 * component an error's path belongs to. The allowlist reads a key's exact shape instead
 * ({@link kernelKeyShape}).
 */
export function kernelNormalizePath(key: string): string {
  return key.replace(/\[\d+\]/g, "");
}

/**
 * The keys whose answer is a list of rows: each repeating section's collection path,
 * a data grid's among them, as written, found by the walk
 * {@link kernelKnownKeyShapes} takes (a path written with brackets is none, and a section with
 * one hides its subtree). No prototype.
 */
export function kernelRowListPaths(root: ComponentNode): Record<string, true> {
  const lists = kernelRecord() as Record<string, true>;
  function walk(node: ComponentNode): void {
    const collection = kernelCollectionPathOf(node);
    if (collection !== undefined) {
      if (collection.indexOf("[") >= 0 || collection.indexOf("]") >= 0) {
        return;
      }
      lists[collection] = true;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child);
      }
    }
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      walk(child);
    }
  }
  return lists;
}

/**
 * The key shapes ({@link kernelKeyShape}) of the data-scoping containers that hold no answer of
 * their own: a container's key only leads on to the keys of what it holds, so nothing posted at
 * it is a value. The walk {@link kernelKnownKeyShapes} takes; a shape
 * some other node also claims (a field sharing the container's data key) is left out, as it may
 * hold an answer. No prototype.
 */
export function kernelContainerKeys(root: ComponentNode): Record<string, true> {
  const containers = kernelRecord() as Record<string, true>;
  const others = kernelRecord() as Record<string, true>;
  function walk(node: ComponentNode, prefix: string): void {
    const collection = kernelCollectionPathOf(node);
    let childPrefix: string;
    if (collection !== undefined) {
      if (collection.indexOf("[") >= 0 || collection.indexOf("]") >= 0) {
        return;
      }
      others[collection] = true;
      childPrefix = collection + "[]";
    } else {
      const path = prefix.length > 0 ? prefix + "." + kernelDataKeyOf(node) : kernelDataKeyOf(node);
      if (kernelIsDataScopeContainer(node)) {
        containers[path] = true;
      } else if (kernelClaimsData(node)) {
        others[path] = true;
      }
      childPrefix = kernelIsDataScopeContainer(node) ? path : prefix;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child, childPrefix);
      }
    }
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of group) {
      walk(child, "");
    }
  }
  for (const shape of Object.keys(others)) {
    delete containers[shape];
  }
  return containers;
}

/**
 * Rows posted whole, read as the flat keys the runtime writes. A section's entries
 * (a data grid's rows among them) travel as `items[0].sku`, one key per answer; a
 * host or a hand-made submission may post them instead as one list at the collection path
 * (`items: [{ sku: "A-1" }]`), which the allowlist would keep as one answer, the PDF would
 * read as rows and the index would store as one row. So, before the allowlist reads anything,
 * a list of plain objects at such a key becomes the flat keys (`items[0].sku`), in place: each
 * row's key is appended to `items[i]`, and a plain object under a key that leads to known
 * keys (a data-scoping container in the entry, `addr: { city }`) is read the same way, a
 * level at a time, while one that does not (a checkboxes answer) is the answer. The same goes
 * for such an object posted at a container's key among the values themselves (`addr: { city }`
 * is read as `addr.city`); a key sent flat beside it wins (`superseded`), and an
 * object nested past 16 levels, which cannot be read as keys and is not an answer, is not
 * stored (`unreadable`, and in `unknownKeys`). Every reader then sees one shape. A key the rows spell that the schema does not define is left for
 * `unknownFields`, like any other. When flat keys for the same list are sent too
 * (`items[0].sku` beside `items`), they win and the list is dropped (`superseded`). A value
 * at such a key that is not a list of plain objects is not rows at all: it is listed in
 * `malformed`, kept in place, and its key is treated as one the schema does not define. An
 * empty list is no rows and becomes no key.
 */
export function kernelFlattenRows(
  values: Record<string, unknown>,
  root: ComponentNode,
  prepared?: KernelPrepared,
  shapes?: Record<string, string | false>
): {
  values: Record<string, unknown>;
  malformed: string[];
  superseded: string[];
  unreadable: string[];
  emptyRows: string[];
  filledRows: string[];
} {
  const lists = kernelPreparedGet(prepared, root, "rowLists", () => kernelRowListPaths(root));
  const branches = kernelPreparedGet(prepared, root, "branches", () => {
    const known = kernelPreparedGet(prepared, root, "knownShapes", () => kernelKnownKeyShapes(root));
    const found = kernelRecord() as Record<string, true>;
    for (const shape of Object.keys(known)) {
      for (let at = shape.indexOf("."); at >= 0; at = shape.indexOf(".", at + 1)) {
        found[shape.slice(0, at)] = true;
      }
    }
    return found;
  });
  const keys = Object.keys(values);
  const flatFor = kernelRecord() as Record<string, true>;
  for (const key of keys) {
    const bracket = key.indexOf("[");
    if (bracket > 0 && kernelOwn(lists, key.slice(0, bracket)) === true) {
      flatFor[key.slice(0, bracket)] = true;
    }
  }
  const containers = kernelPreparedGet(prepared, root, "containerKeys", () => kernelContainerKeys(root));
  const out = kernelRecord() as Record<string, unknown>;
  const malformed: string[] = [];
  const superseded: string[] = [];
  const unreadable: string[] = [];
  // Rows posted as `{}`: present rows with no key to show for it; and,
  // since a data grid counts rows, a posted row that stores no key at all (`{ address: {} }`, every
  // key of it unreadable) is one too, so the count is the rows the person sent.
  const emptyRows: string[] = [];
  // The posted rows that did store a key: the partition records those whose every key the
  // schema does not define (`{ junk: 1 }`) as empty rows once it has stripped them.
  const filledRows: string[] = [];
  // How many keys the walk has stored so far: a row that adds none is an empty row.
  let stored = 0;
  function isRow(value: unknown): boolean {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function isRows(value: unknown): value is Record<string, unknown>[] {
    return Array.isArray(value) && (value as unknown[]).every(isRow);
  }
  // `top` is the key the walk started from when it is a key of the values themselves (not one
  // inside a row): a key the person sent flat beside the object that spells it wins
  function emit(prefix: string, row: Record<string, unknown>, depth: number, top: string | undefined): void {
    const names = Object.keys(row);
    if (names.length === 0 && prefix.charAt(prefix.length - 1) === "]") {
      emptyRows.push(prefix);
    }
    for (const name of names) {
      const key = prefix + "." + name;
      const value = row[name];
      const shape = shapes !== undefined ? kernelKeyShapeOnce(shapes, key) : kernelKeyShape(key);
      if (top !== undefined && Object.prototype.hasOwnProperty.call(values, key)) {
        if (superseded[superseded.length - 1] !== top) {
          superseded.push(top);
        }
      } else if (isRow(value) && shape !== undefined && kernelOwn(branches, shape) === true) {
        if (depth < 16) {
          emit(key, value as Record<string, unknown>, depth + 1, top);
        } else {
          // Too deep to read as keys, and an object here is not an answer: not stored.
          unreadable.push(key);
        }
      } else if (kernelOwn(lists, key) === true) {
        // A list path reached through a container is held to what the flat spelling is:
        // rows are read, anything else is a malformed list, and rows nested
        // too deep to read are not stored.
        if (!isRows(value)) {
          malformed.push(key);
          out[key] = value;
          stored += 1;
        } else if (depth < 16) {
          for (let index = 0; index < value.length; index += 1) {
            emitRow(key + "[" + index + "]", value[index] as Record<string, unknown>, depth + 1);
          }
        } else {
          unreadable.push(key);
        }
      } else if (shape !== undefined && kernelOwn(containers, shape) === true) {
        // A container holds no answer: a scalar, a list or null at its key is not stored.
        unreadable.push(key);
      } else {
        out[key] = value;
        stored += 1;
      }
    }
  }
  // One posted row (`items[2]`): read as keys, and listed as an empty row when it stored none,
  // else as a filled one for the partition to look at again.
  function emitRow(prefix: string, row: Record<string, unknown>, depth: number): void {
    const before = stored;
    emit(prefix, row, depth, undefined);
    if (stored > before) {
      filledRows.push(prefix);
    } else if (emptyRows[emptyRows.length - 1] !== prefix) {
      emptyRows.push(prefix);
    }
  }
  for (const key of keys) {
    const value = values[key];
    if (kernelOwn(lists, key) !== true || value === undefined) {
      const shape = shapes !== undefined ? kernelKeyShapeOnce(shapes, key) : kernelKeyShape(key);
      if (isRow(value) && shape !== undefined && kernelOwn(branches, shape) === true && !shape.endsWith("]")) {
        // An object posted whole at a data-scoping container's key (`addr: { pick }`) is read
        // as the flat keys the runtime stores (`addr.pick`), as one inside a row is, so the
        // allowlist, the option check and the constraints all see one shape
        // A key nothing leads on from (a checkboxes answer) is the answer itself, and an
        // entry's own key (`items[0]`, no schema key) stays the unknown key it is.
        emit(key, value as Record<string, unknown>, 0, key);
      } else if (shape !== undefined && kernelOwn(containers, shape) === true) {
        // Anything else posted at a container's own key (a scalar, a list, null, an object of an
        // empty container) is no answer and is not stored: unknown in
        // strip and keep, `unknown_field` in reject.
        unreadable.push(key);
      } else {
        out[key] = value;
      }
      continue;
    }
    if (isRows(value)) {
      if (kernelOwn(flatFor, key) === true) {
        superseded.push(key);
        continue;
      }
      for (let index = 0; index < value.length; index += 1) {
        emitRow(key + "[" + index + "]", value[index] as Record<string, unknown>, 0);
      }
      continue;
    }
    malformed.push(key);
    out[key] = value;
  }
  return { values: out, malformed, superseded, unreadable, emptyRows, filledRows };
}

/**
 * Splits submitted values into the keys the schema defines (in their original order) and
 * the keys it does not. What happens to the unknown keys is the caller's
 * {@link KernelUnknownFieldsMode} decision. A key is known only in a shape the schema
 * defines: an entry index straight after a repeating section's collection path, exactly one,
 * followed by a field of the entry, and nowhere else. `province[0]` beside a plain
 * `province`, `items.name` without its index, `items[0][1].name` and `items[0].name[2]` are
 * unknown like any other key, although taking their indexes out would leave a known path.
 * Rows posted whole are read as flat keys first ({@link kernelFlattenRows}): a list
 * of row objects at a collection path is split into `items[0].sku` keys
 * in its place, a list beside flat keys of its own is dropped (`superseded`), and a value
 * there that is not a list of row objects is unknown (`malformed`, and in `unknownKeys`).
 * A row posted as `{}` has no key but is a present row: its entry (`items[2]`) is listed in
 * `emptyRows` for the field constraints.
 */
export function kernelPartitionValues(
  values: Record<string, unknown>,
  root: ComponentNode,
  prepared?: KernelPrepared,
  keyMemo?: KernelKeyMemo
): { known: Record<string, unknown>; unknownKeys: string[]; superseded: string[]; emptyRows: string[] } {
  // One memo for the flattening and the partition (and, in a run, the fold): they read the same keys.
  const memo: KernelKeyMemo =
    keyMemo !== undefined
      ? keyMemo
      : {
          defined: kernelRecord() as Record<string, boolean>,
          shapes: kernelRecord() as Record<string, string | false>
        };
  const shapes = memo.shapes;
  const rows = kernelFlattenRows(values, root, prepared, shapes);
  const knownShapes = kernelPreparedGet(prepared, root, "knownShapes", () => kernelKnownKeyShapes(root));
  const known = kernelRecord() as Record<string, unknown>;
  const unknownKeys: string[] = [];
  const definedMemo = memo.defined;
  for (const key of Object.keys(rows.values)) {
    const value = rows.values[key];
    if (rows.malformed.indexOf(key) < 0 && kernelDefinesKey(knownShapes, key, definedMemo, shapes)) {
      known[key] = value;
    } else {
      unknownKeys.push(key);
    }
  }
  for (const key of rows.unreadable) {
    unknownKeys.push(key);
  }
  // A posted row whose every key the schema does not define (`items: [{ junk: 1 }]`) is a row the
  // person sent all the same: once stripped it has no key left, so it is listed with the rows
  // posted as `{}`, and the row count (`rows.min` / `rows.max`) and its required cells
  // see it, as the browser's stage counts the list it was handed.
  const emptyRows = rows.emptyRows;
  if (rows.filledRows !== undefined && rows.filledRows.length > 0) {
    const kept = kernelRecord() as Record<string, true>;
    for (const key of Object.keys(known)) {
      for (let at = key.indexOf("]."); at >= 0; at = key.indexOf("].", at + 1)) {
        kept[key.slice(0, at + 1)] = true;
      }
    }
    for (let r = 0; r < rows.filledRows.length; r += 1) {
      const row = rows.filledRows[r] as string;
      if (kept[row] !== true) {
        emptyRows.push(row);
      }
    }
  }
  return { known, unknownKeys, superseded: rows.superseded, emptyRows };
}

/**
 * The validated-data guarantee in its default form: any submitted key the schema does not
 * define is silently dropped. Known keys pass through untouched, in their original order.
 */
export function kernelSanitizeValues(values: Record<string, unknown>, root: ComponentNode): Record<string, unknown> {
  return kernelPartitionValues(values, root).known;
}

/**
 * The tree as the fold walks it: every node id root first in document (pre-)order, as the
 * browser orchestrator walks it, each node by id, and each child's parent. The records have
 * no prototype, so an id or a submitted key such as `constructor` never reads an inherited
 * member. A run refuses a tree whose parents would loop, or that holds a node of no shape,
 * before it gets here (`kernelComponentTreeFault`); for any other caller the index skips what is
 * not a node and never records a parent that would close a loop (the earlier parent stays), so
 * every walk up the parents ends.
 */
export function kernelTreeIndex(root: ComponentNode): {
  order: string[];
  nodeById: Record<string, ComponentNode>;
  parentOf: Record<string, string>;
} {
  const order: string[] = [];
  const nodeById = kernelRecord() as Record<string, ComponentNode>;
  const parentOf = kernelRecord() as Record<string, string>;
  function closesLoop(child: string, parent: string): boolean {
    let at: string | undefined = parent;
    for (let step = 0; at !== undefined && step <= order.length; step += 1) {
      if (at === child) {
        return true;
      }
      at = parentOf[at];
    }
    return at !== undefined;
  }
  function walk(node: ComponentNode): void {
    order.push(node.id);
    nodeById[node.id] = node;
    const children: unknown = node.children;
    if (children === null || typeof children !== "object") {
      return;
    }
    for (const group of Object.values(children as Record<string, unknown>)) {
      if (!Array.isArray(group)) {
        continue;
      }
      for (const child of group as unknown[]) {
        if (child === null || typeof child !== "object" || Array.isArray(child)) {
          continue;
        }
        const one = child as ComponentNode;
        if (!closesLoop(one.id, node.id)) {
          parentOf[one.id] = node.id;
        }
        walk(one);
      }
    }
  }
  walk(root);
  return { order, nodeById, parentOf };
}

/**
 * Mirrors `holdsData` with its default reading of valueless types (core/tree/data-scope.ts):
 * a value-bearing field, a data-scoping container or a repeating section (a data grid is one)
 * claims a place in the data; a group (anything with a children map, or a grouping type) and a
 * component that carries no answer (a button, static HTML, an image, a signature) claim none.
 * The leaf reading — a component holding an answer of its own — is the fold's
 * `kernelFoldHoldsOwnAnswer`, which also gates `requiredWhen`, so the two cannot
 * drift.
 */
export function kernelClaimsData(node: ComponentNode): boolean {
  return node.collection !== undefined || kernelIsDataScopeContainer(node) || kernelFoldHoldsOwnAnswer(node);
}

/**
 * Mirrors `buildComponentIdsByPath`: value path -> the ids of the components whose answer is
 * stored there, in document order. What the fold re-keys values by, so a rule reads
 * `billing_street` wherever its answer is stored. No prototype, for the same reason as
 * {@link kernelTreeIndex}: the fold looks submitted keys up in it.
 */
export function kernelComponentIdsByPath(
  root: ComponentNode,
  valuePaths?: Record<string, string>
): Record<string, string[]> {
  const paths = valuePaths !== undefined ? valuePaths : kernelValuePaths(root);
  const byPath = kernelRecord() as Record<string, string[]>;
  function visit(node: ComponentNode): void {
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        if (kernelClaimsData(child)) {
          const path = kernelOwn(paths, child.id) ?? child.id;
          const owners = byPath[path];
          if (owners !== undefined) {
            owners.push(child.id);
          } else {
            byPath[path] = [child.id];
          }
        }
        visit(child);
      }
    }
  }
  visit(root);
  return byPath;
}

/**
 * The flat value index of a run's sanitized values: one row per answer, the shape a
 * host stores for search and views. `path` is the key with every entry index (`[0]`) taken
 * out, `delta` those indexes joined with `.` (empty for a key with none), `value` the answer
 * as the values hold it. A list whose items are all scalars or `null` gives one row per item,
 * the item's position appended to `delta` (`tags` at `["a","b"]` gives deltas `0` and `1`; an
 * empty list gives no row); any other object or list is one row, as is. A key holding
 * `undefined` is no answer (JSON drops it) and gives no row, and a list item holding
 * `undefined` reads as `null`, as JSON writes it. Rows follow the keys in the order the
 * serialized values list them ({@link kernelSortKeys}), so the index and `values` read alike.
 */
export function kernelValueIndex(values: Record<string, unknown>): KernelIndexRow[] {
  const rows: KernelIndexRow[] = [];
  const keys = Object.keys(
    kernelSortKeys(Object.fromEntries(Object.keys(values).map((key) => [key, 0]))) as Record<string, unknown>
  );
  for (const key of keys) {
    const value = values[key];
    if (value === undefined) {
      continue;
    }
    const indexes: string[] = [];
    const path = key.replace(/\[(\d+)\]/g, function (_match: string, digits: string): string {
      indexes.push(digits);
      return "";
    });
    const delta = indexes.join(".");
    if (Array.isArray(value)) {
      let scalars = true;
      for (const item of value as unknown[]) {
        if (
          item !== null &&
          item !== undefined &&
          typeof item !== "string" &&
          typeof item !== "number" &&
          typeof item !== "boolean"
        ) {
          scalars = false;
          break;
        }
      }
      if (scalars) {
        for (let position = 0; position < value.length; position += 1) {
          const item: unknown = value[position];
          rows.push({
            path,
            delta: delta.length > 0 ? delta + "." + position : String(position),
            value: item === undefined ? null : item
          });
        }
        continue;
      }
    }
    rows.push({ path, delta, value });
  }
  return rows;
}

/**
 * Every value path the kernel reads for a definition (the `inspect` op's `paths`), one
 * entry per component in document order, the form root left out: the path the component's
 * data sits at with entry indexes left out (`items.sku`, as {@link kernelValueIndex} writes a
 * row's `path`), its id and type, and whether it holds data ({@link kernelClaimsData}, the
 * engine's `holdsData`: a button, static HTML, an image, a signature and a plain group hold
 * none, and are listed with the path they would have). Walked exactly as
 * {@link kernelKnownKeyShapes} walks the allowlist, with the same expressions, so the paths
 * that hold data are {@link kernelKnownValuePaths}, no more and no fewer: data keys,
 * data-scoping containers, and a repeating section's entries at its collection path as written
 * (`collection` names it, on the section and on every component inside one entry). A data grid
 * is listed as such a section: its children are the fields of one entry, and the
 * tree is read through {@link kernelNormalizeDataGrids} first, so a grid with no binding is
 * listed at its id, as the run reads it. A section whose
 * collection path is written with brackets has no known keys and is left out with its subtree. An id
 * that is not a string is read as the allowlist reads it (`String(id)`). A journey page's own
 * nodes hold no form value and are not listed; the form fields they place are, here.
 * Walked with an explicit stack, so a tree of any depth is read. The allowlist cannot read a
 * child that is not an object at all (it has no id), so that child is skipped here, and a slot
 * that is not a list too.
 */
export function kernelDefinitionPaths(authored: ComponentNode): InspectedPath[] {
  const root = kernelNormalizeDataGrids(authored);
  const out: InspectedPath[] = [];
  const stack: Array<{ node: ComponentNode; prefix: string; collection: string | undefined }> = [];
  function pushChildren(node: ComponentNode, prefix: string, collection: string | undefined): void {
    const children = node.children;
    if (children === null || typeof children !== "object") {
      return;
    }
    const pending: Array<{ node: ComponentNode; prefix: string; collection: string | undefined }> = [];
    for (const group of Object.values(children)) {
      if (!Array.isArray(group)) {
        continue;
      }
      for (const child of group as unknown[]) {
        if (child !== null && typeof child === "object") {
          pending.push({ node: child as ComponentNode, prefix, collection });
        }
      }
    }
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      stack.push(pending[index] as { node: ComponentNode; prefix: string; collection: string | undefined });
    }
  }
  pushChildren(root, "", undefined);
  while (stack.length > 0) {
    const frame = stack.pop() as { node: ComponentNode; prefix: string; collection: string | undefined };
    const node = frame.node;
    const componentId = String(node.id);
    const type = typeof node.type === "string" ? node.type : "";
    const collection = kernelCollectionPathOf(node);
    if (collection !== undefined) {
      if (collection.indexOf("[") >= 0 || collection.indexOf("]") >= 0) {
        continue;
      }
      out.push({ path: collection, componentId, type, holdsData: true, collection: { collectionPath: collection } });
      pushChildren(node, collection, collection);
      continue;
    }
    const path = frame.prefix.length > 0 ? frame.prefix + "." + kernelDataKeyOf(node) : String(kernelDataKeyOf(node));
    const configuration = kernelConfigurationOf(node);
    const entry: InspectedPath = { path, componentId, type, holdsData: kernelClaimsData(node) };
    // The data source a choice names, and whether its author declared the answers free.
    const sourceId = kernelOptionSourceId(configuration);
    if (sourceId !== undefined) {
      entry.source = { id: sourceId, free: kernelOptionSourceFree(configuration) };
    }
    if (frame.collection !== undefined) {
      entry.collection = { collectionPath: frame.collection };
    }
    out.push(entry);
    pushChildren(node, kernelIsDataScopeContainer(node) ? path : frame.prefix, frame.collection);
  }
  return out;
}

/** The data-scope functions, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_DATA_SCOPE_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelConfigurationOf,
  kernelIsDataScopeContainer,
  kernelIsValidDataKey,
  kernelDataKeyOf,
  kernelCollectionPathOf,
  kernelGridCopy,
  kernelDataGridNeedsNormal,
  kernelNormalizeDataGrid,
  kernelDataGridsPending,
  kernelNormalizeDataGrids,
  kernelDataGridRowsCap,
  kernelRowsCap,
  kernelDataGridRowBounds,
  kernelResolveDataGridRowBounds,
  kernelValuePaths,
  kernelKnownKeyShapes,
  kernelKnownValuePaths,
  kernelKeyShape,
  kernelKeyShapeOnce,
  kernelDefinesKey,
  kernelNormalizePath,
  kernelRowListPaths,
  kernelContainerKeys,
  kernelFlattenRows,
  kernelPartitionValues,
  kernelSanitizeValues,
  kernelTreeIndex,
  kernelClaimsData,
  kernelComponentIdsByPath,
  kernelValueIndex,
  kernelDefinitionPaths
];
