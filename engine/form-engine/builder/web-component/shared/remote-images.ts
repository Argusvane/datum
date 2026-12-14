// Remote pictures in the builder. A definition someone else wrote can name any image URL; opening it must not make the opener's browser request that URL unasked. An image
// from another origin than the page is held back (its `src` parked in `data-remote-src`, a
// "Load remote content?" button in its place on the canvas) until the author confirms once for
// that document. The confirmation is remembered for the session, per load of a document: the key is
// a token the form's controller makes whenever a document is loaded (`remoteLoadToken`), never the
// definition's own id (an author picks that, so a file reusing a known id would inherit the
// confirmation). Author CSS and theme tokens that fetch from another origin (`url(https://...)`)
// are held the same way on the canvas.
//
// Every view of the builder that draws the definition holds its pictures, and holds them before
// they reach the page's document: a browser requests a picture as soon as an `<img>` of a document
// with a window has a `src`, attached or not, so watching the drawing afterwards is too late.
// - The canvas draws through {@link remoteImageCreationScope}: a template's markup (an `html`
//   component's content) is copied into the page with its remote pictures parked, and a picture
//   whose address a template sets later is made lazy, so it waits for the guard
//   ({@link guardRemoteImages}), which parks it before it is ever on screen.
// - The Print workspace parks them in the print document while it is still inert
//   ({@link holdRemoteImages} on the parsed document), and shows them once the load is confirmed.
// - The PDF designer draws its field previews through the same scope and parks what is left before
//   they reach its canvas, whose guard shows them once confirmed there.
// - A PDF the builder renders (the PDF workspace's preview, Try it's, an assistant's) resolves its
//   pictures outside the page, through the PDF support's image resolver: that resolver is wrapped
//   ({@link holdRemotePdfImages}), so a remote picture is left out of the PDF until confirmed.

import type { PdfImageResolver } from "../../../render/pdf/pdf-provider.js";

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

