/**
 * Where a component may go: the slot a palette add lands in, the places a move may take it and
 * whether each is allowed (a drop's rules, the data places, the depth), the slots' own limits, and
 * the components the tree's owner fixes in place. Kept apart from the controller, which makes the
 * add, the move or the drop once these say where.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import { kernelMaxComponentDepth } from "../../core/expressions/compile.js";
import { NESTING_MAX, nestsPast } from "../../core/tree/nesting.js";
import { dataMoveCheck } from "../../core/tree/data-scope.js";
import { TABS_COMPONENT_TYPE, readTabDescriptors } from "../../render/core/tab-descriptors.js";
import { resolveText } from "../../core/localization/translations.js";
import { moveRefusal } from "../drag-drop/move-legality.js";
import { canAcceptInSlot, canLeaveSlot } from "../tree-editor/slot-constraints.js";
import { buildNestedTreeView, type NestedTreeNodeView } from "../tree-editor/nested-tree-view.js";
import { dataPathProblemAfter, scratchAfter } from "./controller-data-paths.js";
import type { ControllerInternals } from "./controller-internals.js";
import { newReservedPageId, reservedPageIdMessage } from "./controller-problems.js";
import { isPlainObject } from "./controller-property-paths.js";
import { componentDepth, structureProblem, componentLevels, collectNodes } from "./controller-tree-shape.js";
import type { BuilderMoveTarget, BuilderMoveToResult } from "./controller-types.js";
import { tabLabelAddress } from "./translation-rules.js";

/**
 * Where a component goes when the caller names no parent or slot (the palette's click):
 * the tree's root, in its `content` slot when it has one, else the first of its slots that
 * takes the type, else its first slot — so a PDF document (`document`, whose slots are
 * `body`, `header`, `footer`) takes it in the body, and a PDF template (whose first slot
 * holds the PDF's own fields and takes nothing else) takes an area in its `areas` slot.
 */
export function addTarget(
  controller: ControllerInternals,
  parentId: string | undefined,
  slotId: string | undefined,
  type?: string
): { parentId: string; slotId: string } {
  const parent = parentId ?? controller.editor.componentTree().rootId();
  if (slotId !== undefined) {
    return { parentId: parent, slotId };
  }
  const node = controller.editor.componentTree().find(parent);
  const slots = Object.keys(node?.children ?? {});
  let target: { parentId: string; slotId: string };
  if (slots.includes("content") || slots.length === 0) {
    target = { parentId: parent, slotId: "content" };
  } else {
    const declared = node ? (controller.resolver?.(node.type)?.children?.slots ?? []) : [];
    const accepting =
      type === undefined
        ? undefined
        : slots.find((id) => {
            const definition = declared.find((slot) => slot.id === id);
            return (
              !definition?.allowedTypes ||
              definition.allowedTypes.length === 0 ||
              definition.allowedTypes.includes(type)
            );
          });
    target = { parentId: parent, slotId: accepting ?? slots[0]! };
  }
  if (type === undefined || !node || slotTakes(controller, node, target.slotId, type)) {
    return target;
  }
  /*
   * The slot above would refuse the type, or is one its node never declares and nothing
   * reads (a journey's root declares `pages` alone, and a page `content` for its
   * questions and `routes` for its routes). The slots are chosen by what they declare
   * instead: one of this node's own that takes the type; else, for a palette click (no
   * parent named), the nearest node around the selection that has one, then the last in
   * the tree; else the slot above, whose refusal then says why.
   */
  const own = acceptingSlotOf(controller, node, type);
  if (own !== undefined) {
    return { parentId: parent, slotId: own };
  }
  if (parentId === undefined) {
    const around =
      acceptingAncestor(controller, type) ?? acceptingCanvasRoot(controller, type) ?? lastAccepting(controller, type);
    if (around) {
      return around;
    }
  }
  return target;
}

/** Whether `node`'s slot takes `type` by what the node's type declares; an undeclared slot does only when the node restricts none. */
export function slotTakes(controller: ControllerInternals, node: ComponentNode, slotId: string, type: string): boolean {
  const declared = controller.resolver?.(node.type)?.children?.slots ?? [];
  const slot = declared.find((entry) => entry.id === slotId) ?? controller.resolver?.(node.type)?.otherSlots;
  if (slot) {
    return !slot.allowedTypes || slot.allowedTypes.length === 0 || slot.allowedTypes.includes(type);
  }
  return !declared.some((entry) => entry.allowedTypes && entry.allowedTypes.length > 0);
}

