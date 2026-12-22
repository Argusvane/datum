/**
 * Where a drag over the canvas lands: the insertion index along a zone's flow, the drop zones
 * marked on the drawn form, and the slots each component declares.
 */
import { walkTreeView, type NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import { DATA_GRID_COMPONENT_TYPE } from "../../../core/schema/data-grid.js";

export interface VerticalRect {
  top: number;
  height: number;
  left?: number;
  width?: number;
}

export type InsertionAxis = "vertical" | "horizontal";

/**
 * The index at which a dragged component should be inserted among `nodeRects` (the direct
 * `.db-node` rects of a drop zone, in document order) given the pointer position along the
 * zone's flow axis. Pointer before a node's midpoint inserts before it; after inserts after;
 * past the last node appends.
 *
 * The axis matters now that the canvas renders real layout: a `grid` lays its
 * children out side by side, where vertical midpoints would put the marker in visibly the
 * wrong place.
 */
export function computeInsertionIndex(
  nodeRects: VerticalRect[],
  pointer: number,
  axis: InsertionAxis = "vertical"
): number {
  for (let i = 0; i < nodeRects.length; i += 1) {
    const rect = nodeRects[i];
    if (!rect) {
      continue;
    }
    const start = axis === "horizontal" ? (rect.left ?? 0) : rect.top;
    const extent = axis === "horizontal" ? (rect.width ?? 0) : rect.height;
    if (pointer < start + extent / 2) {
      return i;
    }
  }
  return nodeRects.length;
}

/** The flow axis a container's drop zone lays its children out along. */
export function insertionAxisForLayout(kind: "stack" | "grid"): InsertionAxis {
  return kind === "stack" ? "vertical" : "horizontal";
}

/**
 * The drop zone a drag is aimed at, from the event's composed path (target first).
 *
 * Walking outward from the target, the first of these answers:
 *
 * 1. an element that *is* a zone — a drag over a field targets the zone the field sits in,
 *    and one inside a nested container targets that container, whose zone is nearer on the
 *    path than its parent's;
 * 2. an element that wraps exactly one top-level zone — the chrome a container shell draws
 *    around its slot: a PDF page band's label and padding, a tab panel's padding, a card's
 *    heading, a group's legend. Each is visibly part of the container's box, so a drop on it
 *    goes into the container. Without this a drag over any of them found no zone and fell
 *    through to the root, so a drop on the PDF footer band's label landed in the *header* (the
 *    root's first zone in document order) and one on a tab panel's padding left the tab.
 *    An element wrapping several (a grid's columns, the PDF page's three bands, the form
 *    root) is ambiguous and skipped.
 *
 * A node's own grip and type chip are chrome of the node, not of what it holds: over them
 * only rule 1 applies, so a container dragged by its grip still targets the zone around it
 * rather than its own inside. The walk stops at the rendered form's shadow root: the canvas
 * chrome outside it wraps every zone and would otherwise answer for all of them. `undefined`
 * leaves the caller its own fallback (the root's primary slot, anywhere over the canvas).
 */
export function dropZoneOnPath(path: readonly EventTarget[]): HTMLElement | undefined {
  let nodeChrome = false;
  for (const target of path) {
    const node = target as Node;
    // A shadow root is a document fragment (nodeType 11): the rendered form ends here.
    if (node.nodeType === 11) {
      return undefined;
    }
    if (node.nodeType !== 1) {
      continue;
    }
    const element = node as HTMLElement;
    // A container's node is its own empty slot's zone; over its grip, it is the thing dragged, not where.
    if (element.hasAttribute("data-dropzone") && !(nodeChrome && element.classList.contains("db-node"))) {
      return element;
    }
    if (element.classList.contains("db-handle") || element.classList.contains("db-tag")) {
      nodeChrome = true;
    }
    if (nodeChrome) {
      continue;
    }
    const zone = soleZoneWithin(element);
    if (zone) {
      return zone;
    }
  }
  return undefined;
}

/**
 * The one drop zone `element` wraps at the top level — a zone nested in another zone of the
 * element's does not count — or `undefined` when it wraps none or several.
 */
function soleZoneWithin(element: Element): HTMLElement | undefined {
  let found: HTMLElement | undefined;
  for (const zone of element.querySelectorAll<HTMLElement>("[data-dropzone]")) {
    const enclosing = zone.parentElement?.closest("[data-dropzone]");
    if (enclosing && element.contains(enclosing)) {
      continue;
    }
    if (found) {
      return undefined;
    }
    found = zone;
  }
  return found;
}

/**
 * What the live renderer wraps every drawn component in (the DOM contract): a field's
 * wrapper (`data-component-id`) or a container's (`data-container-id`). Whatever a binding draws
 * inside, these are the boxes the canvas places, counts and drops between.
 */
export const DRAWN_COMPONENT_SELECTOR =
  ".datum-live-field[data-component-id], .datum-live-container[data-container-id]";

/** The component a drawn wrapper is: a container's id, else a field's. */
export function drawnComponentId(element: HTMLElement): string | undefined {
  return element.dataset.containerId ?? element.dataset.componentId;
}

/**
 * The components drawn in a drop zone at its own level, in document order: each drawn wrapper
 * inside it that no other drawn wrapper inside it holds. A binding may put its own elements
 * between the zone and its components (a list item, a table cell), so these are found, not
 * assumed to be the zone's children.
 */
export function zoneItems(zone: Element): HTMLElement[] {
  return [...zone.querySelectorAll<HTMLElement>(DRAWN_COMPONENT_SELECTOR)].filter((item) => {
    const outer = item.parentElement?.closest(DRAWN_COMPONENT_SELECTOR);
    return !outer || outer === zone || !zone.contains(outer);
  });
}

/**
 * Which way a zone's components flow, read from where they were laid out: side by side when two
 * neighbours share a line (a row, a layout grid's columns, a data grid's template row), else
 * stacked. A zone with fewer than two components takes the axis it was marked with.
 */
export function zoneAxis(zone: HTMLElement, items: readonly HTMLElement[]): InsertionAxis {
  for (let i = 1; i < items.length; i += 1) {
    const a = items[i - 1]!.getBoundingClientRect();
    const b = items[i]!.getBoundingClientRect();
    if (a.height > 0 && b.height > 0 && b.top < a.bottom - 1 && a.top < b.bottom - 1 && b.left !== a.left) {
      return "horizontal";
    }
  }
  return zone.dataset.axis === "horizontal" ? "horizontal" : "vertical";
}

/** The attributes a marked zone carries; `data-db-zone` says the canvas marked it, so it is unmarked before the next marking. */
const ZONE_MARKS = [
  "data-dropzone",
  "data-parent-id",
  "data-slot-id",
  "data-axis",
  "data-db-zone",
  "data-db-root"
] as const;

/** The smallest element holding every one of `items`. */
function commonAncestor(items: readonly HTMLElement[]): HTMLElement | undefined {
  let candidate = items[0]?.parentElement ?? undefined;
  while (candidate && !items.every((item) => candidate!.contains(item))) {
    candidate = candidate.parentElement ?? undefined;
  }
  return candidate;
}

/**
 * Marks the canvas's drop zones on the drawn form: run after every draw. An empty
 * slot draws its own zone (the canvas hooks' `emptySlot`); a slot that holds components is the
 * smallest element its components share, so a design system's container keeps its own markup and
 * a drop lands in the slot it is aimed at. The root's zone is the `<form>` itself when it holds
 * nothing (marked `data-db-root`, which the root's selection outline hangs on); a container whose
 * one slot is drawn empty with no zone of its own takes drops on its node. A slot whose
 * components share their element with another slot's has no element of its own, and is left
 * unmarked: a drop there lands in the container around it.
 *
 * Last time's marks go first and the new ones are worked out on a copy; the DOM is written only
 * where the two differ. Taking a mark off the `<form>` and putting it back sends a style
 * invalidation to every component under it (the sheet's `[data-dropzone] > [data-component-id]`
 * rules), about 6 ms of style per commit at 200 fields for marks that did not move.
 */
export function markDropZones(root: ParentNode, view: NestedTreeNodeView): void {
  // The marks each element carries once last time's are gone and this time's are made: an element
  // the canvas marked before starts from none, any other from what it has (a hook's own zone).
  const marks = new Map<HTMLElement, Map<string, string>>();
  const marksOf = (element: HTMLElement): Map<string, string> => {
    let held = marks.get(element);
    if (!held) {
      held = new Map();
      if (!element.hasAttribute("data-db-zone")) {
        for (const name of ZONE_MARKS) {
          const value = element.getAttribute(name);
          if (value !== null) {
            held.set(name, value);
          }
        }
      }
      marks.set(element, held);
    }
    return held;
  };
  for (const element of root.querySelectorAll<HTMLElement>("[data-db-zone]")) {
    marksOf(element);
  }
  const hasMark = (element: HTMLElement, name: string): boolean =>
    marks.has(element) ? marks.get(element)!.has(name) : element.hasAttribute(name);
  const drawn = new Map<string, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>(DRAWN_COMPONENT_SELECTOR)) {
    const id = drawnComponentId(element);
    if (id !== undefined && !drawn.has(id)) {
      drawn.set(id, element);
    }
  }
  const zoned = new Set<string>();
  for (const zone of root.querySelectorAll<HTMLElement>("[data-dropzone]")) {
    if (hasMark(zone, "data-dropzone")) {
      zoned.add(`${zone.dataset.parentId ?? ""}\u0000${zone.dataset.slotId ?? ""}`);
    }
  }
  const form = root.querySelector<HTMLElement>("form");
  const mark = (zone: HTMLElement, parentId: string, slotId: string, axis: InsertionAxis, isRoot: boolean): void => {
    const held = marksOf(zone);
    held.set("data-dropzone", "true");
    held.set("data-parent-id", parentId);
    held.set("data-slot-id", slotId);
    held.set("data-axis", axis);
    held.set("data-db-zone", "");
    if (isRoot) {
      held.set("data-db-root", "");
    }
  };
  const visit = (node: NestedTreeNodeView, isRoot: boolean): void => {
    const wrapper = drawn.get(node.id);
    // The container's node (its canvas hook's wrapper) is a child of the renderer's wrapper.
    const box = isRoot
      ? (form ?? undefined)
      : ((wrapper
          ? ([...wrapper.children].find((el) => el.classList.contains("db-node")) as HTMLElement | undefined)
          : undefined) ?? wrapper);
    if (box) {
      const slotItems = node.slots.map((slot) =>
        slot.children.map((child) => drawn.get(child.id)).filter((item): item is HTMLElement => item !== undefined)
      );
      node.slots.forEach((slot, index) => {
        if (zoned.has(`${node.id}\u0000${slot.slotId}`)) {
          return;
        }
        const items = slotItems[index]!;
        let zone: HTMLElement | undefined;
        if (items.length > 0) {
          zone = commonAncestor(items);
          if (
            zone &&
            (!box.contains(zone) ||
              slotItems.some((other, at) => at !== index && other.some((item) => zone!.contains(item))))
          ) {
            zone = undefined;
          }
        } else if (node.slots.length === 1 || (isRoot && index === 0)) {
          zone = box;
        }
        if (zone && !hasMark(zone, "data-dropzone")) {
          // A data grid's template row lays its columns side by side; every other zone reads its axis off the layout.
          mark(
            zone,
            node.id,
            slot.slotId,
            node.type === DATA_GRID_COMPONENT_TYPE ? "horizontal" : "vertical",
            isRoot && index === 0
          );
        }
      });
    }
    for (const slot of node.slots) {
      for (const child of slot.children) {
        visit(child, false);
      }
    }
  };
  visit(view, true);
  // The root's selection outline hangs on its zone, wherever its components put it.
  const rooted =
    [...marks.values()].some((held) => held.has("data-db-root")) ||
    [...root.querySelectorAll<HTMLElement>("[data-db-root]")].some((element) => !marks.has(element));
  if (form && !rooted) {
    const held = marksOf(form);
    held.set("data-db-root", "");
    held.set("data-db-zone", "");
  }
  for (const [element, held] of marks) {
    for (const name of ZONE_MARKS) {
      const value = held.get(name);
      if (value === undefined) {
        element.removeAttribute(name);
      } else if (element.getAttribute(name) !== value) {
        element.setAttribute(name, value);
      }
    }
  }
}

