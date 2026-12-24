import type { PresentationNode } from "../../form-engine/render/core/presentation-types.js";

/** Every node of a tree, depth first, rows and tab panels included: for a reader looking for one. */
export function presentationNodes(nodes: readonly PresentationNode[]): PresentationNode[] {
  const out: PresentationNode[] = [];
  const visit = (node: PresentationNode): void => {
    out.push(node);
    switch (node.kind) {
      case "field":
        return;
      case "group":
      case "page":
        node.children.forEach(visit);
        return;
      case "tabs":
        node.tabs.forEach((tab) => tab.children.forEach(visit));
        return;
      case "steps":
        node.steps.forEach((step) => step.children.forEach(visit));
        node.others.forEach(visit);
        return;
      case "grid":
        node.rows.forEach((row) => row.cells.forEach((cell) => cell.children.forEach(visit)));
        return;
    }
  };
  nodes.forEach(visit);
  return out;
}
