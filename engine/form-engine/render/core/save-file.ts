/** Whether this environment can hand the person a file: a test DOM may have no blob URLs. */
export function canSaveFiles(): boolean {
  return typeof URL.createObjectURL === "function";
}

/**
 * Hands `blob` to the browser as a download named `fileName`: an object URL on an anchor that is
 * in `within` (the page's body) for the length of one click, as Firefox will not follow a detached
 * one, revoked once the browser has had a moment to start the download, not before, or the
 * download reads an empty file. `false`, and nothing happens, where there are no blob URLs
 * ({@link canSaveFiles}).
 */
export function saveFile(
  blob: Blob,
  fileName: string,
  doc: Document,
  within: Element | ShadowRoot = doc.body
): boolean {
  if (!canSaveFiles()) {
    return false;
  }
  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  within.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    if (typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  }, 1000);
  return true;
}
