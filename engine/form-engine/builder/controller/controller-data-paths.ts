/**
 * Where a component's answer is stored, and what an edit is tried on before it is made: a scratch
 * copy of the tree, a collection path that follows its id, the places data sits and the settings
 * that move it. Kept apart from the controller, which makes the edit once these say it may.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import { buildDataPaths, holdsData } from "../../core/tree/data-scope.js";
import { sameData } from "../../core/localization/locale-documents.js";
import { isPlainObject } from "./controller-property-paths.js";

/** A container's switch between holding its children's answers in a record of its own and leaving them where it sits. */
export const SCOPE_DATA_PROPERTY = "scopeData";

/**
 * A copy of `root` to try an edit on before it is made. Deep: a snapshot copies the components
 * but shares their records (a configuration, a collection), and an edit tried on the copy writes
 * some of those in place (a rename's collection path and row fields), which must never reach the
 * committed tree, where the real edit would then find nothing to change and Undo nothing to restore.
 */
export function scratchTreeOf(root: ComponentNode): ComponentTree {
  return new ComponentTree(structuredClone(root));
}

/**
 * A node that follows its id when the id changes: the collection path that equals the old id
 * becomes the new one, so a repeating section or data grid whose path was seeded from its id
 * keeps reading "path else id" after a rename (for a node without a path nothing
 * changes). A path that names another place is the author's own and stays.
 */
export function followCollectionPath(node: ComponentNode, from: string, to: string): void {
  if (node.collection?.collectionPath === from) {
    node.collection.collectionPath = to;
  }
}

/** Each data-holding component's value path (`buildDataPaths`), by id: what a move of data is measured on. */
export function dataPlacesOf(tree: ComponentTree): Map<string, string> {
  const paths = buildDataPaths(tree.getRoot());
  const places = new Map<string, string>();
  for (const node of tree.descendantsOf(tree.rootId())) {
    const path = paths.get(node.id);
    if (path !== undefined && holdsData(node)) {
      places.set(node.id, path);
    }
  }
  return places;
}

/** Puts a copy of `configuration` on `componentId` in a scratch tree ({@link scratchTreeOf}). */
export function replaceScratchConfiguration(scratch: ComponentTree, componentId: string, configuration: unknown): void {
  const node = scratch.find(componentId);
  if (node) {
    node.configuration = structuredClone(configuration) as ComponentNode["configuration"];
  }
}

/** Whether a configuration change may move where answers are stored. */
export function movesData(before: unknown, after: unknown): boolean {
  const read = (value: unknown, key: string): unknown => (isPlainObject(value) ? value[key] : undefined);
  return ["dataKey", "scopeData"].some((key) => !sameData(read(before, key) ?? null, read(after, key) ?? null));
}

/** A row bound as the grid reads one: a finite number, else nothing. */
export function rowBoundOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
