/** The page's own print (the browser's Print command), which a mounted form is redrawn for. */
import type { LiveContext } from "./mount-types.js";

/**
 * Draws the form for printing while the page it is in is printed, and back afterwards. The
 * draw is synchronous, inside `beforeprint`, so the printed page has the flat layout. A
 * print the form's own `print()` presents is its frame's: the events and the media query
 * fire on the frame's window, never on this one. A print state something else set is left
 * as it is: `afterprint` takes back only what `beforeprint` set.
 */
export function followBrowserPrint(
  view: Window | null,
  form: Pick<LiveContext, "printing" | "setPrinting">
): () => void {
  if (!view) {
    return () => undefined;
  }
  let ours = false;
  const enter = (): void => {
    if (!form.printing()) {
      ours = true;
      form.setPrinting(true);
    }
  };
  const leave = (): void => {
    if (ours) {
      ours = false;
      form.setPrinting(false);
    }
  };
  view.addEventListener("beforeprint", enter);
  view.addEventListener("afterprint", leave);
  const media = typeof view.matchMedia === "function" ? view.matchMedia("print") : undefined;
  // The event says whether the page now prints; a listener called without one reads the query.
  const change = (event?: MediaQueryListEvent): void => ((event?.matches ?? media?.matches) ? enter() : leave());
  if (media) {
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", change);
    } else {
      // Browsers old enough to fire no `beforeprint` know only the older listener.
      media.addListener(change);
    }
  }
  return () => {
    view.removeEventListener("beforeprint", enter);
    view.removeEventListener("afterprint", leave);
    if (media) {
      if (typeof media.removeEventListener === "function") {
        media.removeEventListener("change", change);
      } else {
        media.removeListener(change);
      }
    }
  };
}
