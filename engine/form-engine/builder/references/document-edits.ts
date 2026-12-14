/**
 * Edits of a document at the paths the reference index gives, applied without touching what they
 * do not reach: every object and array along an edit's path is copied, everything else is the
 * same object it was, and a document no edit changes comes back as itself. A key keeps its place
 * in its object, as a spread copy keeps it.
 *
 * - `set` writes a value at the path;
 * - `delete` takes the key at the path out of its object;
 * - `drop` takes the entry at the path out of its array (a path that does not end in an array
 *   position drops nothing);
 * - `drop-rule` takes the rule `key` out of the `rules` of the node at the path, which then moves
 *   to the end of the node, or goes when no rule is left (as a journey page's own node has always
 *   been cleared).
 *
 * An edit inside an entry another edit drops is not made.
 */
import { isRecord } from "../../core/util/values.js";
import type { PathSegment } from "./reference-types.js";

export type DocumentEdit =
  | { path: readonly PathSegment[]; op: "set"; value: unknown }
  | { path: readonly PathSegment[]; op: "delete" }
  | { path: readonly PathSegment[]; op: "drop" }
  | { path: readonly PathSegment[]; op: "drop-rule"; key: string };

interface EditTree {
  edit?: DocumentEdit;
  rules?: Set<string>;
  below: Map<PathSegment, EditTree>;
}

/** `document` with `edits` made; `document` itself when none changes anything. */
export function applyDocumentEdits<T>(document: T, edits: readonly DocumentEdit[]): T {
  if (edits.length === 0) {
    return document;
  }
  const tree: EditTree = { below: new Map() };
  for (const edit of edits) {
    let at = tree;
    for (const segment of edit.path) {
      let next = at.below.get(segment);
      if (!next) {
        next = { below: new Map() };
        at.below.set(segment, next);
      }
      at = next;
    }
    if (edit.op === "drop-rule") {
      (at.rules ??= new Set()).add(edit.key);
    } else {
      at.edit = edit;
    }
  }
  return rebuild(document, tree) as T;
}

function rebuild(value: unknown, tree: EditTree): unknown {
  let next = value;
  if (Array.isArray(value) && tree.below.size > 0) {
    // Set inside the callback below, which the narrowing from this assignment cannot see.
    let changed = false as boolean;
    const out: unknown[] = [];
    value.forEach((item, index) => {
      const below = tree.below.get(index);
      if (below?.edit?.op === "drop") {
        changed = true;
        return;
      }
      const made = below ? made1(item, below) : item;
      changed ||= made !== item;
      out.push(made);
    });
    next = changed ? out : value;
  } else if (isRecord(value) && tree.below.size > 0) {
    let copy: Record<string, unknown> | undefined;
    for (const [key, below] of tree.below) {
      if (typeof key !== "string") {
        continue;
      }
      if (below.edit?.op === "delete") {
        if (Object.prototype.hasOwnProperty.call(copy ?? value, key)) {
          copy ??= { ...value };
          delete copy[key];
        }
        continue;
      }
      const current = (copy ?? value)[key];
      const made = made1(current, below);
      if (made !== current) {
        copy ??= { ...value };
        copy[key] = made;
      }
    }
    next = copy ?? value;
  }
  if (tree.rules && isRecord(next) && isRecord(next.rules)) {
    const rules = next.rules;
    const kept = Object.fromEntries(Object.entries(rules).filter(([key]) => !tree.rules!.has(key)));
    const { rules: _old, ...rest } = next;
    next = Object.keys(kept).length === 0 ? rest : { ...rest, rules: kept };
  }
  return next;
}

/** One value with the edits that reach it: written over by a `set`, else rebuilt from what is below. */
function made1(value: unknown, tree: EditTree): unknown {
  if (tree.edit?.op === "set") {
    return tree.edit.value;
  }
  return rebuild(value, tree);
}
