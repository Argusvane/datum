/**
 * Which remote content the author has agreed to load: one token per load of a document, the
 * confirmations given this session, and whether an address or a stylesheet names another origin.
 * Plain state and functions with no page to read, so the controller makes a load's token and every
 * view asks the same confirmations; the views hold the pictures themselves (`remote-images.ts`).
 */

/** Load tokens whose remote content the author has agreed to load this session. */
const confirmedDocuments = new Set<string>();

/** Who hears a confirmation: every view that holds the same load's pictures. */
const confirmationListeners = new Set<(token: string) => void>();

let tokenCounter = 0;

/** A fresh key for one load of a document. */
export function newRemoteLoadToken(): string {
  tokenCounter += 1;
  return `load-${tokenCounter}`;
}

/** A css `url()` naming another origin: an absolute http(s) or protocol-relative address. */
const REMOTE_CSS_URL = /url\(\s*["']?\s*(?:https?:)?\/\//i;

/** Whether stylesheet or style-attribute text would fetch from another origin. */
export function hasRemoteCssUrl(css: string): boolean {
  return REMOTE_CSS_URL.test(css);
}

/** Whether a picture's address names another origin than the page's (data and blob stay local). */
export function isRemoteImage(src: string, page: { href: string; origin: string }): boolean {
  let url: URL;
  try {
    url = new URL(src, page.href);
  } catch {
    return false;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") {
    return false;
  }
  return url.origin !== page.origin;
}

/** Forget every confirmation (tests, and a host that signs the author out). */
export function resetRemoteImageConfirmations(): void {
  confirmedDocuments.clear();
}

/** Whether the author agreed to load the remote content of the document load `token` names. */
export function isRemoteContentConfirmed(token: string): boolean {
  return confirmedDocuments.has(token);
}

/** Records the author's agreement for the load `token` names, and tells every view that holds its pictures. */
export function confirmRemoteContent(token: string): void {
  confirmedDocuments.add(token);
  for (const listener of [...confirmationListeners]) {
    listener(token);
  }
}

/** Hears every confirmation, with the token it was for. Returns a function that stops listening. */
export function onRemoteContentConfirmed(listener: (token: string) => void): () => void {
  confirmationListeners.add(listener);
  return () => {
    confirmationListeners.delete(listener);
  };
}
