import type { ComponentNode } from "../schema/types.js";

/**
 * Walks of a whole component tree: every node in document order, the first node with an id, and
 * every node as a list. Document order is the node itself, then each slot's components in slot
 * order (the order the `children` record holds its keys), each followed by its own subtree
 * before the next sibling: the order a form reads in.
 *
 * An explicit stack rather than recursion, so a tree nested however deep — a presentation's own
 * layout the shape checks accept — never exhausts the call stack. What a tree read off JSON or a
 * host's assignment may hold that no slot should is passed over rather than thrown on: a slot
 * that is no list, and a member of a slot that is no object. A node object met a second time (a
 * cycle, or one object placed in two slots: JSON can carry neither) is not walked again, so a
 * cycle cannot keep the walk going for ever.
 */

/**
 * Calls `visit` with `root` and every node under it, in document order. A `visit` that returns
 * `false` ends the walk there: no node after it is visited.
 */
export function walkNodes(root: ComponentNode, visit: (node: ComponentNode) => boolean | void): void {
  // Typed as a node, but handed over from JSON or a host's assignment, so read as anything.
  const start: unknown = root;
  if (start === null || typeof start !== "object") {
    return;
  }
  const seen = new WeakSet<ComponentNode>();
  const stack: ComponentNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as ComponentNode;
    if (seen.has(node)) {
      continue;
    }
    seen.add(node);
    if (visit(node) === false) {
      return;
    }
    const children: unknown = node.children;
    if (children === null || typeof children !== "object") {
      continue;
    }
    // Pushed last slot first and each slot's last member first, so the stack pops them in document order.
    const slots = Object.values(children as Record<string, unknown>);
    for (let slot = slots.length - 1; slot >= 0; slot -= 1) {
      const group = slots[slot];
      if (!Array.isArray(group)) {
        continue;
      }
      for (let at = group.length - 1; at >= 0; at -= 1) {
        const child: unknown = group[at];
        if (child !== null && typeof child === "object") {
          stack.push(child as ComponentNode);
        }
      }
    }
  }
}

/** The first node in document order, `root` included, whose id is `id`; `undefined` when none is. */
export function findNode(root: ComponentNode, id: string): ComponentNode | undefined {
  let found: ComponentNode | undefined;
  walkNodes(root, (node) => {
    if (node.id === id) {
      found = node;
      return false;
    }
    return true;
  });
  return found;
}

/** `root` and every node under it, in document order: the tree's own nodes, not copies. */
export function collectNodes(root: ComponentNode): ComponentNode[] {
  const nodes: ComponentNode[] = [];
  walkNodes(root, (node) => {
    nodes.push(node);
  });
  return nodes;
}