/**
 * Where a drag aimed at `zone` puts the dragged component, from the pointer: the index among the
 * slot's components (counting the ones not drawn, a hidden step's or a rule's), and the element to
 * show the insertion marker before (`undefined`: after the last). `index` reads the drawn
 * components' places in the tree (`placeOf`), so a slot whose components are not all drawn still
 * gets the slot's own index.
 */
export function zoneInsertion(
  zone: HTMLElement,
  pointer: { x: number; y: number },
  placeOf: (componentId: string) => number | undefined
): { index: number; before: HTMLElement | undefined; after: HTMLElement | undefined; axis: InsertionAxis } {
  const items = zoneItems(zone);
  const axis = zoneAxis(zone, items);
  const at = computeInsertionIndex(
    items.map((item) => item.getBoundingClientRect()),
    axis === "horizontal" ? pointer.x : pointer.y,
    axis
  );
  const before = items[at];
  const after = before ? undefined : items.at(-1);
  const anchor = before ?? after;
  const anchorId = anchor ? drawnComponentId(anchor) : undefined;
  const place = anchorId !== undefined ? placeOf(anchorId) : undefined;
  let index = at;
  if (place !== undefined) {
    index = before ? place : place + 1;
  }
  return { index, before, after, axis };
}

/**
 * Puts the insertion marker in `zone`, before `before`, after `after`, or at its end. A marker
 * already there stays untouched: every `dragover` asks, and putting it in again would lay the
 * sheet out again.
 */