/** `css` with every remote `url()` made empty, so nothing is requested. */
function withoutRemoteCssUrls(css: string): string {
  return css.replace(/url\(\s*(["']?)\s*(?:https?:)?\/\/[^)]*\)/gi, "url()");
}

export interface RemoteImageGuardOptions {
  /** Names the current load of the document the canvas shows (a token, not the form's id). */
  documentId: () => string;
  /** The button's label and the question the confirmation asks. */
  words: () => { load: string; confirm: string };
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

/**
 * `images` with every picture from another origin than `page()` held until `confirmed()`. A PDF
 * fetches its pictures through the resolver, outside any document, where no guard sees them: a
 * held one resolves to no picture, so the PDF leaves it out and says so (`image.unresolved`, with
 * its address). Pictures of the page's origin go to `images` as before; a data URL never reaches a
 * resolver. Asked at every picture, so the render after the author agrees draws them.
 */
export function holdRemotePdfImages(
  images: PdfImageResolver | undefined,
  confirmed: () => boolean,
  page: () => { href: string; origin: string } = () => pageOf(document)
): PdfImageResolver | undefined {
  if (!images) {
    return undefined;
  }
  return {
    resolve: (url) => (isRemoteImage(url, page()) && !confirmed() ? Promise.resolve(undefined) : images.resolve(url))
  };
}

/** The page a document's pictures are read against: its base address and its origin. */
export function pageOf(doc: Document): { href: string; origin: string } {
  return { href: doc.baseURI ?? "", origin: doc.location?.origin ?? "" };
}

/** The remote pictures with an address under `root` (`root` itself when it is one). */
function remoteImagesIn(root: Node, page: { href: string; origin: string }): Element[] {
  const own = root.nodeType === 1 && (root as Element).localName === "img" ? [root as Element] : [];
  const inside =
    typeof (root as Partial<ParentNode>).querySelectorAll === "function"
      ? Array.from((root as ParentNode).querySelectorAll("img[src]"))
      : [];
  return [...own, ...inside].filter(
    (image) => image.hasAttribute("src") && isRemoteImage(image.getAttribute("src") ?? "", page)
  );
}

/**
 * Parks every remote picture under `root`: its `src` moved to `data-remote-src`, so nothing is
 * requested. Draws no button (the canvas's guard does). For markup that is not in a document with a
 * window yet (a parsed document, a template's), or whose pictures are lazy and not on screen.
 * Returns how many pictures under `root` are held.
 */
export function holdRemoteImages(root: ParentNode & Node, page: { href: string; origin: string }): number {
  for (const image of remoteImagesIn(root, page)) {
    image.setAttribute("data-remote-src", image.getAttribute("src") ?? "");
    image.removeAttribute("src");
  }
  return root.querySelectorAll("img[data-remote-src]:not([src])").length;
}

/** Shows what {@link holdRemoteImages} parked under `root`. */
function releaseRemoteImages(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>("img[data-remote-src]").forEach((image) => {
    image.setAttribute("src", image.getAttribute("data-remote-src") ?? "");
    image.removeAttribute("data-remote-src");
  });
}

/** What lit copies a template into the page through (its `creationScope`). */
export interface TemplateCreationScope {
  importNode(node: Node, deep?: boolean): Node;
}

/**
 * A lit `creationScope` that holds remote pictures until `confirmed()`. A template's own markup
 * (what `unsafeHTML` draws: an `html` component's content) is still inert when lit copies it, so a
 * remote picture in it is parked in an inert copy first and reaches the page with no `src`. A
 * picture whose `src` the template sets afterwards is made lazy (`loading="lazy"`) unless it says
 * otherwise, so the browser waits until it is on screen, and the guard (or the caller) parks it
 * before then. Confirmed, the template is copied as lit would copy it.
 */
export function remoteImageCreationScope(
  confirmed: () => boolean,
  doc: () => Document = () => document
): TemplateCreationScope {
  return {
    importNode(node: Node, deep?: boolean): Node {
      const into = doc();
      if (confirmed()) {
        return into.importNode(node, deep);
      }
      const page = pageOf(into);
      let source = node;
      if (remoteImagesIn(node, page).length > 0) {
        // The template's content belongs to its inert document, and so does its clone.
        source = node.cloneNode(true);
        holdRemoteImages(source as ParentNode & Node, page);
      }
      const copy = into.importNode(source, deep);
      if (typeof (copy as Partial<ParentNode>).querySelectorAll === "function") {
        (copy as ParentNode)
          .querySelectorAll("img:not([src]):not([loading])")
          .forEach((image) => image.setAttribute("loading", "lazy"));
      }
      return copy;
    }
  };
}

/**
 * Holds remote images in `root` (a shadow root the renderer paints into) until the document's
 * remote content is confirmed. Returns a function that stops watching.
 */
export function guardRemoteImages(root: ParentNode & Node, options: RemoteImageGuardOptions): () => void {
  const page = (): { href: string; origin: string } => ({
    href: root.ownerDocument?.baseURI ?? "",
    origin: root.ownerDocument?.location?.origin ?? ""
  });

  const loadButton = (image: Element): HTMLButtonElement => {
    const button = (image.ownerDocument ?? document).createElement("button");
    button.type = "button";
    button.setAttribute("data-remote-load", "");
    button.textContent = options.words().load;
    return button;
  };

  const release = (): void => {
    releaseRemoteImages(root);
    root.querySelectorAll("[data-remote-load]").forEach((button) => button.remove());
    root.querySelectorAll<HTMLElement>("style[data-remote-css]").forEach((style) => {
      style.textContent = style.getAttribute("data-remote-css") ?? "";
      style.removeAttribute("data-remote-css");
    });
    root.querySelectorAll<HTMLElement>("[data-remote-style]").forEach((node) => {
      node.setAttribute("style", node.getAttribute("data-remote-style") ?? "");
      node.removeAttribute("data-remote-style");
    });
  };

  // Author css and theme tokens: the original text is parked in an attribute and the element
  // carries the same text with its remote urls emptied. A repaint that rewrites the text is held again.
  const holdCss = (): void => {
    root.querySelectorAll<HTMLElement>("style").forEach((style) => {
      const text = style.textContent ?? "";
      const parked = style.getAttribute("data-remote-css");
      if (parked !== null && text === withoutRemoteCssUrls(parked)) {
        return;
      }
      style.removeAttribute("data-remote-css");
      if (hasRemoteCssUrl(text)) {
        style.setAttribute("data-remote-css", text);
        style.textContent = withoutRemoteCssUrls(text);
      }
    });
    root.querySelectorAll<HTMLElement>("[style]").forEach((node) => {
      const text = node.getAttribute("style") ?? "";
      const parked = node.getAttribute("data-remote-style");
      if (parked !== null && text === withoutRemoteCssUrls(parked)) {
        return;
      }
      node.removeAttribute("data-remote-style");
      if (hasRemoteCssUrl(text)) {
        node.setAttribute("data-remote-style", text);
        node.setAttribute("style", withoutRemoteCssUrls(text));
      }
    });
  };

  const scan = (): void => {
    // The builder alone asks for CORS-clean pictures; a live form's images are left as they are.
    root
      .querySelectorAll<HTMLImageElement>("img:not([crossorigin])")
      .forEach((image) => image.setAttribute("crossorigin", "anonymous"));
    const id = options.documentId();
    if (confirmedDocuments.has(id)) {
      release();
      return;
    }
    holdCss();
    // A picture held before it was drawn (`remoteImageCreationScope`, a PDF designer's preview) has
    // its address parked already: it only wants its button.
    root.querySelectorAll<HTMLImageElement>("img[data-remote-src]:not([src])").forEach((image) => {
      if (!image.previousElementSibling?.hasAttribute("data-remote-load")) {
        image.before(loadButton(image));
      }
    });
    root.querySelectorAll<HTMLImageElement>("img[src]").forEach((image) => {
      const src = image.getAttribute("src") ?? "";
      if (!isRemoteImage(src, page())) {
        // The renderer keeps an <img> across repaints and rewrites its `src` in place: a picture
        // that was held and now names a local address drops the parked remote one and its button.
        if (image.hasAttribute("data-remote-src")) {
          image.removeAttribute("data-remote-src");
          if (image.previousElementSibling?.hasAttribute("data-remote-load")) {
            image.previousElementSibling.remove();
          }
        }
        return;
      }
      image.dataset.remoteSrc = src;
      image.removeAttribute("src");
      if (image.previousElementSibling?.hasAttribute("data-remote-load")) {
        return;
      }
      image.before(loadButton(image));
    });
  };

  const onClick = (event: Event): void => {
    const target = event.target as Element | null;
    if (!target?.closest?.("[data-remote-load]")) {
      return;
    }
    const ask = (root.ownerDocument?.defaultView as (Window & typeof globalThis) | null | undefined)?.confirm;
    if (typeof ask === "function" && ask.call(root.ownerDocument?.defaultView, options.words().confirm) === true) {
      confirmRemoteContent(options.documentId());
      release();
    }
  };

  root.addEventListener("click", onClick);
  // Confirmed in another view of the same load (the Print workspace): shown here too.
  const stopHearing = onRemoteContentConfirmed((token) => {
    if (token === options.documentId()) {
      scan();
    }
  });
  const observer = typeof MutationObserver === "function" ? new MutationObserver(scan) : undefined;
  // Attributes too: the renderer rewrites an <img>'s `src` and a node's `style` in place when another
  // document is opened, with no node added. The guard's own writes settle in one more pass.
  observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "style"] });
  scan();
  return () => {
    root.removeEventListener("click", onClick);
    stopHearing();
    observer?.disconnect();
  };
}
