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
 * that is no list, and a member of a slot that is no object.
 *
 * Neither of the next two can come from JSON; both can from a host that builds nodes in code. A
 * node that is its own ancestor (a cycle) is not walked again where it recurs below itself, so the
 * walk ends rather than going on for ever. One node object placed in two slots is walked at each
 * place, in document order: the tree copies it into two components, so a walk that lists ids
 * lists its id twice, and a check that refuses a repeated id sees the repeat.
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
  // The nodes on the way down from `root` to the one being walked: one met again among them is its
  // own ancestor. A node leaves the set when the walk is done with its subtree (its `leaving` entry).
  const onPath = new WeakSet<ComponentNode>();
  const stack: Array<{ node: ComponentNode; leaving?: true }> = [{ node: root }];
  while (stack.length > 0) {
    const entry = stack.pop() as { node: ComponentNode; leaving?: true };
    const node = entry.node;
    if (entry.leaving) {
      onPath.delete(node);
      continue;
    }
    if (onPath.has(node)) {
      continue;
    }
    if (visit(node) === false) {
      return;
    }
    const children: unknown = node.children;
    if (children === null || typeof children !== "object") {
      continue;
    }
    onPath.add(node);
    stack.push({ node, leaving: true });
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
          stack.push({ node: child as ComponentNode });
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

/**
 * Every node of the tree by id, a repeated id naming its first node in document order as
 * {@link findNode} does: for a reader that looks many nodes up, where a walk for each costs the
 * square of the form's size.
 */
export function firstNodesById(root: ComponentNode): ReadonlyMap<string, ComponentNode> {
  const nodes = new Map<string, ComponentNode>();
  walkNodes(root, (node) => {
    if (!nodes.has(node.id)) {
      nodes.set(node.id, node);
    }
  });
  return nodes;
}
