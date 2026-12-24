/**
 * What the builder's CodeMirror editors do around an update. Imported only by the lazy editor
 * chunks (the formula editor, the tests editor, the JSON viewer).
 */

/**
 * A caller of `run` once CodeMirror's update is done, never from inside it: a host that repaints
 * around the box in answer may move it, focus it or set its text, none of which an update in
 * progress allows. A burst of calls within one task runs it once.
 */
export function onceAfterUpdate(run: () => void): () => void {
  let waiting = false;
  return () => {
    if (waiting) {
      return;
    }
    waiting = true;
    queueMicrotask(() => {
      waiting = false;
      run();
    });
  };
}

/** Puts the footer line `words` under the suggestions in `editor`, when their popover is open without one. */
export function addSuggestFooter(editor: HTMLElement, words: string): void {
  const tooltip = editor.querySelector(".cm-tooltip-autocomplete");
  if (tooltip === null || tooltip.querySelector(".suggest-footer") !== null) {
    return;
  }
  const footer = editor.ownerDocument.createElement("div");
  footer.className = "suggest-footer";
  footer.textContent = words;
  tooltip.appendChild(footer);
}
