/**
 * Walks the controller measures a tree with: its subtrees and ids, its shape, how deep it nests
 * against the kernel's and the hosts' limits, and the form a new controller opens. Pure functions
 * of a tree, kept apart from the class that edits it.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { kernelComponentTooDeep, kernelMaxComponentDepth } from "../../core/expressions/compile.js";
import { NESTING_MAX, nestsPast } from "../../core/tree/nesting.js";
import { normalizeDataGrids } from "../../core/schema/data-grid.js";
import { canonicalJson } from "./controller-property-paths.js";

export function defaultRoot(): ComponentNode {
  return { id: "root", type: "form", configuration: { label: "Form" }, children: { content: [] } };
}

/** The words for a write that would nest the form past {@link NESTING_MAX}. */
export const FORM_TOO_DEEP = `The form would nest more than ${NESTING_MAX} levels deep (rules, settings and components together).`;

/** Throws, in words, for a form nested past {@link NESTING_MAX}: one the builder cannot open. */
export function assertOpenable(root: ComponentNode | undefined): void {
  if (nestsPast(root)) {
    throw new Error(
      `The form nests more than ${NESTING_MAX} levels deep (rules, settings and components together), so it cannot be opened.`
    );
  }
}

/**
 * A definition entering the controller, copied. A data grid with no collection binding is given
 * one at its id, so everything the builder walks after this finds a grid's rows where the
 * runtime keeps them (`normalizeDataGrids`); a tree with no grid comes back untouched.
 */
export function normalizeRoot(root: ComponentNode | undefined): ComponentNode {
  // Refused before the copy, whose recursion a tree nested thousands of levels would exhaust
  // (a rule tree, or components in components); the validator refuses the same form.
  assertOpenable(root);
  return structuredClone(normalizeDataGrids(root ?? defaultRoot()));
}

/** Every node in a subtree, the top one first. */
export function subtreeNodes(node: ComponentNode): ComponentNode[] {
  const nodes = [node];
  for (const group of Object.values(node.children ?? {})) {
    for (const child of group) {
      nodes.push(...subtreeNodes(child));
    }
  }
  return nodes;
}

/** Each node of `gone`'s subtree that `arriving` puts back under its id, with the node that takes its place. */
export function reusedNodes(
  gone: ComponentNode,
  arriving: readonly ComponentNode[]
): Array<{ before: ComponentNode; after: ComponentNode }> {
  const incoming = new Map(arriving.flatMap(subtreeNodes).map((node) => [node.id, node] as const));
  return subtreeNodes(gone).flatMap((before) => {
    const after = incoming.get(before.id);
    return after ? [{ before, after }] : [];
  });
}

/** Every id in a subtree, so removing a component takes its descendants' drafts with it. */
export function collectIds(node: ComponentNode): string[] {
  const ids = [node.id];
  for (const group of Object.values(node.children ?? {})) {
    for (const child of group) {
      ids.push(...collectIds(child));
    }
  }
  return ids;
}

/**
 * How deep `root` nests its components, counted as the kernel counts them
 * ({@link kernelComponentTooDeep}): the root at level 1 and every component in a slot one level
 * under its parent, whether or not it has children of its own, so an empty container at the
 * limit's level is within it. `deepest` is the deepest level reached and `past` how many
 * components sit deeper than {@link kernelMaxComponentDepth}. An explicit stack, so a tree
 * nested however deep is measured without exhausting the call stack.
 */
export function componentDepth(root: ComponentNode): { deepest: number; past: number } {
  const limit = kernelMaxComponentDepth();
  let deepest = 0;
  let past = 0;
  const stack: Array<{ node: ComponentNode; level: number }> = [{ node: root, level: 1 }];
  while (stack.length > 0) {
    const { node, level } = stack.pop() as { node: ComponentNode; level: number };
    deepest = Math.max(deepest, level);
    if (level > limit) {
      past += 1;
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        stack.push({ node: child, level: level + 1 });
      }
    }
  }
  return { deepest, past };
}

