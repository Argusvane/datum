/**
 * What the drafts and `setProperties` add to reading and writing a component's configuration by
 * property path (`chrome.header.0.text`, read and written with core's `readPropertyPath` and
 * `writePropertyPath`, as the tree is): a draft's remove that takes emptied objects with it, the
 * properties whose empty or default choice means "not set", a rule's write, and comparing two
 * configurations by what they mean. They hold no state, so they sit apart from the controller.
 */
import { defaultHiddenValueBehaviorFor } from "../../core/state/effective-state.js";
import { propertyPathSegments, propertyPathStep } from "../../core/tree/property-path.js";
import { assertSafePropertyPath, isPrototypeName } from "../../core/tree/prototype-names.js";
import { isRecord } from "../../core/util/values.js";
export { canonicalJson } from "../../core/util/values.js";
export { isRecord as isPlainObject } from "../../core/util/values.js";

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
 */
export function removePropertyPathAndPrune(target: Record<string, unknown>, path: string): void {
  assertSafePropertyPath(path);
  const parts = propertyPathSegments(path);
  const last = parts[parts.length - 1];
  if (last === undefined) {
    return;
  }
  // Objects only: a path through a list removes nothing.
  const chain: Array<Record<string, unknown>> = [target];
  for (const part of parts.slice(0, -1)) {
    const next = propertyPathStep(chain[chain.length - 1], part);
    if (!isRecord(next)) {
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
