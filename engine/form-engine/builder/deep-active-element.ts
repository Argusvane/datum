/**
 * The element with focus in `root` (the page by default), looked for through every open shadow
 * root on the way down: the builder's controls sit in several.
 */
export function deepActiveElement(root: DocumentOrShadowRoot = document): Element | null {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}
