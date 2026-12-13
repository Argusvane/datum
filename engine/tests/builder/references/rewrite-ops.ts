/**
 * Seeded sequences of the edits a rename follows, over a fixture definition: a component's id
 * renamed (to a new name, a name spelling a scope or a keyword, or the id of another), and moves
 * of the data (one key, two keys swapped, a row field's key, a container's key under which a
 * row's fields sit). Each edit is applied to the definition's tree as the builder applies it, so
 * the next one is drawn from the form as it then stands. For the rewriters' differential tests.
 */
import type { ValuePathMove } from "../../../form-engine/builder/formula/rename.js";
import type { ComponentNode } from "../../../form-engine/core/schema/types.js";
import { buildDataPaths } from "../../../form-engine/core/tree/data-scope.js";
import { idsOf, type Rng } from "./fixtures.js";

export type RewriteOp =
  { kind: "rename"; from: string; to: string; dataPath?: ValuePathMove } | { kind: "move"; moves: ValuePathMove[] };

const NAMES = ["amount", "total", "row", "host", "page", "and", "items", "sku", "code", "x_1", "address", "city"];

function find(root: ComponentNode, id: string): ComponentNode | undefined {
  if (root.id === id) {
    return root;
  }
  for (const group of Object.values(root.children ?? {})) {
    for (const child of Array.isArray(group) ? group : []) {
      const found = find(child, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** A path with its last name (past the last `.` or `[].`) replaced. */
function withLast(path: string, name: string): string {
  const at = Math.max(path.lastIndexOf("."), -1);
  return at < 0 ? name : path.slice(0, at + 1) + name;
}

/**
 * The next edit for `root` (which it changes as the builder would: the id, or the data keys),
 * or `undefined` when the form has nothing to edit.
 */
export function nextOp(root: ComponentNode, r: Rng): RewriteOp | undefined {
  const ids = idsOf(root).slice(1);
  if (ids.length === 0) {
    return undefined;
  }
  const before = buildDataPaths(root);
  if (r.chance(0.6)) {
    const from = r.pick(ids);
    const to = r.chance(0.15) ? r.pick(ids) : `${r.pick(NAMES)}${r.chance(0.5) ? `_${r.int(9)}` : ""}`;
    const node = find(root, from)!;
    node.id = to;
    if (node.collection?.collectionPath === from) {
      node.collection.collectionPath = to;
    }
    const after = buildDataPaths(root);
    const was = before.get(from);
    const now = after.get(to);
    return {
      kind: "rename",
      from,
      to,
      ...(was !== undefined && now !== undefined && was !== now ? { dataPath: { from: was, to: now } } : {})
    };
  }
  // A move of data: one or two components' data keys changed.
  const keyed = ids.filter((id) => before.has(id));
  const moved = r.chance(0.3) ? [r.pick(keyed), r.pick(keyed)] : [r.pick(keyed)];
  for (const id of moved) {
    const node = find(root, id);
    if (node) {
      node.configuration = {
        ...(node.configuration as Record<string, unknown>),
        dataKey: `${r.pick(NAMES)}${r.int(9)}`
      };
    }
  }
  const after = buildDataPaths(root);
  const moves: ValuePathMove[] = [];
  for (const [id, was] of before) {
    const now = after.get(id);
    if (now !== undefined && now !== was) {
      moves.push({ from: was, to: now });
    }
  }
  if (moves.length === 0 && keyed.length > 0) {
    const was = before.get(r.pick(keyed))!;
    moves.push({ from: was, to: withLast(was, r.pick(NAMES)) });
  }
  return { kind: "move", moves };
}
