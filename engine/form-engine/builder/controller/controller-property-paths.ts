/**
 * What the drafts and `setProperties` add to reading and writing a component's configuration by
 * property path (`chrome.header.0.text`, read and written with core's `readPropertyPath` and
 * `writePropertyPath`, as the tree is): a draft's remove that takes emptied objects with it, the
 * properties whose empty or default choice means "not set", a rule's write, and comparing two
 * configurations by what they mean. They hold no state, so they sit apart from the controller.
 */
import { defaultHiddenValueBehaviorFor } from "../../core/state/effective-state.js";
import { propertyPathSegments, propertyPathStep, readPropertyPath } from "../../core/tree/property-path.js";
import { assertSafePropertyPath, isPrototypeName } from "../../core/tree/prototype-names.js";
import { isRecord } from "../../core/util/values.js";
export { canonicalJson } from "../../core/util/values.js";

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
 * one removes its key (see {@link removePropertyPathAndPrune}) rather than writing "".
 */
export const UNSET_WHEN_EMPTY: ReadonlySet<string> = new Set(["chrome.frame", "agentTools"]);

/**
 * Properties whose default is a named choice, not a blank, each with how its default is read off
 * the component's configuration: drafting the default removes the key, so a definition only ever
 * carries the choice an author made. What a hidden answer does (`hiddenValueBehavior`) leaves it
 * out of the submission unless the component says otherwise (`defaultHiddenValueBehaviorFor`).
 */
export const UNSET_WHEN_DEFAULT: Readonly<Record<string, (configuration: unknown) => unknown>> = {
  hiddenValueBehavior: defaultHiddenValueBehaviorFor
};

/**
 * Removes the key at `path`, then every object on the way that it leaves with nothing in it
 * (no keys, or only `undefined` ones), so a cleared setting leaves no empty block behind: Not
 * set on the Frame of a form with no header or footer takes `chrome` with it.
 *
 * The path steps into a list by an index written as one (`options.0.hint`). A list never gets a
 * hole and never has an entry shifted: an entry the removal leaves empty stays where it is,
 * unless it is the list's last entry and `saved` (the configuration the form holds) has no entry
 * at its index, so the draft made it; then it is taken off the end, with any empty entry the
 * draft made before it, and a list left with no entry where `saved` has no list goes too.
 * Clearing what a draft set on a path the form does not hold leaves the draft as it was before.
 * A path whose last segment is a list index removes nothing: taking out an entry would shift
 * the ones after it or leave a hole.
 */
export function removePropertyPathAndPrune(target: Record<string, unknown>, path: string, saved: unknown): void {
  assertSafePropertyPath(path);
  const parts = propertyPathSegments(path);
  const last = parts[parts.length - 1];
  if (last === undefined) {
    return;
  }
  const chain: Array<Record<string, unknown> | unknown[]> = [target];
  for (const part of parts.slice(0, -1)) {
    const next = propertyPathStep(chain[chain.length - 1], part);
    if (!isRecord(next) && !Array.isArray(next)) {
      return;
    }
    chain.push(next);
  }
  const holder = chain[chain.length - 1]!;
  if (Array.isArray(holder)) {
    return;
  }
  delete holder[last];
  // Upwards from the value's holder: `chain[depth]` sits at `parts[depth - 1]` of `chain[depth - 1]`.
  for (let depth = chain.length - 1; depth > 0; depth -= 1) {
    const held = chain[depth]!;
    const parent = chain[depth - 1]!;
    const key = parts[depth - 1]!;
    const savedAt = (index: number | string): unknown =>
      readPropertyPath(saved, [...parts.slice(0, depth - 1), String(index)].join("."));
    if (Array.isArray(held) ? held.length > 0 || savedAt(key) !== undefined : !isEmptyEntry(held)) {
      return;
    }
    if (!Array.isArray(parent)) {
      delete parent[key];
      continue;
    }
    if (Number(key) !== parent.length - 1 || savedAt(key) !== undefined) {
      return;
    }
    parent.pop();
    while (parent.length > 0 && isEmptyEntry(parent[parent.length - 1]) && savedAt(parent.length - 1) === undefined) {
      parent.pop();
    }
  }
}

/** Whether a list entry or an object holds nothing: a hole, or an object with no defined member. */
function isEmptyEntry(value: unknown): boolean {
  return value === undefined || (isRecord(value) && Object.values(value).every((entry) => entry === undefined));
}