/**
 * Why an edit that turns `before` into `after` nests the form past what is read, in words, or
 * `undefined`: components past the depth the server reads (such a form would save and download,
 * then be refused on Open), else what the components hold (a rule tree, settings) past the
 * NESTING_MAX levels hosts read.
 */
export function structureProblem(before: ComponentNode, after: ComponentNode): string | undefined {
  return componentDepthProblem(before, after) ?? (nestsPast(after) && !nestsPast(before) ? FORM_TOO_DEEP : undefined);
}

/**
 * Why an edit that turns `before` into `after` nests components past the depth the server reads,
 * in words, or `undefined`. A tree the kernel accepts is never refused. A form that was already
 * too deep is not exempt: the edit is refused when it puts another component past the limit or
 * nests deeper than the form did, anywhere in the tree, while an edit that leaves the depth as it
 * was (a rename, a setting, a field added within the limit) goes through.
 */
export function componentDepthProblem(before: ComponentNode, after: ComponentNode): string | undefined {
  if (kernelComponentTooDeep(after, undefined) === undefined) {
    return undefined;
  }
  const was = componentDepth(before);
  const now = componentDepth(after);
  if (now.past <= was.past && now.deepest <= was.deepest) {
    return undefined;
  }
  const limit = kernelMaxComponentDepth();
  return `Components nest more than ${limit} levels deep: the validator reads at most ${limit}.`;
}

/**
 * How deep each component sits, the root at 1: the first component of each id, as the tree's own
 * lookups find it.
 */
export function componentLevels(root: ComponentNode): Map<string, number> {
  const levels = new Map<string, number>();
  const walk = (node: ComponentNode, level: number): void => {
    if (!levels.has(node.id)) {
      levels.set(node.id, level);
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        walk(child, level + 1);
      }
    }
  };
  walk(root, 1);
  return levels;
}

/** Every node in a subtree, in document order. */
export function collectNodes(node: ComponentNode): ComponentNode[] {
  return [
    node,
    ...Object.values(node.children ?? {})
      .flat()
      .flatMap(collectNodes)
  ];
}

/** A tree's ids, types and slots in order, nothing of their configuration: what a structural step changes. */
export function treeShape(node: ComponentNode): string {
  const slots = Object.keys(node.children ?? {})
    .sort()
    .filter((slotId) => (node.children?.[slotId]?.length ?? 0) > 0)
    .map((slotId) => `${slotId}[${(node.children?.[slotId] ?? []).map(treeShape).join(",")}]`);
  return `${node.id}:${node.type}(${slots.join(";")})`;
}

/**
 * The Submit button File > New seeds (and Try it's "Add a Submit button" adds), as it was
 * placed: nothing about it changed since. An add that names no position goes before it when
 * it closes its slot (see {@link BuilderController.add}).
 */
export function isSeededSubmit(node: ComponentNode): boolean {
  const { id, type, configuration, children, ...rest } = node;
  return (
    id === "submit" &&
    type === "button" &&
    canonicalJson(configuration) === canonicalJson({ label: "Submit", action: "submit" }) &&
    Object.values(children ?? {}).every((group) => group.length === 0) &&
    Object.values(rest).every((value) => value === undefined)
  );
}

/** The components above `componentId` in `tree`, nearest first (the form's root last); none when it is not there. */
export function ancestorsOf(tree: ComponentNode, componentId: string): ComponentNode[] {
  const walk = (node: ComponentNode, trail: ComponentNode[]): ComponentNode[] | undefined => {
    if (node.id === componentId) {
      return trail;
    }
    for (const slot of Object.values(node.children ?? {})) {
      for (const child of slot ?? []) {
        const found = walk(child, [node, ...trail]);
        if (found) {
          return found;
        }
      }
    }
    return undefined;
  };
  return walk(tree, []) ?? [];
}
