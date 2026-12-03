/**
 * Where a component's answer is stored, and what an edit is tried on before it is made: a scratch
 * copy of the tree, a collection path that follows its id, the places data sits and the settings
 * that move it. Kept apart from the controller, which makes the edit once these say it may.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import {
  buildDataPaths,
  holdsData,
  DATA_KEY_PROPERTY,
  dataKeyProblemOf,
  findDataKeyProblems,
  type DataKeyProblem
} from "../../core/tree/data-scope.js";
import { sameData } from "../../core/localization/locale-documents.js";
import { isValidComponentId } from "../../core/tree/component-id.js";
import { NESTING_MAX, nestsPast } from "../../core/tree/nesting.js";
import type { ControllerInternals } from "./controller-internals.js";
import { isPlainObject } from "./controller-property-paths.js";
import { structureProblem } from "./controller-tree-shape.js";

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

/**
 * Whether re-seating `currentId` under `nextId` would put its answer where another component's
 * is: a component with no data key of its own is stored under its id, so a new id moves its
 * answer. With `configuration`, the component holds that one as well, as when a Save writes an
 * edited data key with the new id. The Save's checks ({@link validateId},
 * {@link checkDataKeyFor}) and {@link renameId}'s.
 */
export function renameDataProblem(
  controller: ControllerInternals,
  currentId: string,
  nextId: string,
  configuration?: unknown
): string | undefined {
  return dataPathProblemAfter(controller, (tree) => {
    const node = tree.find(currentId);
    if (node) {
      if (configuration !== undefined) {
        node.configuration = structuredClone(configuration) as ComponentNode["configuration"];
      }
      node.id = nextId;
      followCollectionPath(node, currentId, nextId);
    }
  });
}

/**
 * Why `componentId`'s edited data key cannot be saved — not usable, or its answer would land
 * where another component's is — or `undefined`, including while the draft leaves the key as
 * committed (see {@link dataKeyError}).
 */
export function checkDataKeyFor(controller: ControllerInternals, componentId: string): string | undefined {
  if (!controller.drafts.has(componentId)) {
    return undefined;
  }
  const edited = controller.draftProperty(componentId, DATA_KEY_PROPERTY);
  const committed = controller.getProperty(componentId, DATA_KEY_PROPERTY);
  const blank = (value: unknown): boolean => value === undefined || value === null || value === "";
  if (edited === committed || (blank(edited) && blank(committed))) {
    return undefined;
  }
  const problem = dataKeyProblemOf(edited);
  if (problem) {
    return problem;
  }
  const node = controller.editor.componentTree().find(componentId);
  const configuration = isPlainObject(node?.configuration) ? (node.configuration as Record<string, unknown>) : {};
  return renameDataProblem(controller, componentId, seatAfterSave(controller, componentId), {
    ...configuration,
    [DATA_KEY_PROPERTY]: blank(edited) ? undefined : edited
  });
}

/**
 * Why `componentId`'s edited Scope data switch cannot be saved: the answers under the container
 * would move where another component's already is. `undefined` while the draft leaves the
 * switch as committed. Checked with the rest of the draft and the id the Save will take, as the
 * Save writes them together.
 */
export function checkScopeDataFor(controller: ControllerInternals, componentId: string): string | undefined {
  const draft = controller.drafts.get(componentId);
  if (!draft) {
    return undefined;
  }
  const read = (configuration: unknown): unknown =>
    (isPlainObject(configuration) ? configuration[SCOPE_DATA_PROPERTY] : undefined) ?? null;
  if (sameData(read(draft.configuration), read(controller.editor.componentTree().find(componentId)?.configuration))) {
    return undefined;
  }
  return renameDataProblem(controller, componentId, seatAfterSave(controller, componentId), draft.configuration);
}

/** Why the draft's data key or Scope data switch cannot be saved (see {@link dataKeyError}). */
export function dataPlaceErrorFor(controller: ControllerInternals, componentId: string): string | undefined {
  return checkDataKeyFor(controller, componentId) ?? checkScopeDataFor(controller, componentId);
}

/**
 * The id `componentId` will have once its draft is saved: the draft's, when the Save can take
 * it. A component with no data key stores its answer under its id, so a draft's data checks
 * use the id it will have, as the id box checks the id with the draft's data key.
 */
export function seatAfterSave(controller: ControllerInternals, componentId: string): string {
  const nextId = (controller.drafts.get(componentId)?.id ?? componentId).trim();
  return nextId !== componentId && isValidComponentId(nextId) && !controller.editor.componentTree().find(nextId)
    ? nextId
    : componentId;
}

/**
 * Throws, in words, when `value` would nest the form past {@link NESTING_MAX} once written
 * under `componentId`. The limit is the form's, counted from its root as Open counts it, so a
 * value is measured where it lands, not on its own: the same rule tree fits on a field near the
 * top and not on one deep in containers. `levels` is how many records stand between the
 * component's own record and the value: a setting's path segments (`configuration` and the
 * records its dots make), one for a single rule, none for the whole `rules` or `children`.
 */
export function assertFitsAt(
  controller: ControllerInternals,
  componentId: string,
  levels: number,
  value: unknown,
  what: string
): void {
  // A component's record sits three levels under its parent's: `children`, the slot's list, itself.
  const holder = 3 * controller.editor.componentTree().ancestorsOf(componentId).length + 1 + levels;
  if (holder > NESTING_MAX || nestsPast(value, NESTING_MAX - holder)) {
    throw new Error(
      `${what} nests more than ${NESTING_MAX} levels deep, counted from the form's root (rules, settings and components together).`
    );
  }
}

/**
 * Whether an edit to the committed tree would give two components one place in the data, or
 * file a place under one that cannot hold it: `mutate` makes the edit on a scratch
 * copy, and the first problem it adds is returned in words. Problems the form already had are
 * not the edit's, so they never hold it up; the Data workspace lists those. An edit that nests
 * components past the server's depth is a problem too ({@link componentDepthProblem}).
 */
export function dataPathProblemAfter(
  controller: ControllerInternals,
  mutate: (tree: ComponentTree) => void
): string | undefined {
  const committed = controller.editor.snapshot();
  const keyOf = (problem: DataKeyProblem): string => `${problem.code}:${problem.path}`;
  const before = new Set(findDataKeyProblems(committed).map(keyOf));
  const after = scratchAfter(controller, committed, mutate);
  if (!after) {
    return undefined;
  }
  return (
    structureProblem(committed, after) ??
    findDataKeyProblems(after).find((problem) => problem.code !== "invalid-key" && !before.has(keyOf(problem)))?.message
  );
}

/** The committed tree with `mutate` made on a scratch copy; `undefined` when the edit itself is refused, and the real attempt reports why. */
export function scratchAfter(
  controller: ControllerInternals,
  committed: ComponentNode,
  mutate: (tree: ComponentTree) => void
): ComponentNode | undefined {
  const scratch = scratchTreeOf(committed);
  try {
    mutate(scratch);
  } catch {
    return undefined;
  }
  return scratch.getRoot();
}
