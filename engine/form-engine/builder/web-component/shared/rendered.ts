/**
 * Whether `element` is drawn: in the page, and no `hidden` or `display: none` on it or on any
 * element around it, through shadow roots (the element needs a box of its own: one styled
 * `display: contents` is not drawn). A dialog opened inside an element that is not drawn is
 * modal with no box, so the rest of the page goes inert with nothing to answer. Held work that
 * would open one asks this first.
 */
export function isRendered(element: Element): boolean {
  if (!element.isConnected) {
    return false;
  }
  // checkVisibility sees display: none on any ancestor; a DOM without it is walked by hand.
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility();
  }
  for (let node: Element | null = element; node;) {
    if (node.hasAttribute("hidden") || getComputedStyle(node).display === "none") {
      return false;
    }
    const root: Node = node.getRootNode();
    node = node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  return true;
}
