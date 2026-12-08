/**
 * Reading, writing and removing one value of a component's configuration by its property path:
 * the keys from the configuration down to the value, joined by dots (`label`, `chrome.frame`,
 * `chrome.header.0.text`). A segment that steps into a list is the index of an entry, written as
 * one; a segment that steps into an object is one of its own keys. The tree, the builder's
 * drafts and the agent tools all address a configuration this way, so they share these, and a
 * write through a part that is not there yet makes the same shape wherever it is made.
 *
 * The PDF program runs this module on an older QuickJS: `hasOwnProperty`, not `Object.hasOwn`.
 */
import { assertSafePropertyPath } from "./prototype-names.js";

/** How far past a list's end a write may land: the entries between are left as holes (nulls once copied). */
const LIST_GAP_MAX = 1000;

/** Whether `segment` is a list index written as one: `0`, `12`; not `01`, `-1` or `length`. */
export function isListIndex(segment: string): boolean {
  return /^(0|[1-9]\d*)$/.test(segment);
}

/**
 * Throws unless `segment` of the dotted `path` can step into `list`: a list index written as
 * one (`0`, `12`; not `01`, `length`), no more than {@link LIST_GAP_MAX} past the list's end. Any
 * other segment would write a property of the array itself (`length` cuts the list short, and
 * an undo of the one value written would not put the entries back), and an index far past the
 * end makes a list of millions of holes that every later copy and comparison walks.
 */
export function assertListSegment(list: readonly unknown[], segment: string, path: string): void {
  if (!isListIndex(segment)) {
    throw new Error(`Invalid property path "${path}": "${segment}" is not an index of the list it steps into.`);
  }
  if (Number(segment) > list.length + LIST_GAP_MAX) {
    throw new Error(
      `Invalid property path "${path}": index ${segment} is too far past the end of a list of ${list.length}.`
    );
  }
}

/** The segments of a dotted property path, an empty one (`a..b`, a leading or trailing dot) dropped. */
export function propertyPathSegments(path: string): string[] {
  return path.split(".").filter(Boolean);
}

/**
 * Whether a value can be walked into by a further path segment. Arrays count: a configuration
 * path like `tabs.0.label` addresses an element of an array, and treating an array as a
 * dead end used to *replace* it with an empty object — silently destroying the list on the
 * first edit to anything inside it.
 */
function isTraversable(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The value one `segment` below `container`: a list's entry at an index (never a member of the
 * array itself, such as `length`), or an object's own key — `constructor` and `__proto__` are
 * inherited, not part of the configuration. `undefined` for anything else.
 */
export function propertyPathStep(container: unknown, segment: string): unknown {
  if (Array.isArray(container)) {
    return isListIndex(segment) ? (container as unknown[])[Number(segment)] : undefined;
  }
  if (!isTraversable(container)) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(container, segment) ? container[segment] : undefined;
}

/** The value at the dotted `path` below `target`, `undefined` when a step of it is missing. */
export function readPropertyPath(target: unknown, path: string): unknown {
  let cursor: unknown = target;
  for (const segment of propertyPathSegments(path)) {
    cursor = propertyPathStep(cursor, segment);
    if (cursor === undefined) {
      return undefined;
    }
  }
  return cursor;
}

/**
 * Writes `value` at the dotted `path` below `target`, making what is missing on the way: a list
 * where the segment after it is numeric (`items.0.label` on a component with no `items` makes
 * `items: [{ label }]`), an object otherwise. A list is stepped into only by an index
 * ({@link assertListSegment}). Throws for a path that reaches a prototype or a list by any other
 * segment, before anything is written.
 */
export function writePropertyPath(target: Record<string, unknown>, path: string, value: unknown): void {
  assertSafePropertyPath(path);
  const parts = propertyPathSegments(path);
  if (parts.length === 0) {
    return;
  }
  // Down as far as the path already stands, every list stepped into checked on the way.
  let cursor: Record<string, unknown> = target;
  let depth = 0;
  for (; depth < parts.length - 1; depth += 1) {
    const part = parts[depth]!;
    if (Array.isArray(cursor)) {
      assertListSegment(cursor, part, path);
    }
    const next = propertyPathStep(cursor, part);
    if (!isTraversable(next)) {
      break;
    }
    cursor = next;
  }
  // The rest is made here, so its segments are checked against the lists it will make, before any is made.
  const made = (index: number): boolean => /^\d+$/.test(parts[index + 1] ?? "");
  for (let index = depth; index < parts.length - 1; index += 1) {
    if (made(index)) {
      assertListSegment([], parts[index + 1]!, path);
    }
  }
  if (depth === parts.length - 1 && Array.isArray(cursor)) {
    assertListSegment(cursor, parts[depth]!, path);
  }
  for (; depth < parts.length - 1; depth += 1) {
    const part = parts[depth]!;
    cursor[part] = made(depth) ? [] : {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  cursor[parts[depth]!] = value;
}

/**
 * Removes the value at the dotted `path` below `target`; nothing when a step of it is missing,
 * or when the last step would take a member of a list that is not an entry. An entry of a list
 * leaves a hole (a null once copied), so the entries after it keep their indexes.
 */
export function removePropertyPath(target: Record<string, unknown>, path: string): void {
  assertSafePropertyPath(path);
  const parts = propertyPathSegments(path);
  const last = parts.pop();
  if (last === undefined) {
    return;
  }
  let cursor: unknown = target;
  for (const part of parts) {
    cursor = propertyPathStep(cursor, part);
    if (!isTraversable(cursor)) {
      return;
    }
  }
  if (Array.isArray(cursor) && !isListIndex(last)) {
    return;
  }
  delete (cursor as Record<string, unknown>)[last];
}
