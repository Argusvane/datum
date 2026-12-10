/**
 * The step of the form's history a key press asks for: Ctrl or Cmd+Z undoes, and with Shift, or Y
 * in place of Z, redoes. Undefined for any other press: one with Alt too (AltGr types a letter on
 * some layouts), or one that belongs to an input method's composition.
 */
export function historyKeyStep(event: KeyboardEvent): "undo" | "redo" | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) {
    return undefined;
  }
  // A browser filling a box in fires a keydown with no key.
  const key = (event.key as string | undefined)?.toLowerCase();
  if (key === "y" || (key === "z" && event.shiftKey)) {
    return "redo";
  }
  return key === "z" ? "undo" : undefined;
}
