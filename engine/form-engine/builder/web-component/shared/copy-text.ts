/**
 * Puts `text` on the clipboard: whether it got there. False where there is no clipboard (a page
 * not served over https or from localhost), where a stand-in lacks `writeText`, or where the
 * browser refuses.
 *
 * `writeText` is called before this returns, so a click's user activation still counts.
 */
export function copyText(text: string): Promise<boolean> {
  const clipboard: Partial<Clipboard> | undefined = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (typeof clipboard?.writeText !== "function") {
    return Promise.resolve(false);
  }
  try {
    return clipboard.writeText(text).then(
      () => true,
      () => false
    );
  } catch {
    return Promise.resolve(false);
  }
}