/** The first slot `node` declares for `type` by name, else the first it declares open to any type. */
export function acceptingSlotOf(
  controller: ControllerInternals,
  node: ComponentNode,
  type: string
): string | undefined {
  const declared = controller.resolver?.(node.type)?.children?.slots ?? [];
  return (
    declared.find((slot) => slot.allowedTypes?.includes(type))?.id ??
    declared.find((slot) => !slot.allowedTypes || slot.allowedTypes.length === 0)?.id
  );
}

/**
 * The node the canvas draws as its root (a journey's step in the Step view, {@link BuilderControllerOptions.canvasView}),
 * when it declares a slot taking `type`: what a palette click with nothing selected adds to, rather than the last place in the tree.
 */
export function acceptingCanvasRoot(
  controller: ControllerInternals,
  type: string
): { parentId: string; slotId: string } | undefined {
  if (!controller.canvasViewHook) {
    return undefined;
  }
  const node = controller.editor.componentTree().find(controller.canvasRootId());
  const slotId = node ? acceptingSlotOf(controller, node, type) : undefined;
  return node && slotId !== undefined ? { parentId: node.id, slotId } : undefined;
}

/** The selection, or the nearest node above it, that declares a slot taking `type`. */
export function acceptingAncestor(
  controller: ControllerInternals,
  type: string
): { parentId: string; slotId: string } | undefined {
  const tree = controller.editor.componentTree();
  let id = controller.selectedId;
  while (id !== undefined) {
    const node = tree.find(id);
    if (!node) {
      return undefined;
    }
    const slotId = acceptingSlotOf(controller, node, type);
    if (slotId !== undefined) {
      return { parentId: node.id, slotId };
    }
    id = tree.locate(id)?.parentId;
  }
  return undefined;
}

/** The last node in document order that declares a slot taking `type`. */
export function lastAccepting(
  controller: ControllerInternals,
  type: string
): { parentId: string; slotId: string } | undefined {
  let found: { parentId: string; slotId: string } | undefined;
  const visit = (node: ComponentNode): void => {
    const slotId = acceptingSlotOf(controller, node, type);
    if (slotId !== undefined) {
      found = { parentId: node.id, slotId };
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        visit(child);
      }
    }
  };
  visit(controller.editor.componentTree().getRoot());
  return found;
}

/**
 * The first child in `node`'s subtree its parent's slot would refuse, in words; the top node's
 * place is its caller's to check. A node of the subtree, the top one included, carrying a page
 * id no translation could be keyed by is refused here too, so every insert says so.
 */
export function subtreeSlotProblem(controller: ControllerInternals, node: ComponentNode): string | undefined {
  const reserved = newReservedPageId(undefined, node.configuration);
  if (reserved !== undefined) {
    return reservedPageIdMessage(reserved);
  }
  for (const [slotId, children] of Object.entries(node.children ?? {})) {
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      const acceptance = canAcceptInSlot(node, child, slotId, index, controller.resolver);
      if (!acceptance.ok) {
        return `${child.id} cannot go in ${node.id}: ${acceptance.reason ?? "not allowed there"}.`;
      }
      const deeper = subtreeSlotProblem(controller, child);
      if (deeper) {
        return deeper;
      }
    }
  }
  return undefined;
}

/** Why a fixed component may not move to `target`, in the move-legality rules' words. */
export function fixedMoveReason(
  controller: ControllerInternals,
  componentId: string,
  target: { parentId: string; slotId: string }
): string | undefined {
  return moveRefusal(
    controller.editor.snapshot(),
    componentId,
    target.parentId,
    target.slotId,
    controller.resolver,
    controller.isFixedComponent
  )?.reason;
}

export function isFixedType(controller: ControllerInternals, type: string): boolean {
  if (!controller.componentRegistry) {
    return false;
  }
  try {
    return controller.componentRegistry.resolve(type).fixed === true;
  } catch {
    return false;
  }
}

/**
 * Why taking `componentId` out of its slot would leave the slot with fewer children than its
 * `min` keeps, when `alreadyLeaving` of the slot's others go with it; `undefined` when it may go.
 */
