/**
 * Reading and writing a component's configuration by property path (`chrome.header.0.text`), and
 * comparing two configurations by what they mean. The drafts and `setProperties` share these;
 * they hold no state, so they sit apart from the controller.
 */
import { defaultHiddenValueBehaviorFor } from "../../core/state/effective-state.js";
import { assertListSegment } from "../../core/tree/component-tree.js";
import { assertSafePropertyPath, isPrototypeName } from "../../core/tree/prototype-names.js";

/**
 * A value as JSON with every object's keys sorted and `undefined` members left out, so two
 * values that mean the same configuration compare equal whatever order their keys were written in.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, entry: unknown) =>
    isPlainObject(entry) ? Object.fromEntries(Object.keys(entry).sort().filter((key) => entry[key] !== undefined).map((key) => [key, entry[key]])) : entry
  );
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A path segment that indexes a list: `0` in `chrome.header.0.text`. */
export function listIndexOf(container: unknown, segment: string): number | undefined {
  return Array.isArray(container) && /^\d+$/.test(segment) ? Number(segment) : undefined;
}

/**
 * Writes `value` at `path`, creating objects on the way. A numeric segment steps into an
 * existing list (the header and footer parts are written at `chrome.header.0.text`); a list is never
 * created from a path, so a segment that finds no list still makes an object.
 */
/** Sets one rule of a rules object, or removes it when `value` is `undefined` ({@link BuilderController.setProperties}'s `target: "rules"`). */
export function writeRule(rules: Record<string, unknown>, key: string, value: unknown): void {
  if (isPrototypeName(key)) {
    throw new Error(`Invalid rule name "${key}": it is a reserved name.`);
  }
  if (value === undefined) {
    delete rules[key];
  } else {
    rules[key] = value;
  }
}

/**
 * Properties whose empty choice means "not set" rather than an empty value: the form root's
 * Frame picker's first choice, which leaves the frame to the host. Drafting "" for
 * one removes its key (see {@link removeNestedValue}) rather than writing "".
 */
export const UNSET_WHEN_EMPTY: ReadonlySet<string> = new Set(["chrome.frame", "agentTools"]);

/**
 * Properties whose default is a named choice, not a blank, each with how its default is read off
 * the component's configuration: drafting the default removes the key, so a definition only ever
 * carries the choice an author made. What a hidden answer does (`hiddenValueBehavior`) leaves it
 * out of the submission unless the component says otherwise (`defaultHiddenValueBehaviorFor`).
 */
export const UNSET_WHEN_DEFAULT: Readonly<Record<string, (configuration: unknown) => unknown>> = { hiddenValueBehavior: defaultHiddenValueBehaviorFor };

/**
 * Removes the key at `path`, then every object on the way that it leaves with nothing in it
 * (no keys, or only `undefined` ones), so a cleared setting leaves no empty block behind: Not
 * set on the Frame of a form with no header or footer takes `chrome` with it.
 */
export function removeNestedValue(target: Record<string, unknown>, path: string): void {
  assertSafePropertyPath(path);
  const parts = path.split(".").filter(Boolean);
  const last = parts[parts.length - 1];
  if (last === undefined) {
    return;
  }
  const chain: Array<Record<string, unknown>> = [target];
  for (const part of parts.slice(0, -1)) {
    const next = chain[chain.length - 1]![part];
    if (!isPlainObject(next)) {
      return;
    }
    chain.push(next);
  }
  delete chain[chain.length - 1]![last];
  for (let depth = chain.length - 1; depth > 0; depth -= 1) {
    if (Object.values(chain[depth]!).some((entry) => entry !== undefined)) {
      return;
    }
    delete chain[depth - 1]![parts[depth - 1]!];
  }
}

export function setNestedValue(target: Record<string, unknown>, path: string, value: unknown): void {
  assertSafePropertyPath(path);
  const parts = path.split(".").filter(Boolean);
  const last = parts.pop();
  if (last === undefined) {
    return;
  }
  let cursor: Record<string, unknown> | unknown[] = target;
  for (const part of parts) {
    if (Array.isArray(cursor)) {
      assertListSegment(cursor, part, path);
    }
    const index = listIndexOf(cursor, part);
    const current = index !== undefined ? (cursor as unknown[])[index] : (cursor as Record<string, unknown>)[part];
    if (!isPlainObject(current) && !Array.isArray(current)) {
      if (index !== undefined) {
        (cursor as unknown[])[index] = {};
      } else {
        (cursor as Record<string, unknown>)[part] = {};
      }
    }
    cursor = (index !== undefined ? (cursor as unknown[])[index] : (cursor as Record<string, unknown>)[part]) as
      | Record<string, unknown>
      | unknown[];
  }
  if (Array.isArray(cursor)) {
    assertListSegment(cursor, last, path);
  }
  const index = listIndexOf(cursor, last);
  if (index !== undefined) {
    (cursor as unknown[])[index] = value;
  } else {
    (cursor as Record<string, unknown>)[last] = value;
  }
}

export function getNestedValue(target: unknown, path: string): unknown {
  let cursor: unknown = target;
  for (const part of path.split(".").filter(Boolean)) {
    const index = listIndexOf(cursor, part);
    if (index !== undefined) {
      cursor = (cursor as unknown[])[index];
      continue;
    }
    if (!isPlainObject(cursor)) {
      return undefined;
    }
    // Own keys only: `constructor` and `__proto__` are inherited, not part of the configuration.
    cursor = Object.hasOwn(cursor, part) ? cursor[part] : undefined;
  }
  return cursor;
}
