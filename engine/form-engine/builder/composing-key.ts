/**
 * Whether a key belongs to an input method composing text (Japanese, Chinese, Korean): its Enter
 * picks a candidate and its Escape cancels the composition, so neither is a box's Apply, Discard
 * or Close. Safari sends the Enter that ends a composition after it has ended, with keyCode 229.
 *
 * A module of its own so the lazily loaded designers and the palette can share it without
 * pulling in the builder's shared chrome.
 */
export function composingKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