export function slotMinReason(
  controller: ControllerInternals,
  componentId: string,
  alreadyLeaving = 0
): string | undefined {
  const place = controller.parentOf(componentId);
  const parent = place ? controller.editor.componentTree().find(place.parentId) : undefined;
  if (!place || !parent) {
    return undefined;
  }
  const leaving = canLeaveSlot(
    parent,
    place.slotId,
    controller.slotChildCount(place.parentId, place.slotId) - alreadyLeaving,
    controller.resolver
  );
  return leaving.ok ? undefined : leaving.reason;
}

/** {@link moveTargets}, only the slots of `parentId` when it is given: what one move asks about its own target. */
export function moveTargetsIn(
  controller: ControllerInternals,
  componentId: string,
  parentId?: string
): BuilderMoveTarget[] {
  const root = controller.editor.snapshot();
  const place = controller.parentOf(componentId);
  if (!place || controller.isFixedNode(componentId)) {
    return [];
  }
  const view = buildNestedTreeView(
    root,
    controller.resolver,
    controller.locale,
    controller.nodeLabeler,
    controller.labelSources()
  );
  const allowed = moveAllowance(controller, root, componentId);
  const targets: BuilderMoveTarget[] = [];
  const visit = (container: NestedTreeNodeView): void => {
    if (container.id === componentId) {
      // Nothing inside the moving component is a place for it.
      return;
    }
    const open =
      parentId === undefined || container.id === parentId
        ? container.slots.filter((slot) => allowed(container.id, slot.slotId))
        : [];
    const tabs = container.type === TABS_COMPONENT_TYPE ? readTabDescriptors(container.node) : [];
    for (const slot of open) {
      const own = place.parentId === container.id && place.slotId === slot.slotId;
      const tab = tabs.find((entry) => entry.id === slot.slotId)?.label;
      const pageId = isPlainObject(container.node.configuration)
        ? (container.node.configuration as { pageId?: unknown }).pageId
        : undefined;
      targets.push({
        parentId: container.id,
        slotId: slot.slotId,
        ...(typeof pageId === "string" && pageId.trim() !== "" ? { pageId } : {}),
        label: container.label,
        ...(open.length > 1
          ? {
              slotLabel:
                (typeof tab === "string" && tab !== ""
                  ? resolveText(tab, tabLabelAddress(container.id, slot.slotId), controller.locale, {
                      translations: controller.translationsValue,
                      catalog: controller.translationCatalog()
                    })
                  : "") || slot.slotId
            }
          : {}),
        depth: container.depth,
        siblings: slot.children
          .filter((child) => child.id !== componentId)
          .map((child) => ({ id: child.id, label: child.label })),
        ...(own ? { current: place.index } : {})
      });
    }
    for (const slot of container.slots) {
      for (const child of slot.children) {
        visit(child);
      }
    }
  };
  visit(view);
  return targets;
}

/**
 * Whether `componentId` may move into a parent's slot: a drop's rules, then the data places and
 * the depth, as a drop there is refused for them. Made once for a list of places: the data
 * places are judged from one reading of the form (`dataMoveCheck`), and the depth, which only
 * the parent's own depth changes, once per depth: plainly within both limits where the form
 * and the component fit there, else tried on a copy.
 */
export function moveAllowance(
  controller: ControllerInternals,
  root: ComponentNode,
  componentId: string
): (parentId: string, slotId: string) => boolean {
  const own = controller.parentOf(componentId);
  const data = dataMoveCheck(root, componentId);
  const levels = componentLevels(root);
  const moving = controller.editor.componentTree().find(componentId);
  // The form within both limits, the component's own height: what tells a depth that plainly fits.
  const fits = componentDepth(root).deepest <= kernelMaxComponentDepth() && !nestsPast(root);
  const height = moving !== undefined ? componentDepth(moving).deepest : Number.POSITIVE_INFINITY;
  const tooDeep = new Map<number, boolean>();
  return (parentId, slotId) => {
    if (moveRefusal(root, componentId, parentId, slotId, controller.resolver, controller.isFixedComponent)) {
      return false;
    }
    if (own?.parentId === parentId) {
      // The same parent keeps the same data place.
      return true;
    }
    const move = (tree: ComponentTree): void => tree.move(componentId, parentId, slotId, 0);
    const prefix = data?.prefixIn(parentId);
    const level = levels.get(parentId);
    if (data === undefined || prefix === undefined || level === undefined) {
      return dataPathProblemAfter(controller, move) === undefined;
    }
    let deep = tooDeep.get(level);
    if (deep === undefined) {
      // Under a parent at `level` the component's records start 3 * level + 1 levels down
      // (each component's sits under its parent's `children` and the slot's list).
      if (
        fits &&
        moving !== undefined &&
        level + height <= kernelMaxComponentDepth() &&
        !nestsPast(moving, NESTING_MAX - 3 * level)
      ) {
        deep = false;
      } else {
        const after = scratchAfter(controller, root, move);
        deep = after !== undefined && structureProblem(root, after) !== undefined;
      }
      tooDeep.set(level, deep);
    }
    return !deep && !data.addsProblem(prefix);
  };
}

