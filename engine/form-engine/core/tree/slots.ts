import type { ComponentNode } from "../schema/types.js";

/**
 * The components `node` holds in `slotId`: the list under a key of its own, else `undefined`.
 * Slot ids come from the tree's keys, a type's declared slots, a tab set's or a grid's
 * configuration and the callers of the builder's tools; read off a plain object, a name every
 * object has (`toString`, `constructor`) answers the prototype's member, which is no list.
 */
// `Object.prototype.hasOwnProperty.call`, not `Object.hasOwn`: this reader runs in the PDF program
// too, on a QuickJS older than `Object.hasOwn`.
export function slotChildren(node: ComponentNode | undefined, slotId: string): ComponentNode[] | undefined {
  const children = node?.children as ComponentNode["children"] | null;
  if (children === undefined || children === null || !Object.prototype.hasOwnProperty.call(children, slotId)) {
    return undefined;
  }
  const list = children[slotId];
  return Array.isArray(list) ? list : undefined;
}

/** The list `node` holds in `slotId`, made as a key of its own when it holds none. */
export function ensureSlot(node: ComponentNode, slotId: string): ComponentNode[] {
  const held = slotChildren(node, slotId);
  if (held !== undefined) {
    return held;
  }
  node.children ??= {};
  const list: ComponentNode[] = [];
  // Defined rather than assigned, so even a slot named `__proto__` is a key and not the prototype.
  Object.defineProperty(node.children, slotId, { value: list, writable: true, enumerable: true, configurable: true });
  return list;
}
