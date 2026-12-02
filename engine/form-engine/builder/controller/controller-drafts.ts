/**
 * The properties panel's drafts: an edit held per component until Save, and how a step through
 * the history is laid into a draft left open. Kept apart from the controller, which holds the
 * drafts and decides when one is saved.
 */
import type { ComponentRules } from "../../core/schema/types.js";
import { canonicalJson, isPlainObject } from "./controller-property-paths.js";
import type { FormIdentity, BuilderRootSetting } from "./controller-types.js";

/**
 * Uncommitted properties-panel edits for one component. The panel writes here on every
 * keystroke and the canvas previews from it, but nothing reaches the tree — or the undo
 * history — until {@link BuilderController.commitDraft}. That is what makes Save / Cancel mean
 * something: Cancel throws the draft away and the tree was never touched.
 *
 * Drafts are held per component rather than one-at-a-time, so selecting another field to check
 * its id and coming back does not silently discard what was typed.
 */
export interface ComponentDraft {
  /** Pending id. Applied by {@link BuilderController.commitDraft} through `renameId`. */
  id: string;
  configuration: unknown;
  rules: ComponentRules | undefined;
  /** Only on the form root's draft: the pending {@link FormIdentity}. */
  identity?: FormIdentity | undefined;
  /** Only on the form root's draft: the pending {@link BuilderRootSetting} values, by setting id. */
  settings?: Map<string, { setting: BuilderRootSetting; value: string }>;
}

/**
 * `draft` with every path that differs between `before` and `after` set to `after`'s value
 * (removed where `after` has none), its other paths left as they are: a step through the
 * history re-set into an open draft. Objects are followed key by key; anything else (an
 * array, a text) is one value. `undefined` when nothing is left where `after` has nothing.
 * With `keepEdited`, a path where the draft no longer holds `before`'s value is the author's
 * own pending edit, and stays as they left it.
 */
export function restoreTouchedPaths(draft: unknown, before: unknown, after: unknown, keepEdited = false): unknown {
  if (canonicalJson(before) === canonicalJson(after)) {
    return draft;
  }
  const from = before ?? {};
  const to = after ?? {};
  if (isPlainObject(from) && isPlainObject(to) && isPlainObject(draft)) {
    const out: Record<string, unknown> = { ...draft };
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const value = restoreTouchedPaths(draft[key], from[key], to[key], keepEdited);
      if (value === undefined) {
        delete out[key];
      } else {
        out[key] = value;
      }
    }
    return after === undefined && Object.keys(out).length === 0 ? undefined : out;
  }
  if (keepEdited && canonicalJson(draft) !== canonicalJson(before)) {
    return draft;
  }
  return after === undefined ? undefined : structuredClone(after);
}