/**
 * {@link moveTo}, saying what the move left behind: `leftEmpty` names the container it came
 * out of when that holds nothing now — a journey page by its `pageId` once its
 * questions slot is empty, its routes aside; any other container by its component id once
 * every slot of it is empty. The tree's root is never named, nor a container the component
 * moved within. The caller warns; nothing is refused for it.
 */
export function moveToResult(
  controller: ControllerInternals,
  componentId: string,
  container: string,
  index: number,
  slotId?: string
): BuilderMoveToResult {
  const parentId = moveContainerId(controller, container);
  const targets = moveTargetsIn(controller, componentId, parentId).filter(
    (target) => target.parentId === parentId && (slotId === undefined || target.slotId === slotId)
  );
  const target = targets[0];
  if (!target || !Number.isInteger(index) || index < 0 || index > target.siblings.length || target.current === index) {
    return { moved: false, leftEmpty: [] };
  }
  const from = controller.parentOf(componentId);
  // From a final position to a gap among the slot's children as they stand (see `move`).
  const gap = target.current !== undefined && index > target.current ? index + 1 : index;
  if (!controller.move(componentId, { parentId: target.parentId, slotId: target.slotId, index: gap })) {
    return { moved: false, leftEmpty: [] };
  }
  const tree = controller.editor.componentTree();
  const source =
    from && from.parentId !== tree.rootId() && from.parentId !== target.parentId ? tree.find(from.parentId) : undefined;
  if (!source) {
    return { moved: true, leftEmpty: [] };
  }
  const pageId = isPlainObject(source.configuration)
    ? (source.configuration as { pageId?: unknown }).pageId
    : undefined;
  const isPage = typeof pageId === "string" && pageId.trim() !== "";
  const emptied = isPage
    ? (source.children?.[from!.slotId]?.length ?? 0) === 0
    : Object.values(source.children ?? {}).every((group) => group.length === 0);
  return { moved: true, leftEmpty: emptied ? [isPage ? (pageId as string) : source.id] : [] };
}

/** A container named by its component id, else by a journey page's `pageId` naming exactly one node. */
export function moveContainerId(controller: ControllerInternals, container: string): string {
  const tree = controller.editor.componentTree();
  if (tree.find(container)) {
    return container;
  }
  const named = collectNodes(tree.getRoot()).filter(
    (node) => isPlainObject(node.configuration) && (node.configuration as { pageId?: unknown }).pageId === container
  );
  return named.length === 1 ? named[0]!.id : container;
}

/**
 * Whether `target` — a gap among the slot's children as they stand — is where the component
 * already is: the gap before it or the one after it.
 */
export function isOwnPlace(
  controller: ControllerInternals,
  componentId: string,
  target: { parentId: string; slotId: string; index: number }
): boolean {
  const location = controller.editor.componentTree().locate(componentId);
  return (
    location?.parentId === target.parentId &&
    location.slotId === target.slotId &&
    location.index !== undefined &&
    (target.index === location.index || target.index === location.index + 1)
  );
}

/**
 * `target.index` is a gap among the slot's children *before* the move; the tree's move takes
 * the component out first and places it among what is left. Within its own slot, a gap past
 * it is therefore one less.
 */
export function moveIndexAfterRemoval(
  controller: ControllerInternals,
  componentId: string,
  target: { parentId: string; slotId: string; index: number }
): number {
  const location = controller.editor.componentTree().locate(componentId);
  const sameSlot = location?.parentId === target.parentId && location.slotId === target.slotId;
  return sameSlot && location?.index !== undefined && target.index > location.index ? target.index - 1 : target.index;
}
