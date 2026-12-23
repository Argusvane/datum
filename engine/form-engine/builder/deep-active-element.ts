import { focusRests } from "./web-component/shared/resting-focus.js";

/**
 * The element with focus in `root` (the page by default), looked for through every open shadow
 * root on the way down: the builder's controls sit in several.
 * Focus that fell and rests on the shell's wrap is on nothing: `null`.
 */
export function deepActiveElement(root: DocumentOrShadowRoot = document): Element | null {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return focusRests(active) ? null : active;
}