export function placeMarker(
  marker: HTMLElement,
  zone: HTMLElement,
  before: Element | undefined,
  after: Element | undefined,
  axis: InsertionAxis
): void {
  marker.dataset.axis = axis;
  let parent: ParentNode = zone;
  let next: ChildNode | null = null;
  if (before?.parentNode) {
    parent = before.parentNode;
    next = before;
  } else if (after?.parentNode) {
    parent = after.parentNode;
    next = after.nextSibling;
  }
  if (next === marker || (marker.parentNode === parent && marker.nextSibling === next)) {
    return;
  }
  parent.insertBefore(marker, next);
}

/** The place of each component in its slot, read off the builder's tree view: what a drop counts in. */
export function slotPlaces(view: NestedTreeNodeView): Map<string, number> {
  const out = new Map<string, number>();
  walkTreeView(view, (node) => {
    for (const slot of node.slots) {
      slot.children.forEach((child, index) => {
        out.set(child.id, index);
      });
    }
  });
  return out;
}

/**
 * Declared slot ids per container id, read off the builder's own tree view. The registry knows
 * about slots a node declares but has not filled; the render model only sees children that
 * exist, so an empty container would otherwise have nowhere to drop into.
 */
export function declaredSlotsByComponent(view: NestedTreeNodeView): Map<string, string[]> {
  const out = new Map<string, string[]>();
  walkTreeView(view, (node) => {
    if (node.slots.length > 0) {
      out.set(
        node.id,
        node.slots.map((slot) => slot.slotId)
      );
    }
  });
  return out;
}

/** The components first in their slot, read off the builder's tree view: the quick add's + before them. */
export function firstInSlots(view: NestedTreeNodeView): Set<string> {
  const out = new Set<string>();
  walkTreeView(view, (node) => {
    for (const slot of node.slots) {
      const first = slot.children[0];
      if (first) {
        out.add(first.id);
      }
    }
  });
  return out;
}

/**
 * The `emptyHint` of every declared slot that has one, per container id then slot id, read
 * off the builder's own tree view like {@link declaredSlotsByComponent}: what the canvas says
 * in that slot while it is empty. A blank hint is kept as `""`: the slot's zone is
 * drawn with no words (a journey's Check answers or exit step, which asks no field).
 */
export function slotEmptyHintsByComponent(view: NestedTreeNodeView): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  walkTreeView(view, (node) => {
    for (const slot of node.slots) {
      const hint = slot.definition?.emptyHint;
      if (hint !== undefined) {
        const hints = out.get(node.id) ?? new Map<string, string>();
        hints.set(slot.slotId, hint.trim() === "" ? "" : hint);
        out.set(node.id, hints);
      }
    }
  });
  return out;
}
