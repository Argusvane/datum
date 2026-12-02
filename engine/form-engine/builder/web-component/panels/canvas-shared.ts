/**
 * What the canvas element and the helpers it delegates to (canvas-*.ts) share: kept apart so a
 * helper never imports the element's own module for it.
 */

/**
 * Writes `text` as the whole of `element`'s content, only when it is not that already. Writing
 * `textContent` replaces the text node even with the same words, which marks the canvas's bar for
 * layout; the inspector reads its scroll offset in the same commit, so an unchanged readout would
 * force a layout of the whole builder there (about 10 ms at 200 fields).
 */
export function writeText(element: Element, text: string): void {
  if (element.textContent !== text || element.children.length > 0) {
    element.textContent = text;
  }
}
